import { createHmac, randomBytes } from 'node:crypto'
import prisma from './prisma.js'
import { decrypt } from './encryption.js'
import { ConflictError, NotFoundError, ValidationError } from './errors.js'
import { getSiteUrl } from './seo/sitemap.js'
import { lockWorkspace, markPaymentConnectionInvalid } from './payment-connections.js'
import { paymentCurrency } from './payment-amount.js'
import { verifyPaymentHmac, verifyRazorpayCheckout } from './payment-signatures.js'
import { capturePayPalOrder, createProviderOrder, fetchRazorpayCapture, InvoiceProviderError } from './invoice-payment-providers.js'
import { deliverInvoiceEmails, invoiceReceipt, queueInvoiceEmails } from './invoice-payment-email.js'
import { recordActivity } from './project-activity.js'

const connectionFields = { id: true, mode: true, provider: true, publicKey: true, secretEnc: true, status: true, workspaceId: true }
const inFlight = () => ({
  OR: [{ providerOrderId: { not: null } }, { provisioningUntil: { gt: new Date() } }],
})
export const invoiceCheckoutMode = () => process.env.NODE_ENV === 'production' ? 'LIVE' : 'TEST'

export async function observeInvoiceConnection(db, connection, call, defer = (task) => task()) {
  try {
    return await call()
  } catch (error) {
    if (error instanceof InvoiceProviderError && error.authFailure && await markPaymentConnectionInvalid(db, connection)) {
      await defer(() => deliverInvoiceEmails(db, { workspaceId: connection.workspaceId, invoiceId: null }).catch(() => {}))
    }
    throw error
  }
}

export async function hasDefaultInvoiceConnection(workspaceId) {
  return Boolean(await prisma.paymentConnection.findFirst({
    where: { workspaceId, mode: invoiceCheckoutMode(), status: 'ACTIVE', isDefault: true },
    select: { id: true },
  }))
}

export async function portalInvoiceScope(token, invoiceId) {
  const client = await prisma.client.findUnique({
    where: { magicToken: token },
    select: { project: { select: { id: true, workspaceId: true } } },
  })
  if (!client) throw new NotFoundError('Invoice not found.')
  return { invoiceId, projectId: client.project.id, workspaceId: client.project.workspaceId, token }
}

export function invoiceWhere({ invoiceId, projectId, workspaceId, token }) {
  return { id: invoiceId, projectId, project: { workspaceId, ...(token && { client: { magicToken: token } }) } }
}

export async function lockInvoice(tx, scope) {
  const rows = await tx.$queryRaw`
    SELECT i."id" FROM "Invoice" i JOIN "Project" p ON p."id" = i."projectId"
    WHERE i."id" = ${scope.invoiceId} AND p."id" = ${scope.projectId} AND p."workspaceId" = ${scope.workspaceId}
    FOR UPDATE OF i
  `
  if (!rows.length) throw new NotFoundError('Invoice not found.')
}

export async function assertInvoiceStatusChange(tx, scope, status) {
  const invoice = await tx.invoice.findUnique({
    where: invoiceWhere(scope),
    include: invoiceFinalizationRelations,
  })
  if (!invoice) throw new NotFoundError('Invoice not found.')
  if (invoice.status === status) return invoice
  if (invoice.status === 'PAYMENT_REPORTED') {
    throw new ConflictError('Review the reported payment before changing this invoice.')
  }
  if (invoice.payment) throw new ConflictError('This invoice has a confirmed payment.')
  const attempt = await tx.invoicePaymentAttempt.findFirst({
    where: { invoiceId: scope.invoiceId, workspaceId: scope.workspaceId, ...inFlight() },
    select: { id: true },
  })
  if (attempt) throw new ConflictError('This invoice has an open checkout. Its status can change after the payment is resolved.')
  return invoice
}

export async function assertNoOpenProjectCheckout(tx, workspaceId, projectId) {
  const attempt = await tx.invoicePaymentAttempt.findFirst({
    where: { workspaceId, invoice: { projectId, payment: null, project: { workspaceId } }, ...inFlight() },
    select: { id: true },
  })
  if (attempt) throw new ConflictError('This project has an open invoice checkout. Resolve the payment before deleting it.')
}

function assertPayable(invoice) {
  if (!invoice) throw new NotFoundError('Invoice not found.')
  if (invoice.status !== 'UNPAID' || invoice.stripePaymentLinkId || invoice.stripePaymentLinkUrl
    || invoice.project.status === 'ON_HOLD' || invoice.paymentMode !== invoiceCheckoutMode()) {
    throw new ConflictError('Online checkout is unavailable for this invoice.')
  }
}

function checkoutDetails(attempt) {
  if (attempt.connection.provider === 'PAYPAL') {
    return { provider: 'PAYPAL', approvalUrl: attempt.approvalUrl, returnState: attempt.returnState }
  }
  return { provider: 'RAZORPAY', keyId: attempt.connection.publicKey, orderId: attempt.providerOrderId }
}

export async function startInvoiceCheckout(scope, defer) {
  const { attempt, invoice, provision } = await prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId)
    await lockInvoice(tx, scope)
    const invoice = await tx.invoice.findUnique({
      where: invoiceWhere(scope),
      select: {
        amount: true, currency: true, status: true, paymentMode: true, stripePaymentLinkId: true, stripePaymentLinkUrl: true,
        project: { select: { status: true } },
      },
    })
    assertPayable(invoice)
    const previous = await tx.invoicePaymentAttempt.findUnique({
      where: { invoiceId: scope.invoiceId, workspaceId: scope.workspaceId },
      include: { connection: { select: connectionFields } },
    })
    if (previous?.providerOrderId) {
      if (previous.connection.workspaceId !== scope.workspaceId || previous.connection.mode !== invoiceCheckoutMode()
        || previous.connection.status !== 'ACTIVE') {
        throw new ConflictError('This invoice has an earlier checkout that needs to be resolved. Contact the sender before paying again.')
      }
      return { attempt: previous, provision: false }
    }
    if (previous?.provisioningUntil > new Date()) {
      throw new ConflictError('Checkout is being prepared. Please try again in a few seconds.')
    }
    const connection = await tx.paymentConnection.findFirst({
      where: { workspaceId: scope.workspaceId, isDefault: true, status: 'ACTIVE', mode: invoiceCheckoutMode() },
      select: connectionFields,
    })
    if (!connection) throw new ConflictError('Online checkout is unavailable. Contact the sender for bank transfer instructions.')
    const { minor } = paymentCurrency(invoice.amount, invoice.currency, connection.provider)
    const data = {
      connectionId: connection.id, currency: invoice.currency, amountMinor: minor,
      returnState: connection.provider === 'PAYPAL'
        ? ((previous?.connectionId === connection.id && previous.returnState) || randomBytes(32).toString('base64url'))
        : null,
      provisioningUntil: new Date(Date.now() + 30_000),
    }
    const attempt = previous
      ? await tx.invoicePaymentAttempt.update({
          where: { id: previous.id, workspaceId: scope.workspaceId }, data,
        })
      : await tx.invoicePaymentAttempt.create({
          data: { ...data, workspaceId: scope.workspaceId, invoiceId: scope.invoiceId },
        })
    return { attempt: { ...attempt, connection }, invoice, provision: true }
  })
  if (!provision) return checkoutDetails(attempt)

  const lease = {
    id: attempt.id, workspaceId: scope.workspaceId, providerOrderId: null,
    provisioningUntil: { equals: attempt.provisioningUntil, gt: new Date() },
  }
  let order
  try {
    const callbackUrl = attempt.returnState
      ? new URL(`/api/invoice-payments/paypal/${attempt.returnState}`, getSiteUrl()).href
      : undefined
    order = await observeInvoiceConnection(prisma, attempt.connection,
      () => createProviderOrder(attempt, invoice, decrypt(attempt.connection.secretEnc), callbackUrl), defer)
  } catch (error) {
    // A failed call did not publish an order to a client.
    await prisma.invoicePaymentAttempt.updateMany({
      where: lease, data: { provisioningUntil: null },
    })
    throw error
  }
  lease.provisioningUntil.gt = new Date()
  const published = await prisma.invoicePaymentAttempt.updateMany({
    where: lease, data: { ...order, provisioningUntil: null },
  })
  if (!published.count) throw new ConflictError('Checkout took too long to start. Please try again.')
  return checkoutDetails({ ...attempt, ...order })
}

export const invoiceFinalizationRelations = {
  payment: { select: { provider: true, providerPaymentId: true } },
  project: { select: { user: { select: { email: true } }, client: { select: { email: true } } } },
}

// Call with the invoice locked in the current transaction.
export async function finalizeInvoicePayment(tx, scope, {
  invoice, expectedStatus, payment, actor, notifyProjectUser = false,
}) {
  if (!invoice) throw new NotFoundError('Invoice not found.')
  if (invoice.status === 'PAID' && (!payment || (
    invoice.payment?.provider === payment.provider && invoice.payment.providerPaymentId === payment.providerPaymentId
  ))) return null
  if (invoice.status !== expectedStatus || invoice.payment || invoice.stripePaymentLinkId || invoice.stripePaymentLinkUrl) {
    throw new ConflictError('This invoice could not be matched to the payment. Contact the sender.')
  }
  const paidAt = new Date()
  if (payment) {
    await tx.invoicePayment.create({
      data: { ...payment, invoiceId: scope.invoiceId, workspaceId: scope.workspaceId, paidAt },
    })
  }
  const updated = await tx.invoice.update({ where: invoiceWhere(scope), data: { status: 'PAID', paidAt } })
  await recordActivity(tx, {
    projectId: scope.projectId, entityId: scope.invoiceId, type: 'INVOICE_PAID', occurredAt: paidAt, actor,
  })
  if (invoice.paymentMode === 'LIVE') {
    await queueInvoiceEmails(tx, scope, [
      ...(notifyProjectUser ? [invoice.project.user.email] : []), invoice.project.client?.email,
    ], invoiceReceipt(invoice, paidAt))
  }
  return updated
}

export async function recordInvoicePayment(attempt, providerPaymentId, db = prisma, notify, defer = (task) => task()) {
  if (!attempt.providerOrderId || attempt.connection.workspaceId !== attempt.workspaceId) {
    throw new ConflictError('This payment has no matching checkout.')
  }
  const scope = { invoiceId: attempt.invoiceId, projectId: attempt.invoice.projectId, workspaceId: attempt.workspaceId }
  const result = await db.$transaction(async (tx) => {
    await lockInvoice(tx, scope)
    const invoice = await tx.invoice.findUnique({
      where: invoiceWhere(scope),
      include: invoiceFinalizationRelations,
    })
    if (!invoice || invoice.currency !== attempt.currency || invoice.paymentMode !== attempt.connection.mode
      || paymentCurrency(invoice.amount, invoice.currency, attempt.connection.provider).minor !== attempt.amountMinor) {
      throw new ConflictError('This invoice could not be matched to the payment. Contact the sender.')
    }
    return finalizeInvoicePayment(tx, scope, {
      invoice, expectedStatus: 'UNPAID', actor: { type: 'SYSTEM' }, notifyProjectUser: true,
      payment: {
        provider: attempt.connection.provider, mode: attempt.connection.mode,
        providerPaymentId, currency: attempt.currency, amountMinor: attempt.amountMinor,
      },
    })
  })
  if (result && attempt.connection.mode === 'LIVE') {
    await defer(() => deliverInvoiceEmails(db, { workspaceId: scope.workspaceId, invoiceId: scope.invoiceId }, notify).catch(() => {}))
  }
}

export async function confirmRazorpayInvoice(scope, { orderId, paymentId, signature }, defer) {
  if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]{1,100}$/.test(paymentId)) {
    throw new ValidationError('Invalid Razorpay payment ID.')
  }
  const attempt = await prisma.invoicePaymentAttempt.findFirst({
    where: { invoiceId: scope.invoiceId, workspaceId: scope.workspaceId, invoice: invoiceWhere(scope) },
    include: { connection: { select: connectionFields }, invoice: {
      select: { projectId: true, payment: { select: { providerPaymentId: true } } },
    } },
  })
  if (!attempt?.providerOrderId || attempt.connection.provider !== 'RAZORPAY'
    || attempt.connection.workspaceId !== scope.workspaceId || attempt.providerOrderId !== orderId
    || attempt.connection.mode !== invoiceCheckoutMode()) throw new NotFoundError('Invoice checkout not found.')
  if (!attempt.connection.secretEnc && attempt.invoice.payment?.providerPaymentId === paymentId) return
  const secret = decrypt(attempt.connection.secretEnc)
  if (!verifyRazorpayCheckout(attempt.providerOrderId, paymentId, signature, secret)) {
    throw new ValidationError('Invalid Razorpay payment signature.')
  }
  if (attempt.invoice.payment?.providerPaymentId === paymentId) return
  const captured = await observeInvoiceConnection(prisma, attempt.connection,
    () => fetchRazorpayCapture(attempt, paymentId, secret), defer)
  await recordInvoicePayment(attempt, captured, prisma, undefined, defer)
}

export function paypalReturnCookie(state) {
  return `invoice-paypal-${state}`
}

export function signPayPalReturn(state) {
  return createHmac('sha256', process.env.NEXTAUTH_SECRET).update(paypalReturnCookie(state)).digest('hex')
}

export function verifyPayPalReturn(state, signature) {
  return /^[A-Za-z0-9_-]{43}$/.test(state)
    && verifyPaymentHmac(paypalReturnCookie(state), signature, process.env.NEXTAUTH_SECRET)
}

export async function getPayPalReturnAttempt(state) {
  const attempt = await prisma.invoicePaymentAttempt.findUnique({
    where: { returnState: state },
    include: {
      connection: { select: connectionFields },
      invoice: { select: { projectId: true, payment: { select: { id: true } }, project: {
        select: { workspaceId: true, client: { select: { magicToken: true } } },
      } } },
    },
  })
  if (!attempt?.providerOrderId || attempt.connection.provider !== 'PAYPAL'
    || attempt.connection.mode !== invoiceCheckoutMode()
    || attempt.connection.workspaceId !== attempt.workspaceId
    || attempt.invoice.project.workspaceId !== attempt.workspaceId
    || !attempt.invoice.project.client) return null
  return attempt
}

export async function confirmPayPalInvoice(attempt, defer) {
  if (attempt.invoice.payment) return
  if (attempt.connection.status !== 'ACTIVE') throw new ConflictError('The PayPal connection is unavailable.')
  const captured = await observeInvoiceConnection(prisma, attempt.connection,
    () => capturePayPalOrder(attempt, decrypt(attempt.connection.secretEnc)), defer)
  await recordInvoicePayment(attempt, captured, prisma, undefined, defer)
}

export function invoicePaymentError(error) {
  if (error instanceof NotFoundError) return { status: 404, message: error.message }
  if (error instanceof ConflictError) return { status: 409, message: error.message }
  if (error instanceof ValidationError) return { status: 400, message: error.message }
  if (error instanceof InvoiceProviderError) {
    return { status: error.authFailure ? 409 : error.retryable ? 502 : 422, message: error.message }
  }
  return { status: 500, message: 'Payment could not be confirmed. Contact the sender if you were charged.' }
}

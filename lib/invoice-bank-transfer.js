import { createHmac, randomInt } from 'node:crypto'
import { isIP } from 'node:net'
import { NotFoundError } from './errors.js'
import { lockWorkspace } from './payment-connections.js'
import { recordInvoiceBankChange } from './payment-settings-safety.js'
import { normalizeInvoiceCurrency } from './invoice-currencies.js'

const bankAccountSummary = {
  id: true,
  label: true,
  bankName: true,
  currency: true,
  accountNumberLast4: true,
  isInvoiceAccount: true,
}

const bankSelection = (workspaceId, userId) => ({
  OR: [{ workspaceId }, { workspaceId: null, userId }],
})

export function ownBankAccounts(userId, ownerWorkspaceId) {
  return ownerWorkspaceId
    ? { userId, OR: [{ workspaceId: null }, { workspaceId: ownerWorkspaceId }] }
    : { userId, workspaceId: null }
}

export function listInvoiceBankAccounts(db, workspaceId, userId) {
  return db.bankAccount.findMany({
    where: bankSelection(workspaceId, userId),
    select: bankAccountSummary,
    orderBy: [{ isInvoiceAccount: 'desc' }, { createdAt: 'desc' }],
  })
}

export function setInvoiceBankAccount(db, workspaceId, userId, accountId) {
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const current = await tx.bankAccount.findFirst({
      where: { workspaceId, isInvoiceAccount: true }, select: { id: true },
    })
    if ((current?.id ?? null) === accountId) return listInvoiceBankAccounts(tx, workspaceId, userId)
    if (accountId !== null) {
      // The conditional write also serializes competing claims of a personal account.
      const claimed = await tx.bankAccount.updateMany({
        where: { id: accountId, ...bankSelection(workspaceId, userId) },
        data: { workspaceId },
      })
      if (!claimed.count) throw new NotFoundError('Bank account not found.')
    }
    await tx.bankAccount.updateMany({
      where: { workspaceId, isInvoiceAccount: true, ...(accountId !== null && { id: { not: accountId } }) },
      data: { isInvoiceAccount: false },
    })
    if (accountId !== null) {
      await tx.bankAccount.update({
        where: { id: accountId, workspaceId },
        data: { isInvoiceAccount: true },
        select: { id: true },
      })
    }
    await recordInvoiceBankChange(tx, {
      workspaceId, actorUserId: userId, targetId: accountId ?? current.id,
      action: accountId === null ? 'INVOICE_ACCOUNT_CLEARED' : 'INVOICE_ACCOUNT_SELECTED',
    })
    return listInvoiceBankAccounts(tx, workspaceId, userId)
  })
}

export function isBankTransferToken(token) {
  return /^[A-Za-z0-9_-]{43}$/.test(token)
    || /^[0-9a-f]{8}-[0-9a-f]{4}-4[0-9a-f]{3}-[89ab][0-9a-f]{3}-[0-9a-f]{12}$/i.test(token)
}

export async function getInvoiceBankCurrency(db, workspaceId) {
  if (!workspaceId) return null
  const account = await db.bankAccount.findFirst({
    where: { workspaceId, isInvoiceAccount: true },
    select: { currency: true },
  })
  return normalizeInvoiceCurrency(account?.currency)
}

export function invoiceBankTransferBlocker(invoice, { onHold, currency, canPayOnline, hasOpenCheckout, token }) {
  if (onHold || invoice.status !== 'UNPAID' || invoice.stripePaymentLinkId || invoice.stripePaymentLinkUrl || canPayOnline) {
    return 'UNAVAILABLE'
  }
  if (hasOpenCheckout) return 'CHECKOUT_OPEN'
  if (invoice.paymentMode !== 'LIVE') return 'TEST_INVOICE'
  const bankCurrency = normalizeInvoiceCurrency(currency)
  if (!bankCurrency) return 'NO_ACCOUNT'
  if (!isBankTransferToken(token)) return 'LINK_NEEDS_UPDATE'
  return invoice.currency === bankCurrency ? null : 'CURRENCY_MISMATCH'
}

export function canUseBankTransfer(invoice, options) {
  return invoiceBankTransferBlocker(invoice, options) === null
}

export function bankCheckoutIsOpen(attempt) {
  return Boolean(attempt?.providerOrderId || attempt?.provisioningUntil > new Date())
}

export function invoiceCheckoutAvailability(invoice, { onHold, mode, workspaceId, hasOnlineConnection }) {
  const { paymentAttempt } = invoice
  const unpaid = !onHold && invoice.status === 'UNPAID' && !invoice.stripePaymentLinkId && !invoice.stripePaymentLinkUrl
  const open = Boolean(paymentAttempt?.providerOrderId)
  const connection = paymentAttempt?.connection
  const resumable = open && connection?.status === 'ACTIVE' && connection.mode === mode
    && connection.workspaceId === workspaceId && invoice.paymentMode === mode
  return {
    canPayOnline: Boolean(unpaid && invoice.paymentMode === mode && (open ? resumable : hasOnlineConnection)),
    checkoutNeedsReview: unpaid && open && !resumable,
  }
}

export function revealInvoiceBankDetails(db, scope, { decrypt, lockInvoice, checkoutMode }) {
  const { workspaceId, projectId, invoiceId, token } = scope
  const unavailable = () => new NotFoundError('Bank transfer is unavailable for this invoice.')
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    await lockInvoice(tx, scope)
    const invoice = await tx.invoice.findUnique({
      where: { id: invoiceId, projectId, project: { workspaceId, client: { magicToken: token } } },
      select: {
        status: true, paymentMode: true, currency: true, stripePaymentLinkId: true, stripePaymentLinkUrl: true,
        project: { select: { status: true } },
        paymentAttempt: { select: { providerOrderId: true, provisioningUntil: true } },
      },
    })
    if (!invoice) throw unavailable()
    const account = await tx.bankAccount.findFirst({
      where: { workspaceId, isInvoiceAccount: true },
      select: {
        accountHolderName: true, bankName: true, accountNumberEnc: true, routingCodeEnc: true, currency: true,
        workspace: { select: { invoicePaymentDetailsChangedAt: true } },
      },
    })
    if (!account) throw unavailable()
    const onlineConnection = invoice.paymentMode === checkoutMode && await tx.paymentConnection.findFirst({
      where: { workspaceId, mode: checkoutMode, status: 'ACTIVE', isDefault: true },
      select: { id: true },
    })
    if (!canUseBankTransfer(invoice, {
      onHold: invoice.project.status === 'ON_HOLD', currency: account.currency, token,
      canPayOnline: Boolean(onlineConnection), hasOpenCheckout: bankCheckoutIsOpen(invoice.paymentAttempt),
    })) throw unavailable()

    const details = {
      accountHolderName: account.accountHolderName,
      bankName: account.bankName,
      accountNumber: decrypt(account.accountNumberEnc),
      routingCode: account.routingCodeEnc ? decrypt(account.routingCodeEnc) : null,
      currency: normalizeInvoiceCurrency(account.currency),
    }
    await tx.invoiceBankReveal.create({ data: { workspaceId, invoiceId }, select: { id: true } })
    return { details, changedAt: account.workspace?.invoicePaymentDetailsChangedAt ?? null }
  })
}

const WINDOW_MS = 10 * 60 * 1000
export const BANK_REVEAL_RETRY_SECONDS = WINDOW_MS / 1000

export function bankRevealIp(request, onVercel) {
  const value = onVercel && request.headers.get('x-vercel-forwarded-for')?.trim()
  if (!value || !isIP(value)) return 'unknown'
  return isIP(value) === 6 ? new URL(`http://[${value}]`).hostname : value
}

export async function consumeBankRevealLimit(db, scope, identity, secret, now = new Date()) {
  const limit = { ip: 30, link: 6, 'report-ip': 20, 'report-link': 6, 'owner-password': 8 }[scope]
  const key = createHmac('sha256', secret).update(`${scope}:${identity}`).digest('hex')
  if ((scope === 'ip' || scope === 'report-ip') && randomInt(100) === 0) {
    await db.$executeRaw`
      DELETE FROM "InvoiceBankRateLimit" WHERE "key" IN (
        SELECT "key" FROM "InvoiceBankRateLimit" WHERE "expiresAt" <= ${now}
        ORDER BY "expiresAt" LIMIT 500 FOR UPDATE SKIP LOCKED
      )
    `
  }
  const expiresAt = new Date(now.getTime() + WINDOW_MS)
  const rows = await db.$queryRaw`
    INSERT INTO "InvoiceBankRateLimit" ("key", "hits", "expiresAt") VALUES (${key}, 1, ${expiresAt})
    ON CONFLICT ("key") DO UPDATE SET
      "hits" = CASE WHEN "InvoiceBankRateLimit"."expiresAt" <= ${now}
        THEN 1 ELSE LEAST("InvoiceBankRateLimit"."hits" + 1, ${limit + 1}) END,
      "expiresAt" = CASE WHEN "InvoiceBankRateLimit"."expiresAt" <= ${now}
        THEN EXCLUDED."expiresAt" ELSE "InvoiceBankRateLimit"."expiresAt" END
    RETURNING "hits"
  `
  return rows[0].hits <= limit
}

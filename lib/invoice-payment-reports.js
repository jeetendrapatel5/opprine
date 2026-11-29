import { ConflictError, NotFoundError, ValidationError } from './errors.js'
import { bankCheckoutIsOpen, isBankTransferToken } from './invoice-bank-transfer.js'
import { queueInvoiceEmails } from './invoice-payment-email.js'
import { finalizeInvoicePayment, invoiceFinalizationRelations, invoiceWhere, lockInvoice } from './invoice-payments.js'
import { paymentCurrency } from './payment-amount.js'
import { lockWorkspace } from './payment-connections.js'
import { recordActivity } from './project-activity.js'
import { getSiteUrl } from './seo/sitemap.js'

const REPORT_ID = /^[a-f0-9]{8}-[a-f0-9]{4}-4[a-f0-9]{3}-[89ab][a-f0-9]{3}-[a-f0-9]{12}$/

export function parseReportId(value) {
  if (typeof value !== 'string' || !REPORT_ID.test(value)) throw new ValidationError('A valid payment report ID is required.')
  return value
}

export function reportText(value, { required = false, max, label }) {
  if (value == null && !required) return null
  if (typeof value !== 'string' || value.length > max || /[\u0000-\u0008\u000B\u000C\u000E-\u001F\u007F]/.test(value)) {
    throw new ValidationError(`${label} must be text with at most ${max} characters.`)
  }
  const trimmed = value.trim()
  if (required && !trimmed) throw new ValidationError(`Enter ${label.toLowerCase()}.`)
  return trimmed || null
}

export const ownerPaymentReportSelect = {
  id: true, transactionReference: true, proofExtension: true,
}

const reportWhere = (scope) => ({
  workspaceId: scope.workspaceId, invoiceId: scope.invoiceId, invoice: invoiceWhere(scope),
})

export async function loadReportSubmission(db, scope, reportId) {
  if (!isBankTransferToken(scope.token)) throw new NotFoundError('Invoice not found.')
  const invoice = await db.invoice.findUnique({
    where: invoiceWhere(scope),
    select: {
      status: true, paymentMode: true, currency: true, amount: true, stripePaymentLinkId: true, stripePaymentLinkUrl: true,
      project: { select: { status: true } },
      paymentAttempt: { select: { providerOrderId: true, provisioningUntil: true } },
    },
  })
  if (!invoice) throw new NotFoundError('Invoice not found.')
  const prior = await db.invoicePaymentReport.findFirst({
    where: { id: reportId, ...reportWhere(scope) }, select: { status: true },
  })
  if (prior || invoice.status === 'PAYMENT_REPORTED') return { status: invoice.status, duplicate: true }
  if (invoice.status !== 'UNPAID' || invoice.paymentMode !== 'LIVE' || invoice.project.status === 'ON_HOLD'
    || invoice.stripePaymentLinkId || invoice.stripePaymentLinkUrl || bankCheckoutIsOpen(invoice.paymentAttempt)) {
    throw new ConflictError('Bank transfer reporting is unavailable for this invoice.')
  }
  const reveal = await db.invoiceBankReveal.findFirst({
    where: { workspaceId: scope.workspaceId, invoiceId: scope.invoiceId },
    select: { id: true },
  })
  if (!reveal) throw new ConflictError('Open the bank transfer details before reporting a payment.')
  paymentCurrency(invoice.amount, invoice.currency, 'BANK_TRANSFER')
  return null
}

export function submitInvoicePaymentReport(db, scope, { reportId, transactionReference, proof }) {
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, scope.workspaceId)
    await lockInvoice(tx, scope)
    const duplicate = await loadReportSubmission(tx, scope, reportId)
    if (duplicate) return duplicate
    await tx.invoicePaymentReport.create({
      data: { id: reportId, invoiceId: scope.invoiceId, workspaceId: scope.workspaceId, transactionReference, ...proof },
    })
    await tx.invoice.update({ where: invoiceWhere(scope), data: { status: 'PAYMENT_REPORTED' } })
    await recordActivity(tx, {
      projectId: scope.projectId, entityId: scope.invoiceId, externalId: reportId,
      type: 'INVOICE_PAYMENT_REPORTED', actor: { type: 'CLIENT' },
    })
    const owners = await tx.workspaceMember.findMany({
      where: { workspaceId: scope.workspaceId, role: 'OWNER' },
      select: { user: { select: { email: true } } },
    })
    const url = new URL('/dashboard/invoices?status=reported', getSiteUrl()).href
    await queueInvoiceEmails(tx, scope, owners.map(({ user }) => user.email), {
      subject: 'A client reported a bank transfer',
      html: `<p>A client reported paying an invoice by bank transfer.</p><p><a href="${url}">Review reported payments</a></p>`,
    })
    return { status: 'PAYMENT_REPORTED', duplicate: false }
  })
}

export function reviewInvoicePaymentReport(db, scope, { reportId, decision, note, userId }) {
  return db.$transaction(async (tx) => {
    await lockInvoice(tx, scope)
    const report = await tx.invoicePaymentReport.findFirst({
      where: { id: reportId, ...reportWhere(scope) }, select: { status: true },
    })
    if (!report) throw new NotFoundError('Payment report not found.')
    const invoice = await tx.invoice.findUnique({ where: invoiceWhere(scope), include: invoiceFinalizationRelations })
    const status = decision === 'confirm' ? 'CONFIRMED' : 'REJECTED'
    if (report.status === status && invoice?.status === (decision === 'confirm' ? 'PAID' : 'UNPAID')) {
      return { status: invoice.status }
    }
    if (report.status !== 'PENDING' || invoice?.status !== 'PAYMENT_REPORTED') {
      throw new ConflictError('This payment report has already been reviewed. Refresh the invoice.')
    }
    const reviewedAt = new Date()
    const actor = { type: 'USER', userId }
    await tx.invoicePaymentReport.update({
      where: { id: reportId, ...reportWhere(scope) },
      data: { status, reviewedAt, reviewedById: userId, rejectionNote: decision === 'reject' ? note : null },
    })
    if (decision === 'confirm') {
      await finalizeInvoicePayment(tx, scope, {
        invoice, expectedStatus: 'PAYMENT_REPORTED', actor,
        payment: {
          provider: 'BANK_TRANSFER', providerPaymentId: `bank:${reportId}`, mode: invoice.paymentMode, currency: invoice.currency,
          amountMinor: paymentCurrency(invoice.amount, invoice.currency, 'BANK_TRANSFER').minor,
        },
      })
      return { status: 'PAID' }
    }
    await tx.invoice.update({ where: invoiceWhere(scope), data: { status: 'UNPAID' } })
    await recordActivity(tx, {
      projectId: scope.projectId, entityId: scope.invoiceId, externalId: reportId, type: 'INVOICE_PAYMENT_REJECTED',
      actor, occurredAt: reviewedAt,
    })
    return { status: 'UNPAID' }
  })
}

import { queueInvoiceEmails } from './invoice-payment-email.js'
import { ValidationError } from './errors.js'

const BANK_NOTICE_MS = 7 * 24 * 60 * 60 * 1000
const SHARED_BANK_FIELDS = ['bankName', 'accountHolderName', 'currency']

export function invoiceBankFieldsChanged(current, update) {
  return SHARED_BANK_FIELDS.some((field) => Object.hasOwn(update, field) && update[field] !== current[field])
}

export function parseBankWireChanges({ accountNumber, routingCode }) {
  if (accountNumber !== undefined && (typeof accountNumber !== 'string'
    || accountNumber.trim().length < 4 || accountNumber.length > 80)) {
    throw new ValidationError('Enter an account number between 4 and 80 characters.')
  }
  if (routingCode != null && (typeof routingCode !== 'string' || routingCode.length > 80)) {
    throw new ValidationError('Enter a routing code up to 80 characters.')
  }
  return {
    ...(accountNumber !== undefined && { accountNumber: accountNumber.trim() }),
    ...(routingCode !== undefined && { routingCode: routingCode?.trim() || null }),
  }
}

export function encryptChangedBankWireFields(current, wire, { encrypt, decrypt }) {
  const updates = {}
  if (wire.accountNumber !== undefined && decrypt(current.accountNumberEnc) !== wire.accountNumber) {
    updates.accountNumberEnc = encrypt(wire.accountNumber)
    updates.accountNumberLast4 = wire.accountNumber.slice(-4)
  }
  if (wire.routingCode !== undefined) {
    const previous = current.routingCodeEnc ? decrypt(current.routingCodeEnc) : null
    if (wire.routingCode !== previous) updates.routingCodeEnc = wire.routingCode ? encrypt(wire.routingCode) : null
  }
  return updates
}

export function invoiceBankDetailsChangedRecently(changedAt, now = Date.now()) {
  return changedAt != null && changedAt.getTime() <= now && now - changedAt.getTime() < BANK_NOTICE_MS
}

export function recordPaymentSettingsAudit(tx, { workspaceId, actorUserId = null, action, targetId }) {
  return tx.paymentSettingsAudit.create({
    data: { workspaceId, actorUserId, action, targetId },
    select: { id: true },
  })
}

export async function queuePaymentSettingsAlert(tx, workspaceId, type) {
  const owners = await tx.workspaceMember.findMany({
    where: { workspaceId, role: 'OWNER' },
    select: { user: { select: { email: true } } },
  })
  const disconnected = type === 'connection'
  await queueInvoiceEmails(tx, { workspaceId }, owners.map(({ user }) => user.email), {
    subject: disconnected ? 'A payment connection needs attention' : 'Invoice bank payment details changed',
    html: disconnected
      ? '<p>A payment provider rejected a connection’s credentials. Open Settings → Payments to review it.</p>'
      : '<p>The workspace invoice bank details changed. Clients will see a notice for seven days. Open Settings → Payments to review the change.</p>',
  })
}

export async function recordInvoiceBankChange(tx, event) {
  await tx.workspace.update({
    where: { id: event.workspaceId },
    data: { invoicePaymentDetailsChangedAt: new Date() },
    select: { id: true },
  })
  await recordPaymentSettingsAudit(tx, event)
  await queuePaymentSettingsAlert(tx, event.workspaceId, 'bank')
}

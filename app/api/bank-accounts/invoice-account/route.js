import prisma from '@/lib/prisma'
import { ValidationError } from '@/lib/errors'
import { listInvoiceBankAccounts, setInvoiceBankAccount } from '@/lib/invoice-bank-transfer'
import { deliverPaymentSettingsAlerts, paymentConnectionResponse, readConfirmedPaymentBody, withPaymentConnectionOwner } from '@/lib/payment-connection-api'

export const GET = withPaymentConnectionOwner(async (_request, _context, { workspaceId, userId }) =>
  paymentConnectionResponse(await listInvoiceBankAccounts(prisma, workspaceId, userId)))

export const PUT = withPaymentConnectionOwner(async (request, _context, { workspaceId, userId }) => {
  const { accountId } = await readConfirmedPaymentBody(request, { workspaceId, userId })
  if (accountId !== null && (typeof accountId !== 'string' || !accountId.trim() || accountId.length > 128)) {
    throw new ValidationError('Choose a saved bank account or select None.')
  }
  const accounts = await setInvoiceBankAccount(prisma, workspaceId, userId, accountId)
  deliverPaymentSettingsAlerts(workspaceId)
  return paymentConnectionResponse(accounts)
})

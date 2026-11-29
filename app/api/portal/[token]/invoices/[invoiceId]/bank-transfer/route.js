import prisma from '@/lib/prisma'
import { decrypt } from '@/lib/encryption'
import { invoiceCheckoutMode, invoicePaymentError, lockInvoice, portalInvoiceScope } from '@/lib/invoice-payments'
import { invoiceBankDetailsChangedRecently } from '@/lib/payment-settings-safety'
import {
  BANK_REVEAL_RETRY_SECONDS, bankRevealIp, consumeBankRevealLimit, isBankTransferToken, revealInvoiceBankDetails,
} from '@/lib/invoice-bank-transfer'

function respond(body, status = 200, headers = {}) {
  return Response.json(body, {
    status,
    headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers },
  })
}

function limited() {
  return respond({ error: 'Too many requests. Please try again in a few minutes.' }, 429, {
    'Retry-After': String(BANK_REVEAL_RETRY_SECONDS),
  })
}

export async function POST(request, { params }) {
  try {
    const rateLimitSecret = process.env.NEXTAUTH_SECRET
    if (!await consumeBankRevealLimit(prisma, 'ip', bankRevealIp(request, process.env.VERCEL === '1'), rateLimitSecret)) return limited()
    if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return respond({ error: 'Send the request as application/json.' }, 400)
    }
    const { token, invoiceId } = await params
    if (!isBankTransferToken(token) || !invoiceId || invoiceId.length > 128) {
      return respond({ error: 'Bank transfer is unavailable for this invoice.' }, 404)
    }
    const scope = await portalInvoiceScope(token, invoiceId)
    if (!await consumeBankRevealLimit(prisma, 'link', `${token}:${invoiceId}`, rateLimitSecret)) return limited()
    const { details, changedAt } = await revealInvoiceBankDetails(prisma, scope, { decrypt, lockInvoice, checkoutMode: invoiceCheckoutMode() })
    return respond(details, 200, { 'X-Invoice-Bank-Details-Changed': invoiceBankDetailsChangedRecently(changedAt) ? '1' : '0' })
  } catch (error) {
    const { status, message } = invoicePaymentError(error)
    return respond({ error: status === 404 ? 'Bank transfer is unavailable for this invoice.' :
      status === 500 ? 'Bank details could not be loaded. Please try again.' : message }, status)
  }
}

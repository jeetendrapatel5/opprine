import { after } from 'next/server'
import { portalRateLimit } from '@/lib/portal-rate-limit'
import { getSiteUrl } from '@/lib/seo/sitemap'
import { invoicePortalPath } from '@/lib/invoice-payment-links'
import { confirmPayPalInvoice, getPayPalReturnAttempt, invoicePaymentError, paypalReturnCookie, verifyPayPalReturn } from '@/lib/invoice-payments'

const HEADERS = { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer' }

export async function GET(request, { params }) {
  const { state } = await params
  const limited = portalRateLimit(request, state, { scope: 'paypal-invoice-return', perIp: 40, perLink: 25 })
  if (limited) return limited
  const missing = () => Response.json({ error: 'Checkout return not found. Reopen the invoice from the link you received.' }, {
    status: 404, headers: HEADERS,
  })

  try {
    if (!verifyPayPalReturn(state, request.cookies.get(paypalReturnCookie(state))?.value)) return missing()
    const attempt = await getPayPalReturnAttempt(state)
    const query = request.nextUrl.searchParams
    const cancelled = query.get('cancel') === '1'
    if (!attempt || (!cancelled && query.get('token') !== attempt.providerOrderId)) return missing()

    let result = 'cancelled'
    if (!cancelled) {
      try {
        await confirmPayPalInvoice(attempt, after)
        result = 'paid'
      } catch (error) {
        const { status } = invoicePaymentError(error)
        result = status === 502 ? 'pending' : 'error'
      }
    }
    const path = invoicePortalPath(attempt.invoice.project.client.magicToken, attempt.invoiceId, result)
    return new Response(null, { status: 303, headers: { ...HEADERS, Location: new URL(path, getSiteUrl()).href } })
  } catch {
    return Response.json({ error: 'Unable to confirm payment. Please reopen the invoice.' }, { status: 500, headers: HEADERS })
  }
}

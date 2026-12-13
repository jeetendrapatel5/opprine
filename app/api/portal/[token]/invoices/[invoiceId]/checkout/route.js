import { after, NextResponse } from 'next/server'
import { portalRateLimit } from '@/lib/portal-rate-limit'
import { getSiteUrl } from '@/lib/seo/sitemap'
import {
  confirmRazorpayInvoice, invoicePaymentError, paypalReturnCookie, portalInvoiceScope, signPayPalReturn, startInvoiceCheckout,
} from '@/lib/invoice-payments'

const NO_STORE = { 'Cache-Control': 'no-store' }

export async function POST(request, { params }) {
  const { token, invoiceId } = await params
  const limited = portalRateLimit(request, token, { scope: 'invoice-checkout', perIp: 40, perLink: 25 })
  if (limited) return limited

  try {
    if (request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase() !== 'application/json') {
      return Response.json({ error: 'Send the request as application/json.' }, { status: 400, headers: NO_STORE })
    }
    const body = await request.json().catch(() => null)
    if (!body || (body.action !== 'start' && body.action !== 'confirm')) {
      return Response.json({ error: 'Choose a valid checkout action.' }, { status: 400, headers: NO_STORE })
    }
    const scope = await portalInvoiceScope(token, invoiceId)
    if (body.action === 'confirm') {
      await confirmRazorpayInvoice(scope, body, after)
      return Response.json({ paid: true }, { headers: NO_STORE })
    }
    const checkout = await startInvoiceCheckout(scope, after)
    if (checkout.provider === 'RAZORPAY') return Response.json(checkout, { headers: NO_STORE })

    const response = NextResponse.json({ provider: checkout.provider, approvalUrl: checkout.approvalUrl }, { headers: NO_STORE })
    response.cookies.set(paypalReturnCookie(checkout.returnState), signPayPalReturn(checkout.returnState), {
      httpOnly: true, sameSite: 'lax', secure: getSiteUrl().startsWith('https:'),
      path: '/api/invoice-payments/paypal/', maxAge: 24 * 60 * 60,
    })
    return response
  } catch (error) {
    const { status, message } = invoicePaymentError(error)
    return Response.json({ error: message }, { status, headers: NO_STORE })
  }
}

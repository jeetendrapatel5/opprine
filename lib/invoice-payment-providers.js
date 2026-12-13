import { ValidationError } from './errors.js'
import { paymentCurrency } from './payment-amount.js'

const RAZORPAY = 'https://api.razorpay.com/v1'
const PAYPAL = { TEST: 'https://api-m.sandbox.paypal.com', LIVE: 'https://api-m.paypal.com' }
const PAYPAL_CHECKOUT_HOST = { TEST: 'www.sandbox.paypal.com', LIVE: 'www.paypal.com' }
const API_ID = /^[A-Za-z0-9_-]{1,128}$/
const PAYPAL_WEBHOOK_PATH = '/v1/notifications/webhooks'
const PAYPAL_INVOICE_EVENTS = ['CHECKOUT.ORDER.APPROVED', 'PAYMENT.CAPTURE.COMPLETED']
const PAYPAL_CERT_HOSTS = {
  TEST: ['api.sandbox.paypal.com', 'api-m.sandbox.paypal.com'],
  LIVE: ['api.paypal.com', 'api-m.paypal.com'],
}

export class InvoiceProviderError extends Error {
  constructor(message, { retryable = true, issue, authFailure = false } = {}) {
    super(message)
    this.retryable = retryable
    this.issue = issue
    this.authFailure = authFailure
  }
}

function basicAuth(publicKey, secret) {
  return `Basic ${Buffer.from(`${publicKey}:${secret}`).toString('base64')}`
}

async function providerJson(url, { authorization, body, method = 'GET', headers, form, rawJson } = {}) {
  let response
  try {
    response = await fetch(url, {
      method, redirect: 'error', cache: 'no-store', signal: AbortSignal.timeout(8000),
      headers: {
        Authorization: authorization,
        ...((body !== undefined || rawJson !== undefined) && {
          'Content-Type': form ? 'application/x-www-form-urlencoded' : 'application/json',
        }),
        ...headers,
      },
      body: rawJson ?? (body === undefined || form ? body : JSON.stringify(body)),
    })
  } catch {
    throw new InvoiceProviderError('The payment provider is unavailable. Please try again.')
  }
  const data = await response.json().catch(() => null)
  if (!response.ok) {
    const authFailure = response.status === 401 || ([400, 403].includes(response.status)
      && (data?.error === 'invalid_client' || data?.name === 'AUTHENTICATION_FAILURE'
        || data?.error?.reason === 'authentication_failed'))
    const retryable = response.status >= 500 || [408, 409, 429].includes(response.status)
    const issue = data?.details?.[0]?.issue
    throw new InvoiceProviderError(authFailure ? 'Online checkout is temporarily unavailable. Reopen the invoice for payment options.' : retryable
      ? 'The payment provider is unavailable. Please try again.'
      : 'The provider could not accept this invoice amount or currency, or the account needs attention. Contact the sender.', { retryable, issue, authFailure })
  }
  if (!data) throw new InvoiceProviderError('The payment provider returned an incomplete response. Please try again.')
  return data
}

async function paypalAuthorization(connection, secret) {
  const token = await providerJson(`${PAYPAL[connection.mode]}/v1/oauth2/token`, {
    authorization: basicAuth(connection.publicKey, secret),
    body: 'grant_type=client_credentials', form: true, method: 'POST',
  })
  if (typeof token.access_token !== 'string' || !token.access_token) {
    throw new InvoiceProviderError('PayPal could not authorize this payment. Please try again.')
  }
  return `Bearer ${token.access_token}`
}

export function safePayPalApproval(order, mode) {
  for (const link of Array.isArray(order.links) ? order.links : []) {
    if (link?.rel !== 'payer-action' && link?.rel !== 'approve') continue
    try {
      const url = new URL(link.href)
      if (url.protocol === 'https:' && url.host === PAYPAL_CHECKOUT_HOST[mode] && url.pathname === '/checkoutnow'
        && !url.username && !url.password && url.searchParams.get('token') === order.id) return url.href
    } catch {
      continue
    }
  }
  throw new InvoiceProviderError('PayPal did not return a valid approval link. Please try again.')
}

export async function createProviderOrder(attempt, invoice, secret, callbackUrl) {
  const { connection, currency, amountMinor, id } = attempt
  let order
  let approvalUrl = null
  if (connection.provider === 'RAZORPAY') {
    order = await providerJson(`${RAZORPAY}/orders`, {
      authorization: basicAuth(connection.publicKey, secret), method: 'POST',
      body: { amount: Number(amountMinor), currency, receipt: `${id}-${attempt.provisioningUntil.getTime().toString(36)}`, partial_payment: false },
    })
  } else {
    order = await providerJson(`${PAYPAL[connection.mode]}/v2/checkout/orders`, {
      authorization: await paypalAuthorization(connection, secret), method: 'POST',
      headers: { 'PayPal-Request-Id': attempt.returnState.slice(0, 36) },
      body: {
        intent: 'CAPTURE',
        purchase_units: [{ reference_id: id, amount: { currency_code: currency, value: paymentCurrency(invoice.amount, currency, 'PAYPAL').decimal } }],
        payment_source: { paypal: { experience_context: {
          user_action: 'PAY_NOW', return_url: callbackUrl, cancel_url: `${callbackUrl}?cancel=1`,
        } } },
      },
    })
    approvalUrl = safePayPalApproval(order, connection.mode)
  }
  if (typeof order.id !== 'string' || !API_ID.test(order.id)) {
    throw new InvoiceProviderError('The provider did not return a valid order.')
  }
  return { providerOrderId: order.id, approvalUrl }
}

export function readRazorpayCapture(payment, attempt, paymentId) {
  if (payment.id !== paymentId || payment.order_id !== attempt.providerOrderId
    || payment.currency !== attempt.currency || !Number.isSafeInteger(payment.amount)
    || BigInt(payment.amount) !== attempt.amountMinor) {
    throw new ValidationError('This payment does not match the invoice.')
  }
  if (payment.status !== 'captured' || payment.captured !== true) {
    throw new InvoiceProviderError('The provider has not confirmed the payment yet.')
  }
  return paymentId
}

export async function fetchRazorpayCapture(attempt, paymentId, secret) {
  if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]{1,100}$/.test(paymentId)) {
    throw new ValidationError('Invalid Razorpay payment ID.')
  }
  const payment = await providerJson(`${RAZORPAY}/payments/${paymentId}`, {
    authorization: basicAuth(attempt.connection.publicKey, secret),
  })
  return readRazorpayCapture(payment, attempt, paymentId)
}

export function readPayPalCapture(order, attempt) {
  const units = order.purchase_units
  const unit = units?.[0]
  const captures = unit?.payments?.captures
  const capture = captures?.[0]
  if (order.id !== attempt.providerOrderId || units?.length !== 1 || unit.reference_id !== attempt.id) {
    throw new ValidationError('This PayPal order does not match the invoice.')
  }
  if (captures?.length !== 1) {
    throw new InvoiceProviderError('PayPal has not confirmed the payment yet.')
  }
  return readPayPalCaptureResource(capture, attempt)
}

export function readPayPalCaptureResource(capture, attempt) {
  if (capture?.status !== 'COMPLETED' || typeof capture.id !== 'string' || !API_ID.test(capture.id)) {
    throw new InvoiceProviderError('PayPal has not confirmed the payment yet.', {
      issue: capture?.status === 'PENDING' ? 'CAPTURE_PENDING' : undefined,
    })
  }
  if (capture.amount?.currency_code !== attempt.currency
    || paymentCurrency(capture.amount?.value, attempt.currency, 'PAYPAL').minor !== attempt.amountMinor) {
    throw new ValidationError('This payment does not match the invoice.')
  }
  return capture.id
}

export function paypalWebhookProof(headers, webhookId, mode) {
  const proof = {
    auth_algo: headers.get('paypal-auth-algo'),
    cert_url: headers.get('paypal-cert-url'),
    transmission_id: headers.get('paypal-transmission-id'),
    transmission_sig: headers.get('paypal-transmission-sig'),
    transmission_time: headers.get('paypal-transmission-time'),
  }
  if (Object.values(proof).some((value) => !value || value.length > 2048)) return null
  try {
    const cert = new URL(proof.cert_url)
    if (cert.protocol !== 'https:' || !PAYPAL_CERT_HOSTS[mode]?.includes(cert.host)
      || cert.username || cert.password || cert.search || cert.hash
      || !/^\/v1\/notifications\/certs\/[A-Za-z0-9_-]+$/.test(cert.pathname)) return null
  } catch {
    return null
  }
  return { ...proof, webhook_id: webhookId }
}

export async function verifyPayPalInvoiceWebhook(connection, secret, headers, rawEvent) {
  const proof = paypalWebhookProof(headers, connection.webhookId, connection.mode)
  if (!proof) return false
  // PayPal validates a checksum of its original event body.
  const rawJson = `${JSON.stringify(proof).slice(0, -1)},"webhook_event":${rawEvent}}`
  const verified = await providerJson(`${PAYPAL[connection.mode]}/v1/notifications/verify-webhook-signature`, {
    authorization: await paypalAuthorization(connection, secret), method: 'POST', rawJson,
  })
  return verified.verification_status === 'SUCCESS'
}

function findPayPalWebhook(response, url) {
  if (!Array.isArray(response.webhooks)) throw new InvoiceProviderError('PayPal did not return the webhook list.')
  const webhook = response.webhooks.find((item) => item.url === url)
  if (!webhook) return null
  const names = new Set(webhook.event_types?.map((event) => event.name))
  if (!names.has('*') && !PAYPAL_INVOICE_EVENTS.every((event) => names.has(event))) {
    throw new ValidationError('A PayPal webhook already uses this URL. In PayPal, subscribe it to order approvals and completed captures, then retry.')
  }
  if (typeof webhook.id !== 'string' || !API_ID.test(webhook.id)) {
    throw new InvoiceProviderError('PayPal did not return a valid webhook ID.')
  }
  return webhook.id
}

export async function registerPayPalInvoiceWebhook(connection, secret, url) {
  const endpoint = `${PAYPAL[connection.mode]}${PAYPAL_WEBHOOK_PATH}`
  const authorization = await paypalAuthorization(connection, secret)
  const existing = findPayPalWebhook(await providerJson(endpoint, { authorization }), url)
  if (existing) return existing

  const event_types = PAYPAL_INVOICE_EVENTS.map((name) => ({ name }))
  let webhook
  try {
    webhook = await providerJson(endpoint, { authorization, method: 'POST', body: { url, event_types } })
  } catch (error) {
    if (error instanceof InvoiceProviderError && error.authFailure) throw error
    // A concurrent setup or lost response may have already registered this URL.
    const registered = findPayPalWebhook(await providerJson(endpoint, { authorization }), url)
    if (registered) return registered
    throw error
  }
  if (typeof webhook.id !== 'string' || !API_ID.test(webhook.id)) {
    throw new InvoiceProviderError('PayPal did not return a valid webhook ID.')
  }
  return webhook.id
}

export async function capturePayPalOrder(attempt, secret) {
  const { connection, providerOrderId } = attempt
  if (!API_ID.test(providerOrderId ?? '')) throw new ValidationError('Invalid PayPal order ID.')
  const url = `${PAYPAL[connection.mode]}/v2/checkout/orders/${providerOrderId}`
  const authorization = await paypalAuthorization(connection, secret)
  let order = await providerJson(url, { authorization })
  if (order.status === 'APPROVED') {
    const unit = order.purchase_units?.[0]
    if (order.id !== providerOrderId || order.purchase_units?.length !== 1 || unit.reference_id !== attempt.id
      || unit.amount?.currency_code !== attempt.currency
      || paymentCurrency(unit.amount?.value, attempt.currency, 'PAYPAL').minor !== attempt.amountMinor) {
      throw new ValidationError('This PayPal order does not match the invoice.')
    }
    try {
      order = await providerJson(`${url}/capture`, {
        authorization, method: 'POST', body: {},
        headers: { 'PayPal-Request-Id': `capture-${attempt.id}`, Prefer: 'return=representation' },
      })
    } catch (error) {
      if (error.issue !== 'ORDER_ALREADY_CAPTURED') throw error
      order = await providerJson(url, { authorization })
    }
  }
  return readPayPalCapture(order, attempt)
}

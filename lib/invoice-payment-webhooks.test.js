import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  InvoiceProviderError, paypalWebhookProof, registerPayPalInvoiceWebhook, verifyPayPalInvoiceWebhook,
} from './invoice-payment-providers.js'

process.env.BANK_ENCRYPTION_KEY ??= '00'.repeat(32)
const { encrypt } = await import('./encryption.js')
const { applyVerifiedInvoiceWebhook, invoiceWebhookTarget, readInvoiceWebhookBody, verifyInvoiceWebhook } =
  await import('./invoice-payment-webhooks.js')

const RAZORPAY_CAPTURE = {
  event: 'payment.captured',
  payload: { payment: { entity: { id: 'pay_ABC', order_id: 'order_ABC' } } },
}
const PAYPAL_APPROVAL = { event_type: 'CHECKOUT.ORDER.APPROVED', resource: { id: 'ORDER' } }
const PAYPAL_CAPTURE = {
  event_type: 'PAYMENT.CAPTURE.COMPLETED',
  resource: {
    id: 'CAPTURE', status: 'COMPLETED', amount: { currency_code: 'USD', value: '12.50' },
    supplementary_data: { related_ids: { order_id: 'ORDER' } },
  },
}
const payPal = {
  id: 'connection', workspaceId: 'workspace', provider: 'PAYPAL', mode: 'TEST',
  publicKey: 'synthetic-public-id', secretEnc: encrypt('synthetic-api-secret'), webhookId: 'WEBHOOK',
}
const razorpay = {
  ...payPal, provider: 'RAZORPAY', webhookSecretEnc: encrypt('synthetic-webhook-secret'),
}

function paypalHeaders(certUrl = 'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-ABC') {
  return new Headers({
    'paypal-auth-algo': 'SHA256withRSA',
    'paypal-cert-url': certUrl,
    'paypal-transmission-id': 'delivery-id',
    'paypal-transmission-sig': 'signature',
    'paypal-transmission-time': '2026-11-29T12:00:00Z',
  })
}

test('reads the raw webhook bytes and caps the body even without a Content-Length header', async () => {
  const raw = '{ "event" : "payment.captured" }\n'
  const request = (body) => new Request('https://example.invalid/webhook', { method: 'POST', body })
  assert.deepEqual(await readInvoiceWebhookBody(request(raw)), Buffer.from(raw))
  await assert.rejects(readInvoiceWebhookBody(request('x'.repeat(256 * 1024 + 1))), { status: 413 })
})

test('Razorpay checks the signature over the exact bytes using the separate webhook secret', async () => {
  const raw = Buffer.from(JSON.stringify(RAZORPAY_CAPTURE, null, 2) + '\n')
  const sign = (secret) => createHmac('sha256', secret).update(raw).digest('hex')
  const header = (secret) => new Headers({ 'x-razorpay-signature': sign(secret) })
  assert.deepEqual(await verifyInvoiceWebhook(razorpay, raw, header('synthetic-webhook-secret')), RAZORPAY_CAPTURE)
  await assert.rejects(verifyInvoiceWebhook(razorpay, raw, header('synthetic-api-secret')), { status: 400 })
  await assert.rejects(verifyInvoiceWebhook(razorpay, raw.subarray(0, -1), header('synthetic-webhook-secret')), { status: 400 })
})

test('rejects PayPal proof with missing headers or unrelated certificate URLs', () => {
  assert.equal(paypalWebhookProof(new Headers(), 'WEBHOOK', 'TEST'), null)
  assert.equal(paypalWebhookProof(paypalHeaders(), 'WEBHOOK', 'TEST').webhook_id, 'WEBHOOK')
  for (const url of [
    'https://api.sandbox.paypal.com.attacker.invalid/v1/notifications/certs/CERT-ABC',
    'https://api.paypal.com/v1/notifications/certs/CERT-ABC',
    'http://api.sandbox.paypal.com/v1/notifications/certs/CERT-ABC',
    'https://api.sandbox.paypal.com/v1/notifications/certs/CERT-ABC?redirect=1',
  ]) assert.equal(paypalWebhookProof(paypalHeaders(url), 'WEBHOOK', 'TEST'), null)
})

test('PayPal verifies through the fixed API using the stored webhook ID and original body', async (t) => {
  const raw = JSON.stringify(PAYPAL_CAPTURE, null, 2) + '\n'
  const mock = t.mock.method(globalThis, 'fetch', async (url, options) => {
    assert.equal(options.redirect, 'error')
    if (url === 'https://api-m.sandbox.paypal.com/v1/oauth2/token') {
      assert.equal(options.body, 'grant_type=client_credentials')
      return Response.json({ access_token: 'synthetic-token' })
    }
    assert.equal(url, 'https://api-m.sandbox.paypal.com/v1/notifications/verify-webhook-signature')
    assert.equal(options.headers.Authorization, 'Bearer synthetic-token')
    assert.equal(JSON.parse(options.body).webhook_id, 'WEBHOOK')
    assert.ok(options.body.endsWith(`"webhook_event":${raw}}`))
    return Response.json({ verification_status: 'SUCCESS' })
  })
  assert.deepEqual(await verifyInvoiceWebhook(payPal, Buffer.from(raw), paypalHeaders()), PAYPAL_CAPTURE)
  assert.equal(mock.mock.callCount(), 2)
  assert.equal(await verifyPayPalInvoiceWebhook(payPal, 'synthetic-api-secret', new Headers(), raw), false)
  assert.equal(mock.mock.callCount(), 2)
  await assert.rejects(verifyInvoiceWebhook(payPal, Buffer.from(raw), paypalHeaders(), async () => false), { status: 400 })
})

test('registers the two PayPal events and reuses a registration whose response was lost', async (t) => {
  const listener = 'https://opprine.example.invalid/api/webhooks/payments/connection'
  const registrations = []
  t.mock.method(globalThis, 'fetch', async (url, options) => {
    if (url === 'https://api-m.sandbox.paypal.com/v1/oauth2/token') return Response.json({ access_token: 'synthetic-token' })
    assert.equal(url, 'https://api-m.sandbox.paypal.com/v1/notifications/webhooks')
    if (options.method === 'GET') return Response.json({ webhooks: registrations })
    assert.equal(options.method, 'POST')
    const { url: callback, event_types } = JSON.parse(options.body)
    assert.equal(callback, listener)
    assert.deepEqual(event_types, [{ name: 'CHECKOUT.ORDER.APPROVED' }, { name: 'PAYMENT.CAPTURE.COMPLETED' }])
    registrations.push({ url: callback, id: 'WEBHOOK', event_types })
    return new Response(null, { status: 409 })
  })
  assert.equal(await registerPayPalInvoiceWebhook(payPal, 'synthetic-api-secret', listener), 'WEBHOOK')
  assert.equal(await registerPayPalInvoiceWebhook(payPal, 'synthetic-api-secret', listener), 'WEBHOOK')
  assert.equal(registrations.length, 1)
})

test('extracts only recognized event types and valid order/payment IDs', () => {
  assert.deepEqual(invoiceWebhookTarget('RAZORPAY', RAZORPAY_CAPTURE), { orderId: 'order_ABC', paymentId: 'pay_ABC' })
  assert.deepEqual(invoiceWebhookTarget('PAYPAL', PAYPAL_APPROVAL), { orderId: 'ORDER', paymentId: undefined })
  assert.deepEqual(invoiceWebhookTarget('PAYPAL', PAYPAL_CAPTURE), { orderId: 'ORDER', paymentId: 'CAPTURE' })
  assert.equal(invoiceWebhookTarget('RAZORPAY', { ...RAZORPAY_CAPTURE, event: 'payment.authorized' }), null)
  assert.equal(invoiceWebhookTarget('PAYPAL', { ...PAYPAL_APPROVAL, resource: { id: 'https://example.invalid/' } }), null)
})

test('matches verified events to the stored workspace, connection, mode and order', async () => {
  const calls = []
  const db = { invoicePaymentAttempt: { findFirst: async ({ where }) => {
    calls.push(where)
    return { invoice: { projectId: 'project', payment: null }, currency: 'USD', amountMinor: 1250n }
  } } }
  const record = async (_attempt, paymentId) => { calls.push(paymentId) }
  await applyVerifiedInvoiceWebhook(db, payPal, PAYPAL_APPROVAL, record, {
    capturePayPal: async (attempt, secret) => {
      assert.equal(attempt.connection.id, 'connection')
      assert.equal(secret, 'synthetic-api-secret')
      return 'APPROVAL-CAPTURE'
    },
  })
  await applyVerifiedInvoiceWebhook(db, payPal, PAYPAL_CAPTURE, record)
  const expectedScope = {
    workspaceId: 'workspace', connectionId: 'connection', providerOrderId: 'ORDER',
    invoice: { paymentMode: 'TEST', project: { workspaceId: 'workspace' } },
  }
  assert.deepEqual(calls, [expectedScope, 'APPROVAL-CAPTURE', expectedScope, 'CAPTURE'])
  const wrongAmount = { ...PAYPAL_CAPTURE, resource: { ...PAYPAL_CAPTURE.resource, amount: { currency_code: 'USD', value: '20.00' } } }
  await assert.rejects(applyVerifiedInvoiceWebhook(db, payPal, wrongAmount, record), { name: 'ValidationError' })
})

test('skips already paid and unrelated orders and waits for pending PayPal captures', async () => {
  const db = { invoicePaymentAttempt: { findFirst: async () => null } }
  const neverCalled = () => assert.fail('Unexpected capture or payment record')
  await applyVerifiedInvoiceWebhook(db, payPal, PAYPAL_APPROVAL, neverCalled, { capturePayPal: neverCalled })
  db.invoicePaymentAttempt.findFirst = async () => ({ invoice: { payment: { providerPaymentId: 'captured' } } })
  await applyVerifiedInvoiceWebhook(db, payPal, PAYPAL_APPROVAL, neverCalled, { capturePayPal: neverCalled })
  db.invoicePaymentAttempt.findFirst = async () => ({ invoice: { payment: null } })
  await applyVerifiedInvoiceWebhook(db, payPal, PAYPAL_APPROVAL, neverCalled, {
    capturePayPal: async () => { throw new InvoiceProviderError('pending', { issue: 'CAPTURE_PENDING' }) },
  })
})

test('looks up a Razorpay capture using the invoice order and the account API secret', async () => {
  const db = { invoicePaymentAttempt: { findFirst: async ({ where }) => {
    assert.equal(where.workspaceId, 'workspace')
    assert.equal(where.connectionId, 'connection')
    assert.equal(where.providerOrderId, 'order_ABC')
    return { providerOrderId: 'order_ABC', invoice: { payment: null } }
  } } }
  let recorded
  await applyVerifiedInvoiceWebhook(db, razorpay, RAZORPAY_CAPTURE, async (_attempt, paymentId) => {
    recorded = paymentId
  }, {
    lookupRazorpay: async (attempt, paymentId, secret) => {
      assert.equal(attempt.providerOrderId, 'order_ABC')
      assert.equal(paymentId, 'pay_ABC')
      assert.equal(secret, 'synthetic-api-secret')
      return paymentId
    },
  })
  assert.equal(recorded, 'pay_ABC')
})

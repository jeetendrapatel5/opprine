import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { paymentCurrency } from './payment-amount.js'
import { verifyPaymentHmac, verifyRazorpayCheckout } from './payment-signatures.js'
import { readPayPalCapture, readRazorpayCapture, safePayPalApproval } from './invoice-payment-providers.js'
import { invoicePortalPath } from './invoice-payment-links.js'

test('converts exact major amounts into provider currency units', () => {
  assert.deepEqual(paymentCurrency(199.29, 'INR', 'RAZORPAY'), { minor: 19929n, decimal: '199.29' })
  assert.deepEqual(paymentCurrency('0.10', 'USD', 'PAYPAL'), { minor: 10n, decimal: '0.10' })
  assert.deepEqual(paymentCurrency(250, 'JPY', 'RAZORPAY'), { minor: 250n, decimal: '250' })
  assert.deepEqual(paymentCurrency('250', 'HUF', 'PAYPAL'), { minor: 250n, decimal: '250' })
  assert.deepEqual(paymentCurrency('1.20', 'KWD', 'RAZORPAY'), { minor: 1200n, decimal: '1.200' })
  for (const [amount, currency, provider] of [
    ['1.001', 'USD', 'RAZORPAY'], [12.5, 'JPY', 'RAZORPAY'], [12.5, 'TWD', 'PAYPAL'],
    ['1.201', 'KWD', 'RAZORPAY'], [Infinity, 'USD', 'PAYPAL'], [0, 'USD', 'PAYPAL'],
    [Number.MAX_SAFE_INTEGER, 'USD', 'PAYPAL'], [1, 'US', 'RAZORPAY'],
  ]) {
    assert.throws(() => paymentCurrency(amount, currency, provider), { name: 'ValidationError' })
  }
})

test('Razorpay verifies the signature for the exact stored order and payment', () => {
  const key = 'synthetic-key'
  const signature = createHmac('sha256', key).update('order_123|pay_123').digest('hex')
  assert.equal(verifyRazorpayCheckout('order_123', 'pay_123', signature, key), true)
  assert.equal(verifyRazorpayCheckout('order_999', 'pay_123', signature, key), false)
  assert.equal(verifyRazorpayCheckout('order_123', 'pay_999', signature, key), false)
  assert.equal(verifyRazorpayCheckout('order_123', 'pay_123', signature, 'different-key'), false)
  for (const malformed of [null, '', signature.slice(1), 'z'.repeat(64)]) {
    assert.equal(verifyPaymentHmac('anything', malformed, key), false)
  }
})

test('Razorpay requires a captured payment for the expected currency, amount and order', () => {
  const attempt = { providerOrderId: 'order_123', currency: 'INR', amountMinor: 2500n }
  const payment = { id: 'pay_123', order_id: 'order_123', currency: 'INR', amount: 2500, status: 'captured', captured: true }
  assert.equal(readRazorpayCapture(payment, attempt, 'pay_123'), 'pay_123')
  for (const mismatch of [{ order_id: 'order_999' }, { amount: 1500 }, { currency: 'USD' }, { status: 'authorized' }, { captured: false }]) {
    assert.throws(() => readRazorpayCapture({ ...payment, ...mismatch }, attempt, 'pay_123'))
  }
})

test('PayPal requires a completed capture bound to the correct order, amount and currency', () => {
  const attempt = { id: 'attempt', providerOrderId: 'ORDER', currency: 'USD', amountMinor: 1299n }
  const capture = { id: 'CAPTURE', status: 'COMPLETED', amount: { value: '12.99', currency_code: 'USD' } }
  const order = (change = {}, reference = 'attempt') => ({
    id: 'ORDER', purchase_units: [{ reference_id: reference, payments: { captures: [{ ...capture, ...change }] } }],
  })
  assert.equal(readPayPalCapture(order(), attempt), 'CAPTURE')
  assert.throws(() => readPayPalCapture(order({ status: 'PENDING' }), attempt))
  assert.throws(() => readPayPalCapture(order({ amount: { value: '12.98', currency_code: 'USD' } }), attempt))
  assert.throws(() => readPayPalCapture(order({ amount: { value: '12.99', currency_code: 'CAD' } }), attempt))
  assert.throws(() => readPayPalCapture(order({}, 'other-invoice'), attempt))
})

test('approval links are restricted to PayPal checkout for the current mode and order', () => {
  const valid = 'https://www.sandbox.paypal.com/checkoutnow?token=ORDER'
  const order = (href) => ({ id: 'ORDER', links: [{ rel: 'payer-action', href }] })
  assert.equal(safePayPalApproval(order(valid), 'TEST'), valid)
  for (const unsafe of [
    'https://www.sandbox.paypal.com.attacker.invalid/checkoutnow?token=ORDER',
    'https://www.paypal.com/checkoutnow?token=ORDER',
    'http://www.sandbox.paypal.com/checkoutnow?token=ORDER',
    'https://www.sandbox.paypal.com/checkoutnow?token=OTHER',
    'https://www.sandbox.paypal.com/other?token=ORDER',
  ]) {
    assert.throws(() => safePayPalApproval(order(unsafe), 'TEST'))
  }
  assert.equal(invoicePortalPath('magic/token', 'invoice&other', 'paid'), '/portal/magic%2Ftoken?invoice=invoice%26other&payment=paid#invoices')
})

test('writes a payment and marks its invoice paid only once', async () => {
  process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:1/test'
  process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
  process.env.BANK_ENCRYPTION_KEY ??= '00'.repeat(32)
  const { recordInvoicePayment } = await import('./invoice-payments.js')
  const attempt = {
    workspaceId: 'workspace', invoiceId: 'invoice', invoice: { projectId: 'project' },
    providerOrderId: 'order', currency: 'USD', amountMinor: 1299n,
    connection: { workspaceId: 'workspace', provider: 'PAYPAL', mode: 'LIVE' },
  }
  const invoice = {
    status: 'UNPAID', amount: 12.99, currency: 'USD', paymentMode: 'LIVE', payment: null,
    number: 'INV-001', project: { user: { email: 'owner@example.invalid' }, client: { email: 'client@example.invalid' } },
  }
  const calls = []
  const jobs = []
  const db = { invoicePaymentEmail: {
    findMany: async () => jobs,
    updateMany: async () => ({ count: 1 }),
  }, $transaction: (work) => work({
    $queryRaw: async (_query, invoiceId, projectId, workspaceId) => {
      assert.deepEqual([invoiceId, projectId, workspaceId], ['invoice', 'project', 'workspace'])
      return [{ id: invoiceId }]
    },
    invoice: {
      findUnique: async ({ where }) => {
        assert.deepEqual(where, { id: 'invoice', projectId: 'project', project: { workspaceId: 'workspace' } })
        return invoice
      },
      update: async ({ data }) => { calls.push(data.status); return Object.assign(invoice, data) },
    },
    invoicePayment: { create: async ({ data }) => { calls.push(data.providerPaymentId); invoice.payment = data } },
    projectActivity: { createMany: async ({ data }) => {
      calls.push(data[0].type)
      return { count: 1 }
    } },
    invoicePaymentEmail: { createMany: async ({ data }) => {
      jobs.push(...data.map((job, index) => ({ ...job, id: `mail-${index}`, attempts: 0 })))
    } },
  }) }
  const notify = async ({ to, html, idempotencyKey }) => {
    assert.match(html, /12\.99/)
    assert.match(idempotencyKey, /^invoice-email\/mail-/)
    calls.push(to)
    return { success: true }
  }
  await assert.rejects(recordInvoicePayment({
    ...attempt, connection: { ...attempt.connection, mode: 'TEST' },
  }, 'test-payment', db, notify), { name: 'ConflictError' })
  await assert.rejects(recordInvoicePayment({ ...attempt, amountMinor: 20n }, 'wrong-total', db, notify), {
    name: 'ConflictError',
  })
  await recordInvoicePayment(attempt, 'capture', db, notify)
  await recordInvoicePayment(attempt, 'capture', db, notify)
  await assert.rejects(recordInvoicePayment(attempt, 'different-capture', db, notify), { name: 'ConflictError' })
  assert.deepEqual(calls.slice(0, 3), ['capture', 'PAID', 'INVOICE_PAID'])
  assert.deepEqual(calls.slice(3).sort(), ['client@example.invalid', 'owner@example.invalid'])
})

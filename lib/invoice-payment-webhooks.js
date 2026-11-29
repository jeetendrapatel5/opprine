import { decrypt } from './encryption.js'
import { ValidationError } from './errors.js'
import {
  capturePayPalOrder, fetchRazorpayCapture, readPayPalCaptureResource, verifyPayPalInvoiceWebhook,
} from './invoice-payment-providers.js'
import { verifyPaymentHmac } from './payment-signatures.js'

const MAX_BODY_BYTES = 256 * 1024
const ORDER_ID_PATTERN = /^[A-Za-z0-9_-]{1,128}$/

export class InvoiceWebhookError extends Error {
  constructor(message, status = 400) {
    super(message)
    this.status = status
  }
}

export async function readInvoiceWebhookBody(request) {
  const length = Number(request.headers.get('content-length'))
  if (length > MAX_BODY_BYTES) throw new InvoiceWebhookError('Webhook body is too large.', 413)
  if (!request.body) throw new InvoiceWebhookError('Missing webhook body.')
  const reader = request.body.getReader()
  const chunks = []
  let bytes = 0
  try {
    for (;;) {
      const { value, done } = await reader.read()
      if (done) break
      bytes += value.byteLength
      if (bytes > MAX_BODY_BYTES) {
        await reader.cancel().catch(() => {})
        throw new InvoiceWebhookError('Webhook body is too large.', 413)
      }
      chunks.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  return Buffer.concat(chunks, bytes)
}

export async function verifyInvoiceWebhook(connection, rawBody, headers, verifyPayPal = verifyPayPalInvoiceWebhook) {
  if (connection.provider === 'RAZORPAY') {
    const secret = decrypt(connection.webhookSecretEnc)
    if (!verifyPaymentHmac(rawBody, headers.get('x-razorpay-signature'), secret)) {
      throw new InvoiceWebhookError('Invalid webhook signature.')
    }
  }
  const rawEvent = rawBody.toString('utf8')
  let event
  try {
    event = JSON.parse(rawEvent)
  } catch {
    throw new InvoiceWebhookError('Invalid webhook body.')
  }
  if (!event || typeof event !== 'object' || Array.isArray(event)) throw new InvoiceWebhookError('Invalid webhook body.')
  if (connection.provider === 'PAYPAL' && !await verifyPayPal(connection, decrypt(connection.secretEnc), headers, rawEvent)) {
    throw new InvoiceWebhookError('Invalid webhook signature.')
  }
  return event
}

export function invoiceWebhookTarget(provider, event) {
  let orderId
  let paymentId
  if (provider === 'RAZORPAY' && event.event === 'payment.captured') {
    orderId = event.payload?.payment?.entity?.order_id
    paymentId = event.payload?.payment?.entity?.id
    if (typeof paymentId !== 'string' || !/^pay_[A-Za-z0-9]{1,100}$/.test(paymentId)) return null
  } else if (provider === 'PAYPAL' && event.event_type === 'CHECKOUT.ORDER.APPROVED') {
    orderId = event.resource?.id
  } else if (provider === 'PAYPAL' && event.event_type === 'PAYMENT.CAPTURE.COMPLETED') {
    orderId = event.resource?.supplementary_data?.related_ids?.order_id
    paymentId = event.resource?.id
    if (typeof paymentId !== 'string' || !ORDER_ID_PATTERN.test(paymentId)) return null
  }
  if (typeof orderId !== 'string' || !ORDER_ID_PATTERN.test(orderId)) return null
  return { orderId, paymentId }
}

export async function applyVerifiedInvoiceWebhook(db, connection, event, recordPayment, {
  lookupRazorpay = fetchRazorpayCapture, capturePayPal = capturePayPalOrder,
} = {}) {
  const target = invoiceWebhookTarget(connection.provider, event)
  if (!target) return
  const { id: connectionId, workspaceId } = connection
  const attempt = await db.invoicePaymentAttempt.findFirst({
    where: {
      workspaceId, connectionId, providerOrderId: target.orderId,
      invoice: { paymentMode: connection.mode, project: { workspaceId } },
    },
    include: {
      invoice: { select: { projectId: true, payment: { select: { providerPaymentId: true } } } },
    },
  })
  if (!attempt || attempt.invoice.payment) return
  const boundAttempt = { ...attempt, connection }
  let paymentId
  if (connection.provider === 'RAZORPAY') {
    paymentId = await lookupRazorpay(boundAttempt, target.paymentId, decrypt(connection.secretEnc))
  } else if (target.paymentId) {
    paymentId = readPayPalCaptureResource(event.resource, boundAttempt)
  } else {
    try {
      paymentId = await capturePayPal(boundAttempt, decrypt(connection.secretEnc))
    } catch (error) {
      if (error.issue === 'CAPTURE_PENDING') return
      throw error
    }
  }
  if (typeof paymentId !== 'string') throw new ValidationError('Webhook payment did not match this invoice.')
  await recordPayment(boundAttempt, paymentId)
}

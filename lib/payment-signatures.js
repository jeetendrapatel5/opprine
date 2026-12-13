import { createHmac, timingSafeEqual } from 'node:crypto'

export function verifyPaymentHmac(payload, signature, secret) {
  if (typeof signature !== 'string' || !/^[0-9a-f]{64}$/i.test(signature)) return false
  const digest = createHmac('sha256', secret).update(payload).digest()
  return timingSafeEqual(digest, Buffer.from(signature, 'hex'))
}

export function verifyRazorpayCheckout(orderId, paymentId, signature, secret) {
  return verifyPaymentHmac(`${orderId}|${paymentId}`, signature, secret)
}

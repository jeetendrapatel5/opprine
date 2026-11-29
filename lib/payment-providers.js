import { ValidationError } from './errors.js'

const RAZORPAY_ORDERS_URL = 'https://api.razorpay.com/v1/orders?count=1'
const PAYPAL_TOKEN_URLS = {
  TEST: 'https://api-m.sandbox.paypal.com/v1/oauth2/token',
  LIVE: 'https://api-m.paypal.com/v1/oauth2/token',
}
const RAZORPAY_KEY_PATTERN = /^rzp_(test|live)_[A-Za-z0-9]+$/

export class PaymentProviderUnavailableError extends Error {
  constructor(providerName) {
    super(`Could not reach or verify with ${providerName} right now. Try again shortly.`)
  }
}

export function parseConnectionLabel(value) {
  const label = typeof value === 'string' ? value.trim() : ''
  if (!label || label.length > 80) {
    throw new ValidationError('Enter a connection label up to 80 characters.')
  }
  return label
}

export function parseConnectionCredentials(body) {
  const { provider, mode, label, publicKey, secret } = body
  if (provider !== 'RAZORPAY' && provider !== 'PAYPAL') {
    throw new ValidationError('Choose Razorpay or PayPal.')
  }
  const key = typeof publicKey === 'string' ? publicKey.trim() : ''
  if (!key || key.length > 255 || !/^[!-~]+$/.test(key) || key.includes(':')) {
    throw new ValidationError('Enter a valid Razorpay key ID or PayPal client ID.')
  }
  const credential = typeof secret === 'string' ? secret.trim() : ''
  if (!credential || credential.length > 1024 || !/^[!-~]+$/.test(credential)) {
    throw new ValidationError('Enter a valid API secret.')
  }

  let connectionMode = mode
  if (provider === 'RAZORPAY') {
    const match = RAZORPAY_KEY_PATTERN.exec(key)
    if (!match) throw new ValidationError('Razorpay key IDs must start with rzp_test_ or rzp_live_.')
    connectionMode = match[1] === 'test' ? 'TEST' : 'LIVE'
    if (mode !== undefined && mode !== connectionMode) {
      throw new ValidationError('The Razorpay key ID does not match the selected mode.')
    }
  }
  if (connectionMode !== 'TEST' && connectionMode !== 'LIVE') {
    throw new ValidationError('Choose Test or Live mode.')
  }

  return { provider, mode: connectionMode, label: parseConnectionLabel(label), publicKey: key, secret: credential }
}

export async function verifyConnectionCredentials({ provider, mode, publicKey, secret }, fetchProvider = fetch) {
  const isRazorpay = provider === 'RAZORPAY'
  const providerName = isRazorpay ? 'Razorpay' : 'PayPal'
  const authorization = `Basic ${Buffer.from(`${publicKey}:${secret}`, 'utf8').toString('base64')}`
  try {
    const options = {
      headers: { Authorization: authorization },
      redirect: 'error',
      cache: 'no-store',
      signal: AbortSignal.timeout(8000),
    }
    const response = isRazorpay
      ? await fetchProvider(RAZORPAY_ORDERS_URL, { ...options, method: 'GET' })
      : await fetchProvider(PAYPAL_TOKEN_URLS[mode], {
          ...options,
          method: 'POST',
          headers: { ...options.headers, 'Content-Type': 'application/x-www-form-urlencoded' },
          body: 'grant_type=client_credentials',
        })
    if (!response.ok || isRazorpay) await response.body?.cancel().catch(() => {})
    if ([400, 401, 403].includes(response.status)) {
      throw new ValidationError(`${providerName} rejected these credentials. Check the keys and mode.`)
    }
    if (!response.ok) throw new PaymentProviderUnavailableError(providerName)
    if (!isRazorpay) {
      const token = await response.json()
      if (typeof token?.access_token !== 'string' || !token.access_token) {
        throw new PaymentProviderUnavailableError(providerName)
      }
    }
  } catch (error) {
    if (error instanceof ValidationError || error instanceof PaymentProviderUnavailableError) throw error
    throw new PaymentProviderUnavailableError(providerName)
  }
}

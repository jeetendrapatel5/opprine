import { ValidationError } from './errors.js'

const PAYPAL_ZERO_DECIMAL = new Set(['HUF', 'JPY', 'TWD'])
const MAX_SAFE = BigInt(Number.MAX_SAFE_INTEGER)

export function paymentCurrency(amount, currency, provider) {
  if (typeof currency !== 'string' || !/^[A-Z]{3}$/.test(currency)) {
    throw new ValidationError('This invoice has an invalid currency.')
  }
  const digits = provider === 'PAYPAL'
    ? (PAYPAL_ZERO_DECIMAL.has(currency) ? 0 : 2)
    : new Intl.NumberFormat('en', { style: 'currency', currency }).resolvedOptions().maximumFractionDigits
  const parts = /^(\d+)(?:\.(\d+))?$/.exec(String(amount))
  const fraction = parts?.[2]?.replace(/0+$/, '') ?? ''
  if (!parts || fraction.length > digits || (provider === 'RAZORPAY' && digits === 3 && fraction.length === 3)) {
    throw new ValidationError('This amount cannot be charged exactly in the invoice currency.')
  }
  const minor = BigInt(`${parts[1]}${fraction.padEnd(digits, '0')}`)
  if (minor <= 0n || minor > MAX_SAFE) throw new ValidationError('This invoice amount is outside the supported range.')
  const divisor = 10n ** BigInt(digits)
  return { minor, decimal: digits ? `${minor / divisor}.${String(minor % divisor).padStart(digits, '0')}` : String(minor) }
}

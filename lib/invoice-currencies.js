const INVOICE_CURRENCIES = ['USD', 'EUR', 'GBP', 'INR', 'CAD', 'AUD']

export function normalizeInvoiceCurrency(value) {
  const currency = typeof value === 'string' ? value.trim().toUpperCase() : ''
  return /^[A-Z]{3}$/.test(currency) ? currency : null
}

export function invoiceCurrencyOptions(bankCurrency) {
  const defaultCurrency = normalizeInvoiceCurrency(bankCurrency) ?? 'USD'
  const currencies = INVOICE_CURRENCIES.includes(defaultCurrency) ? INVOICE_CURRENCIES : [...INVOICE_CURRENCIES, defaultCurrency]
  return { defaultCurrency, currencies }
}

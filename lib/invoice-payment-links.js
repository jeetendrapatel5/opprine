import { getSiteUrl } from './seo/sitemap.js'

export function invoicePortalPath(token, invoiceId, result) {
  const query = new URLSearchParams({ invoice: invoiceId })
  if (result) query.set('payment', result)
  return `/portal/${encodeURIComponent(token)}?${query}#invoices`
}

export function invoiceShareUrl(token, invoiceId) {
  if (!token) return null
  return new URL(invoicePortalPath(token, invoiceId), getSiteUrl()).href
}

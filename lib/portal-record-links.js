export const requestAnchor = (id) => 'request-' + id
export const invoiceAnchor = (id) => 'invoice-' + id

export function portalRecordLink(hash) {
  const match = /^#((request|invoice)-.+)$/.exec(hash)
  if (!match) return null
  return { anchor: match[1], view: match[2] === 'request' ? 'requests' : 'invoices' }
}

export function getNextInvoiceNumber(invoiceCount) {
  return `INV-${String(invoiceCount + 1).padStart(3, '0')}`
}

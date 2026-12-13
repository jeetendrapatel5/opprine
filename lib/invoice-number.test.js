import assert from 'node:assert/strict'
import test from 'node:test'
import { getNextInvoiceNumber } from './invoice-number.js'

test('the next invoice number uses the project count and at least three digits', () => {
  assert.equal(getNextInvoiceNumber(0), 'INV-001')
  assert.equal(getNextInvoiceNumber(8), 'INV-009')
  assert.equal(getNextInvoiceNumber(99), 'INV-100')
  assert.equal(getNextInvoiceNumber(999), 'INV-1000')
})

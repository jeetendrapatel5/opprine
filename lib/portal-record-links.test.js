import assert from 'node:assert/strict'
import test from 'node:test'
import { invoiceAnchor, portalRecordLink, requestAnchor } from './portal-record-links.js'

test('request and invoice links select their tabs and preserve the exact record ID', () => {
  const request = requestAnchor('request-2')
  const invoice = invoiceAnchor('invoice-5')
  assert.deepEqual(portalRecordLink('#' + request), { anchor: request, view: 'requests' })
  assert.deepEqual(portalRecordLink('#' + invoice), { anchor: invoice, view: 'invoices' })
})

test('tab, phase, and incomplete record links stay outside record navigation', () => {
  for (const hash of ['', '#requests', '#invoices', '#milestone-1', '#request-', '#invoice-', '#review-panel']) {
    assert.equal(portalRecordLink(hash), null)
  }
})

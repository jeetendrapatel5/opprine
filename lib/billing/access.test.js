// lib/billing/access.test.js
//
// Run with:  node --test lib/billing/access.test.js

import test from 'node:test'
import assert from 'node:assert/strict'
import { resolveAccess, ACTIVE_STALE_MS } from './access.js'

const NOW = new Date('2026-12-01T00:00:00Z')
const DAY = 24 * 60 * 60 * 1000
const row = (status, offsetMs, plan = 'PRO') => ({
  plan,
  status,
  currentPeriodEnd: offsetMs === null ? null : new Date(NOW.getTime() + offsetMs),
})

test('no subscription grants FREE', () => {
  assert.equal(resolveAccess(null, NOW), 'FREE')
})

test('ACTIVE grants its plan', () => {
  assert.equal(resolveAccess(row('ACTIVE', DAY, 'TEAM'), NOW), 'TEAM')
})

test('PENDING and EXPIRED never grant paid access', () => {
  assert.equal(resolveAccess(row('PENDING', DAY), NOW), 'FREE')
  assert.equal(resolveAccess(row('EXPIRED', DAY), NOW), 'FREE')
})

test('a failed or past due payment cannot grant access', () => {
  for (const status of ['FAILED', 'PAST_DUE']) {
    assert.equal(resolveAccess(row(status, DAY), NOW), 'FREE')
    assert.equal(resolveAccess(row(status, null), NOW), 'FREE')
  }
})

test('CANCELLED keeps access only until the paid period ends', () => {
  assert.equal(resolveAccess(row('CANCELLED', DAY), NOW), 'PRO')
  assert.equal(resolveAccess(row('CANCELLED', 0), NOW), 'FREE')
  assert.equal(resolveAccess(row('CANCELLED', -DAY), NOW), 'FREE')
  assert.equal(resolveAccess(row('CANCELLED', null), NOW), 'FREE')
})

test('ACTIVE whose period ended long ago without renewal stops granting access', () => {
  const live = (offset) => ({ ...row('ACTIVE', offset), razorpaySubscriptionId: 'sub_1' })
  assert.equal(resolveAccess(live(-(ACTIVE_STALE_MS - 1)), NOW), 'PRO')
  assert.equal(resolveAccess(live(-ACTIVE_STALE_MS), NOW), 'FREE')
})

test('ACTIVE without a Razorpay subscription or period end is never treated as stale', () => {
  assert.equal(resolveAccess(row('ACTIVE', -30 * DAY, 'ENTERPRISE'), NOW), 'ENTERPRISE')
  assert.equal(resolveAccess({ ...row('ACTIVE', null), razorpaySubscriptionId: 'sub_1' }, NOW), 'PRO')
})

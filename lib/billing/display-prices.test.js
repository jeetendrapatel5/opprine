// lib/billing/display-prices.test.js
//
// Run with:  node --test lib/billing/display-prices.test.js

import test from 'node:test'
import assert from 'node:assert/strict'
import { getDisplayOffers, clearDisplayPriceCache } from './display-prices.js'
import { PLAN_CONFIG } from './plans.js'

test('with international billing off only INR is offered and Razorpay is not called', async () => {
  clearDisplayPriceCache()
  const razorpay = { plans: { fetch: async () => assert.fail('must not fetch') } }
  const { currencies, offers } = await getDisplayOffers(razorpay)

  assert.deepEqual(currencies, ['INR'])
  assert.equal(offers.STARTER.INR.MONTHLY.amount, PLAN_CONFIG.STARTER.pricing.monthly.amount)
  assert.equal(offers.STARTER.INR.YEARLY, undefined)
  for (const plan of ['PRO', 'TEAM']) {
    assert.equal(offers[plan].INR.MONTHLY.amount, PLAN_CONFIG[plan].pricing.monthly.amount)
    assert.equal(offers[plan].INR.YEARLY.amount, PLAN_CONFIG[plan].pricing.yearly.amount)
  }
  assert.equal(offers.PRO.INR.YEARLY.available, true)
  assert.equal(offers.TEAM.INR.YEARLY.available, false)
})

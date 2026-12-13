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
  const { currencies, offers } = await getDisplayOffers(razorpay, { db: { $queryRaw: async () => [{ ready: true }] } })

  assert.deepEqual(currencies, ['INR'])
  for (const plan of ['STARTER', 'PRO', 'TEAM']) {
    assert.equal(offers[plan].INR.MONTHLY.amount, PLAN_CONFIG[plan].pricing.monthly.amount)
    assert.equal(offers[plan].INR.YEARLY.amount, PLAN_CONFIG[plan].pricing.yearly.amount)
  }
  assert.equal(offers.PRO.INR.YEARLY.available, true)
  assert.equal(offers.TEAM.INR.YEARLY.available, false)
})

test('a missing STARTER migration disables both Pro offers without affecting Studio', async () => {
  for (const ready of [false, true]) {
    const monthly = PLAN_CONFIG.STARTER.pricing.monthly
    const yearly = PLAN_CONFIG.STARTER.pricing.yearly
    const monthlyId = monthly.razorpayPlanId
    const yearlyId = yearly.razorpayPlanId
    monthly.razorpayPlanId = 'plan_pro_monthly'
    yearly.razorpayPlanId = 'plan_pro_yearly'
    try {
      let checks = 0
      const db = { $queryRaw: async () => { checks += 1; return [{ ready }] } }
      const { offers } = await getDisplayOffers({}, { db })
      assert.equal(checks, 1)
      assert.equal(offers.STARTER.INR.MONTHLY.available, ready)
      assert.equal(offers.STARTER.INR.YEARLY.available, ready)
      assert.equal(offers.PRO.INR.MONTHLY.available, true)
    } finally {
      monthly.razorpayPlanId = monthlyId
      yearly.razorpayPlanId = yearlyId
    }
  }
})

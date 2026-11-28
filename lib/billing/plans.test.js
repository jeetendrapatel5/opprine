// lib/billing/plans.test.js
//
// Run with:  node --test lib/billing/plans.test.js

import test from 'node:test'
import assert from 'node:assert/strict'
import { PLAN_CONFIG, MAX_RECURRING_AMOUNT_PAISE, isSelfServeAvailable } from './plans.js'
import { PRICING_TIERS, PRICING_YEARLY_SAVINGS, FINAL_CTA, FINAL_NOTE } from '../../components/landing/data.js'
import { formatINR, formatLimit } from './format.js'
import { getYearlySavingsPercent } from './savings.js'

test('a charge above the Razorpay mandate maximum is not self-serve', () => {
  assert.equal(MAX_RECURRING_AMOUNT_PAISE, 1_500_000)
  assert.equal(isSelfServeAvailable('PRO', 'MONTHLY'), true)
  assert.equal(isSelfServeAvailable('PRO', 'YEARLY'), true)
  assert.equal(isSelfServeAvailable('TEAM', 'MONTHLY'), true)
  assert.equal(isSelfServeAvailable('TEAM', 'YEARLY'), false)
})

test('plans without self-serve pricing are never available', () => {
  assert.equal(isSelfServeAvailable('FREE', 'MONTHLY'), false)
  assert.equal(isSelfServeAvailable('ENTERPRISE', 'YEARLY'), false)
})

test('the landing page shows the plans, prices and limits that are actually billed', () => {
  const byName = Object.fromEntries(PRICING_TIERS.map((tier) => [tier.name, tier]))
  assert.deepEqual(Object.keys(byName), ['Pro', 'Studio', 'Agency', 'Enterprise'])
  assert.deepEqual(PRICING_TIERS.filter(({ featured }) => featured).map(({ name }) => name), ['Studio'])
  assert.equal(byName.Enterprise.offers, null)

  for (const key of ['STARTER', 'PRO', 'TEAM']) {
    const { displayName, pricing } = PLAN_CONFIG[key]
    for (const cycle of ['monthly', 'yearly']) {
      const offer = byName[displayName].offers[cycle]
      assert.equal(offer.price, formatINR(pricing[cycle].amount))
      assert.equal(offer.withinRecurringLimit, key !== 'TEAM' || cycle !== 'yearly')
    }
  }

  for (const key of ['STARTER', 'PRO', 'TEAM', 'ENTERPRISE']) {
    const { displayName, limits } = PLAN_CONFIG[key]
    const text = byName[displayName].features.join(' | ')
    for (const limitKey of ['maxProjects', 'maxClients', 'maxWorkspaceMembers']) {
      const shown = limits[limitKey] === Infinity ? 'Unlimited' : String(limits[limitKey])
      assert.ok(text.includes(shown), `${displayName} ${limitKey}: ${shown} in "${text}"`)
    }
    assert.equal(text.includes('GitHub'), limits.githubIntegration)
    assert.equal(text.includes('branding'), limits.customBranding)
  }
  assert.equal(formatLimit(Infinity), 'Unlimited')
})

test('yearly savings are rounded down and exclude missing or higher yearly prices', () => {
  assert.equal(getYearlySavingsPercent(10000, 96000), 20)
  assert.equal(getYearlySavingsPercent(10000, 100000), 16)
  assert.equal(getYearlySavingsPercent(10000, 120001), 0)
  assert.equal(getYearlySavingsPercent(10000, undefined), 0)
  assert.equal(getYearlySavingsPercent(0, 100000), 0)
})

test('the landing page advertises the savings on the current eligible INR offers', () => {
  assert.equal(PRICING_YEARLY_SAVINGS, 16)
})

test('landing pricing and signup copy do not promise a trial or free workspace', () => {
  const copy = JSON.stringify(PRICING_TIERS) + FINAL_CTA + FINAL_NOTE
  assert.doesNotMatch(copy, /trial|free/i)
})

const INTERNATIONAL_ENV = {
  RAZORPAY_INTERNATIONAL_ENABLED: 'true',
  RAZORPAY_PLAN_PRO_MONTHLY_USD: 'plan_pm_usd',
  RAZORPAY_PLAN_PRO_YEARLY_USD: 'plan_py_usd',
  RAZORPAY_PLAN_TEAM_MONTHLY_USD: 'plan_tm_usd',
  RAZORPAY_PLAN_TEAM_YEARLY_USD: 'plan_ty_usd',
}

// plans.js reads plan ids at import time and the enable flag at call time,
// so each scenario imports a fresh copy and holds its environment until done.
async function withPlans(env, tag, run) {
  const keys = Object.keys(INTERNATIONAL_ENV).concat('RAZORPAY_PLAN_PRO_MONTHLY_EUR', 'RAZORPAY_PLAN_STARTER_MONTHLY', 'RAZORPAY_PLAN_STARTER_YEARLY')
  const saved = Object.fromEntries(keys.map((key) => [key, process.env[key]]))
  for (const key of keys) delete process.env[key]
  Object.assign(process.env, env)
  try {
    await run(await import(`./plans.js?${tag}`))
  } finally {
    for (const key of keys) {
      if (saved[key] === undefined) delete process.env[key]
      else process.env[key] = saved[key]
    }
  }
}

test('international billing is off by default and for incomplete configuration', async () => {
  await withPlans({}, 'off', (plans) => {
    assert.deepEqual(plans.getEnabledCurrencies(), ['INR'])
    assert.equal(plans.getPricing('PRO', 'MONTHLY', 'USD'), null)
  })
  await withPlans({ ...INTERNATIONAL_ENV, RAZORPAY_INTERNATIONAL_ENABLED: 'false' }, 'noflag', (plans) => {
    assert.deepEqual(plans.getEnabledCurrencies(), ['INR'])
  })
  await withPlans({ ...INTERNATIONAL_ENV, RAZORPAY_PLAN_TEAM_YEARLY_USD: '' }, 'partial', (plans) => {
    assert.deepEqual(plans.getEnabledCurrencies(), ['INR'])
  })
})

test('a fully configured currency is enabled and its plans carry no local amount', async () => {
  await withPlans(INTERNATIONAL_ENV, 'on', (plans) => {
    assert.deepEqual(plans.getEnabledCurrencies(), ['INR', 'USD'])
    assert.deepEqual(plans.getPricing('PRO', 'MONTHLY', 'USD'), { currency: 'USD', amount: null, razorpayPlanId: 'plan_pm_usd' })
    assert.equal(plans.isSelfServeAvailable('TEAM', 'YEARLY', 'USD'), true)
    assert.equal(plans.isSelfServeAvailable('TEAM', 'YEARLY', 'INR'), false)
    assert.equal(plans.getPricing('PRO', 'MONTHLY', 'EUR'), null)
    assert.equal(plans.getPricing('PRO', 'MONTHLY', 'GBP'), null)
  })
})

test('the paid comparison keeps existing plan IDs and leaves Free available as the fallback', () => {
  assert.equal(PLAN_CONFIG.FREE.pricing, null)
  assert.deepEqual(
    ['STARTER', 'PRO', 'TEAM'].map((key) => {
      const { displayName, pricing } = PLAN_CONFIG[key]
      return [displayName, pricing.monthly.amount]
    }),
    [['Pro', 49900], ['Studio', 79900], ['Agency', 199900]]
  )
})

test('each Pro billing period needs its own INR Razorpay plan', async () => {
  await withPlans({}, 'starter-unconfigured', (plans) => {
    assert.equal(plans.isSelfServeAvailable('STARTER', 'MONTHLY'), false)
    assert.equal(plans.isSelfServeAvailable('STARTER', 'YEARLY'), false)
  })
  await withPlans({ ...INTERNATIONAL_ENV, RAZORPAY_PLAN_STARTER_MONTHLY: 'plan_starter' }, 'starter-configured', (plans) => {
    assert.deepEqual(plans.getPricing('STARTER', 'MONTHLY'), {
      currency: 'INR', amount: 49900, razorpayPlanId: 'plan_starter',
    })
    assert.equal(plans.isSelfServeAvailable('STARTER', 'MONTHLY'), true)
    assert.equal(plans.isSelfServeAvailable('STARTER', 'YEARLY'), false)
    assert.equal(plans.isSelfServeAvailable('STARTER', 'MONTHLY', 'USD'), false)
    assert.deepEqual(plans.getEnabledCurrencies(), ['INR', 'USD'])
  })
})

test('yearly Pro is ₹4,990 and is enabled by its yearly plan ID', async () => {
  await withPlans({ RAZORPAY_PLAN_STARTER_YEARLY: 'plan_starter_yearly' }, 'starter-yearly', (plans) => {
    assert.deepEqual(plans.getPricing('STARTER', 'YEARLY'), {
      currency: 'INR', amount: 499000, razorpayPlanId: 'plan_starter_yearly',
    })
    assert.equal(plans.isSelfServeAvailable('STARTER', 'MONTHLY'), false)
    assert.equal(plans.isSelfServeAvailable('STARTER', 'YEARLY'), true)
  })
})

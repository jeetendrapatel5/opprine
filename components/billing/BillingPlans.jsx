'use client'

import { useMemo, useState } from 'react'
import { getYearlySavingsPercent } from '@/lib/billing/savings'
import PlanCard from './PlanCard'

const CYCLES = [
  { value: 'MONTHLY', label: 'Monthly' },
  { value: 'YEARLY', label: 'Yearly' },
]

function getYearlySavings(plans, currency) {
  let best = 0
  for (const plan of plans) {
    const monthly = plan.offers?.[currency]?.MONTHLY
    const yearly = plan.offers?.[currency]?.YEARLY
    if (!monthly?.available || !yearly?.available) continue

    best = Math.max(best, getYearlySavingsPercent(monthly.amount, yearly.amount))
  }
  return best
}

export default function BillingPlans({ plans, currencies, currentPlan, isOwner, prefill, hasManagedSubscription, checkoutBlocked }) {
  const [billingCycle, setBillingCycle] = useState('MONTHLY')
  const [currency, setCurrency] = useState(currencies[0])
  const savings = useMemo(() => getYearlySavings(plans, currency), [plans, currency])

  const sharedProps = { currentPlan, billingCycle, currency, isOwner, prefill, checkoutBlocked }

  return (
    <section className="@container" aria-labelledby="plans-heading">
      <header className="mx-auto mb-8 max-w-xl text-center sm:mb-10 sm:pt-4">
        <h1 id="plans-heading" className="text-balance text-3xl font-semibold tracking-tight sm:text-4xl">
          Plans &amp; billing
        </h1>
        <p className="mx-auto mt-3 max-w-md text-pretty text-base text-fp-text-secondary">
          Choose a workspace plan for the client projects you deliver.
        </p>

        <div className="mt-6 flex flex-wrap items-center justify-center gap-3">
          <div role="group" aria-label="Billing period" className="inline-flex rounded-xl border border-fp-text-primary/3 bg-fp-surface p-1">
            {CYCLES.map(({ value, label }) => {
              const active = billingCycle === value
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBillingCycle(value)}
                  className={`inline-flex min-h-6 cursor-pointer items-center gap-2 rounded-lg px-3 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent ${
                    active ? 'bg-fp-raised text-fp-text-primary' : 'text-fp-text-secondary hover:bg-fp-raised/60 hover:text-fp-text-primary'
                  }`}
                >
                  {label}
                  {value === 'YEARLY' && savings > 0 && (
                    <span className="rounded-md bg-fp-base px-2 py-0.5 text-xs tabular-nums text-fp-text-secondary">
                      Up to {savings}% off
                    </span>
                  )}
                </button>
              )
            })}
          </div>

          {currencies.length > 1 && (
            <div className="flex items-center gap-2">
              <label htmlFor="billing-currency" className="text-sm text-fp-text-secondary">Currency</label>
              <select
                id="billing-currency"
                value={currency}
                onChange={(event) => setCurrency(event.target.value)}
                className="h-11 cursor-pointer rounded-lg border border-fp-text-primary/10 bg-fp-surface px-3 text-sm text-fp-text-primary [color-scheme:dark] focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent"
              >
                {currencies.map((code) => <option key={code} value={code}>{code}</option>)}
              </select>
            </div>
          )}
        </div>
      </header>

      <div className="grid gap-3 @xl:grid-cols-2 @5xl:grid-cols-4">
        {plans.map((plan) => <PlanCard key={plan.key} plan={plan} {...sharedProps} />)}
      </div>

      {!isOwner ? (
        <p className="mt-4 text-sm text-fp-text-secondary">Only the workspace owner can change plans.</p>
      ) : currentPlan === 'FREE' && checkoutBlocked ? (
        <p className="mt-4 text-pretty text-sm text-fp-text-secondary">
          Resolve your existing subscription in <a href="#manage-subscription" className="rounded-sm text-fp-text-primary underline underline-offset-4 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent">subscription settings</a> before starting another checkout.
        </p>
      ) : currentPlan !== 'FREE' && hasManagedSubscription ? (
        <p className="mt-4 text-pretty text-sm text-fp-text-secondary">
          To switch plans, open{' '}
          <a href="#manage-subscription" className="rounded-sm text-fp-text-primary underline underline-offset-4 hover:text-fp-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent">
            subscription settings
          </a>{' '}
          and choose a new plan after your current subscription ends.
        </p>
      ) : currentPlan !== 'FREE' && (
        <p className="mt-4 text-sm text-fp-text-secondary">Contact Opprine to change a manually managed plan.</p>
      )}
    </section>
  )
}

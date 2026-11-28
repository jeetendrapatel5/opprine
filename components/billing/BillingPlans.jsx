'use client'

import { useMemo, useState } from 'react'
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
    if (!monthly?.available || !yearly?.available || !(monthly.amount > 0) || !(yearly.amount > 0)) continue

    const saving = Math.floor((1 - yearly.amount / (monthly.amount * 12)) * 100)
    if (saving > best) best = saving
  }
  return best
}

export default function BillingPlans({ plans, currencies, currentPlan, isOwner, prefill, hasManagedSubscription }) {
  const [billingCycle, setBillingCycle] = useState('MONTHLY')
  const [currency, setCurrency] = useState(currencies[0])
  const savings = useMemo(() => getYearlySavings(plans, currency), [plans, currency])

  const sharedProps = { currentPlan, billingCycle, currency, isOwner, prefill }

  return (
    <section className="@container" aria-labelledby="plans-heading">
      <div className="mb-4 flex flex-col gap-4 @3xl:flex-row @3xl:items-end @3xl:justify-between">
        <div>
          <h2 id="plans-heading" className="text-2xl font-semibold tracking-tight text-fp-text-primary">Compare plans</h2>
        </div>

        <div className="flex flex-wrap items-center gap-x-4 gap-y-2">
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

          <div role="group" aria-label="Billing period" className="inline-flex rounded-xl border border-fp-text-primary/10 bg-fp-surface p-1">
            {CYCLES.map(({ value, label }) => {
              const active = billingCycle === value
              return (
                <button
                  key={value}
                  type="button"
                  aria-pressed={active}
                  onClick={() => setBillingCycle(value)}
                  className={`min-h-11 cursor-pointer rounded-lg px-4 text-sm font-medium transition-colors duration-200 focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent motion-reduce:transition-none ${
                    active ? 'bg-fp-raised text-fp-text-primary' : 'text-fp-text-secondary hover:text-fp-text-primary'
                  }`}
                >
                  {label}
                </button>
              )
            })}
          </div>
        </div>
      </div>

      {savings > 0 && (
        <p className="mb-4 text-sm tabular-nums text-fp-text-secondary @3xl:text-right">
          Save up to {savings}% with yearly billing on eligible plans
        </p>
      )}

      {!isOwner ? (
        <p className="mb-4 text-sm text-fp-text-secondary">Only the workspace owner can change plans</p>
      ) : currentPlan !== 'FREE' && hasManagedSubscription ? (
        <p className="mb-4 text-pretty text-sm text-fp-text-secondary">
          To switch plans, open{' '}
          <a href="#manage-subscription" className="rounded-sm text-fp-text-primary underline underline-offset-4 hover:text-fp-accent focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent">
            subscription settings
          </a>{' '}
          and choose a new plan after your current subscription ends.
        </p>
      ) : currentPlan !== 'FREE' && (
        <p className="mb-4 text-sm text-fp-text-secondary">Contact Opprine to change a manually managed plan.</p>
      )}

      <div className="grid gap-px overflow-hidden rounded-2xl border border-fp-text-primary/10 bg-fp-text-primary/10 text-fp-text-primary @2xl:grid-cols-2 @5xl:grid-cols-4">
        {plans.map((plan) => <PlanCard key={plan.key} plan={plan} {...sharedProps} />)}
      </div>
    </section>
  )
}

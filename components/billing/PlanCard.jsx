'use client'

import UpgradeButton from './UpgradeButton'
import { formatMoney, formatLimit } from '@/lib/billing/format'
import { buttonStyles, CheckIcon, StatusDot } from './ui'

const PLAN_DESCRIPTIONS = {
  STARTER: 'For your first client projects',
  PRO: 'For independent studios',
  TEAM: 'For teams delivering together',
  ENTERPRISE: 'For larger organizations',
}

const FEATURE_ROWS = [
  { key: 'maxProjects', label: 'Projects' },
  { key: 'maxClients', label: 'Clients' },
  { key: 'maxWorkspaceMembers', label: 'Workspace members' },
  { key: 'githubIntegration', label: 'GitHub commit summaries' },
  { key: 'customBranding', label: 'Custom portal branding' },
]

function FeatureValue({ value }) {
  if (value === true) {
    return (
      <span className="inline-flex items-center gap-2">
        <CheckIcon />
        <span className="sr-only">Included</span>
      </span>
    )
  }

  if (value === false) {
    return (
      <span className="text-fp-text-secondary">
        <span aria-hidden="true">—</span>
        <span className="sr-only">Not included</span>
      </span>
    )
  }

  return <span className="tabular-nums">{formatLimit(value)}</span>
}

function Price({ planKey, offer, billingCycle, currency }) {
  const isEnterprise = planKey === 'ENTERPRISE'
  const yearly = billingCycle === 'YEARLY'
  const period = yearly ? 'Yearly' : 'Monthly'
  let price = 'Unavailable'
  let billingNote = planKey === 'STARTER' ? 'Monthly billing in INR' : `${period} billing unavailable`

  if (isEnterprise) {
    price = 'Custom'
    billingNote = 'Tailored pricing'
  } else if (offer) {
    price = formatMoney(offer.amount, currency)
    billingNote = offer.available
      ? `Billed ${period.toLowerCase()}`
      : planKey === 'STARTER' ? 'Checkout unavailable' : `${period} billing unavailable`
  }

  return (
    <div className="mt-6 @2xl:min-h-20">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums @6xl:text-4xl">
          {price}
        </span>
        {offer && <span className="text-sm text-fp-text-secondary">/ {yearly ? 'year' : 'month'}</span>}
      </p>
      <p className="mt-2 text-sm text-fp-text-secondary">
        {billingNote}
      </p>
    </div>
  )
}

export default function PlanCard({
  plan, currentPlan, billingCycle, currency, isOwner, prefill,
}) {
  const isCurrent = plan.key === currentPlan
  const isEnterprise = plan.key === 'ENTERPRISE'
  const offer = plan.offers?.[currency]?.[billingCycle]
  const titleId = `plan-title-${plan.key}`
  const featured = plan.key === 'PRO' && isOwner && currentPlan === 'FREE' && offer?.available

  const title = (
    <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
      <h3 id={titleId} className="text-xl font-semibold">{plan.displayName}</h3>
      {isCurrent && (
        <span className="inline-flex items-center gap-2 text-xs text-fp-text-secondary">
          <StatusDot tone="success" />
          Current plan
        </span>
      )}
    </div>
  )

  let action = null
  if (isOwner && !isCurrent && isEnterprise) {
    action = (
      <a href="mailto:sales@opprine.com?subject=Enterprise%20plan" className={`${buttonStyles.secondary} w-full`}>
        Contact sales
      </a>
    )
  } else if (isOwner && !isCurrent && currentPlan === 'FREE') {
    action = offer?.available ? (
      <UpgradeButton
        plan={plan.key}
        displayName={plan.displayName}
        billingCycle={billingCycle}
        currency={currency}
        prefill={prefill}
        variant={featured ? 'primary' : 'secondary'}
      />
    ) : billingCycle === 'YEARLY' && plan.offers?.[currency]?.MONTHLY?.available ? (
      <p className="flex min-h-11 items-center text-pretty text-sm text-fp-text-secondary">
        Choose monthly billing to upgrade
      </p>
    ) : null
  }

  return (
    <article
      aria-labelledby={titleId}
      aria-current={isCurrent ? 'true' : undefined}
      className={`flex min-w-0 flex-col p-6 @6xl:p-8 ${featured ? 'bg-fp-raised' : 'bg-fp-surface'}`}
    >
      {title}
      <p className="mt-2 text-pretty text-sm text-fp-text-secondary @2xl:min-h-10">
        {PLAN_DESCRIPTIONS[plan.key]}
      </p>
      <Price planKey={plan.key} offer={offer} currency={currency} billingCycle={billingCycle} />

      <dl className="mt-6 divide-y divide-fp-text-primary/10 border-y border-fp-text-primary/10">
        {FEATURE_ROWS.map(({ key, label }) => (
          <div key={key} className="grid min-h-10 grid-cols-[minmax(0,1fr)_auto] items-center gap-2 py-2 text-sm">
            <dt className="text-fp-text-secondary">{label}</dt>
            <dd className="flex justify-end font-medium"><FeatureValue value={plan.limits[key]} /></dd>
          </div>
        ))}
      </dl>

      {action && <div className="mt-auto pt-6">{action}</div>}
    </article>
  )
}

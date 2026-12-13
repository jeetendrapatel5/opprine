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

const PLAN_LIMITS = [
  { key: 'maxProjects', singular: 'project', plural: 'projects' },
  { key: 'maxClients', singular: 'client', plural: 'clients' },
  { key: 'maxWorkspaceMembers', singular: 'workspace member', plural: 'workspace members' },
]

const PLAN_FEATURES = [
  { key: 'githubIntegration', label: 'GitHub commit summaries' },
  { key: 'customBranding', label: 'Custom portal branding' },
]

function PlanFeatures({ limits }) {
  return (
    <ul className="mt-4 space-y-3 border-t border-fp-text-primary/3 pt-4 text-sm">
      {PLAN_LIMITS.map(({ key, singular, plural }) => (
        <li key={key} className="flex items-start gap-2">
          <CheckIcon className="mt-0.5 text-fp-text-secondary" />
          <span>
            <span className="font-medium tabular-nums">{formatLimit(limits[key])}</span>{' '}
            {limits[key] === 1 ? singular : plural}
          </span>
        </li>
      ))}
      {PLAN_FEATURES.map(({ key, label }) => (
        <li key={key} className="flex items-start gap-2">
          {limits[key] ? (
            <>
              <CheckIcon className="mt-0.5 text-fp-text-secondary" />
              <span>{label}</span>
            </>
          ) : (
            <>
              <span aria-hidden="true" className="w-4 shrink-0 text-center text-fp-text-secondary">−</span>
              <span className="text-fp-text-secondary">{label}<span className="sr-only"> (not included)</span></span>
            </>
          )}
        </li>
      ))}
    </ul>
  )
}

function Price({ planKey, offer, billingCycle, currency }) {
  const isEnterprise = planKey === 'ENTERPRISE'
  const yearly = billingCycle === 'YEARLY'
  const period = yearly ? 'Yearly' : 'Monthly'
  let price = 'Unavailable'
  let billingNote = planKey === 'STARTER' ? 'Available in INR' : `${period} billing unavailable`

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
    <div className="mt-6">
      <p className="flex flex-wrap items-baseline gap-x-2">
        <span className="text-3xl font-semibold tracking-tight tabular-nums @5xl:text-4xl">
          {price}
        </span>
        {offer && <span className="text-sm text-fp-text-secondary">/ {yearly ? 'year' : 'month'}</span>}
      </p>
      <p className="mt-1 text-xs text-fp-text-secondary">
        {billingNote}
      </p>
    </div>
  )
}

export default function PlanCard({
  plan, currentPlan, billingCycle, currency, isOwner, prefill, checkoutBlocked,
}) {
  const isCurrent = plan.key === currentPlan
  const isEnterprise = plan.key === 'ENTERPRISE'
  const offer = plan.offers?.[currency]?.[billingCycle]
  const titleId = `plan-title-${plan.key}`
  const featured = plan.key === 'PRO' && isOwner && currentPlan === 'FREE' && !checkoutBlocked && offer?.available

  const title = (
    <div className="flex flex-wrap items-baseline justify-between gap-2">
      <div className="inline-flex flex-wrap items-center gap-x-2 gap-y-1">
        <h2 id={titleId} className="text-lg font-semibold tracking-tight">{plan.displayName}</h2>
        {plan.key === 'PRO' && (
          <span className="rounded-lg bg-fp-text-primary px-2 py-0.5 text-xs font-medium text-fp-base">
            Value plan
          </span>
        )}
      </div>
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
  } else if (isOwner && !isCurrent && currentPlan === 'FREE' && !checkoutBlocked) {
    action = offer?.available ? (
      <UpgradeButton
        plan={plan.key}
        displayName={plan.displayName}
        billingCycle={billingCycle}
        currency={currency}
        prefill={prefill}
        variant={featured ? 'primary' : 'secondary'}
      />
    ) : plan.key === 'STARTER' && offer ? (
      <button type="button" disabled className={`${buttonStyles.secondary} w-full`}>
        Upgrade to {plan.displayName}
      </button>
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
      className={`flex min-w-0 flex-col overflow-hidden rounded-2xl border ${
        isCurrent || featured
          ? 'border-fp-text-primary/10 bg-fp-raised'
          : 'border-fp-text-primary/3 bg-fp-surface'
      }`}
    >
      <div className="flex-1 px-4 py-6 @6xl:px-6">
        {title}
        <p className="mt-1 text-pretty text-sm text-fp-text-secondary @xl:min-h-10">
          {PLAN_DESCRIPTIONS[plan.key]}
        </p>
        <Price planKey={plan.key} offer={offer} currency={currency} billingCycle={billingCycle} />
        <PlanFeatures limits={plan.limits} />
      </div>
      {action && (
        <div className="border-t border-fp-text-primary/10 bg-fp-base/25 px-4 py-3 @6xl:px-6">
          {action}
        </div>
      )}
    </article>
  )
}

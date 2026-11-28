'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'
import { buttonStyles, StatusDot } from './ui'

// `tone` picks the dot colour (see DOT_TONES in ui.jsx).
const STATUS_COPY = {
  ACTIVE: { label: 'Active', tone: 'success' },
  PAST_DUE: { label: 'Payment failed', tone: 'warning' },
  PENDING: { label: 'Awaiting first payment', tone: 'neutral' },
  CANCELLED: { label: 'Cancelled', tone: 'neutral' },
  EXPIRED: { label: 'Expired', tone: 'danger' },
}

function formatDate(value) {
  if (!value) return null
  return new Date(value).toLocaleDateString('en-IN', {
    year: 'numeric',
    month: 'long',
    day: 'numeric',
  })
}

// One label + value pair in the summary grid.
function Detail({ label, value }) {
  return (
    <div>
      <dt className="text-xs text-fp-text-secondary">{label}</dt>
      <dd className="mt-1 text-sm font-medium tabular-nums text-fp-text-primary">{value}</dd>
    </div>
  )
}

export default function ManageSubscription({ subscription, isOwner }) {
  const router = useRouter()
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState('')

  const status = STATUS_COPY[subscription.status] || STATUS_COPY.ACTIVE
  const periodEnd = formatDate(subscription.currentPeriodEnd)
  const alreadyEnding = subscription.cancelAtPeriodEnd

  async function cancel(immediately) {
    const confirmed = window.confirm(
      immediately
        ? 'Cancel immediately? You will lose access to paid features right away.'
        : `Cancel at the end of your current period${periodEnd ? ` (${periodEnd})` : ''}? You'll keep access until then.`
    )
    if (!confirmed) return

    setLoading(true)
    setError('')
    try {
      const res = await fetch('/api/billing/cancel', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ immediately }),
      })
      const data = await res.json()
      if (!res.ok) {
        throw new Error(data?.error || 'Could not cancel subscription.')
      }
      router.refresh()
    } catch (err) {
      setError(err.message)
    } finally {
      setLoading(false)
    }
  }

  const canCancel = isOwner && !['CANCELLED', 'EXPIRED'].includes(subscription.status) && !alreadyEnding

  // The third fact in the grid. Same rules as the old sentence:
  //   ending at period end  -> "Access ends <date>"
  //   active and renewing   -> "Renews <date>"
  //   otherwise             -> nothing
  let dateDetail = null
  if (periodEnd) {
    if (alreadyEnding) {
      dateDetail = { label: 'Access ends', value: periodEnd }
    } else if (subscription.status === 'ACTIVE') {
      dateDetail = { label: 'Renews', value: periodEnd }
    }
  }

  const showFooter = canCancel || alreadyEnding || !isOwner

  return (
    <section
      id="manage-subscription"
      aria-labelledby="manage-subscription-title"
      className="mt-10 scroll-mt-20 rounded-2xl border border-fp-text-primary/10 bg-fp-surface p-6 sm:p-8"
    >
      <div className="flex flex-wrap items-center justify-between gap-x-4 gap-y-2">
        <h2 id="manage-subscription-title" className="text-2xl font-semibold tracking-tight text-fp-text-primary">
          Your subscription
        </h2>
        <span className="inline-flex items-center gap-2 whitespace-nowrap text-sm text-fp-text-secondary">
          <StatusDot tone={status.tone} />
          {status.label}
        </span>
      </div>

      <dl className="mt-6 grid grid-cols-2 gap-4 sm:grid-cols-3">
        <Detail label="Plan" value={subscription.planName} />
        <Detail label="Billing" value={subscription.billingCycle === 'YEARLY' ? 'Yearly' : 'Monthly'} />
        {dateDetail && <Detail label={dateDetail.label} value={dateDetail.value} />}
      </dl>

      {subscription.status === 'PAST_DUE' && (
        <p className="mt-6 flex gap-2 text-sm leading-5 text-fp-text-secondary">
          <StatusDot tone="warning" className="mt-1.5" />
          <span>
            Your last payment failed. You&apos;re currently limited to Free plan usage until this is resolved.
          </span>
        </p>
      )}

      {error && (
        <p role="alert" className="mt-4 flex gap-2 text-sm leading-5 text-fp-text-secondary">
          <StatusDot tone="danger" className="mt-1.5" />
          <span>{error}</span>
        </p>
      )}

      {showFooter && (
        <div className="mt-6 space-y-3 border-t border-fp-text-primary/10 pt-4">
          {canCancel && (
            <div className="flex flex-wrap items-center gap-x-5 gap-y-2">
              <button
                type="button"
                onClick={() => cancel(false)}
                disabled={loading}
                className={buttonStyles.secondary}
              >
                Cancel at period end
              </button>
              <button
                type="button"
                onClick={() => cancel(true)}
                disabled={loading}
                className="inline-flex min-h-11 cursor-pointer items-center rounded-lg text-sm font-medium text-fp-text-secondary underline-offset-4 transition-colors duration-200 hover:text-fp-text-primary motion-reduce:transition-none hover:underline focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent disabled:pointer-events-none disabled:opacity-50"
              >
                Cancel immediately instead
              </button>
            </div>
          )}

          {alreadyEnding && (
            <p className="text-sm text-fp-text-secondary">
              This subscription is already set to end{periodEnd ? ` on ${periodEnd}` : ''}
            </p>
          )}

          {!isOwner && <p className="text-sm text-fp-text-secondary">Only the workspace owner can manage billing</p>}
        </div>
      )}
    </section>
  )
}
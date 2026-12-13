// lib/billing/access.js
//
// Pure rule for which plan a Subscription row currently grants.
// Anything not explicitly granted resolves to FREE.

// An ACTIVE Razorpay subscription whose period ended this long ago was
// neither renewed nor corrected by a webhook or reconciliation.
export const ACTIVE_STALE_MS = 3 * 24 * 60 * 60 * 1000

export function resolveAccess(subscription, now = new Date()) {
  if (!subscription) return 'FREE'

  const periodEnd = subscription.currentPeriodEnd
    ? new Date(subscription.currentPeriodEnd).getTime()
    : null
  const at = now.getTime()

  switch (subscription.status) {
    case 'ACTIVE':
      if (subscription.razorpaySubscriptionId && periodEnd !== null && at >= periodEnd + ACTIVE_STALE_MS) {
        return 'FREE'
      }
      return subscription.plan
    // Cancelled: access runs to the end of the period already paid for.
    case 'CANCELLED':
      return periodEnd !== null && at < periodEnd ? subscription.plan : 'FREE'
    default:
      return 'FREE'
  }
}

import { redirect } from 'next/navigation'
import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { requireWorkspaceMembership } from '@/lib/workspace'
import { getEntitlements } from '@/lib/billing/entitlements'
import { getPlanConfig, SELF_SERVE_PLANS } from '@/lib/billing/plans'
import { getDisplayOffers } from '@/lib/billing/display-prices'
import { razorpay } from '@/lib/billing/razorpay'
import BillingPlans from '@/components/billing/BillingPlans'
import ManageSubscription from '@/components/billing/ManageSubscription'
import { BillingOverview } from '@/components/billing/ui'

const PLAN_KEYS = [...SELF_SERVE_PLANS, 'ENTERPRISE']

function toClientLimits(limits) {
  return Object.fromEntries(
    Object.entries(limits).map(([key, value]) => [key, value === Infinity ? null : value])
  )
}

export default async function BillingSettingsPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) {
    redirect('/signin')
  }

  const membership = await requireWorkspaceMembership(session.user.id)

  const [entitlements, subscription, user] = await Promise.all([
    getEntitlements(membership.workspaceId),
    prisma.subscription.findUnique({ where: { workspaceId: membership.workspaceId } }),
    prisma.user.findUnique({
      where: { id: session.user.id },
      select: { name: true, email: true },
    }),
  ])

  const { currencies, offers } = await getDisplayOffers(razorpay, { db: prisma })

  const plans = PLAN_KEYS.map((key) => {
    const config = getPlanConfig(key)
    return {
      key,
      displayName: config.displayName,
      limits: toClientLimits(config.limits),
      offers: offers[key] ?? null,
    }
  })

  const isOwner = membership.role === 'OWNER'

  return (
    <div className="mx-auto w-full max-w-7xl pb-12 font-(family-name:--font-geist-sans) text-fp-text-primary">
      <BillingPlans
        plans={plans}
        currencies={currencies}
        currentPlan={entitlements.plan}
        isOwner={isOwner}
        hasManagedSubscription={Boolean(subscription?.razorpaySubscriptionId)}
        checkoutBlocked={Boolean(subscription?.razorpaySubscriptionId && ['ACTIVE', 'PAST_DUE'].includes(subscription.status))}
        prefill={{ name: user?.name, email: user?.email }}
      />

      <BillingOverview
        planName={entitlements.plan === 'FREE' ? 'No active plan' : entitlements.displayName}
        projectUsage={entitlements.usage.projects}
      />

      {subscription?.razorpaySubscriptionId && (
        <ManageSubscription
          subscription={{
            planName: getPlanConfig(subscription.plan).displayName,
            billingCycle: subscription.billingCycle,
            status: subscription.status,
            currentPeriodEnd: subscription.currentPeriodEnd,
            cancelAtPeriodEnd: subscription.cancelAtPeriodEnd,
          }}
          isOwner={isOwner}
        />
      )}
    </div>
  )
}

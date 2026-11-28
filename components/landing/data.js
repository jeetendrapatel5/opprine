import { PLAN_CONFIG, SELF_SERVE_PLANS, MAX_RECURRING_AMOUNT_PAISE, UNLIMITED, isSelfServeAvailable } from '../../lib/billing/plans.js'
import { formatINR } from '../../lib/billing/format.js'
import { getYearlySavingsPercent } from '../../lib/billing/savings.js'

export const FINAL_CTA = 'Get started'
export const FINAL_NOTE = 'Choose a workspace plan after signing up.'

const planDescriptions = {
  STARTER: 'For your first client projects',
  PRO: 'For independent web studios',
  TEAM: 'For teams delivering client work together',
  ENTERPRISE: 'For larger organizations',
}

function displayOffer({ amount }) {
  return { price: formatINR(amount), withinRecurringLimit: amount <= MAX_RECURRING_AMOUNT_PAISE }
}

function formatLimit(limit, singular, plural) {
  if (limit === UNLIMITED) return `Unlimited ${plural}`
  return limit === 1 ? `1 ${singular}` : `Up to ${limit} ${plural}`
}

export const PRICING_TIERS = [...SELF_SERVE_PLANS, 'ENTERPRISE'].map((key) => {
  const { displayName: name, pricing, limits } = PLAN_CONFIG[key]
  return {
    key,
    name,
    description: planDescriptions[key],
    featured: key === 'PRO',
    offers: pricing ? {
      monthly: displayOffer(pricing.monthly),
      yearly: displayOffer(pricing.yearly),
    } : null,
    features: [
      formatLimit(limits.maxProjects, 'project', 'projects'),
      formatLimit(limits.maxClients, 'client', 'clients'),
      formatLimit(limits.maxWorkspaceMembers, 'workspace member', 'workspace members'),
      ...(limits.githubIntegration ? ['GitHub commit summaries'] : []),
      ...(limits.customBranding ? ['Custom portal branding'] : []),
    ],
  }
})

export const PRICING_YEARLY_SAVINGS = SELF_SERVE_PLANS.reduce((best, key) => {
  if (!isSelfServeAvailable(key, 'MONTHLY') || !isSelfServeAvailable(key, 'YEARLY')) return best

  const { monthly, yearly } = PLAN_CONFIG[key].pricing
  return Math.max(best, getYearlySavingsPercent(monthly.amount, yearly.amount))
}, 0)

export const FAQS = [
  ['Who is Opprine for?', 'Opprine is built for freelance web developers and small web agencies that need to keep clients informed and move projects through review, delivery and payment.'],
  ['Do my clients need an account?', 'No. Share the private link to their project and they can open the portal without creating an account. Share it only with people who should have access.'],
  ['Do I have to connect GitHub?', 'No. You can manage milestones and share a client portal without connecting a repository. GitHub commit summaries are available on Studio, Agency and Enterprise.'],
  ['What can clients see in the portal?', 'The portal shows client visible milestones, updates, files, approval requests and invoices. Internal project notes stay in the studio workspace.'],
  ['How does Opprine record a client approval?', 'Send the milestone for review. The client can approve it or request changes, and the response is recorded with the project.'],
  ['When do I choose a plan?', 'Create your account first, then choose and pay for a plan in workspace billing. An active subscription is required to use your workspace.'],
]

import prisma from '../prisma.js'
import { NotFoundError, PaymentRequiredError } from '../errors.js'
import { getWorkspaceForUser } from '../workspace.js'
import { resolveAccess } from './access.js'
import { DASHBOARD_PATH, PRICING_PATH, clientRequestContinuation, inviteContinuation } from './paths.js'

const subscriptionSelect = {
  plan: true,
  status: true,
  currentPeriodEnd: true,
  razorpaySubscriptionId: true,
}

export async function getWorkspaceBilling(workspaceId, db = prisma) {
  if (typeof workspaceId !== 'string' || !workspaceId.trim()) {
    throw new NotFoundError('Workspace not found.')
  }

  const subscription = await db.subscription.findUnique({
    where: { workspaceId },
    select: subscriptionSelect,
  })
  const plan = resolveAccess(subscription)
  return { plan, active: typeof plan === 'string' && plan !== 'FREE', status: subscription?.status ?? null }
}

export async function requireActiveSubscription(workspaceId, db = prisma) {
  const billing = await getWorkspaceBilling(workspaceId, db)
  if (!billing.active) throw new PaymentRequiredError()
  return billing
}

export async function getWorkspaceDestination(userId, db = prisma) {
  const membership = await getWorkspaceForUser(userId, db)
  if (!membership) return PRICING_PATH
  const billing = await getWorkspaceBilling(membership.workspaceId, db)
  return billing.active ? DASHBOARD_PATH : PRICING_PATH
}

export async function getSignInDestination(userId, callbackUrl, db = prisma) {
  const invite = inviteContinuation(callbackUrl)
  if (invite) return invite

  const destination = await getWorkspaceDestination(userId, db)
  return destination === DASHBOARD_PATH ? clientRequestContinuation(callbackUrl) ?? destination : destination
}

export async function requireProjectInWorkspace(projectId, workspaceId, db = prisma) {
  if (typeof projectId !== 'string' || !projectId) throw new NotFoundError('Project not found.')
  const project = await db.project.findUnique({
    where: { id: projectId, workspaceId },
    select: { id: true },
  })
  if (!project) throw new NotFoundError('Project not found.')
}

export function createWorkspaceRequestGuard({ authenticate, handleError, db = prisma }) {
  return (handler, { project = false } = {}) => async (request, context) => {
    try {
      const session = await authenticate()
      if (!session?.user?.id) return Response.json({ error: 'Unauthorized' }, { status: 401 })
      const membership = await getWorkspaceForUser(session.user.id, db)
      if (!membership) throw new PaymentRequiredError()
      await requireActiveSubscription(membership.workspaceId, db)
      if (project) await requireProjectInWorkspace((await context.params).id, membership.workspaceId, db)
      return await handler(request, context, { session, membership })
    } catch (error) {
      return handleError(error)
    }
  }
}

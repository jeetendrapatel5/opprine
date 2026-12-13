import { getServerSession } from 'next-auth'
import { redirect, notFound } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { requireWorkspaceMembership } from '@/lib/workspace'
import { NotFoundError, PaymentRequiredError } from '@/lib/errors'
import { handleApiError } from '@/lib/http-errors'
import { createWorkspaceRequestGuard, requireActiveSubscription, requireProjectInWorkspace } from './workspace-access'
import { PRICING_PATH } from './paths'

export { requireProjectInWorkspace }

export const withActiveSubscription = createWorkspaceRequestGuard({
  authenticate: () => getServerSession(authOptions),
  handleError: handleApiError,
})

export async function requirePaidDashboardWorkspace(userId, projectId) {
  try {
    const membership = await requireWorkspaceMembership(userId)
    await requireActiveSubscription(membership.workspaceId)
    if (projectId !== undefined) await requireProjectInWorkspace(projectId, membership.workspaceId)
    return membership
  } catch (error) {
    if (error instanceof PaymentRequiredError) redirect(PRICING_PATH)
    if (error instanceof NotFoundError) {
      if (projectId !== undefined) notFound()
      redirect(PRICING_PATH)
    }
    throw error
  }
}

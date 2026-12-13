import { withActiveSubscription } from '@/lib/billing/protect'
import { markProjectRequestSeen } from '@/lib/client-requests'

export const POST = withActiveSubscription(async (_request, { params }, { session, membership }) => {
  const { id: projectId, requestId } = await params
  const data = await markProjectRequestSeen({
    userId: session.user.id, workspaceId: membership.workspaceId, projectId, requestId,
  })
  return Response.json(data)
}, { project: true })

import { z } from 'zod'
import { withActiveSubscription } from '@/lib/billing/protect'
import { parseInput, readJsonBody } from '@/lib/client-request-validation'
import { decideProjectHoldRequest } from '@/lib/project-hold-requests'

const requestBody = z.strictObject({ decision: z.enum(['approve', 'decline']) })

export const PATCH = withActiveSubscription(async (request, { params }, { session, membership }) => {
  const { id: projectId, requestId } = await params
  const { decision } = parseInput(requestBody, await readJsonBody(request))
  const result = await decideProjectHoldRequest({
    projectId, requestId, decision,
    workspaceId: membership.workspaceId,
    actorId: session.user.id,
    actorName: session.user.name,
  })
  return Response.json(result, { headers: { 'Cache-Control': 'no-store' } })
}, { project: true })

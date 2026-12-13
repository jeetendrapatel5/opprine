import { z } from 'zod'
import { parseInput } from './client-request-validation.js'
import { ValidationError } from './errors.js'
import { holdProject, resumeProject } from './project-hold.js'

const holdBody = z.strictObject({ reason: z.string().nullish() })
const resumeBody = z.strictObject({})

async function readOptionalJson(request) {
  try {
    const body = await request.text()
    return body === '' ? {} : JSON.parse(body)
  } catch {
    throw new ValidationError('Request body must be valid JSON.')
  }
}

async function respondToHoldChange(request, { params }, { session, membership }, schema, change, db) {
  const input = parseInput(schema, await readOptionalJson(request))
  const { id: projectId } = await params
  const project = await change({
    workspaceId: membership.workspaceId,
    projectId,
    actorId: session.user.id,
    actorName: session.user.name,
    reason: input.reason,
  }, db)
  return Response.json(project, { headers: { 'Cache-Control': 'no-store' } })
}

export function handleProjectHold(request, context, access, db) {
  return respondToHoldChange(request, context, access, holdBody, holdProject, db)
}

export function handleProjectResume(request, context, access, db) {
  return respondToHoldChange(request, context, access, resumeBody, resumeProject, db)
}

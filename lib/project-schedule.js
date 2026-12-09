import { randomUUID } from 'node:crypto'
import { z } from 'zod'
import prisma from './prisma.js'
import { parseInput, readJsonBody } from './client-request-validation.js'
import { ForbiddenError, NotFoundError } from './errors.js'
import { requireProjectMembership } from './project.js'
import { recordActivity } from './project-activity.js'
import { can } from './project-permissions.js'
import { assertProjectDateOrder, optionalProjectDate } from './project-schedule-validation.js'

const scheduleBody = z.strictObject({
  startDate: optionalProjectDate,
  targetDeliveryDate: optionalProjectDate,
}).refine(
  (value) => value.startDate !== undefined || value.targetDeliveryDate !== undefined,
  'Include at least one project date.',
)

export async function handleProjectSchedule(request, { params }, { session, membership }, db = prisma) {
  const { id: projectId } = await params
  const { workspaceId } = membership
  const { role } = await requireProjectMembership(session.user.id, projectId, db, workspaceId)
  if (!can(role, 'manageProjectSettings')) {
    throw new ForbiddenError('You do not have permission to change project settings.')
  }

  const patch = parseInput(scheduleBody, await readJsonBody(request))
  const schedule = await db.$transaction(async (tx) => {
    // Serialize date edits so each partial update is checked against the latest saved pair.
    const [current] = await tx.$queryRaw`
      SELECT "startDate", "targetDeliveryDate" FROM "Project"
      WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId}
      FOR UPDATE
    `
    if (!current) throw new NotFoundError('Project not found.')

    const { startDate, targetDeliveryDate } = { ...current, ...patch }
    assertProjectDateOrder(startDate, targetDeliveryDate)
    if (startDate?.getTime() === current.startDate?.getTime() &&
        targetDeliveryDate?.getTime() === current.targetDeliveryDate?.getTime()) {
      return current
    }

    const updated = await tx.project.update({
      where: { id: projectId, workspaceId },
      data: patch,
      select: { startDate: true, targetDeliveryDate: true },
    })
    await recordActivity(tx, {
      projectId,
      type: 'PROJECT_SCHEDULE_UPDATED',
      actor: { type: 'USER', userId: session.user.id, name: session.user.name },
      entityId: projectId,
      externalId: randomUUID(),
    })
    return updated
  })

  return Response.json(schedule, { headers: { 'Cache-Control': 'no-store' } })
}

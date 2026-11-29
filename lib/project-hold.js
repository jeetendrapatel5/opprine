import { randomUUID } from 'node:crypto'
import prisma from './prisma.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.js'
import { requireProjectMembership } from './project.js'
import { can } from './project-permissions.js'
import { recordActivity } from './project-activity.js'
import { NOTIFICATION_TYPES } from './notifications/constants.js'
import { notify } from './notifications/triggers.js'

export const HOLD_REASON_MAX = 500
const IDENTIFIER = /^[a-zA-Z0-9_-]{1,128}$/

export function assertProjectNotOnHold(status) {
  if (status === 'ON_HOLD') {
    throw new ConflictError('This project is on hold. Try again after work resumes.')
  }
}

export async function lockProjectForWork(tx, { projectId, workspaceId }) {
  // Hold the project row through the child write so a hold cannot commit between the check and the write.
  const [project] = await tx.$queryRaw`
    SELECT "status"::text AS "status" FROM "Project"
    WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId}
    FOR SHARE
  `
  if (!project) throw new NotFoundError('Project not found.')
  assertProjectNotOnHold(project.status)
}

export function cleanHoldReason(reason) {
  if (reason == null) return null
  if (typeof reason !== 'string') throw new ValidationError('Hold reason must be text.')

  const text = reason.replace(/[\s\p{Cc}]+/gu, ' ').trim()
  if ([...text].length > HOLD_REASON_MAX) {
    throw new ValidationError(`Hold reason must be ${HOLD_REASON_MAX} characters or fewer.`)
  }
  return text || null
}

export async function writeProjectHoldChange(tx, { workspaceId, projectId, actorId, actorName, reason }, action) {
  if (![workspaceId, projectId, actorId].every((id) => typeof id === 'string' && IDENTIFIER.test(id))) {
    throw new ValidationError('Invalid project, workspace or user ID.')
  }

  const isHold = action === 'project:hold'
  const holdReason = isHold ? cleanHoldReason(reason) : null
  const type = isHold ? NOTIFICATION_TYPES.PROJECT_HELD : NOTIFICATION_TYPES.PROJECT_RESUMED
  const scope = { id: projectId, workspaceId }

  const { role } = await requireProjectMembership(actorId, projectId, tx, workspaceId)
  if (!can(role, action)) {
    throw new ForbiddenError('You do not have permission to change this project’s hold status.')
  }

  const project = await tx.project.findUnique({
    where: scope,
    select: { name: true, status: true, statusBeforeHold: true, updatedAt: true },
  })
  if (!project) throw new NotFoundError('Project not found.')
  if (isHold && project.status === 'ON_HOLD') throw new ConflictError('This project is already on hold.')
  if (!isHold && project.status !== 'ON_HOLD') throw new ConflictError('This project is not on hold.')
  if (!isHold && (!project.statusBeforeHold || project.statusBeforeHold === 'ON_HOLD')) {
    throw new ConflictError('This project has no previous status to restore.')
  }

  const occurredAt = new Date()
  const [updated] = await tx.project.updateManyAndReturn({
    where: { ...scope, status: project.status, updatedAt: project.updatedAt },
    data: isHold
      ? {
          status: 'ON_HOLD',
          statusBeforeHold: project.status,
          heldAt: occurredAt,
          heldById: actorId,
          holdReason,
        }
      : {
          status: project.statusBeforeHold,
          statusBeforeHold: null,
          heldAt: null,
          heldById: null,
          holdReason: null,
        },
    select: { id: true, status: true, statusBeforeHold: true, heldAt: true, heldById: true, holdReason: true },
  })
  if (!updated) throw new ConflictError('The project changed. Refresh and try again.')

  const transitionId = randomUUID()
  await recordActivity(tx, {
    projectId,
    type,
    actor: { type: 'USER', userId: actorId, name: actorName },
    entityId: projectId,
    occurredAt,
    externalId: transitionId,
  })
  return { updated, notification: { type, workspaceId, projectId, projectName: project.name, actorId, transitionId } }
}

export async function notifyProjectHoldChange({ type, ...payload }, db) {
  // The hold and activity are already committed if notification delivery fails.
  try {
    await notify(type, payload, db)
  } catch (error) {
    console.error('[project-hold] Notification failed:', error)
  }
}

async function changeProjectHold(input, action, db) {
  const { updated, notification } = await db.$transaction((tx) => writeProjectHoldChange(tx, input, action))
  await notifyProjectHoldChange(notification, db)
  return updated
}

export function holdProject(input, db = prisma) {
  return changeProjectHold(input, 'project:hold', db)
}

export function resumeProject(input, db = prisma) {
  return changeProjectHold(input, 'project:resume', db)
}

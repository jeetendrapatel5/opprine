import prisma from './prisma.js'
import { can } from './project-permissions.js'
import { requireProjectMembership } from './project.js'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.js'
import {
  assertProjectNotOnHold, cleanHoldReason, notifyProjectHoldChange, writeProjectHoldChange,
} from './project-hold.js'
import { recordActivity } from './project-activity.js'
import { NOTIFICATION_TYPES } from './notifications/constants.js'
import { notify } from './notifications/triggers.js'
import { sendEmail } from './email.js'
import { clientHoldDecisionEmail } from './emailTemplates.js'

const requestFields = { id: true, reason: true, createdAt: true }
const projectScope = ({ projectId, workspaceId }) => ({ projectId, project: { workspaceId } })
const isId = (id) => typeof id === 'string' && /^[A-Za-z0-9_-]{1,128}$/.test(id)
const isToken = (token) => typeof token === 'string' && token.length > 0 && token.length <= 200

async function requireHoldRequestPermission({ actorId, projectId, workspaceId }, action, db) {
  if (!isId(projectId) || !isId(workspaceId)) throw new NotFoundError('Project not found.')
  const { role } = await requireProjectMembership(actorId, projectId, db, workspaceId)
  if (!can(role, action)) throw new ForbiddenError('You do not have permission to manage hold requests on this project.')
}

async function lockProjectForHoldRequest(tx, { projectId, workspaceId }) {
  // Serialize pending requests and decisions with both direct holds and client writes.
  const [project] = await tx.$queryRaw`
    SELECT "name", "status"::text AS "status" FROM "Project"
    WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId}
    FOR UPDATE
  `
  if (!project) throw new NotFoundError('Project not found.')
  return project
}

export async function submitProjectHoldRequest({ token, reason }, db = prisma) {
  if (!isToken(token)) throw new NotFoundError('Invalid access token.')
  const client = await db.client.findUnique({
    where: { magicToken: token },
    select: { id: true, projectId: true, project: { select: { workspaceId: true } } },
  })
  if (!client) throw new NotFoundError('Invalid access token.')
  if (!can('CLIENT', 'project:hold-request:submit')) throw new ForbiddenError('Hold requests are unavailable.')
  const holdReason = cleanHoldReason(reason)
  if (!holdReason) throw new ValidationError('Enter a reason for your hold request.')

  const { projectId, project: { workspaceId } } = client
  const scope = { projectId, workspaceId }

  const { request, projectName } = await db.$transaction(async (tx) => {
    const project = await lockProjectForHoldRequest(tx, scope)
    const [currentClient] = await tx.$queryRaw`
      SELECT "name" FROM "Client"
      WHERE "id" = ${client.id} AND "projectId" = ${projectId} AND "magicToken" = ${token}
      FOR SHARE
    `
    if (!currentClient) throw new NotFoundError('Invalid access token.')
    assertProjectNotOnHold(project.status)
    const pending = await tx.projectHoldRequest.findFirst({
      where: { ...projectScope(scope), status: 'PENDING' },
      select: { id: true },
    })
    if (pending) throw new ConflictError('A hold request is already waiting for review.')

    const request = await tx.projectHoldRequest.create({
      data: { projectId, clientId: client.id, reason: holdReason },
      select: { id: true, status: true, createdAt: true },
    })
    await recordActivity(tx, {
      projectId,
      type: 'PROJECT_HOLD_REQUESTED',
      entityId: request.id,
      actor: { type: 'CLIENT', name: currentClient.name },
      occurredAt: request.createdAt,
    })
    return { request, projectName: project.name }
  })

  try {
    await notify(NOTIFICATION_TYPES.PROJECT_HOLD_REQUESTED, { ...scope, projectName, requestId: request.id }, db)
  } catch (error) {
    console.error('[hold-requests] Manager notification failed:', error)
  }
  return { status: request.status }
}

export async function getPortalHoldRequestStatus({ token, projectId, workspaceId }, db = prisma) {
  if (!isToken(token) || !isId(projectId) || !isId(workspaceId)) return null
  const request = await db.projectHoldRequest.findFirst({
    where: {
      projectId,
      project: { workspaceId, client: { magicToken: token } },
      client: { magicToken: token, projectId },
    },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    select: { status: true },
  })
  return request?.status ?? null
}

export async function getPendingProjectHoldRequest(scope, db = prisma) {
  await requireHoldRequestPermission(scope, 'project:hold-request:view', db)
  return db.projectHoldRequest.findFirst({
    where: { ...projectScope(scope), status: 'PENDING' },
    select: requestFields,
  })
}

export async function decideProjectHoldRequest(input, db = prisma, deliverEmail = sendEmail) {
  const { workspaceId, projectId, requestId, actorId, actorName, decision } = input
  if (decision !== 'approve' && decision !== 'decline') throw new ValidationError('Choose approve or decline.')
  if (!isId(requestId)) throw new ValidationError('Invalid hold request ID.')
  const approved = decision === 'approve'
  const scope = { ...projectScope(input), id: requestId }
  const { request, notification, client, projectName } = await db.$transaction(async (tx) => {
    await requireHoldRequestPermission(input, 'project:hold-request:decide', tx)
    const project = await lockProjectForHoldRequest(tx, input)
    const current = await tx.projectHoldRequest.findFirst({
      where: scope,
      select: { reason: true, clientId: true, status: true },
    })
    if (!current) throw new NotFoundError('Hold request not found.')
    if (current.status !== 'PENDING') throw new ConflictError('This hold request has already been decided.')

    const decidedAt = new Date()
    const [request] = await tx.projectHoldRequest.updateManyAndReturn({
      where: { ...scope, status: 'PENDING' },
      data: { status: approved ? 'APPROVED' : 'DECLINED', decidedById: actorId, decidedAt },
      select: { id: true, status: true, decidedAt: true },
    })
    if (!request) throw new ConflictError('This hold request has already been decided.')

    await recordActivity(tx, {
      projectId,
      type: approved ? 'PROJECT_HOLD_REQUEST_APPROVED' : 'PROJECT_HOLD_REQUEST_DECLINED',
      entityId: requestId,
      actor: { type: 'USER', userId: actorId, name: actorName },
      occurredAt: decidedAt,
    })
    const hold = approved ? await writeProjectHoldChange(tx, { ...input, reason: current.reason }, 'project:hold') : null
    const client = current.clientId ? await tx.client.findUnique({
      where: { id: current.clientId, projectId, project: { workspaceId } },
      select: { email: true, name: true, magicToken: true },
    }) : null
    return { request, notification: hold?.notification, client, projectName: project.name }
  })

  if (notification) await notifyProjectHoldChange(notification, db)
  const base = process.env.NEXTAUTH_URL
  if (client?.email && base) {
    try {
      const { subject, html } = clientHoldDecisionEmail({
        clientName: client.name,
        projectName,
        approved,
        portalUrl: `${base.replace(/\/+$/, '')}/portal/${encodeURIComponent(client.magicToken)}`,
      })
      await deliverEmail({ to: client.email, subject, html })
    } catch (error) {
      console.error('[hold-requests] Client notification failed:', error)
    }
  }
  return request
}

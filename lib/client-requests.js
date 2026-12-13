// lib/client-requests.js
//
// ALL database logic for client requests. Routes (and, later, pages) call the
// functions in this file and nothing else - same rule lib/project.js and
// lib/workspace.js follow for their tables. That keeps the security rules in
// ONE place instead of re-implemented in every route.
//
// TWO KINDS OF CALLER
// -------------------
//  1. STAFF (logged in with NextAuth): they act on a project they belong to.
//     Every staff function first calls requireProjectMembership() and then
//     can(role, ...) from lib/project-permissions.js.
//
//  2. THE CLIENT (no account, only a magic-link token): the token is their
//     only credential. Every portal function starts with
//     resolvePortalClient(token), which turns the token into the client and
//     their ONE project. Everything after that is scoped to that project.
//
// THE RULE THAT STOPS CROSS-PROJECT LEAKS
// ----------------------------------------
// A request id taken from a URL or body is NEVER trusted on its own. Every
// query that uses one ALSO filters by projectId - where the projectId comes
// from the staff member's membership or from the portal token, never from
// the request. Someone who guesses another project's request id therefore
// gets "not found", exactly like an id that doesn't exist.
//
// STATE MACHINE
// -------------
//   OPEN --(client answers)--> SUBMITTED --(staff accepts)--> ACCEPTED
//    |                              |
//    +--------(staff cancels)-------+--> CANCELLED
//
// Every transition is ONE conditional UPDATE (`where: { status: <expected> }`),
// so two people clicking at the same moment can't both succeed: the second
// update matches zero rows and gets a clean 409.

import prisma from './prisma.js'
import {
  NotFoundError,
  ForbiddenError,
  ValidationError,
  ConflictError,
  LimitExceededError,
} from './errors.js'
import { requireProjectMembership } from './project.js'
import { can } from './project-permissions.js'
import { notify } from './notifications/triggers.js'
import { assertProjectNotOnHold, lockProjectForWork } from './project-hold.js'
import { clientRequestHref, NOTIFICATION_TYPES } from './notifications/constants.js'
import { markClientAnswerNotificationRead } from './notifications/service.js'
import { sendEmail } from './email.js'
import { clientRequestsEmail, clientRequestSubmittedEmail } from './emailTemplates.js'
import { recordActivity, recordActivities } from './project-activity.js'
import { computeBlockedSummary, groupBlockedByMilestone } from './blocked-time.js'
import {
  checkUploadBodySize, defaultRemover, defaultUploader, FILE_ACCEPT_ATTRIBUTE,
  getFilesFromUpload, readAndValidateFiles, readUploadPart,
} from './client-request-files.js'
import { UPLOAD_PART_BYTES } from './client-request-upload.js'
import { getEffectivePlan } from './billing/entitlements.js'
import { getLimit } from './billing/plans.js'
import {
  parseInput,
  createRequestsSchema,
  updateRequestSchema,
  answerSchemaFor,
} from './client-request-validation.js'

// Soft safety limit (two simultaneous creates could overshoot it slightly -
// fine for a guard against runaway data, not a billing limit).
export const MAX_ACTIVE_REQUESTS_PER_PROJECT = 50

// Most rows one list call returns. A project with more than this many
// requests in its whole history would need pagination - not a realistic
// case for this product today.
const LIST_LIMIT = 500

// ── What we read ────────────────────────────────────────────────────────────
// Explicit selects only (never `include`/whole rows), so a column added to the
// table later can't leak to the client by accident.

const STAFF_SCALARS = {
  id: true,
  projectId: true,
  milestoneId: true,
  title: true,
  instructions: true,
  type: true,
  blocksWork: true,
  dueDate: true,
  status: true,
  answerText: true,
  approved: true,
  fileUrl: true,
  fileName: true,
  fileType: true,
  fileSize: true,
  createdAt: true,
  firstViewedAt: true,
  submittedAt: true,
  acceptedAt: true,
  cancelledAt: true,
  updatedAt: true,
  remindersSent: true,
  lastRemindedAt: true,
  createdByUserId: true,
}

const REQUEST_FILE_SELECT = { fileName: true, fileSize: true, fileType: true, fileUrl: true }
const ADDITIONAL_FILES_SELECT = {
  orderBy: { position: 'asc' },
  select: REQUEST_FILE_SELECT,
}

const STAFF_SELECT = {
  ...STAFF_SCALARS,
  additionalFiles: ADDITIONAL_FILES_SELECT,
  milestone: { select: { id: true, title: true } },
  createdBy: { select: { id: true, name: true } },
}

// What the CLIENT may see. Deliberately absent: blocksWork, reminder
// counters, who created it, internal timestamps.
const PORTAL_SELECT = {
  id: true,
  title: true,
  instructions: true,
  type: true,
  dueDate: true,
  status: true,
  answerText: true,
  approved: true,
  fileName: true,
  fileSize: true,
  additionalFiles: {
    orderBy: { position: 'asc' },
    select: { fileName: true, fileSize: true },
  },
  createdAt: true,
  submittedAt: true,
  milestone: { select: { id: true, title: true } },
}

const buildPortalUrl = (magicToken) => {
  const base = process.env.NEXTAUTH_URL
  return base ? `${base.replace(/\/+$/, '')}/portal/${magicToken}` : null
}

// Project-timeline support (see lib/project-activity.js). Every request state
// change below is saved in the SAME transaction as its timeline event, so the
// timeline can never miss a change or show one that did not happen.
//
// `db` is normally the shared prisma client. It may already BE a transaction
// client (which has no $transaction method); then we simply use it as is.
const inTransaction = (db, fn) =>
  typeof db.$transaction === 'function' ? db.$transaction(fn) : fn(db)

// The small snapshot every request event carries. Never the client's answer:
// that stays in ClientRequest.
const requestEventMetadata = (row) => ({
  requestTitle: row.title,
  requestType: row.type,
  blocksWork: row.blocksWork,
  milestoneId: row.milestoneId,
})

async function requireRequestPermission(userId, projectId, action, db, workspaceId) {
  const { role } = await requireProjectMembership(userId, projectId, db, workspaceId)
  if (!can(role, action)) {
    throw new ForbiddenError(
      action === 'manageClientRequests'
        ? 'You do not have permission to manage client requests on this project.'
        : 'You do not have permission to view client requests on this project.'
    )
  }
  return role
}

// ═════════════════════════════════════════════════════════════════════════════
// STAFF SIDE
// ═════════════════════════════════════════════════════════════════════════════

// Creates one or more requests in a single INSERT (so it's all-or-nothing) and
// sends the client ONE email for the whole batch - five requests must not mean
// five emails.
//
// Returns { requests, emailSent }. A failed email never fails the creation:
// the requests exist and the client will see them in the portal, so the caller
// just gets emailSent: false and can tell the user.
export async function createClientRequests({ userId, projectId, input }, db = prisma) {
  await requireRequestPermission(userId, projectId, 'manageClientRequests', db)
  const data = parseInput(createRequestsSchema, input)

  const project = await db.project.findUnique({
    where: { id: projectId },
    select: {
      name: true,
      status: true,
      client: { select: { name: true, email: true, magicToken: true } },
    },
  })
  if (!project) throw new NotFoundError('Project not found.')

  // Project.client is optional in the schema. Without a client there is
  // nobody to ask (no email, no portal link).
  if (!project.client) {
    throw new ValidationError('Add a client to this project before sending requests.')
  }

  // The milestone must belong to THIS project - otherwise a member of
  // project A could attach requests to project B's milestone.
  if (data.milestoneId) {
    const milestone = await db.milestone.findFirst({
      where: { id: data.milestoneId, projectId },
      select: { id: true },
    })
    if (!milestone) throw new NotFoundError('Milestone not found.')
  }

  const active = await db.clientRequest.count({
    where: { projectId, status: { in: ['OPEN', 'SUBMITTED'] } },
  })
  if (active + data.requests.length > MAX_ACTIVE_REQUESTS_PER_PROJECT) {
    throw new LimitExceededError(
      `A project can have at most ${MAX_ACTIVE_REQUESTS_PER_PROJECT} active requests. Accept or cancel some before adding more.`
    )
  }

  // Needed for the timeline (and for the email below).
  const actor = await db.user.findUnique({ where: { id: userId }, select: { name: true } })

  // One INSERT for all requests, plus one timeline event per request, in one
  // transaction: all of it is saved, or none of it.
  const created = await inTransaction(db, async (tx) => {
    const rows = await tx.clientRequest.createManyAndReturn({
      data: data.requests.map((r) => ({
        projectId,
        milestoneId: data.milestoneId,
        title: r.title,
        instructions: r.instructions,
        type: r.type,
        blocksWork: r.blocksWork,
        dueDate: r.dueDate,
        createdByUserId: userId,
      })),
      select: STAFF_SCALARS,
    })

    await recordActivities(
      tx,
      rows.map((r) => ({
        projectId,
        type: 'CLIENT_REQUEST_CREATED',
        actor: { type: 'USER', userId, name: actor?.name },
        entityId: r.id,
        occurredAt: r.createdAt,
        metadata: requestEventMetadata(r),
      }))
    )

    return rows
  })

  let emailSent = false
  if (data.notifyClient && project.client.email && project.status !== 'ON_HOLD') {
    const portalUrl = buildPortalUrl(project.client.magicToken)
    if (!portalUrl) {
      console.error('[client-requests] NEXTAUTH_URL is not set - cannot build the portal link, skipping email.')
    } else {
      const { subject, html } = clientRequestsEmail({
        clientName: project.client.name,
        freelancerName: actor?.name ?? 'Your project team',
        projectName: project.name,
        requests: created.map((r) => ({ title: r.title, dueDate: r.dueDate })),
        portalUrl,
      })
      // Awaited on purpose: on serverless hosts, work left running after the
      // response is sent can be cut off. sendEmail() never throws.
      const result = await sendEmail({ to: project.client.email, subject, html })
      emailSent = result.success
    }
  }

  return { requests: created, emailSent }
}

function staffProjectScope(projectId, workspaceId) {
  if (!workspaceId) throw new NotFoundError('Project not found.')
  return { projectId, project: { workspaceId } }
}

export async function listProjectRequests({ userId, workspaceId, projectId, requestId }, db = prisma) {
  const where = staffProjectScope(projectId, workspaceId)
  await requireRequestPermission(userId, projectId, 'viewClientRequests', db, workspaceId)

  const select = { ...STAFF_SELECT, reads: { where: { userId }, select: { userId: true }, take: 1 } }
  const rows = await db.clientRequest.findMany({
    where,
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LIST_LIMIT,
    select,
  })

  // Shared links can point to an answer older than the usual list.
  const target = requestId && requestId.length <= 128 && !rows.some((row) => row.id === requestId)
    ? await db.clientRequest.findFirst({ where: { ...where, id: requestId }, select })
    : null
  const requests = (target ? [...rows, target] : rows).map(({ reads, ...row }) => ({
    ...row,
    answerSeen: !row.submittedAt || reads.length > 0,
  }))
  return { requests, blocked: groupBlockedByMilestone(rows) }
}

export async function countUnseenProjectRequests({ userId, workspaceId, projectId }, db = prisma) {
  const where = staffProjectScope(projectId, workspaceId)
  await requireRequestPermission(userId, projectId, 'viewClientRequests', db, workspaceId)
  return db.clientRequest.count({
    where: { ...where, submittedAt: { not: null }, reads: { none: { userId } } },
  })
}

async function recordStaffAnswerSeen({ userId, workspaceId, projectId, requestId }, db) {
  await db.clientRequestRead.createMany({ data: [{ requestId, userId }], skipDuplicates: true })
  return markClientAnswerNotificationRead({ userId, workspaceId, projectId, requestId }, db)
}

export async function markProjectRequestSeen({ userId, workspaceId, projectId, requestId }, db = prisma) {
  const where = staffProjectScope(projectId, workspaceId)
  await requireRequestPermission(userId, projectId, 'viewClientRequests', db, workspaceId)

  try {
    return await inTransaction(db, async (tx) => {
      const request = await tx.clientRequest.findFirst({
        where: { ...where, id: requestId, submittedAt: { not: null } },
        select: { id: true },
      })
      if (!request) throw new NotFoundError('This client answer is no longer available.')
      const notificationRead = await recordStaffAnswerSeen({ userId, workspaceId, projectId, requestId: request.id }, tx)
      return { id: request.id, answerSeen: true, notificationRead }
    })
  } catch (err) {
    if (err.code === 'P2003') throw new NotFoundError('This client answer is no longer available.')
    throw err
  }
}

export async function getProjectRequestDownload({ userId, workspaceId, projectId, requestId }, db = prisma) {
  if (!workspaceId) throw new NotFoundError('Project not found.')
  await requireRequestPermission(userId, projectId, 'viewClientRequests', db, workspaceId)

  const answer = await db.clientRequest.findFirst({
    where: {
      id: requestId,
      projectId,
      project: { workspaceId },
      type: 'FILE',
      OR: [
        { status: { in: ['SUBMITTED', 'ACCEPTED'] } },
        { status: 'CANCELLED', submittedAt: { not: null } },
      ],
    },
    select: { title: true, ...REQUEST_FILE_SELECT, additionalFiles: ADDITIONAL_FILES_SELECT },
  })
  if (!answer) throw new NotFoundError('File answer not found.')

  const { title, additionalFiles, ...first } = answer
  return { title, files: [first, ...additionalFiles] }
}

const conflictMessage = (action, status) => {
  if (action === 'accept') {
    return status === 'OPEN'
      ? 'The client has not answered this request yet.'
      : `This request is already ${status.toLowerCase()}.`
  }
  if (action === 'cancel') return `This request is already ${status.toLowerCase()}.`
  return 'Only requests that are still waiting on the client can be edited.'
}

// accept | cancel | update. Each is a single conditional UPDATE (see the
// state machine at the top of this file); zero rows matched means either the
// request isn't in this project (404) or it's in the wrong state (409).
export async function updateClientRequest({ userId, workspaceId, projectId, requestId, input }, db = prisma) {
  const scope = { ...staffProjectScope(projectId, workspaceId), id: requestId }
  await requireRequestPermission(userId, projectId, 'manageClientRequests', db, workspaceId)
  const data = parseInput(updateRequestSchema, input)

  const now = new Date()

  // Accepting and cancelling are timeline events; editing is not.
  const eventType =
    data.action === 'accept'
      ? 'CLIENT_REQUEST_ACCEPTED'
      : data.action === 'cancel'
        ? 'CLIENT_REQUEST_CANCELLED'
        : null

  // The change and its event are saved together. `result.count` is what tells
  // us the change really happened, so a request that was already accepted or
  // cancelled (a double click, a stale page) records nothing.
  return inTransaction(db, async (tx) => {
    let result
    if (data.action === 'accept') {
      result = await tx.clientRequest.updateMany({
        where: { ...scope, status: 'SUBMITTED' },
        data: { status: 'ACCEPTED', acceptedAt: now },
      })
    } else if (data.action === 'cancel') {
      result = await tx.clientRequest.updateMany({
        where: { ...scope, status: { in: ['OPEN', 'SUBMITTED'] } },
        data: { status: 'CANCELLED', cancelledAt: now },
      })
    } else {
      const patch = {}
      if (data.title !== undefined) patch.title = data.title
      if (data.instructions !== undefined) patch.instructions = data.instructions || null
      if (data.dueDate !== undefined) patch.dueDate = data.dueDate
      result = await tx.clientRequest.updateMany({
        where: { ...scope, status: 'OPEN' },
        data: patch,
      })
    }

    if (result.count === 0) {
      const existing = await tx.clientRequest.findFirst({ where: scope, select: { status: true } })
      if (!existing) throw new NotFoundError('Request not found.')
      throw new ConflictError(conflictMessage(data.action, existing.status))
    }

    const row = await tx.clientRequest.findFirst({ where: scope, select: STAFF_SELECT })

    if (eventType) {
      if (row.submittedAt) await recordStaffAnswerSeen({ userId, workspaceId, projectId, requestId: row.id }, tx)
      const actor = await tx.user.findUnique({ where: { id: userId }, select: { name: true } })
      await recordActivity(tx, {
        projectId,
        type: eventType,
        actor: { type: 'USER', userId, name: actor?.name },
        entityId: requestId,
        occurredAt: now,
        metadata: requestEventMetadata(row),
      })
    }

    return row
  })
}

// ═════════════════════════════════════════════════════════════════════════════
// PORTAL SIDE (the client, identified only by their magic-link token)
// ═════════════════════════════════════════════════════════════════════════════

// Token -> { id, name, email, projectId, project: {...} }.
// EVERY portal function starts here. Invalid, unknown and malformed tokens all
// look identical (404), so nothing can be learned by probing.
//
// Kept as the single place that understands tokens on purpose: if magic
// tokens are ever hardened (longer random value, expiry, hashing), this one
// function is where it changes.
export async function resolvePortalClient(token, db = prisma) {
  if (typeof token !== 'string' || token.length === 0 || token.length > 200) {
    throw new NotFoundError('Invalid access token.')
  }

  const client = await db.client.findUnique({
    where: { magicToken: token },
    select: {
      id: true,
      name: true,
      email: true,
      projectId: true,
      project: {
        select: {
          id: true,
          name: true,
          workspaceId: true,
          status: true,
          user: { select: { name: true, email: true } },
        },
      },
    },
  })
  if (!client) throw new NotFoundError('Invalid access token.')
  return client
}

// Strips a row down to exactly what the portal may show.
const toPortalRequest = (row) => ({
  id: row.id,
  title: row.title,
  instructions: row.instructions,
  type: row.type,
  dueDate: row.dueDate,
  status: row.status,
  answerText: row.answerText,
  approved: row.approved,
  fileName: row.fileName,
  fileSize: row.fileSize,
  additionalFiles: row.additionalFiles?.map(({ fileName, fileSize }) => ({ fileName, fileSize })) ?? [],
  createdAt: row.createdAt,
  submittedAt: row.submittedAt,
  milestone: row.milestone,
})

// What the client sees: their requests (cancelled ones are hidden) and the
// same project-wide blocked-time number the team sees.
//   { requests: [...], blocked: { blockedDays, openBlockingCount, oldestOpenSince } }
export async function listPortalRequests(token, db = prisma) {
  const client = await resolvePortalClient(token, db)

  const rows = await db.clientRequest.findMany({
    where: { projectId: client.projectId, project: { workspaceId: client.project.workspaceId } },
    orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
    take: LIST_LIMIT,
    select: { ...PORTAL_SELECT, blocksWork: true, cancelledAt: true },
  })

  // Computed over ALL rows (cancelled included) so the client and the team
  // are always looking at the same number.
  const { blockedDays, openBlockingCount, oldestOpenSince } = computeBlockedSummary(rows)

  return {
    requests: rows.filter((r) => r.status !== 'CANCELLED').map(toPortalRequest),
    blocked: { blockedDays, openBlockingCount, oldestOpenSince },
    uploadLimitBytes: rows.some((row) => row.type === 'FILE' && row.status === 'OPEN')
      ? await getClientRequestUploadLimit(client.project.workspaceId, db)
      : null,
    fileAccept: FILE_ACCEPT_ATTRIBUTE,
  }
}

// Records that the client opened the portal while requests were waiting.
// Meant to be called by the portal PAGE (not by a GET API route, so a plain
// read never has a side effect). Only fills the field the first time.
export async function markRequestsViewed(token, db = prisma) {
  const client = await resolvePortalClient(token, db)
  const result = await db.clientRequest.updateMany({
    where: { projectId: client.projectId, status: 'OPEN', firstViewedAt: null },
    data: { firstViewedAt: new Date() },
  })
  return { updated: result.count }
}

// Tells the team a request was answered: an in-app notification plus an email
// to the project owner. The answer is already saved when this runs, so NOTHING
// in here may make the caller fail: each step handles its own errors.
async function notifyTeamOfAnswer(client, request, db) {
  try {
    await notify(
      NOTIFICATION_TYPES.CLIENT_REQUEST_SUBMITTED,
      {
        workspaceId: client.project.workspaceId,
        projectId: client.projectId,
        projectName: client.project.name,
        request: { id: request.id, title: request.title },
        clientName: client.name,
      },
      db
    )
  } catch (err) {
    console.error('[client-requests] Failed to create the in-app notification:', err)
  }

  const owner = client.project.user
  const base = process.env.NEXTAUTH_URL
  if (owner?.email && base) {
    const { subject, html } = clientRequestSubmittedEmail({
      freelancerName: owner.name,
      clientName: client.name,
      projectName: client.project.name,
      requestTitle: request.title,
      dashboardUrl: `${base.replace(/\/+$/, '')}${clientRequestHref(client.projectId, request.id)}`,
    })
    await sendEmail({ to: owner.email, subject, html })
  }
}

// The timeline event for "the client answered". Shared by the text and file
// versions below. Never includes the answer itself.
const recordAnswerSubmitted = (tx, client, request, occurredAt) =>
  recordActivity(tx, {
    projectId: client.projectId,
    type: 'CLIENT_REQUEST_SUBMITTED',
    actor: { type: 'CLIENT', name: client.name },
    entityId: request.id,
    occurredAt,
    metadata: requestEventMetadata(request),
  })

// The client answers one request.
export async function submitPortalRequest({ token, requestId, input }, db = prisma) {
  const client = await resolvePortalClient(token, db)
  const projectScope = { projectId: client.projectId, workspaceId: client.project.workspaceId }
  const scope = { id: requestId, projectId: projectScope.projectId, project: { workspaceId: projectScope.workspaceId } }

  const request = await db.clientRequest.findFirst({
    where: scope,
    select: { id: true, title: true, type: true, status: true, blocksWork: true, milestoneId: true },
  })
  // Cancelled requests are invisible to the client, so they are "not found".
  if (!request || request.status === 'CANCELLED') throw new NotFoundError('Request not found.')
  assertProjectNotOnHold(client.project.status)
  if (request.status !== 'OPEN') {
    throw new ConflictError('This request has already been answered.')
  }

  const answer = parseInput(answerSchemaFor(request.type), input)

  // The conditional update is what makes "answer exactly once" true even if
  // the client double-clicks or two tabs submit together.
  const submittedAt = new Date()
  const result = await inTransaction(db, async (tx) => {
    await lockProjectForWork(tx, projectScope)
    const r = await tx.clientRequest.updateMany({
      where: { ...scope, status: 'OPEN' },
      data: {
        status: 'SUBMITTED',
        submittedAt,
        answerText: answer.answerText ?? null,
        approved: request.type === 'APPROVAL' ? answer.approved : null,
      },
    })
    // Only when the answer was really saved (not when we lost a race).
    if (r.count > 0) await recordAnswerSubmitted(tx, client, request, submittedAt)
    return r
  })
  if (result.count === 0) {
    throw new ConflictError('This request has already been answered.')
  }

  await notifyTeamOfAnswer(client, request, db)

  const updated = await db.clientRequest.findFirst({ where: scope, select: PORTAL_SELECT })
  return toPortalRequest(updated)
}

// Best-effort removal of an upload that ended up not being used.
async function discardUpload(remover, stored, ext) {
  try {
    await remover({ publicId: stored.publicId, ext })
  } catch (err) {
    console.error('[client-requests] Could not delete an unused upload:', stored.publicId, err)
  }
}

const UPLOAD_TTL_MS = 15 * 60 * 1000

async function getClientRequestUploadLimit(workspaceId, db) {
  return getLimit(await getEffectivePlan(workspaceId, db), 'maxClientRequestUploadBytes')
}

export function clearExpiredClientRequestUploads(db = prisma) {
  return db.clientRequestUpload.deleteMany({ where: { expiresAt: { lte: new Date() } } })
}

// One temporary upload per request, with parts serialized by the request row lock.
async function stageUploadPart({ part, contentType, bytes, projectScope, scope, limit }, db) {
  if ((!part.final && bytes.length !== UPLOAD_PART_BYTES) || (part.offset === 0 && part.final)) {
    throw new ValidationError('The upload parts are incomplete. Please try again.')
  }
  return inTransaction(db, async (tx) => {
    await lockProjectForWork(tx, projectScope)
    const [active] = await tx.$queryRaw`
      SELECT r."id" FROM "ClientRequest" r JOIN "Project" p ON p."id" = r."projectId"
      WHERE r."id" = ${scope.id} AND p."id" = ${projectScope.projectId}
        AND p."workspaceId" = ${projectScope.workspaceId} AND r."status" = 'OPEN' AND r."type" = 'FILE'
      FOR UPDATE OF r
    `
    if (!active) throw new ConflictError('This request is no longer open.')

    const where = { requestId: active.id, request: scope }
    const now = Date.now()
    const expiresAt = new Date(now + UPLOAD_TTL_MS)
    if (part.offset === 0) {
      await tx.clientRequestUpload.deleteMany({ where })
      await tx.clientRequestUpload.create({
        data: { requestId: active.id, uploadId: part.uploadId, contentType, body: bytes, expiresAt },
      })
      return null
    }

    const current = await tx.clientRequestUpload.findFirst({
      where: { ...where, uploadId: part.uploadId, expiresAt: { gt: new Date(now) } },
    })
    if (!current || current.body.byteLength !== part.offset || current.contentType !== contentType) {
      throw new ValidationError('The upload was interrupted. Please try again.')
    }
    const size = current.body.byteLength + bytes.length
    checkUploadBodySize(size, limit)
    const body = Buffer.concat([current.body, bytes], size)
    if (part.final) {
      await tx.clientRequestUpload.deleteMany({ where })
      return body
    }
    await tx.clientRequestUpload.updateMany({ where, data: { body, expiresAt } })
    return null
  })
}

// Validate the whole answer before storing any files. Only one submission can win.
export async function submitPortalFileRequest(
  { token, requestId, file, files, uploadRequest, part, uploader = defaultUploader, remover = defaultRemover },
  db = prisma
) {
  const client = await resolvePortalClient(token, db)
  const projectScope = { projectId: client.projectId, workspaceId: client.project.workspaceId }
  const scope = { id: requestId, projectId: projectScope.projectId, project: { workspaceId: projectScope.workspaceId } }

  const request = await db.clientRequest.findFirst({
    where: scope,
    select: { id: true, title: true, type: true, status: true, blocksWork: true, milestoneId: true },
  })
  if (!request || request.status === 'CANCELLED') throw new NotFoundError('Request not found.')
  assertProjectNotOnHold(client.project.status)
  if (request.status !== 'OPEN') throw new ConflictError('This request has already been answered.')
  if (request.type !== 'FILE') {
    throw new ValidationError('This request is answered in writing, not with a file.')
  }

  const limit = await getClientRequestUploadLimit(projectScope.workspaceId, db)
  if (uploadRequest) {
    const contentType = uploadRequest.headers.get('content-type')
    if (contentType?.split(';')[0].trim().toLowerCase() !== 'multipart/form-data') {
      throw new ValidationError('Please choose files to upload.')
    }
    const bytes = await readUploadPart(uploadRequest, limit, Boolean(part))
    const body = part ? await stageUploadPart({ part, contentType, bytes, projectScope, scope, limit }, db) : bytes
    if (body === null) return null
    files = await getFilesFromUpload(body, contentType)
  }
  const checked = await readAndValidateFiles(files ?? [file], limit)

  const stored = []
  let updated
  try {
    const parallelUploads = 4
    for (let start = 0; start < checked.length; start += parallelUploads) {
      const uploads = await Promise.allSettled(checked.slice(start, start + parallelUploads).map(async (entry) => {
        const asset = await uploader({
          buffer: entry.buffer,
          projectId: client.projectId,
          requestId: request.id,
          ext: entry.ext,
        })
        return {
          ext: entry.ext,
          data: {
            fileUrl: asset.url,
            filePublicId: asset.publicId,
            fileName: entry.fileName,
            fileType: entry.mime,
            fileSize: entry.buffer.length,
          },
        }
      }))
      for (const upload of uploads) {
        if (upload.status === 'fulfilled') stored.push(upload.value)
      }
      const failed = uploads.find((upload) => upload.status === 'rejected')
      if (failed) throw failed.reason
    }

    const submittedAt = new Date()
    updated = await inTransaction(db, async (tx) => {
      await lockProjectForWork(tx, projectScope)
      const r = await tx.clientRequest.updateMany({
        where: { ...scope, status: 'OPEN' },
        data: {
          status: 'SUBMITTED',
          submittedAt,
          ...stored[0].data,
        },
      })
      if (r.count === 0) throw new ConflictError('This request has already been answered.')
      if (stored.length > 1) {
        await tx.clientRequestFile.createMany({
          data: stored.slice(1).map(({ data }, index) => ({ ...data, requestId: request.id, position: index + 1 })),
        })
      }
      await tx.clientRequestUpload.deleteMany({ where: { requestId: request.id, request: scope } })
      await recordAnswerSubmitted(tx, client, request, submittedAt)
      return tx.clientRequest.findFirst({ where: scope, select: PORTAL_SELECT })
    })
  } catch (err) {
    await Promise.all(stored.map(({ data, ext }) => discardUpload(remover, { publicId: data.filePublicId }, ext)))
    throw err
  }

  await notifyTeamOfAnswer(client, request, db)

  return toPortalRequest(updated)
}

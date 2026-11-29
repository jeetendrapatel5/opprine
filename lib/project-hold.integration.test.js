import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { after, before } from 'node:test'
import { setTimeout as delay } from 'node:timers/promises'
import { PrismaClient } from '@prisma/client'
import { PrismaPg } from '@prisma/adapter-pg'
import { Pool } from 'pg'

// Point this at a disposable PostgreSQL database with the migrations applied.
const url = process.env.PROJECT_HOLD_TEST_DATABASE_URL
const options = { skip: url ? false : 'PROJECT_HOLD_TEST_DATABASE_URL is not set' }
let db
let pool
let createWorkspaceRequestGuard, handleApiError, holdProject, lockProjectForWork
let handleProjectHold, handleProjectResume
let submitProjectHoldRequest, decideProjectHoldRequest, getPendingProjectHoldRequest, getPortalHoldRequestStatus

before(async () => {
  if (!url) return
  process.env.DATABASE_URL ??= url
  process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
  process.env.NEXTAUTH_URL ??= 'http://localhost:3000'
  ;({ createWorkspaceRequestGuard } = await import('./billing/workspace-access.js'))
  ;({ handleApiError } = await import('./http-errors.js'))
  ;({ holdProject, lockProjectForWork } = await import('./project-hold.js'))
  ;({ handleProjectHold, handleProjectResume } = await import('./project-hold-api.js'))
  ;({ submitProjectHoldRequest, decideProjectHoldRequest, getPendingProjectHoldRequest, getPortalHoldRequestStatus } =
    await import('./project-hold-requests.js'))
  pool = new Pool({ connectionString: url })
  db = new PrismaClient({ adapter: new PrismaPg(pool) })
})

after(async () => {
  await db?.$disconnect()
  await pool?.end()
})

async function seed(t) {
  const suffix = randomUUID()
  const fixture = await db.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({
      data: { name: 'Hold integration', subscription: { create: { plan: 'STARTER' } } },
    })
    const otherWorkspace = await tx.workspace.create({ data: { name: 'Other hold integration workspace' } })
    const owner = await tx.user.create({ data: {
      name: 'Owner', email: `hold-owner-${suffix}@example.invalid`, password: 'fixture',
      activeWorkspaceId: workspace.id,
    } })
    const contributor = await tx.user.create({ data: {
      name: 'Contributor', email: `hold-contributor-${suffix}@example.invalid`, password: 'fixture',
      activeWorkspaceId: workspace.id,
    } })
    await tx.workspaceMember.createMany({ data: [
      { userId: owner.id, workspaceId: workspace.id, role: 'OWNER' },
      { userId: owner.id, workspaceId: otherWorkspace.id, role: 'OWNER' },
      { userId: contributor.id, workspaceId: workspace.id, role: 'MEMBER' },
    ] })
    const project = await tx.project.create({ data: {
      name: 'Website', userId: owner.id, workspaceId: workspace.id, status: 'COMPLETED',
      members: { create: { userId: contributor.id, role: 'CONTRIBUTOR' } },
    } })
    const otherProject = await tx.project.create({
      data: { name: 'Other project', userId: owner.id, workspaceId: otherWorkspace.id },
    })
    return { owner, contributor, workspace, otherWorkspace, project, otherProject }
  })

  const { owner, contributor, workspace, otherWorkspace, project, otherProject } = fixture
  t.after(async () => {
    await db.$transaction([
      db.project.deleteMany({ where: { id: project.id, workspaceId: workspace.id } }),
      db.project.deleteMany({ where: { id: otherProject.id, workspaceId: otherWorkspace.id } }),
      db.workspace.deleteMany({ where: { id: { in: [workspace.id, otherWorkspace.id] } } }),
      db.user.deleteMany({ where: { id: { in: [owner.id, contributor.id] } } }),
    ])
  })
  return {
    ...fixture,
    input: { actorId: owner.id, actorName: owner.name, workspaceId: workspace.id, projectId: project.id },
  }
}

function post(handler, user, projectId, body) {
  const wrap = createWorkspaceRequestGuard({
    authenticate: async () => user ? { user } : null,
    handleError: handleApiError,
    db,
  })
  const route = wrap((request, context, access) => handler(request, context, access, db), { project: true })
  const request = new Request('http://localhost', {
    method: 'POST', body: body === undefined ? undefined : JSON.stringify(body),
  })
  return route(request, { params: Promise.resolve({ id: projectId }) })
}

test('hold and resume guard the session, active workspace, and role', options, async (t) => {
  const { owner, contributor, project, otherProject } = await seed(t)
  for (const handler of [handleProjectHold, handleProjectResume]) {
    assert.equal((await post(handler, null, project.id)).status, 401)
    assert.equal((await post(handler, contributor, project.id)).status, 403)
    assert.equal((await post(handler, owner, otherProject.id)).status, 404)
  }
  assert.equal(await db.projectActivity.count({ where: { projectId: { in: [project.id, otherProject.id] } } }), 0)
})

test('concurrent hold and resume each commit once and notify once', options, async (t) => {
  const { owner, contributor, project, workspace } = await seed(t)
  const privateReason = 'Staff only'
  const changes = [
    { handler: handleProjectHold, status: 'ON_HOLD', reason: privateReason, type: 'PROJECT_HELD' },
    { handler: handleProjectResume, status: 'COMPLETED', reason: null, type: 'PROJECT_RESUMED' },
  ]
  for (const { handler, status, reason, type } of changes) {
    const body = handler === handleProjectHold ? { reason } : undefined
    const responses = await Promise.all([
      post(handler, owner, project.id, body), post(handler, owner, project.id, body),
    ])
    assert.deepEqual(responses.map((response) => response.status).sort(), [200, 409])
    const saved = await responses.find((response) => response.ok).json()
    assert.equal(saved.status, status)
    assert.equal(saved.holdReason, reason)
    assert.equal(saved.statusBeforeHold, status === 'ON_HOLD' ? 'COMPLETED' : null)

    const activities = await db.projectActivity.findMany({
      where: { projectId: project.id, type },
      select: { visibility: true, actorUserId: true, metadata: true },
    })
    assert.deepEqual(activities, [{ visibility: 'INTERNAL', actorUserId: owner.id, metadata: null }])
    const notifications = await db.notification.findMany({ where: { workspaceId: workspace.id, projectId: project.id, type } })
    assert.equal(notifications.length, 1)
    assert.equal(notifications[0].userId, contributor.id)
    assert.equal(JSON.stringify(notifications[0]).includes(privateReason), false)
  }
})

test('a failed activity insert rolls back the real hold transaction', options, async (t) => {
  const { workspace, project, input } = await seed(t)
  const brokenActivity = db.$extends({
    query: { projectActivity: { createMany() { throw new Error('Activity insert failed') } } },
  })
  await assert.rejects(holdProject(input, brokenActivity), /Activity insert failed/)
  const row = await db.project.findUnique({ where: { id: project.id, workspaceId: workspace.id } })
  assert.equal(row.status, 'COMPLETED')
  assert.equal(row.heldAt, null)
  assert.equal(await db.projectActivity.count({ where: { projectId: project.id } }), 0)
  assert.equal(await db.notification.count({ where: { workspaceId: workspace.id, projectId: project.id } }), 0)
})

function deferred() {
  let resolve
  const promise = new Promise((done) => { resolve = done })
  return { promise, resolve }
}

async function waitForLock(pid) {
  const deadline = Date.now() + 3000
  while (Date.now() < deadline) {
    const [row] = await db.$queryRaw`SELECT cardinality(pg_blocking_pids(${pid}::int)) > 0 AS waiting`
    if (row.waiting) return
    await delay(25)
  }
  assert.fail('Milestone write did not wait for the project row lock')
}

test('a milestone submission waiting for a hold transaction returns 409 after commit', options, async (t) => {
  const { project, input } = await seed(t)
  const milestone = await db.milestone.create({
    data: { projectId: project.id, title: 'Handover', status: 'IN_PROGRESS', order: 0 },
  })
  const holdReady = deferred()
  const releaseHold = deferred()
  const gatedDb = db.$extends({
    query: { projectActivity: {
      async createMany({ args, query }) {
        const result = await query(args)
        holdReady.resolve()
        await releaseHold.promise
        return result
      },
    } },
  })

  // Leave the hold uncommitted until PostgreSQL reports that the write is waiting.
  const hold = holdProject(input, gatedDb)
  const writerReady = deferred()
  let writer
  try {
    await Promise.race([holdReady.promise, hold])
    writer = assert.rejects(db.$transaction(async (tx) => {
      const [{ pid }] = await tx.$queryRaw`SELECT pg_backend_pid() AS pid`
      writerReady.resolve(pid)
      await lockProjectForWork(tx, input)
      await tx.milestone.update({
        where: { id: milestone.id, projectId: project.id, project: { workspaceId: input.workspaceId } },
        data: { status: 'IN_REVIEW' },
      })
    }), (error) => {
      assert.match(error.message, /on hold/)
      assert.equal(handleApiError(error).status, 409)
      return true
    })
    const pid = await Promise.race([writerReady.promise, writer])
    await Promise.race([waitForLock(pid), writer])
  } finally {
    releaseHold.resolve()
    await Promise.all([hold, writer])
  }
  assert.equal((await db.milestone.findUnique({ where: { id: milestone.id } })).status, 'IN_PROGRESS')
})

function addClient(projectId) {
  const token = randomUUID()
  return db.client.create({ data: { name: '<Client>', email: `${token}@example.invalid`, magicToken: token, projectId } })
}

test('magic links can submit one sanitized pending request without holding the project', options, async (t) => {
  const { owner, contributor, project, otherProject, input } = await seed(t)
  const client = await addClient(project.id)
  const otherClient = await addClient(otherProject.id)
  const reason = 'Waiting on assets'
  const submission = { token: client.magicToken, reason: '  Waiting\r\non assets  ' }
  await assert.rejects(submitProjectHoldRequest({ ...submission, token: randomUUID() }, db), { name: 'NotFoundError' })
  await assert.rejects(submitProjectHoldRequest({ ...submission, reason: '  ' }, db), { name: 'ValidationError' })
  await assert.rejects(submitProjectHoldRequest({ ...submission, reason: 'a'.repeat(501) }, db), { name: 'ValidationError' })
  const attempts = await Promise.allSettled([submitProjectHoldRequest(submission, db), submitProjectHoldRequest(submission, db)])
  assert.deepEqual(attempts.filter((x) => x.status === 'fulfilled').map((x) => x.value), [{ status: 'PENDING' }])
  assert.deepEqual(attempts.filter((x) => x.status === 'rejected').map((x) => handleApiError(x.reason).status), [409])

  const pending = await getPendingProjectHoldRequest(input, db)
  assert.equal(pending.reason, reason)
  assert.equal(await db.projectHoldRequest.count({ where: { projectId: project.id } }), 1)
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: client.magicToken }, db), 'PENDING')
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: otherClient.magicToken }, db), null)
  await assert.rejects(getPendingProjectHoldRequest({ ...input, actorId: contributor.id }, db), { name: 'ForbiddenError' })
  assert.equal((await db.project.findUnique({ where: { id: project.id } })).status, 'COMPLETED')
  assert.deepEqual(await db.projectActivity.findMany({
    where: { projectId: project.id }, select: { type: true, visibility: true, metadata: true },
  }), [{ type: 'PROJECT_HOLD_REQUESTED', visibility: 'INTERNAL', metadata: null }])
  const notices = await db.notification.findMany({ where: { projectId: project.id } })
  assert.deepEqual(notices.map(({ type, userId }) => [type, userId]), [['PROJECT_HOLD_REQUESTED', owner.id]])
  assert.equal(JSON.stringify(notices).includes(reason), false)
})

test('approval and the hold commit together, with one decision email', options, async (t) => {
  const { contributor, project, otherProject, input } = await seed(t)
  const client = await addClient(project.id)
  await submitProjectHoldRequest({ token: client.magicToken, reason: 'Client scheduling detail' }, db)
  const pending = await getPendingProjectHoldRequest(input, db)
  const approve = { ...input, requestId: pending.id, decision: 'approve' }
  const deliverEmail = t.mock.fn(async () => ({ success: true }))
  await assert.rejects(decideProjectHoldRequest({ ...approve, actorId: contributor.id }, db, deliverEmail), { name: 'ForbiddenError' })
  await assert.rejects(decideProjectHoldRequest({ ...approve, projectId: otherProject.id }, db, deliverEmail), { name: 'NotFoundError' })
  const otherInWorkspace = await db.project.create({
    data: { name: 'Another', userId: input.actorId, workspaceId: input.workspaceId },
  })
  try {
    await assert.rejects(decideProjectHoldRequest({ ...approve, projectId: otherInWorkspace.id }, db, deliverEmail), { name: 'NotFoundError' })
  } finally {
    await db.project.delete({ where: { id: otherInWorkspace.id, workspaceId: input.workspaceId } })
  }

  const failHold = db.$extends({ query: { projectActivity: {
    createMany({ args, query }) {
      if (args.data.some(({ type }) => type === 'PROJECT_HELD')) throw new Error('Hold event failed')
      return query(args)
    },
  } } })
  await assert.rejects(decideProjectHoldRequest(approve, failHold, deliverEmail), /Hold event failed/)
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: client.magicToken }, db), 'PENDING')
  assert.equal((await db.project.findUnique({ where: { id: project.id } })).status, 'COMPLETED')
  assert.equal(await db.projectActivity.count({ where: { projectId: project.id } }), 1)
  assert.equal(deliverEmail.mock.callCount(), 0)

  const decisions = await Promise.allSettled([
    decideProjectHoldRequest(approve, db, deliverEmail), decideProjectHoldRequest(approve, db, deliverEmail),
  ])
  assert.deepEqual(decisions.filter((x) => x.status === 'fulfilled').map((x) => x.value.status), ['APPROVED'])
  assert.deepEqual(decisions.filter((x) => x.status === 'rejected').map((x) => handleApiError(x.reason).status), [409])
  const applied = await db.project.findUnique({ where: { id: project.id } })
  assert.equal(applied.status, 'ON_HOLD')
  assert.equal(applied.statusBeforeHold, 'COMPLETED')
  assert.equal(applied.holdReason, 'Client scheduling detail')
  const { decidedById, decidedAt } = await db.projectHoldRequest.findUnique({ where: { id: pending.id } })
  assert.equal(decidedById, input.actorId)
  assert.ok(decidedAt)
  assert.deepEqual((await db.projectActivity.findMany({ where: { projectId: project.id } })).map(({ type }) => type).sort(),
    ['PROJECT_HELD', 'PROJECT_HOLD_REQUEST_APPROVED', 'PROJECT_HOLD_REQUESTED'].sort())
  assert.equal(deliverEmail.mock.callCount(), 1)
  const [email] = deliverEmail.mock.calls[0].arguments
  assert.equal(email.to, client.email)
  assert.ok(email.subject.includes('approved'))
  assert.ok(email.html.includes('&lt;Client&gt;'))
  assert.equal(email.html.includes('Client scheduling detail'), false)
  await assert.rejects(submitProjectHoldRequest({ token: client.magicToken, reason: 'Another reason' }, db), { name: 'ConflictError' })
})

test('decline preserves the project status, and a replacement client does not inherit old requests', options, async (t) => {
  const { project, input } = await seed(t)
  const oldClient = await addClient(project.id)
  await submitProjectHoldRequest({ token: oldClient.magicToken, reason: 'Original request' }, db)
  const pending = await getPendingProjectHoldRequest(input, db)
  await db.client.delete({ where: { id: oldClient.id, projectId: project.id } })
  const client = await addClient(project.id)
  const deliverEmail = t.mock.fn(async () => ({ success: true }))
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: client.magicToken }, db), null)
  await assert.rejects(submitProjectHoldRequest({ token: oldClient.magicToken, reason: 'Old link' }, db), { name: 'NotFoundError' })
  const declined = await decideProjectHoldRequest({ ...input, requestId: pending.id, decision: 'decline' }, db, deliverEmail)
  assert.equal(declined.status, 'DECLINED')
  assert.equal(deliverEmail.mock.callCount(), 0)
  assert.equal((await db.project.findUnique({ where: { id: project.id } })).status, 'COMPLETED')
  assert.equal((await submitProjectHoldRequest({ token: client.magicToken, reason: 'New request' }, db)).status, 'PENDING')
  const next = await getPendingProjectHoldRequest(input, db)
  await holdProject(input, db)
  await assert.rejects(
    decideProjectHoldRequest({ ...input, requestId: next.id, decision: 'approve' }, db, deliverEmail),
    { name: 'ConflictError' },
  )
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: client.magicToken }, db), 'PENDING')
  await decideProjectHoldRequest({ ...input, requestId: next.id, decision: 'decline' }, db, deliverEmail)
  assert.equal(await getPortalHoldRequestStatus({ ...input, token: client.magicToken }, db), 'DECLINED')
  assert.equal(deliverEmail.mock.callCount(), 1)
  assert.equal(deliverEmail.mock.calls[0].arguments[0].to, client.email)
  assert.equal((await db.project.findUnique({ where: { id: project.id } })).status, 'ON_HOLD')
})

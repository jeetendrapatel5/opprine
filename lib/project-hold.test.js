import assert from 'node:assert/strict'
import test from 'node:test'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from './errors.js'
import { handleApiError } from './http-errors.js'
import { can } from './project-permissions.js'

// The fake database handles every call. Prisma only needs a URL to load.
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
const { holdProject, resumeProject } = await import('./project-hold.js')
const { handleProjectHold, handleProjectResume } = await import('./project-hold-api.js')

const actorId = 'actor_1'
const projectId = 'project_1'
const workspaceId = 'workspace_1'
const input = { actorId, actorName: 'Asha Rao', projectId, workspaceId }
const scope = { id: projectId, workspaceId }
const roleRow = (userId, role) => ({ userId, role })

function makeDb({
  status = 'ACTIVE',
  statusBeforeHold = null,
  workspaceRole = 'MEMBER',
  projectRole = 'PROJECT_MANAGER',
  updateMisses = false,
  activityError,
  workspaceMembers = [roleRow(actorId, workspaceRole)],
  projectMembers = [roleRow(actorId, projectRole)],
} = {}) {
  const state = {
    project: {
      id: projectId,
      name: 'Website',
      status,
      statusBeforeHold,
      heldAt: null,
      heldById: null,
      holdReason: null,
      updatedAt: new Date('2026-11-29T00:00:00Z'),
    },
    activities: [],
    notifications: [],
    updates: [],
  }
  const accessRow = (where) => ({
    members: projectMembers.filter(({ userId }) => !where || where.userId === userId),
    workspace: {
      members: workspaceMembers.filter(({ userId }) => !where || where.userId === userId),
    },
  })
  const db = {
    project: {
      findUnique: async ({ where, select }) => {
        if (where.workspaceId !== workspaceId || where.id !== projectId) return null
        return accessRow(select.members.where)
      },
    },
    workspaceMember: {
      findFirst: async ({ where }) =>
        where.workspaceId === workspaceId && workspaceMembers.find(({ userId }) => userId === where.userId),
    },
    notification: {
      create: async ({ data }) => {
        state.notifications.push(data)
        return data
      },
    },
    async $transaction(run) {
      let project = { ...state.project }
      const activities = []
      const result = await run({
        project: {
          findUnique: async ({ where, select }) => {
            if (where.workspaceId !== workspaceId || where.id !== projectId) return null
            return select.members ? accessRow(select.members.where) : { ...project }
          },
          updateManyAndReturn: async ({ where, data, select }) => {
            state.updates.push(where)
            if (updateMisses) return []
            project = { ...project, ...data, updatedAt: new Date() }
            return [Object.fromEntries(Object.keys(select).map((key) => [key, project[key]]))]
          },
        },
        projectActivity: {
          createMany: async ({ data }) => {
            if (activityError) throw activityError
            activities.push(...data)
            return { count: data.length }
          },
        },
      })
      state.project = project
      state.activities.push(...activities)
      return result
    },
  }
  return { db, state }
}

test('only managers can hold, resume, or decide a hold request', () => {
  for (const role of ['OWNER', 'ADMIN', 'PROJECT_MANAGER', 'CONTRIBUTOR', 'MEMBER', 'VIEWER', 'CLIENT']) {
    const canManage = ['OWNER', 'ADMIN', 'PROJECT_MANAGER'].includes(role)
    for (const action of ['project:hold', 'project:resume', 'project:hold-request:view', 'project:hold-request:decide']) {
      assert.equal(can(role, action), canManage, `${role}: ${action}`)
    }
    assert.equal(can(role, 'project:hold-request:submit'), role === 'CLIENT', role)
  }
})

test('hold saves the existing status, and resume restores it and clears hold fields', async () => {
  for (const status of ['ACTIVE', 'COMPLETED']) {
    const { db, state } = makeDb({ status })
    const before = state.project.updatedAt
    const held = await holdProject({ ...input, reason: '  Waiting\r\non\u0000assets  ' }, db)
    assert.equal(held.status, 'ON_HOLD')
    assert.equal(held.statusBeforeHold, status)
    assert.equal(held.heldById, actorId)
    assert.equal(held.holdReason, 'Waiting on assets')
    assert.ok(held.heldAt instanceof Date)
    assert.deepEqual(state.updates[0], { ...scope, status, updatedAt: before })

    const resumedFrom = state.project.updatedAt
    assert.deepEqual(await resumeProject(input, db), {
      id: projectId,
      status,
      statusBeforeHold: null,
      heldAt: null,
      heldById: null,
      holdReason: null,
    })
    assert.deepEqual(state.updates[1], { ...scope, status: 'ON_HOLD', updatedAt: resumedFrom })
    assert.deepEqual(state.activities.map((row) => row.type), ['PROJECT_HELD', 'PROJECT_RESUMED'])
    for (const row of state.activities) {
      assert.equal(row.visibility, 'INTERNAL')
      assert.equal(row.actorUserId, actorId)
      assert.equal(row.entityId, projectId)
      assert.equal(row.metadata, undefined)
    }
    await holdProject(input, db)
    assert.equal(state.project.holdReason, null)
    assert.notEqual(state.activities[0].dedupeKey, state.activities[2].dedupeKey)
  }
})

test('hold and resume require the exact workspace, project and permission', async () => {
  const { db, state } = makeDb({ projectRole: 'CONTRIBUTOR' })
  for (const change of [holdProject, resumeProject]) {
    await assert.rejects(change({ ...input, workspaceId: 'other_workspace' }, db), NotFoundError)
    await assert.rejects(change({ ...input, projectId: 'other_project' }, db), NotFoundError)
    await assert.rejects(change(input, db), ForbiddenError)
  }
  assert.equal(state.updates.length, 0)

  const owner = makeDb({ workspaceRole: 'OWNER', projectMembers: [] })
  assert.equal((await holdProject(input, owner.db)).status, 'ON_HOLD')
})

test('invalid IDs and overlong or non-text reasons are rejected before the change', async () => {
  const { db, state } = makeDb()
  await assert.rejects(holdProject({ ...input, projectId: '' }, db), ValidationError)
  await assert.rejects(holdProject({ ...input, reason: 42 }, db), ValidationError)
  await assert.rejects(holdProject({ ...input, reason: 'a'.repeat(501) }, db), ValidationError)
  assert.equal(state.updates.length, 0)
  assert.equal((await holdProject({ ...input, reason: '🚀'.repeat(500) }, db)).holdReason, '🚀'.repeat(500))
})

test('invalid transitions and lost conditional updates map to 409 without side effects', async () => {
  const cases = [
    [holdProject, { status: 'ON_HOLD' }, /already on hold/],
    [resumeProject, { status: 'ACTIVE' }, /not on hold/],
    [resumeProject, { status: 'ON_HOLD' }, /no previous status/],
    [holdProject, { updateMisses: true }, /project changed/],
    [resumeProject, { status: 'ON_HOLD', statusBeforeHold: 'ACTIVE', updateMisses: true }, /project changed/],
  ]
  for (const [change, options, message] of cases) {
    const { db, state } = makeDb(options)
    await assert.rejects(change(input, db), (error) => {
      assert.ok(error instanceof ConflictError)
      assert.match(error.message, message)
      assert.equal(handleApiError(error).status, 409)
      return true
    })
    assert.deepEqual(state.activities, [])
    assert.deepEqual(state.notifications, [])
  }
})

test('activity failure rolls back the status and skips notifications', async () => {
  const activityError = new Error('Activity write failed')
  const { db, state } = makeDb({ activityError })
  await assert.rejects(holdProject(input, db), activityError)
  assert.equal(state.project.status, 'ACTIVE')
  assert.deepEqual(state.activities, [])
  assert.deepEqual(state.notifications, [])
})

test('notifications tell authorized teammates after the change and leave out the reason', async () => {
  const { db, state } = makeDb({
    workspaceMembers: [
      roleRow(actorId, 'MEMBER'), roleRow('owner', 'OWNER'), roleRow('contributor', 'MEMBER'),
      roleRow('unassigned', 'MEMBER'), roleRow('viewer', 'MEMBER'),
    ],
    projectMembers: [
      roleRow(actorId, 'PROJECT_MANAGER'), roleRow('contributor', 'CONTRIBUTOR'),
      roleRow('former_member', 'PROJECT_MANAGER'), roleRow('viewer', 'VIEWER'),
    ],
  })
  const create = db.notification.create
  db.notification.create = async (args) => {
    assert.equal(state.project.status, 'ON_HOLD')
    assert.equal(state.activities.length, 1)
    return create(args)
  }

  await holdProject({ ...input, reason: 'Private reason' }, db)
  assert.deepEqual(state.notifications.map(({ userId }) => userId).sort(), ['contributor', 'owner'])
  for (const notification of state.notifications) {
    assert.equal(notification.workspaceId, workspaceId)
    assert.equal(notification.projectId, projectId)
    assert.equal(notification.type, 'PROJECT_HELD')
    assert.equal(JSON.stringify(notification).includes('Private reason'), false)
  }
})

function postHoldChange(handler, db, body) {
  const request = new Request('http://localhost', { method: 'POST', body })
  const context = { params: Promise.resolve({ id: projectId }) }
  const access = { session: { user: { id: actorId } }, membership: { workspaceId } }
  return handler(request, context, access, db).catch(handleApiError)
}

test('the hold and resume handlers return the current status as uncached JSON', async () => {
  const { db } = makeDb()
  const held = await postHoldChange(handleProjectHold, db, '{"reason":"  Waiting on assets  "}')
  assert.equal(held.status, 200)
  assert.equal(held.headers.get('Cache-Control'), 'no-store')
  const heldProject = await held.json()
  assert.equal(heldProject.id, projectId)
  assert.equal(heldProject.status, 'ON_HOLD')
  assert.equal(heldProject.holdReason, 'Waiting on assets')

  const repeatedHold = await postHoldChange(handleProjectHold, db)
  assert.equal(repeatedHold.status, 409)
  const resumed = await postHoldChange(handleProjectResume, db, '')
  assert.equal(resumed.status, 200)
  assert.equal(resumed.headers.get('Cache-Control'), 'no-store')
  assert.equal((await resumed.json()).status, 'ACTIVE')
  assert.equal((await postHoldChange(handleProjectResume, db, '{}')).status, 409)
})

test('the hold and resume handlers reject malformed bodies and caller-supplied IDs', async () => {
  const { db, state } = makeDb()
  for (const body of ['{', 'null', '[]', '{"reason":3}', '{"reason":"Wait","actorId":"other"}', '{"workspaceId":"other"}']) {
    assert.equal((await postHoldChange(handleProjectHold, db, body)).status, 400)
  }
  for (const body of ['{', '[]', '{"reason":"Wait"}', '{"projectId":"other"}']) {
    assert.equal((await postHoldChange(handleProjectResume, db, body)).status, 400)
  }
  assert.deepEqual(state.updates, [])
  const held = await postHoldChange(handleProjectHold, db)
  assert.equal(held.status, 200)
  assert.equal((await held.json()).holdReason, null)
})

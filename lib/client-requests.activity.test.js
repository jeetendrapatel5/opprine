// lib/client-requests.activity.test.js
//
// Run with:  node --test lib/client-requests.activity.test.js
//
// Covers request activity, answer uploads, and per-user answer reads.
//
// The fake database below is small on purpose, but unlike a plain mock its
// $transaction really rolls back: if the callback throws, everything written
// inside it is undone. That is what lets us test "the event failed, so the
// request did not change either".

import test, { mock } from 'node:test'
import assert from 'node:assert/strict'
import { PLAN_CONFIG } from './billing/plans.js'
import { sendRequestFiles, UPLOAD_PART_BYTES } from './client-request-upload.js'
import { NOTIFICATION_META, NOTIFICATION_TYPES } from './notifications/constants.js'

// Two modules insist on environment variables the moment they are imported:
// lib/prisma.js wants DATABASE_URL and lib/email.js wants RESEND_API_KEY.
// Nothing here connects or sends (the fake db below replaces prisma, and no
// request in these tests emails anyone), so dummy values are enough.
process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
const {
  createClientRequests, countUnseenProjectRequests, listProjectRequests, listPortalRequests,
  markProjectRequestSeen, updateClientRequest, submitPortalRequest, submitPortalFileRequest,
} =
  await import('./client-requests.js')

const PROJECT = 'proj_1'
const TOKEN = 'portal-token-abc'
const STAFF = 'user_1'
const STAFF_SCOPE = { userId: STAFF, projectId: PROJECT, workspaceId: 'ws_1' }
const PDF = Buffer.concat([Buffer.from('%PDF-1.7\n'), Buffer.alloc(32, 65)])

function makeDb({
  requests = [], notifications = [], workspaceRole = 'OWNER', projectRole = null, projectStatus = 'ACTIVE',
  lockedStatus = projectStatus, failActivity = false, subscription = null,
} = {}) {
  const state = {
    requests: requests.map((r) => ({ ...baseRequest(), ...r })),
    events: [], uploads: [], reads: [], notifications: structuredClone(notifications), nextId: 1,
  }
  const keys = new Set()
  const readsFor = (row, userId) => state.reads.filter((read) => read.requestId === row.id && read.userId === userId)
  const matches = (row, where) =>
    Object.entries(where).every(([k, v]) => {
      if (k === 'project') return v.workspaceId === STAFF_SCOPE.workspaceId
      if (k === 'reads') return readsFor(row, v.none.userId).length === 0
      if (v && typeof v === 'object' && 'in' in v) return v.in.includes(row[k])
      if (v && typeof v === 'object' && 'not' in v) return (row[k] ?? null) !== v.not
      return row[k] === v
    })
  const selectRow = (row, select) => select?.reads
    ? { ...row, reads: readsFor(row, select.reads.where.userId) }
    : { ...row }

  const db = {
    state,
    $queryRaw: async (query, first, second, third) => {
      if (query.join('').includes('FOR UPDATE OF r')) {
        return state.requests.filter((r) => matches(r, { id: first, projectId: second, project: { workspaceId: third }, status: 'OPEN', type: 'FILE' }))
      }
      return first === PROJECT && second === 'ws_1' ? [{ status: lockedStatus }] : []
    },
    $transaction: async (fn) => {
      const snapshot = structuredClone(state)
      const snapshotKeys = new Set(keys)
      try {
        return await fn(db)
      } catch (err) {
        Object.assign(state, snapshot)
        keys.clear()
        snapshotKeys.forEach((k) => keys.add(k))
        throw err
      }
    },
    project: {
      findUnique: async ({ where, select }) => {
        if (where.workspaceId && where.workspaceId !== STAFF_SCOPE.workspaceId) return null
        if (!select.members) return { name: 'Site', status: projectStatus, client: { name: 'Acme Corp', email: null, magicToken: TOKEN } }
        return {
          members: projectRole ? [{ role: projectRole }] : [],
          workspace: { members: workspaceRole ? [{ role: workspaceRole }] : [] },
        }
      },
    },
    milestone: { findFirst: async ({ where }) => ({ id: where.id }) },
    subscription: { findUnique: async ({ where }) => where.workspaceId === 'ws_1' ? subscription : null },
    user: { findUnique: async () => ({ name: 'Asha Rao' }) },
    client: {
      findUnique: async ({ where }) =>
        where.magicToken === TOKEN
          ? {
              id: 'client_1',
              name: 'Acme Corp',
              email: null,
              projectId: PROJECT,
              project: { id: PROJECT, name: 'Site', workspaceId: 'ws_1', status: projectStatus, user: { name: 'Asha Rao', email: null } },
            }
          : null,
    },
    clientRequest: {
      findMany: async ({ where, select, take }) =>
        state.requests.filter((r) => matches(r, where)).slice(0, take).map((row) => selectRow(row, select)),
      count: async ({ where }) => state.requests.filter((r) => matches(r, where)).length,
      createManyAndReturn: async ({ data }) =>
        data.map((d) => {
          const row = { ...baseRequest(), ...d, id: `req_${state.nextId++}`, createdAt: new Date(), status: 'OPEN' }
          state.requests.push(row)
          return { ...row }
        }),
      findFirst: async ({ where, select }) => {
        const row = state.requests.find((r) => matches(r, where))
        return row ? selectRow(row, select) : null
      },
      updateMany: async ({ where, data }) => {
        const rows = state.requests.filter((r) => matches(r, where))
        rows.forEach((r) => Object.assign(r, data))
        return { count: rows.length }
      },
    },
    clientRequestRead: {
      createMany: async ({ data, skipDuplicates }) => {
        assert.equal(skipDuplicates, true)
        for (const read of data) {
          if (!readsFor({ id: read.requestId }, read.userId).length) state.reads.push(read)
        }
      },
    },
    notification: {
      updateMany: async ({ where, data }) => {
        const notifications = state.notifications.filter((row) => matches(row, where))
        notifications.forEach((row) => Object.assign(row, data))
        return { count: notifications.length }
      },
    },
    clientRequestFile: {
      createMany: async ({ data }) => {
        for (const entry of data) {
          const row = state.requests.find(({ id }) => id === entry.requestId)
          row.additionalFiles ??= []
          row.additionalFiles.push(entry)
        }
        return { count: data.length }
      },
    },
    clientRequestUpload: {
      deleteMany: async ({ where }) => {
        const before = state.uploads.length
        state.uploads = state.uploads.filter(({ requestId }) => requestId !== where.requestId)
        return { count: before - state.uploads.length }
      },
      create: async ({ data }) => state.uploads.push(data),
      findFirst: async ({ where }) => state.uploads.find((row) =>
        row.requestId === where.requestId && row.uploadId === where.uploadId && row.expiresAt > where.expiresAt.gt
      ),
    },
    projectActivity: {
      createMany: async ({ data }) => {
        if (failActivity) throw new Error('activity insert failed')
        let count = 0
        for (const row of data) {
          const key = `${row.projectId}|${row.dedupeKey}`
          if (keys.has(key)) continue
          keys.add(key)
          state.events.push(row)
          count++
        }
        return { count }
      },
    },
  }
  return db
}

function baseRequest() {
  return {
    id: 'req_x',
    projectId: PROJECT,
    milestoneId: null,
    title: 'Brand assets',
    instructions: null,
    type: 'TEXT',
    blocksWork: true,
    dueDate: null,
    status: 'OPEN',
    answerText: null,
    approved: null,
    createdAt: new Date('2026-11-01T09:00:00Z'),
    createdByUserId: STAFF,
  }
}

const silence = () => mock.method(console, 'error', () => {}) // notify() has no fake tables here

// ── Creating requests ──────────────────────────────────────────────────────

test('creating requests records one CLIENT_REQUEST_CREATED event per request, in ONE insert', async () => {
  const db = makeDb()
  let insertCalls = 0
  const original = db.projectActivity.createMany
  db.projectActivity.createMany = async (args) => (insertCalls++, original(args))

  const { requests } = await createClientRequests(
    {
      userId: STAFF,
      projectId: PROJECT,
      input: {
        notifyClient: false,
        milestoneId: 'ms_1',
        requests: [
          { title: 'Brand assets', type: 'FILE', blocksWork: true },
          { title: 'Approve the wireframes', type: 'APPROVAL', blocksWork: false },
        ],
      },
    },
    db
  )

  assert.equal(requests.length, 2)
  assert.equal(insertCalls, 1)
  assert.equal(db.state.events.length, 2)

  const [first, second] = db.state.events
  assert.equal(first.type, 'CLIENT_REQUEST_CREATED')
  assert.equal(first.entityId, requests[0].id)
  assert.equal(first.dedupeKey, `request:${requests[0].id}:created`)
  assert.equal(first.actorType, 'USER')
  assert.equal(first.actorUserId, STAFF)
  assert.equal(first.actorName, 'Asha Rao')
  assert.equal(first.visibility, 'CLIENT')
  assert.equal(first.title, 'Requested from client: Brand assets')
  assert.deepEqual(first.metadata, { requestTitle: 'Brand assets', requestType: 'FILE', blocksWork: true, milestoneId: 'ms_1' })
  assert.equal(first.occurredAt.getTime(), requests[0].createdAt.getTime())
  // blocking is recorded as it really is: a non-blocking request stays non-blocking
  assert.equal(second.metadata.blocksWork, false)
})

test('if the event cannot be saved, NO request is created either', async () => {
  const db = makeDb({ failActivity: true })
  await assert.rejects(
    () => createClientRequests({ userId: STAFF, projectId: PROJECT, input: { notifyClient: false, requests: [{ title: 'x', type: 'TEXT' }] } }, db),
    /activity insert failed/
  )
  assert.equal(db.state.requests.length, 0)
})

test('a user who may not manage requests records nothing and creates nothing', async () => {
  const db = makeDb({ workspaceRole: 'MEMBER', projectRole: 'VIEWER' })
  await assert.rejects(
    () => createClientRequests({ userId: STAFF, projectId: PROJECT, input: { notifyClient: false, requests: [{ title: 'x', type: 'TEXT' }] } }, db),
    (err) => err.name === 'ForbiddenError'
  )
  assert.equal(db.state.requests.length, 0)
  assert.equal(db.state.events.length, 0)
})

// ── Accept / cancel / edit ─────────────────────────────────────────────────

test('accepting a submitted request records CLIENT_REQUEST_ACCEPTED at the acceptedAt time', async () => {
  const db = makeDb({ requests: [{ id: 'req_1', status: 'SUBMITTED', submittedAt: new Date(), answerText: 'Secret answer' }] })
  const row = await updateClientRequest({ ...STAFF_SCOPE, requestId: 'req_1', input: { action: 'accept' } }, db)

  assert.equal(row.status, 'ACCEPTED')
  assert.deepEqual(db.state.reads, [{ requestId: 'req_1', userId: STAFF }])
  assert.equal(db.state.events.length, 1)
  const [event] = db.state.events
  assert.equal(event.type, 'CLIENT_REQUEST_ACCEPTED')
  assert.equal(event.actorUserId, STAFF)
  assert.equal(event.actorName, 'Asha Rao')
  assert.equal(event.dedupeKey, 'request:req_1:accepted')
  assert.equal(event.occurredAt.getTime(), row.acceptedAt.getTime())
  assert.ok(!JSON.stringify(event).includes('Secret answer'), 'the client answer must never be copied into an event')
})

test('accepting twice, or accepting before the client answered, records nothing new', async () => {
  const db = makeDb({ requests: [{ id: 'req_1', status: 'SUBMITTED' }, { id: 'req_2', status: 'OPEN' }] })
  const accept = (requestId) => updateClientRequest({ ...STAFF_SCOPE, requestId, input: { action: 'accept' } }, db)

  await accept('req_1')
  await assert.rejects(() => accept('req_1'), (err) => err.name === 'ConflictError')
  await assert.rejects(() => accept('req_2'), (err) => err.name === 'ConflictError')
  assert.equal(db.state.events.length, 1)
})

test('cancelling an open request records CLIENT_REQUEST_CANCELLED once', async () => {
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN' }] })
  const cancel = () => updateClientRequest({ ...STAFF_SCOPE, requestId: 'req_1', input: { action: 'cancel' } }, db)

  const row = await cancel()
  assert.equal(row.status, 'CANCELLED')
  assert.deepEqual(db.state.reads, [])
  assert.equal(db.state.events.length, 1)
  assert.equal(db.state.events[0].type, 'CLIENT_REQUEST_CANCELLED')
  assert.equal(db.state.events[0].title, 'Request “Brand assets” cancelled')

  await assert.rejects(cancel, (err) => err.name === 'ConflictError')
  assert.equal(db.state.events.length, 1)
})

test('editing a request is not a timeline event', async () => {
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN' }] })
  const row = await updateClientRequest({ ...STAFF_SCOPE, requestId: 'req_1', input: { action: 'update', title: 'Brand assets v2' } }, db)
  assert.equal(row.title, 'Brand assets v2')
  assert.equal(db.state.events.length, 0)
})

test('a request from another project is "not found" and records nothing', async () => {
  const db = makeDb({ requests: [{ id: 'req_other', projectId: 'proj_2', status: 'SUBMITTED' }] })
  await assert.rejects(
    () => updateClientRequest({ ...STAFF_SCOPE, requestId: 'req_other', input: { action: 'accept' } }, db),
    (err) => err.name === 'NotFoundError'
  )
  assert.equal(db.state.events.length, 0)
  assert.equal(db.state.requests[0].status, 'SUBMITTED')
})

test('if the event cannot be saved, accepting is rolled back', async () => {
  const db = makeDb({ requests: [{ id: 'req_1', status: 'SUBMITTED', submittedAt: new Date() }], failActivity: true })
  await assert.rejects(
    () => updateClientRequest({ ...STAFF_SCOPE, requestId: 'req_1', input: { action: 'accept' } }, db),
    /activity insert failed/
  )
  assert.equal(db.state.requests[0].status, 'SUBMITTED')
  assert.equal(db.state.requests[0].acceptedAt, undefined)
  assert.deepEqual(db.state.reads, [])
})

test('opening an answer clears only that viewer’s count and its matching notification', async () => {
  const { workspaceId, projectId, userId } = STAFF_SCOPE
  const type = 'CLIENT_REQUEST_SUBMITTED'
  const notification = { workspaceId, projectId, userId, type, dedupeKey: `${type}:answer`, read: false }
  const otherViewer = { ...STAFF_SCOPE, userId: 'user_2' }
  const db = makeDb({
    requests: [
      { id: 'answer', status: 'SUBMITTED', submittedAt: new Date() },
      { id: 'closed', status: 'ACCEPTED', submittedAt: new Date() },
      { id: 'waiting' },
      { id: 'other', projectId: 'proj_2', status: 'SUBMITTED', submittedAt: new Date() },
    ],
    notifications: [
      notification,
      { ...notification, userId: otherViewer.userId },
      { ...notification, workspaceId: 'ws_2' },
      { ...notification, dedupeKey: `${type}:closed` },
    ],
  })
  assert.equal(await countUnseenProjectRequests(STAFF_SCOPE, db), 2)
  const view = () => markProjectRequestSeen({ ...STAFF_SCOPE, requestId: 'answer' }, db)
  assert.equal((await view()).notificationRead, true)
  assert.equal((await view()).notificationRead, false)
  assert.equal(await countUnseenProjectRequests(STAFF_SCOPE, db), 1)
  assert.equal(await countUnseenProjectRequests(otherViewer, db), 2)
  assert.deepEqual(db.state.notifications.map((item) => item.read), [true, false, false, false])
  const list = await listProjectRequests(STAFF_SCOPE, db)
  assert.equal(list.requests.find((row) => row.id === 'answer').answerSeen, true)
  assert.equal(list.requests.find((row) => row.id === 'closed').answerSeen, false)
  assert.ok(list.requests.every((row) => !('reads' in row)))
  assert.deepEqual(db.state.reads, [{ requestId: 'answer', userId }])
})

test('cancelling an answered request clears its count for the person who cancelled it', async () => {
  const db = makeDb({ requests: [{ id: 'answer', status: 'SUBMITTED', submittedAt: new Date() }] })
  await updateClientRequest({ ...STAFF_SCOPE, requestId: 'answer', input: { action: 'cancel' } }, db)
  assert.equal(await countUnseenProjectRequests(STAFF_SCOPE, db), 0)
  assert.equal(await countUnseenProjectRequests({ ...STAFF_SCOPE, userId: 'user_2' }, db), 1)
  assert.equal(db.state.events[0].type, 'CLIENT_REQUEST_CANCELLED')
})

test('opening missing, unanswered, or out-of-scope requests records nothing', async () => {
  const db = makeDb({ requests: [{ id: 'waiting' }, { id: 'other', projectId: 'proj_2', submittedAt: new Date() }] })
  for (const requestId of ['missing', 'waiting', 'other']) {
    await assert.rejects(markProjectRequestSeen({ ...STAFF_SCOPE, requestId }, db), { name: 'NotFoundError' })
  }
  await assert.rejects(countUnseenProjectRequests({ ...STAFF_SCOPE, workspaceId: 'ws_2' }, db), { name: 'NotFoundError' })
  assert.deepEqual(db.state.reads, [])
})

test('a shared link can return an older answer outside the latest 500 requests', async () => {
  const requests = Array.from({ length: 500 }, (_, index) => ({ id: `req_${index}` }))
  const db = makeDb({ requests: [...requests, { id: 'older-answer', status: 'ACCEPTED', submittedAt: new Date() }] })
  const list = await listProjectRequests({ ...STAFF_SCOPE, requestId: 'older-answer' }, db)
  assert.equal(list.requests.length, 501)
  assert.equal(list.requests.at(-1).id, 'older-answer')
  assert.equal(list.requests.at(-1).answerSeen, false)
})

test('answer notification links use the request attached to the notification', () => {
  const { buildHref } = NOTIFICATION_META[NOTIFICATION_TYPES.CLIENT_REQUEST_SUBMITTED]
  const href = buildHref({ projectId: PROJECT, metadata: { requestId: 'req_1' } })
  assert.equal(href, '/dashboard/projects/proj_1?panel=requests&request=req_1')
  assert.equal(buildHref({ projectId: PROJECT, metadata: {} }), '/dashboard/projects/proj_1?panel=requests')
})

// ── The client answers (portal) ────────────────────────────────────────────

test('a text answer records CLIENT_REQUEST_SUBMITTED with the client as actor and NO answer text', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'TEXT', blocksWork: true, milestoneId: 'ms_1' }] })
  const out = await submitPortalRequest({ token: TOKEN, requestId: 'req_1', input: { answerText: 'Our colours are teal and orange' } }, db)

  assert.equal(out.status, 'SUBMITTED')
  assert.equal(db.state.events.length, 1)
  const [event] = db.state.events
  assert.equal(event.type, 'CLIENT_REQUEST_SUBMITTED')
  assert.equal(event.actorType, 'CLIENT')
  assert.equal(event.actorName, 'Acme Corp')
  assert.equal(event.actorUserId, null)
  assert.equal(event.dedupeKey, 'request:req_1:submitted')
  assert.equal(event.visibility, 'CLIENT')
  assert.deepEqual(event.metadata, { requestTitle: 'Brand assets', requestType: 'TEXT', blocksWork: true, milestoneId: 'ms_1' })
  assert.equal(event.occurredAt.getTime(), db.state.requests[0].submittedAt.getTime())
  assert.ok(!JSON.stringify(event).includes('teal'), 'the answer must never be copied into an event')
  mock.restoreAll()
})

test('answering twice records one event (the second answer is refused)', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'TEXT' }] })
  const answer = () => submitPortalRequest({ token: TOKEN, requestId: 'req_1', input: { answerText: 'hello' } }, db)
  await answer()
  await assert.rejects(answer, (err) => err.name === 'ConflictError')
  assert.equal(db.state.events.length, 1)
  mock.restoreAll()
})

test('if the event cannot be saved, the client answer is rolled back (request stays OPEN)', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'TEXT' }], failActivity: true })
  await assert.rejects(
    () => submitPortalRequest({ token: TOKEN, requestId: 'req_1', input: { answerText: 'hello' } }, db),
    /activity insert failed/
  )
  assert.equal(db.state.requests[0].status, 'OPEN')
  assert.equal(db.state.requests[0].answerText, null)
  mock.restoreAll()
})

test('a wrong token, or a cancelled request, records nothing', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'TEXT' }, { id: 'req_2', status: 'CANCELLED', type: 'TEXT' }] })
  await assert.rejects(() => submitPortalRequest({ token: 'nope', requestId: 'req_1', input: { answerText: 'x' } }, db), (e) => e.name === 'NotFoundError')
  await assert.rejects(() => submitPortalRequest({ token: TOKEN, requestId: 'req_2', input: { answerText: 'x' } }, db), (e) => e.name === 'NotFoundError')
  assert.equal(db.state.events.length, 0)
  mock.restoreAll()
})

test('a file answer records the event, without the file location', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'FILE' }] })
  const uploader = async () => ({ url: 'https://files.test/private/brand.pdf', publicId: 'pub_1', bytes: PDF.length })
  const remover = mock.fn(async () => {})

  await submitPortalFileRequest({ token: TOKEN, requestId: 'req_1', file: new File([PDF], 'brand.pdf'), uploader, remover }, db)

  assert.equal(db.state.events.length, 1)
  assert.equal(db.state.events[0].type, 'CLIENT_REQUEST_SUBMITTED')
  assert.equal(db.state.events[0].metadata.requestType, 'FILE')
  assert.ok(!JSON.stringify(db.state.events[0]).includes('files.test'), 'the file URL must not be in an event')
  assert.equal(remover.mock.callCount(), 0)
  mock.restoreAll()
})

test('if the event cannot be saved, the uploaded file is deleted again and the request stays OPEN', async () => {
  silence()
  const db = makeDb({ requests: [{ id: 'req_1', status: 'OPEN', type: 'FILE' }], failActivity: true })
  const uploader = async () => ({ url: 'https://files.test/x.pdf', publicId: 'pub_1', bytes: PDF.length })
  const remover = mock.fn(async () => {})

  await assert.rejects(
    () => submitPortalFileRequest({ token: TOKEN, requestId: 'req_1', file: new File([PDF], 'brand.pdf'), uploader, remover }, db),
    /activity insert failed/
  )
  assert.equal(db.state.requests[0].status, 'OPEN')
  assert.equal(db.state.requests[0].fileUrl, undefined)
  assert.equal(remover.mock.callCount(), 1, 'the orphaned upload must be cleaned up')
  mock.restoreAll()
})

test('held projects refuse client answers and uploads before any changes', async () => {
  const db = makeDb({
    projectStatus: 'ON_HOLD',
    requests: [{ id: 'req_1', type: 'TEXT' }, { id: 'req_2', type: 'FILE' }],
  })
  const uploader = mock.fn()
  const blocked = { name: 'ConflictError', message: /on hold/ }
  await assert.rejects(submitPortalRequest({
    token: TOKEN, requestId: 'req_1', input: { answerText: 'An answer' },
  }, db), blocked)
  await assert.rejects(submitPortalFileRequest({
    token: TOKEN, requestId: 'req_2', file: new File([PDF], 'brand.pdf'), uploader,
  }, db), blocked)
  assert.equal(uploader.mock.callCount(), 0)
  assert.ok(db.state.requests.every(({ status }) => status === 'OPEN'))
  assert.deepEqual(db.state.events, [])
})

test('a hold that starts during an upload prevents submission and cleans up the file', async () => {
  const db = makeDb({ lockedStatus: 'ON_HOLD', requests: [{ id: 'req_1', type: 'FILE' }] })
  const uploader = mock.fn(async () => ({ url: 'https://files.test/brand.pdf', publicId: 'pub_1', bytes: PDF.length }))
  const remover = mock.fn(async () => {})
  await assert.rejects(submitPortalFileRequest({
    token: TOKEN, requestId: 'req_1', file: new File([PDF], 'brand.pdf'), uploader, remover,
  }, db), { name: 'ConflictError', message: /on hold/ })
  assert.equal(uploader.mock.callCount(), 1)
  assert.equal(remover.mock.callCount(), 1)
  assert.equal(db.state.requests[0].status, 'OPEN')
  assert.deepEqual(db.state.events, [])
})

test('the portal uses the effective workspace limit for both display and submission', async (t) => {
  const limits = PLAN_CONFIG.PRO.limits
  t.mock.method(console, 'error', () => {})
  const original = limits.maxClientRequestUploadBytes
  limits.maxClientRequestUploadBytes = 6 * 1024 * 1024
  t.after(() => { limits.maxClientRequestUploadBytes = original })

  const request = { id: 'req_1', status: 'OPEN', type: 'FILE' }
  const db = makeDb({ requests: [request], subscription: { status: 'ACTIVE', plan: 'PRO' } })
  const freeDb = makeDb({ requests: [request] })
  const files = [
    new File([Buffer.alloc(5 * 1024 * 1024, 65)], 'notes.txt'),
    new File([PDF], 'brand.pdf'),
  ]
  const uploader = t.mock.fn(async ({ ext }) => ({ url: `https://files.test/${ext}`, publicId: ext }))
  const upload = { token: TOKEN, requestId: request.id, files, uploader }

  assert.equal((await listPortalRequests(TOKEN, db)).uploadLimitBytes, limits.maxClientRequestUploadBytes)
  assert.equal((await listPortalRequests(TOKEN, freeDb)).uploadLimitBytes, PLAN_CONFIG.FREE.limits.maxClientRequestUploadBytes)
  await assert.rejects(submitPortalFileRequest(upload, freeDb), { name: 'ValidationError', message: /maximum/ })
  assert.equal(uploader.mock.callCount(), 0)
  assert.equal(freeDb.state.requests[0].status, 'OPEN')
  const submitted = await submitPortalFileRequest(upload, db)
  assert.equal(submitted.fileName, 'notes.txt')
  assert.deepEqual(submitted.additionalFiles, [{ fileName: 'brand.pdf', fileSize: PDF.length }])
  assert.equal(db.state.events.length, 1)
  assert.equal(db.state.requests[0].additionalFiles[0].fileUrl, 'https://files.test/pdf')
})

test('a 5 MB selection uses multiple HTTP requests but saves one answer', async (t) => {
  t.mock.method(console, 'error', () => {})
  const db = makeDb({ requests: [{ id: 'req_1', type: 'FILE' }] })
  const uploader = t.mock.fn(async ({ ext }) => ({ url: `https://files.test/${ext}`, publicId: ext }))
  const limit = PLAN_CONFIG.FREE.limits.maxClientRequestUploadBytes
  const files = [
    new File([Buffer.alloc(limit - PDF.length, 65)], 'large.txt'),
    new File([PDF], 'brand.pdf'),
  ]
  const calls = []
  const post = async (url, body, { headers, params }) => {
    assert.ok(body.size <= UPLOAD_PART_BYTES)
    const result = await submitPortalFileRequest({
      token: TOKEN,
      requestId: 'req_1',
      uploadRequest: new Request(url, { method: 'POST', headers, body }),
      part: { ...params, final: params.final === '1' },
      uploader,
    }, db)
    calls.push(result)
    if (!result) {
      assert.equal(db.state.requests[0].status, 'OPEN')
      assert.equal(db.state.uploads.length, 1)
      assert.equal(uploader.mock.callCount(), 0)
    }
  }

  await sendRequestFiles(post, 'https://opprine.test/upload', files)
  assert.equal(calls.length, 2)
  assert.equal(calls[1].status, 'SUBMITTED')
  assert.equal(calls[1].fileSize + calls[1].additionalFiles[0].fileSize, limit)
  assert.equal(db.state.events.length, 1)
  assert.equal(db.state.uploads.length, 0)
})

test('an invalid file or storage failure leaves no partial answer', async (t) => {
  const db = makeDb({ requests: [{ id: 'req_1', type: 'FILE' }] })
  const uploader = t.mock.fn(async ({ ext }) => {
    if (ext === 'txt') throw new Error('upload failed')
    return { url: 'https://files.test/brand.pdf', publicId: 'pub_1' }
  })
  const remover = t.mock.fn(async () => {})
  const upload = { token: TOKEN, requestId: 'req_1', uploader, remover }
  const pdf = new File([PDF], 'brand.pdf')

  await assert.rejects(submitPortalFileRequest({ ...upload, files: [pdf, new File([PDF], 'fake.png')] }, db), /real .png/)
  assert.equal(uploader.mock.callCount(), 0)
  await assert.rejects(submitPortalFileRequest({ ...upload, files: [pdf, new File(['notes'], 'notes.txt')] }, db), /upload failed/)
  assert.equal(remover.mock.callCount(), 1)
  assert.deepEqual(remover.mock.calls[0].arguments, [{ publicId: 'pub_1', ext: 'pdf' }])
  assert.equal(db.state.requests[0].status, 'OPEN')
  assert.deepEqual(db.state.events, [])
})

import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import test, { after, before } from 'node:test'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import { handleApiError } from './http-errors.js'

const url = process.env.PROJECT_SCHEDULE_TEST_DATABASE_URL
const integration = { skip: url ? false : 'PROJECT_SCHEDULE_TEST_DATABASE_URL is not set' }
let db, createWorkspaceRequestGuard, handleProjectSchedule

before(async () => {
  if (!url) return
  process.env.DATABASE_URL ??= url
  ;({ createWorkspaceRequestGuard } = await import('./billing/workspace-access.js'))
  ;({ handleProjectSchedule } = await import('./project-schedule.js'))
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
})

after(async () => db?.$disconnect())

const isoDate = (date) => date + 'T00:00:00.000Z'

async function seed(t, members = [['Owner', 'OWNER']]) {
  const workspace = await db.workspace.create({
    data: { name: 'Schedule test workspace', subscription: { create: { plan: 'STARTER' } } },
  })
  const users = await db.$transaction(members.map(([name, role]) => db.user.create({
    data: {
      name, email: randomUUID() + '@example.invalid', password: 'fixture',
      activeWorkspaceId: workspace.id,
      workspaceMemberships: { create: { workspaceId: workspace.id, role } },
    },
  })))
  const project = await db.project.create({
    data: {
      name: 'Schedule fixture',
      userId: users[0].id,
      workspaceId: workspace.id,
      members: { create: users.flatMap((user, index) => (
        members[index][2] ? [{ userId: user.id, role: members[index][2] }] : []
      )) },
    },
  })
  const scope = { id: project.id, workspaceId: workspace.id }
  t.after(() => db.$transaction([
    db.project.deleteMany({ where: scope }),
    db.workspace.deleteMany({ where: { id: workspace.id } }),
    db.user.deleteMany({ where: { id: { in: users.map(({ id }) => id) } } }),
  ]))
  const context = { params: Promise.resolve({ id: project.id }) }

  function request(body) {
    return new Request('http://localhost/projects/' + project.id, {
      method: 'PATCH',
      headers: { 'Content-Type': 'application/json' },
      body: typeof body === 'string' ? body : JSON.stringify(body),
    })
  }

  function patch(user, body) {
    const guard = createWorkspaceRequestGuard({
      authenticate: async () => user ? { user } : null,
      handleError: handleApiError,
      db,
    })
    return guard((req, ctx, access) => handleProjectSchedule(req, ctx, access, db), { project: true })(request(body), context)
  }

  return {
    users,
    patch,
    request,
    context,
    workspace,
    read: () => db.project.findUniqueOrThrow({ where: scope }),
    activities: () => db.projectActivity.findMany({ where: { projectId: project.id, project: { workspaceId: workspace.id } } }),
  }
}

test('project schedule changes use the existing workspace and project settings permissions', integration, async (t) => {
  const fixture = await seed(t, [
    ['Owner', 'OWNER'], ['Admin', 'ADMIN'], ['Manager', 'MEMBER', 'PROJECT_MANAGER'],
    ['Contributor', 'MEMBER', 'CONTRIBUTOR'], ['Unassigned', 'MEMBER'],
  ])
  const [owner, admin, manager, contributor, unassigned] = fixture.users
  const { users: [outside] } = await seed(t)
  const dates = { startDate: '2027-01-10' }
  assert.equal((await fixture.patch(null, dates)).status, 401)
  assert.equal((await fixture.patch(outside, dates)).status, 404)
  assert.equal((await fixture.patch(contributor, dates)).status, 403)
  assert.equal((await fixture.patch(unassigned, dates)).status, 403)
  assert.equal((await fixture.activities()).length, 0)
  for (const [user, date] of [[owner, '2027-01-10'], [admin, '2027-01-11'], [manager, '2027-01-12']]) {
    assert.equal((await fixture.patch(user, { startDate: date })).status, 200)
  }
  const events = await fixture.activities()
  assert.equal(events.length, 3)
  assert.deepEqual(new Set(events.map((event) => event.actorUserId)), new Set([owner.id, admin.id, manager.id]))
  assert.ok(events.every((event) => event.type === 'PROJECT_SCHEDULE_UPDATED' && event.visibility === 'INTERNAL'))
})

test('validates calendar dates and the resulting pair, and supports equal dates, partial edits and clearing', integration, async (t) => {
  const fixture = await seed(t)
  const [owner] = fixture.users
  for (const body of [
    '{', {}, { startDate: '2027-02-29' }, { startDate: '0000-01-01' },
    { startDate: '2027-01-10T00:00:00Z' }, { targetDeliveryDate: '' },
    { startDate: '2027-01-10', targetDeliveryDate: '2027-01-09' },
    { startDate: '2027-01-10', name: 'Unrelated edit' },
  ]) {
    assert.equal((await fixture.patch(owner, body)).status, 400)
  }
  assert.equal((await fixture.activities()).length, 0)

  const dates = { startDate: '2028-02-29', targetDeliveryDate: '2028-02-29' }
  let response = await fixture.patch(owner, dates)
  assert.equal(response.status, 200)
  assert.equal(response.headers.get('cache-control'), 'no-store')
  assert.deepEqual(await response.json(), {
    startDate: isoDate(dates.startDate), targetDeliveryDate: isoDate(dates.targetDeliveryDate),
  })
  assert.equal((await fixture.patch(owner, dates)).status, 200)
  assert.equal((await fixture.activities()).length, 1)
  response = await fixture.patch(owner, { startDate: '2028-03-01' })
  assert.equal(response.status, 400)
  assert.match((await response.json()).error, /on or after/)
  assert.equal((await fixture.patch(owner, { targetDeliveryDate: '2028-02-28' })).status, 400)
  assert.equal((await fixture.patch(owner, { targetDeliveryDate: null })).status, 200)
  const project = await fixture.read()
  assert.equal(project.startDate.toISOString(), isoDate('2028-02-29'))
  assert.equal(project.targetDeliveryDate, null)
})

test('concurrent partial schedule edits cannot create an invalid date pair', integration, async (t) => {
  const fixture = await seed(t)
  const [owner] = fixture.users
  const responses = await Promise.all([
    fixture.patch(owner, { startDate: '2027-01-11' }),
    fixture.patch(owner, { targetDeliveryDate: '2027-01-10' }),
  ])
  assert.deepEqual(responses.map(({ status }) => status).sort(), [200, 400])
  const project = await fixture.read()
  assert.ok((project.startDate === null) !== (project.targetDeliveryDate === null))
  assert.equal((await fixture.activities()).length, 1)
})

test('the schedule update rolls back when its activity cannot be written', integration, async (t) => {
  const fixture = await seed(t)
  const [owner] = fixture.users
  const broken = db.$extends({
    query: { projectActivity: { createMany() { throw new Error('Activity write failed') } } },
  })
  await assert.rejects(handleProjectSchedule(fixture.request({ startDate: '2027-01-11' }), fixture.context, {
    session: { user: owner }, membership: { workspaceId: fixture.workspace.id },
  }, broken), /Activity write failed/)
  assert.equal((await fixture.read()).startDate, null)
  assert.equal((await fixture.activities()).length, 0)
})

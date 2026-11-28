import { test } from 'node:test'
import assert from 'node:assert/strict'

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
const { getDashboardProjects, getProjectsSearch } = await import('./dashboard-projects.js')

const workspaceId = 'workspace'
const userId = 'member'
const createdAt = new Date('2026-11-15T12:00:00.000Z')
const updatedAt = new Date('2026-11-20T12:00:00.000Z')

function project(id, role) {
  return {
    id,
    name: id,
    createdAt,
    status: 'ACTIVE',
    milestones: [{ title: 'Homepage', status: 'COMPLETED' }],
    ...(role ? { members: [{ role }] } : {}),
  }
}

function stubProjectReads(...results) {
  const calls = []
  return {
    calls,
    project: {
      async findMany(args) {
        calls.push(args)
        assert.ok(results.length > 0, 'Unexpected project query')
        return results.shift()
      },
    },
  }
}

test('a mixed-role member gets client details only for the project they manage', async () => {
  const projects = [
    project('managed', 'PROJECT_MANAGER'),
    project('contributed', 'CONTRIBUTOR'),
    project('viewed', 'VIEWER'),
  ]
  const locked = [{ id: 'unassigned', name: 'Unassigned', createdAt }]
  const db = stubProjectReads(projects, locked, [
    { id: 'managed', client: { name: 'Northstar Studio' }, updates: [{ createdAt: updatedAt }] },
  ])

  const result = await getDashboardProjects({ workspaceId, userId, workspaceRole: 'MEMBER' }, db)

  assert.deepEqual(result.locked, locked)
  assert.deepEqual(result.openable.map(({ viewerRole, details }) => ({ viewerRole, details })), [
    { viewerRole: 'PROJECT_MANAGER', details: { clientName: 'Northstar Studio', lastUpdate: updatedAt } },
    { viewerRole: 'CONTRIBUTOR', details: null },
    { viewerRole: 'VIEWER', details: null },
  ])
  assert.deepEqual(result.openable[1].milestones, projects[1].milestones)
  assert.deepEqual(result.openable[2].milestones, projects[2].milestones)
  assert.deepEqual(db.calls[0].where, { workspaceId, members: { some: { userId } } })
  assert.deepEqual(db.calls[0].select.members, { where: { userId }, select: { role: true } })
  assert.equal('client' in db.calls[0].select, false)
  assert.equal('updates' in db.calls[0].select, false)
  assert.deepEqual(db.calls[1].where, { workspaceId, members: { none: { userId } } })
  assert.deepEqual(db.calls[1].select, { id: true, name: true, createdAt: true })
  assert.deepEqual(db.calls[2].where, {
    workspaceId,
    id: { in: ['managed'] },
    members: { some: { userId, role: { in: ['PROJECT_MANAGER'] } } },
  })
  assert.deepEqual(db.calls[2].select.client, { select: { name: true } })
  assert.deepEqual(db.calls[2].select.updates.select, { createdAt: true })
})

test('contributors and viewers do not trigger a client details query', async () => {
  const db = stubProjectReads([project('contributed', 'CONTRIBUTOR'), project('viewed', 'VIEWER')], [])
  const { openable } = await getDashboardProjects({ workspaceId, userId, workspaceRole: 'MEMBER' }, db)

  assert.equal(db.calls.length, 2)
  assert.ok(openable.every(({ details }) => details === null))
})

test('the details query can reject a membership that changed after the list was read', async () => {
  const db = stubProjectReads([project('managed', 'PROJECT_MANAGER')], [], [])
  const { openable } = await getDashboardProjects({ workspaceId, userId, workspaceRole: 'MEMBER' }, db)

  assert.equal(openable[0].details, null)
})

for (const workspaceRole of ['OWNER', 'ADMIN']) {
  test(`a workspace ${workspaceRole} gets client names without a project membership`, async () => {
    const db = stubProjectReads([
      { ...project('project'), client: { name: 'Northstar Studio' }, updates: [] },
      { ...project('no-client'), client: null, updates: [] },
    ])

    const { openable, locked } = await getDashboardProjects({ workspaceId, userId, workspaceRole }, db)

    assert.deepEqual(locked, [])
    assert.equal(db.calls.length, 1)
    assert.deepEqual(db.calls[0].where, { workspaceId })
    assert.deepEqual(db.calls[0].select.client, { select: { name: true } })
    assert.equal(openable[0].viewerRole, workspaceRole)
    assert.deepEqual(openable[0].details, { clientName: 'Northstar Studio', lastUpdate: null })
    assert.deepEqual(openable[1].details, { clientName: null, lastUpdate: null })
  })
}

const nameMatch = { contains: 'Northstar', mode: 'insensitive' }

test('project search uses only project names for contributors, viewers and unassigned members', () => {
  for (const projectMemberships of [
    [{ role: 'CONTRIBUTOR' }],
    [{ role: 'VIEWER' }],
    [],
  ]) {
    assert.deepEqual(getProjectsSearch({
      query: 'Northstar', userId, workspaceRole: 'MEMBER', projectMemberships,
    }), {
      canSearchClients: false,
      searchFilter: { name: nameMatch },
    })
  }
})

test('a mixed-role member can only match client names on projects they manage', () => {
  const projectMemberships = [
    { projectId: 'managed', role: 'PROJECT_MANAGER' },
    { projectId: 'contributed', role: 'CONTRIBUTOR' },
    { projectId: 'viewed', role: 'VIEWER' },
  ]
  assert.deepEqual(getProjectsSearch({
    query: 'Northstar', userId, workspaceRole: 'MEMBER', projectMemberships,
  }), {
    canSearchClients: true,
    searchFilter: {
      OR: [
        { name: nameMatch },
        {
          members: { some: { userId, role: { in: ['PROJECT_MANAGER'] } } },
          client: { name: nameMatch },
        },
      ],
    },
  })
})

test('workspace owners and admins can match project and client names without an assignment', () => {
  for (const workspaceRole of ['OWNER', 'ADMIN']) {
    assert.deepEqual(getProjectsSearch({
      query: 'Northstar', userId, workspaceRole, projectMemberships: [],
    }), {
      canSearchClients: true,
      searchFilter: { OR: [{ name: nameMatch }, { client: { name: nameMatch } }] },
    })
  }
})

test('an empty search leaves the project list unfiltered', () => {
  assert.deepEqual(getProjectsSearch({
    query: '', userId, workspaceRole: 'MEMBER', projectMemberships: [{ role: 'PROJECT_MANAGER' }],
  }), {
    canSearchClients: true,
    searchFilter: {},
  })
})

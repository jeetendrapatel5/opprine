import assert from 'node:assert/strict'
import { existsSync, readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInThisContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import * as errors from './errors.js'
import * as httpErrors from './http-errors.js'
import * as permissions from './project-permissions.js'
import * as portalMilestones from './portal-milestones.js'
import * as requestFormat from '../components/dashboard/requests/request-format.js'

const require = createRequire(import.meta.url)

function loadModule(fileName, imports, resolve = require) {
  const source = readFileSync(new URL(fileName, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017,
    },
  })
  const exports = {}
  const evaluate = runInThisContext(`(function (exports, require) { ${outputText}\n})`, { filename: fileName })
  evaluate(exports, (id) => Object.hasOwn(imports, id) ? imports[id] : resolve(id, fileName))
  return exports
}

// Load the real portal components so the visibility test reaches the feed.
function loadPortalModule(fileName) {
  return loadModule(fileName, {
    'next/navigation': { useRouter: () => ({}) },
    '@/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
    '@/components/dashboard/requests/request-format': requestFormat,
  }, (id, from) => {
    const base = new URL(from, import.meta.url)
    const target = id.startsWith('@/') ? new URL('../' + id.slice(2), import.meta.url)
      : id.startsWith('.') ? new URL(id, base) : null
    if (!target) return require(id)
    for (const extension of ['.jsx', '.js', '.tsx', '.ts']) {
      const candidate = new URL(target.href + extension)
      if (existsSync(candidate)) return loadPortalModule(candidate.href)
    }
    return loadPortalModule(target.href)
  })
}

function postingFixture({ projectRole, milestoneWorkspace = 'workspace' }) {
  const saved = []
  const activities = []
  const tx = {
    milestoneUpdate: {
      create: async ({ data }) => {
        saved.push(data)
        return { ...data, id: 'new-update', createdAt: new Date() }
      },
    },
  }
  const prisma = {
    milestone: {
      findUnique: async ({ where }) => {
        assert.equal(where.id, 'milestone')
        assert.equal(where.project.workspaceId, 'workspace')
        if (milestoneWorkspace !== where.project.workspaceId) return null
        return { projectId: 'project', title: 'Milestone' }
      },
    },
    project: {
      findUnique: async ({ where, select }) => {
        assert.deepEqual(where, { id: 'project', workspaceId: 'workspace' })
        assert.equal(select.members.where.userId, 'member')
        assert.equal(select.workspace.select.members.where.userId, 'member')
        return { members: projectRole ? [{ role: projectRole }] : [], workspace: { members: [{ role: 'MEMBER' }] } }
      },
    },
    $transaction: async (write) => write(tx),
  }
  const project = loadModule('./project.js', {
    './prisma.js': prisma,
    './errors.js': errors,
    './project-permissions.js': permissions,
    './notifications/triggers.js': {},
  })
  const { POST } = loadModule('../app/api/milestones/[id]/updates/route.js', {
    '@/lib/billing/protect': {
      withActiveSubscription: (handler) => (request, context) => handler(request, context, {
        session: { user: { id: 'member', name: 'Member' } }, membership: { workspaceId: 'workspace' },
      }),
    },
    'next/server': { NextResponse: Response },
    '@/lib/prisma': prisma,
    '@/lib/cloudinary': {},
    '@/lib/project': project,
    '@/lib/project-permissions': permissions,
    '@/lib/errors': errors,
    '@/lib/http-errors': httpErrors,
    '@/lib/project-activity': {
      recordActivity: async (db, event) => {
        assert.equal(db, tx)
        activities.push(event)
      },
    },
  })

  function post(shareWithClient) {
    const body = new FormData()
    body.set('note', 'Milestone progress')
    if (shareWithClient !== undefined) body.set('shareWithClient', shareWithClient)
    const request = new Request('https://example.test/api/milestones/milestone/updates', { method: 'POST', body })
    return POST(request, { params: Promise.resolve({ id: 'milestone' }) })
  }

  return { post, saved, activities }
}

test('existing callers and an unchecked share option create internal notes', async () => {
  const contributor = postingFixture({ projectRole: 'CONTRIBUTOR' })
  const manager = postingFixture({ projectRole: 'PROJECT_MANAGER' })
  assert.equal((await contributor.post()).status, 201)
  assert.equal((await manager.post('false')).status, 201)
  assert.equal(contributor.saved[0].visibility, 'INTERNAL')
  assert.equal(manager.saved[0].visibility, 'INTERNAL')
})

test('a project manager can explicitly share and the API records the activity in the same transaction', async () => {
  const { post, saved, activities } = postingFixture({ projectRole: 'PROJECT_MANAGER' })
  const response = await post('true')
  assert.equal(response.status, 201)
  assert.equal((await response.json()).visibility, 'CLIENT')
  assert.equal(saved[0].milestoneId, 'milestone')
  assert.equal(saved[0].authorId, 'member')
  assert.equal(activities[0].projectId, 'project')
  assert.equal(activities[0].type, 'MILESTONE_UPDATE_POSTED')
})

test('contributors, unassigned members and members of another workspace cannot share', async () => {
  const cases = [
    { projectRole: 'CONTRIBUTOR', status: 403 },
    { status: 403 },
    { projectRole: 'PROJECT_MANAGER', milestoneWorkspace: 'other-workspace', status: 404 },
  ]
  for (const { status, ...access } of cases) {
    const { post, saved, activities } = postingFixture(access)
    assert.equal((await post('true')).status, status)
    assert.equal(saved.length, 0)
    assert.equal(activities.length, 0)
  }
})

test('the portal selects and renders only shared updates for the project matched by its magic link', async () => {
  const createdAt = new Date('2026-12-03T12:00:00Z')
  const personFields = { id: true, name: true, avatarUrl: true }
  const author = { id: 'member', name: 'Asha Singh', avatarUrl: 'https://example.test/asha.png', email: 'asha-private@example.test' }
  const owner = { id: 'owner', name: 'Project owner', avatarUrl: null, email: 'owner-private@example.test' }
  const shared = {
    id: 'shared', note: 'Shared progress note', createdAt, visibility: 'CLIENT', authorId: 'member', author,
    fileUrl: 'https://example.test/shared-file', fileName: 'Shared file', fileType: 'image/png', fileSize: 4096,
  }
  const internal = { id: 'internal', note: 'Private work note', createdAt, visibility: 'INTERNAL', fileUrl: 'https://example.test/private-file' }
  const legacy = { id: 'legacy', note: 'Old private work note', createdAt }
  const unattributed = { id: 'unattributed', note: 'Shared legacy note', createdAt, visibility: 'CLIENT', author: null }
  const other = { id: 'other', note: 'Other project progress note', createdAt, visibility: 'CLIENT' }
  const projects = {
    'project-token': { id: 'project', milestones: [{ id: 'milestone', title: 'Milestone', status: 'IN_PROGRESS', milestoneUpdates: [shared, internal, legacy, unattributed] }] },
    'other-token': { id: 'other-project', milestones: [{ id: 'other-milestone', title: 'Other milestone', status: 'COMPLETED', milestoneUpdates: [other] }] },
  }
  const { default: PortalPage } = loadModule('../app/portal/[token]/page.jsx', {
    'next/navigation': { notFound: () => { throw new errors.NotFoundError('Invalid link') } },
    '@/lib/prisma': {
      client: {
        findUnique: async ({ where, select }) => {
          const project = projects[where.magicToken]
          if (!project) return null
          assert.deepEqual(select.project.select.user, { select: personFields })
          assert.deepEqual(select.project.select.workspace.select.members.where, { role: 'OWNER' })
          assert.deepEqual(select.project.select.workspace.select.members.select.user.select, personFields)
          const { where: visibility, select: fields } = select.project.select.milestones.include.milestoneUpdates
          assert.deepEqual(visibility, { visibility: 'CLIENT' })
          assert.deepEqual(fields, {
            id: true, note: true, createdAt: true, fileUrl: true, fileName: true, fileType: true, fileSize: true,
            author: { select: personFields },
          })
          const milestones = project.milestones.map((milestone) => ({
            ...milestone,
            milestoneUpdates: milestone.milestoneUpdates
              .filter((update) => update.visibility === visibility.visibility)
              .map((update) => Object.fromEntries(Object.keys(fields).map((key) => [key, update[key]]))),
          }))
          return {
            name: 'Client',
            project: { ...project, user: owner, workspace: { members: [], name: 'Workspace' }, workspaceId: 'workspace', milestones, updates: [], invoices: [] },
          }
        },
        update: async () => {},
      },
    },
    '@/lib/projectProgress': { getProjectProgress: () => ({}) },
    '@/lib/project': { listProjectMembersForPortal: async () => [] },
    '@/lib/portal-milestones': portalMilestones,
    '@/lib/client-requests': { listPortalRequests: async () => ({}), markRequestsViewed: async () => {} },
    '@/lib/project-hold': {},
    '@/lib/project-hold-requests': { getPortalHoldRequestStatus: async () => null },
    '@/components/portal/PortalView': () => null,
    '@/lib/invoice-payments': { invoiceCheckoutMode: () => 'LIVE' },
    '@/lib/invoice-bank-transfer': {},
    '@/lib/payment-settings-safety': { invoiceBankDetailsChangedRecently: () => false },
  })
  const { default: ProjectMilestones } = loadPortalModule('../components/portal/ProjectMilestones.jsx')
  const open = (token) => PortalPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) })
  const page = await open('project-token')
  const { default: PortalShell } = loadPortalModule('../components/portal/PortalShell.jsx')
  const timeline = createElement(ProjectMilestones, { milestones: page.props.milestones, owner: page.props.timelineOwner })
  const markup = renderToStaticMarkup(createElement(PortalShell, {
    navItems: [{ id: 'timeline', title: 'Project timeline', label: 'Timeline' }],
    views: { timeline }, identity: { freelancerName: page.props.timelineOwner.name, clientName: 'Client' },
    project: { name: 'Project', percentage: 10, statusLabel: 'On track' },
  }))
  assert.match(markup, /Shared progress note/)
  assert.match(markup, /<img[^>]+src="https:\/\/example.test\/shared-file"/)
  assert.match(markup, /Asha Singh/)
  assert.match(markup, /https:\/\/example.test\/asha.png/)
  assert.ok(markup.lastIndexOf('Project owner') > markup.indexOf('Asha Singh'))
  assert.deepEqual(page.props.milestones[0].milestoneUpdates[0].author, {
    id: 'member', name: 'Asha Singh', avatarUrl: 'https://example.test/asha.png',
  })
  assert.deepEqual(page.props.timelineOwner, { id: 'owner', name: 'Project owner', avatarUrl: null })
  assert.doesNotMatch(JSON.stringify(page.props), /"email"|private@example\.test/)
  assert.doesNotMatch(markup, /mailto:|private@example\.test/)
  assert.doesNotMatch(JSON.stringify(page.props), /Private work note|Old private work note|private-file|Other project progress note|authorId/)

  const otherPage = await open('other-token')
  const otherMarkup = renderToStaticMarkup(createElement(ProjectMilestones, { milestones: otherPage.props.milestones }))
  assert.match(otherMarkup, /1 update · 0 files/)
  assert.doesNotMatch(otherMarkup, /Other project progress note/)
  assert.doesNotMatch(otherMarkup, /Shared progress note/)
  await assert.rejects(open('invalid-token'), errors.NotFoundError)
})

test('active portal updates show the newest five inside the open milestone', () => {
  const { default: ProjectMilestones } = loadPortalModule('../components/portal/ProjectMilestones.jsx')
  const update = (id, day, props) => ({
    id, note: id, createdAt: new Date(Date.UTC(2026, 11, day)),
    ...props,
  })
  const milestones = [{
    id: 'active', status: 'IN_PROGRESS', title: 'Milestone',
    milestoneUpdates: [
      update('Old progress', 1),
      update('A new progress note. See https://example.test/page.', 6, { fileUrl: 'javascript:alert(1)' }),
      update('Midway progress', 2, { fileUrl: 'https://example.test/report', fileName: 'review.pdf' }),
      update('Recent progress', 5),
      update('Fourth progress note', 4),
      update('Third progress note', 3),
    ],
  }, {
    id: 'pending', status: 'PENDING', title: 'Next milestone',
    milestoneUpdates: [update('Pending progress note', 4)],
  }, {
    id: 'complete', status: 'COMPLETED', title: 'Completed work',
    deliveryHeadline: 'Finished homepage', deliveryChecklist: ['Do not show a new checklist'],
  }]
  const markup = renderToStaticMarkup(createElement(ProjectMilestones, { milestones }))
  assert.ok(markup.indexOf('A new progress note') < markup.indexOf('Recent progress'))
  assert.ok(markup.indexOf('Recent progress') < markup.indexOf('Midway progress'))
  assert.match(markup, /href="https:\/\/example.test\/page"/)
  assert.match(markup, /Show 1 earlier update/)
  assert.match(markup, /aria-label="Preview review\.pdf"/)
  assert.match(markup, /id="milestone-active"[^>]*>.*aria-expanded="true"/)
  assert.match(markup, /id="milestone-complete"[^>]*>.*aria-expanded="false"/)
  assert.doesNotMatch(markup, /What was delivered|javascript:|Old progress|Pending progress note|Do not show a new checklist|<time/)
})

test('timeline attribution falls back from project owner to workspace owner, workspace name and developer', () => {
  const project = { id: 'project-owner', name: 'Project owner', avatarUrl: 'https://example.test/photo', email: 'private@example.test' }
  const workspace = { id: 'workspace-owner', name: 'Workspace owner', avatarUrl: 'javascript:bad' }
  assert.deepEqual(portalMilestones.timelineOwner(project, workspace, 'Workspace'), {
    id: 'project-owner', name: 'Project owner', avatarUrl: 'https://example.test/photo',
  })
  assert.deepEqual(portalMilestones.timelineOwner(null, workspace, 'Workspace'), {
    id: 'workspace-owner', name: 'Workspace owner', avatarUrl: null,
  })
  assert.deepEqual(portalMilestones.timelineOwner(null, null, 'Workspace'), { id: null, name: 'Workspace', avatarUrl: null })
  assert.deepEqual(portalMilestones.timelineOwner(), { id: null, name: 'Your developer', avatarUrl: null })
})

test('the first milestone in review opens first, while empty milestones stay plain', () => {
  const { default: ProjectMilestones } = loadPortalModule('../components/portal/ProjectMilestones.jsx')
  const milestones = [{
    id: 'empty', status: 'PENDING', title: 'Future work',
  }, {
    id: 'active', status: 'IN_PROGRESS', title: 'Progress',
    milestoneUpdates: [{ id: 'update', note: 'Collapsed progress note', createdAt: new Date('2026-12-03') }],
  }, {
    id: 'review', status: 'IN_REVIEW', title: 'First review',
    deliveryHeadline: 'Review headline',
  }, { id: 'second-review', status: 'IN_REVIEW', title: 'Second review', deliveryHeadline: 'Other review headline' }]
  const markup = renderToStaticMarkup(createElement(ProjectMilestones, { milestones }))
  assert.match(markup, /id="milestone-empty"[^>]*><h3[^>]*><span/)
  assert.match(markup, /aria-labelledby="milestone-review-title" aria-expanded="true"/)
  assert.match(markup, /Your developer<\/span> sent this for review/)
  assert.match(markup, /Review headline/)
  assert.doesNotMatch(markup, /Other review headline|Collapsed progress note/)
})

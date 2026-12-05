import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import { createRequire } from 'node:module'
import test from 'node:test'
import { runInThisContext } from 'node:vm'
import { createElement } from 'react'
import { renderToStaticMarkup } from 'react-dom/server'
import ts from 'typescript'
import * as errors from './errors.js'
import * as httpErrors from './http-errors.js'
import * as permissions from './project-permissions.js'
import * as portalFormat from './portal-format.js'
import * as requestFormat from '../components/dashboard/requests/request-format.js'

const require = createRequire(import.meta.url)

function loadModule(fileName, imports) {
  const source = readFileSync(new URL(fileName, import.meta.url), 'utf8')
  const { outputText } = ts.transpileModule(source, {
    fileName,
    compilerOptions: {
      esModuleInterop: true, jsx: ts.JsxEmit.ReactJSX, module: ts.ModuleKind.CommonJS,
    },
  })
  const exports = {}
  const evaluate = runInThisContext(`(function (exports, require) { ${outputText}\n})`, { filename: fileName })
  evaluate(exports, (id) => Object.hasOwn(imports, id) ? imports[id] : require(id))
  return exports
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
  const shared = { id: 'shared', note: 'Shared progress note', createdAt, visibility: 'CLIENT', authorId: 'member' }
  const internal = { id: 'internal', note: 'Private work note', createdAt, visibility: 'INTERNAL', fileUrl: 'https://example.test/private-file' }
  const legacy = { id: 'legacy', note: 'Old private work note', createdAt }
  const other = { id: 'other', note: 'Other project progress note', createdAt, visibility: 'CLIENT' }
  const projects = {
    'project-token': { id: 'project', milestones: [{ id: 'milestone', title: 'Milestone', status: 'IN_PROGRESS', milestoneUpdates: [shared, internal, legacy] }] },
    'other-token': { id: 'other-project', milestones: [{ id: 'other-milestone', title: 'Other milestone', status: 'COMPLETED', milestoneUpdates: [other] }] },
  }
  const { default: PortalPage } = loadModule('../app/portal/[token]/page.jsx', {
    'next/navigation': { notFound: () => { throw new errors.NotFoundError('Invalid link') } },
    '@/lib/prisma': {
      client: {
        findUnique: async ({ where, select }) => {
          const project = projects[where.magicToken]
          if (!project) return null
          const { where: visibility, select: fields } = select.project.select.milestones.include.milestoneUpdates
          assert.deepEqual(visibility, { visibility: 'CLIENT' })
          assert.deepEqual(fields, { id: true, note: true, createdAt: true, fileUrl: true, fileName: true, fileSize: true })
          const milestones = project.milestones.map((milestone) => ({
            ...milestone,
            milestoneUpdates: milestone.milestoneUpdates
              .filter((update) => update.visibility === visibility.visibility)
              .map((update) => Object.fromEntries(Object.keys(fields).map((key) => [key, update[key]]))),
          }))
          return { name: 'Client', project: { ...project, workspace: {}, workspaceId: 'workspace', milestones, updates: [], invoices: [] } }
        },
        update: async () => {},
      },
    },
    '@/lib/projectProgress': { getProjectProgress: () => ({}) },
    '@/lib/project': { listProjectMembersForPortal: async () => [] },
    '@/lib/client-requests': { listPortalRequests: async () => ({}), markRequestsViewed: async () => {} },
    '@/lib/project-hold': {},
    '@/lib/project-hold-requests': { getPortalHoldRequestStatus: async () => null },
    '@/components/portal/PortalView': () => null,
    '@/lib/invoice-payments': { invoiceCheckoutMode: () => 'LIVE' },
    '@/lib/invoice-bank-transfer': {},
    '@/lib/payment-settings-safety': { invoiceBankDetailsChangedRecently: () => false },
  })
  const ui = loadModule('../components/portal/ui.jsx', {
    '@/lib/utils': { cn: (...names) => names.filter(Boolean).join(' ') },
  })
  const { default: ProjectMilestones } = loadModule('../components/portal/ProjectMilestones.jsx', {
    'next/navigation': {},
    '@/components/dashboard/requests/request-format': requestFormat,
    '@/lib/portal-format': portalFormat,
    './ui': ui,
  })
  const open = (token) => PortalPage({ params: Promise.resolve({ token }), searchParams: Promise.resolve({}) })
  const page = await open('project-token')
  const markup = renderToStaticMarkup(createElement(ProjectMilestones, { milestones: page.props.milestones }))
  assert.match(markup, /Shared progress note/)
  assert.doesNotMatch(JSON.stringify(page.props), /Private work note|Old private work note|private-file|Other project progress note|authorId/)

  const otherPage = await open('other-token')
  const otherMarkup = renderToStaticMarkup(createElement(ProjectMilestones, { milestones: otherPage.props.milestones }))
  assert.match(otherMarkup, /Other project progress note/)
  assert.doesNotMatch(otherMarkup, /Shared progress note/)
  await assert.rejects(open('invalid-token'), errors.NotFoundError)
})

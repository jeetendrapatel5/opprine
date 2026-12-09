import assert from 'node:assert/strict'
import { randomUUID } from 'node:crypto'
import { readFileSync } from 'node:fs'
import test, { after, before } from 'node:test'
import { runInThisContext } from 'node:vm'
import { PrismaPg } from '@prisma/adapter-pg'
import { PrismaClient } from '@prisma/client'
import ts from 'typescript'
import * as validation from './client-request-validation.js'
import * as errors from './errors.js'
import { handleApiError } from './http-errors.js'
import { can } from './project-permissions.js'
import { z } from 'zod'

const routePath = new URL('../app/api/portal/[token]/sign-off/route.js', import.meta.url)
const routeCode = ts.transpileModule(readFileSync(routePath, 'utf8'), {
  compilerOptions: { module: ts.ModuleKind.CommonJS },
}).outputText
const loadRoute = runInThisContext('(function(exports, require) { ' + routeCode + '\n})')

function post({ db, signOffProject, portalRateLimit = () => null }) {
  const imports = {
    zod: { z },
    '@/lib/prisma': { default: db },
    '@/lib/client-request-validation': validation,
    '@/lib/errors': errors,
    '@/lib/http-errors': { handleApiError },
    '@/lib/portal-rate-limit': { portalRateLimit },
    '@/lib/project-sign-off': { signOffProject },
  }
  const route = {}
  loadRoute(route, (name) => imports[name])
  return (token, body) => route.POST(new Request('http://localhost/sign-off', {
    method: 'POST',
    headers: { 'Content-Type': 'application/json' },
    body: typeof body === 'string' ? body : JSON.stringify(body),
  }), { params: Promise.resolve({ token }) })
}

test('the route normalizes optional feedback and rejects invalid ratings or caller-supplied IDs', async (t) => {
  const signOffProject = t.mock.fn(async () => ({ status: 'COMPLETED' }))
  const submit = post({ signOffProject })
  for (const body of [
    '{', null, {}, { clientRating: 0 }, { clientRating: 6 }, { clientRating: '5' }, { clientRating: 2.5 },
    { clientRating: 5, testimonial: 'a'.repeat(2001) }, { clientRating: 5, testimonial: String.fromCharCode(0) },
    { clientRating: 5, projectId: 'other' }, { clientRating: 5, workspaceId: 'other' }, { clientRating: 5, isPublic: true },
  ]) {
    assert.equal((await submit('link', body)).status, 400)
  }
  assert.equal(signOffProject.mock.callCount(), 0)
  for (const testimonial of [undefined, null, '   ', ' Thank you! ']) {
    const response = await submit('link', { clientRating: 5, testimonial })
    assert.equal(response.status, 200)
    assert.equal(response.headers.get('cache-control'), 'no-store')
  }
  assert.deepEqual(signOffProject.mock.calls.map(({ arguments: [input] }) => input), [
    { token: 'link', clientRating: 5, testimonial: null },
    { token: 'link', clientRating: 5, testimonial: null },
    { token: 'link', clientRating: 5, testimonial: null },
    { token: 'link', clientRating: 5, testimonial: 'Thank you!' },
  ])
})

test('the route rate-limits before parsing and the client permission is scoped to sign-off', async () => {
  const submit = post({ portalRateLimit: () => new Response(null, { status: 429 }) })
  assert.equal((await submit('link', '{')).status, 429)
  assert.equal(can('CLIENT', 'project:sign-off'), true)
  assert.equal(can('CLIENT', 'publishShowcase'), false)
  for (const role of ['OWNER', 'ADMIN', 'PROJECT_MANAGER', 'CONTRIBUTOR', 'VIEWER']) {
    assert.equal(can(role, 'project:sign-off'), false)
  }
})

// Use a disposable local database with all migrations applied.
const url = process.env.PROJECT_SIGN_OFF_TEST_DATABASE_URL
const integration = { skip: url ? false : 'PROJECT_SIGN_OFF_TEST_DATABASE_URL is not set' }
let db, signOffProject

before(async () => {
  if (!url) return
  process.env.DATABASE_URL ??= url
  process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
  ;({ signOffProject } = await import('./project-sign-off.js'))
  db = new PrismaClient({ adapter: new PrismaPg({ connectionString: url }) })
})

after(async () => db?.$disconnect())

const discovery = { title: 'Discovery', order: 0, status: 'COMPLETED' }
const review = { title: 'Client Review & Testing', order: 1, status: 'IN_REVIEW' }

async function seed(t, { milestones = [discovery, review], ...overrides } = {}) {
  const token = randomUUID()
  const { project, workspace, owner } = await db.$transaction(async (tx) => {
    const workspace = await tx.workspace.create({ data: { name: 'Sign-off test workspace' } })
    const owner = await tx.user.create({
      data: { name: 'Owner', email: token + '@example.invalid', password: 'test' },
    })
    const project = await tx.project.create({
      data: {
        name: 'Sample project',
        userId: owner.id,
        workspaceId: workspace.id,
        client: { create: { name: 'Client', email: 'client@example.invalid', magicToken: token } },
        milestones: { create: milestones },
        ...overrides,
      },
    })
    return { project, workspace, owner }
  })
  const scope = { id: project.id, workspaceId: workspace.id }
  t.after(() => db.$transaction([
    db.project.deleteMany({ where: scope }),
    db.workspace.deleteMany({ where: { id: workspace.id } }),
    db.user.deleteMany({ where: { id: owner.id } }),
  ]))
  return { token, scope, read: () => db.project.findUniqueOrThrow({ where: scope }) }
}

test('a valid anonymous submission completes its project once and preserves showcase settings', integration, async (t) => {
  const privateSlug = 'draft-' + randomUUID()
  const project = await seed(t, { publicSlug: privateSlug })
  const other = await seed(t)
  const submit = post({ db, signOffProject })
  const responses = await Promise.all([
    submit(project.token, { clientRating: 5, testimonial: 'Great work' }),
    submit(project.token, { clientRating: 4 }),
  ])
  const results = await Promise.all(responses.map((response) => response.json()))
  assert.deepEqual(responses.map((response) => response.status), [200, 200])
  assert.deepEqual(results[0], results[1])
  const saved = await project.read()
  assert.deepEqual(results[0], {
    status: 'COMPLETED', clientRating: saved.clientRating, testimonial: saved.testimonial, publicSlug: null,
  })
  assert.equal(saved.isPublic, false)
  assert.equal(saved.publicSlug, privateSlug)
  assert.equal((await other.read()).status, 'ACTIVE')
  const activities = await db.projectActivity.findMany({
    where: { projectId: project.scope.id, project: { workspaceId: project.scope.workspaceId } },
    select: { type: true, actorType: true, actorName: true, metadata: true },
  })
  assert.deepEqual(activities, [{ type: 'PROJECT_SIGNED_OFF', actorType: 'CLIENT', actorName: 'Client', metadata: null }])
})

test('the server rejects early sign-off, held projects and revoked links', integration, async (t) => {
  const early = await seed(t, { milestones: [{ ...discovery, status: 'IN_PROGRESS' }, review] })
  const hold = await seed(t, { status: 'ON_HOLD' })
  const revoked = await seed(t)
  await db.client.update({
    where: { magicToken: revoked.token, project: revoked.scope },
    data: { magicToken: randomUUID() },
  })
  const submit = post({ db, signOffProject })
  assert.equal((await submit(early.token, { clientRating: 5 })).status, 409)
  assert.equal((await submit(hold.token, { clientRating: 5 })).status, 409)
  assert.equal((await submit(revoked.token, { clientRating: 5 })).status, 404)
  for (const project of [early, hold, revoked]) {
    assert.equal((await project.read()).clientRating, null)
  }
})

test('the server accepts completed custom phases and rolls back if the activity cannot be recorded', integration, async (t) => {
  const project = await seed(t, { milestones: [discovery] })
  const broken = db.$extends({
    query: { projectActivity: { createMany() { throw new Error('Activity write failed') } } },
  })
  const feedback = { token: project.token, clientRating: 5, testimonial: null }
  await assert.rejects(signOffProject(feedback, broken), /Activity write failed/)
  assert.equal((await project.read()).status, 'ACTIVE')
  assert.equal((await project.read()).clientRating, null)
  const saved = await signOffProject(feedback, db)
  assert.deepEqual(saved, { status: 'COMPLETED', clientRating: 5, testimonial: null, publicSlug: null })
})

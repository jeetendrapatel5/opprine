import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'
import { parseInput } from './client-request-validation.js'
import { handleApiError } from './http-errors.js'
import * as scheduleValidation from './project-schedule-validation.js'

const source = readFileSync(new URL('../app/api/projects/route.js', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(source, { compilerOptions: { module: ts.ModuleKind.CommonJS } })
const loadRoute = runInThisContext('(function(exports, require, Date) { ' + outputText + '\n})')

const now = '2027-01-14T23:59:59.999Z'

function createFixture() {
  class CreationDate extends Date {
    constructor(value = now) {
      super(value)
    }
  }
  const creates = []
  const memberships = []
  const tx = {
    $executeRaw: async () => {},
    project: {
      async create({ data }) {
        creates.push(data)
        const { createdAt, startDate, targetDeliveryDate } = data
        return { id: 'new-project', createdAt, startDate, targetDeliveryDate }
      },
    },
    projectMember: {
      async create({ data }) { memberships.push(data) },
    },
  }
  const imports = {
    '@/lib/billing/protect': {
      withActiveSubscription: (handler) => (request) => handler(request, {}, {
        session: { user: { id: 'creator' } },
        membership: { workspaceId: 'workspace' },
      }),
    },
    'next/server': { NextResponse: Response },
    '@/lib/prisma': { default: { $transaction: (callback) => callback(tx) } },
    crypto: { default: { randomBytes: (length) => Buffer.alloc(length) } },
    '@/lib/magic-token': { generateMagicToken: () => 'fixture-link' },
    '@/lib/billing/entitlements': { assertWithinLimit: async () => ({ allowed: true }) },
    '@/lib/errors': {},
    '@/lib/http-errors': { handleApiError },
    '@/lib/client-request-validation': { parseInput },
    '@/lib/project-schedule-validation': scheduleValidation,
  }
  const route = {}
  loadRoute(route, (name) => imports[name], CreationDate)

  const post = (dates = {}) => route.POST(new Request('http://localhost/api/projects', {
    method: 'POST',
    body: JSON.stringify({
      name: 'New project', clientName: 'Client', clientEmail: 'client@example.invalid', ...dates,
    }),
  }))
  return { post, creates, memberships }
}

test('creation defaults the start to its UTC creation date and accepts an omitted or null delivery date', async () => {
  for (const dates of [{}, { targetDeliveryDate: null }]) {
    const { post, creates, memberships } = createFixture()
    const response = await post(dates)
    assert.equal(response.status, 201)
    assert.deepEqual(await response.json(), {
      id: 'new-project', createdAt: now, startDate: '2027-01-14T00:00:00.000Z', targetDeliveryDate: null,
    })
    assert.equal(creates.length, 1)
    assert.equal(creates[0].workspaceId, 'workspace')
    assert.deepEqual(memberships, [{ projectId: 'new-project', userId: 'creator', role: 'PROJECT_MANAGER' }])
  }
})

test('creation stores delivery on the same UTC day as the start or later', async () => {
  const { post } = createFixture()
  for (const date of ['2027-01-14', '2027-02-01']) {
    const response = await post({ targetDeliveryDate: date, startDate: '2028-01-01' })
    assert.equal(response.status, 201)
    const project = await response.json()
    assert.equal(project.startDate, '2027-01-14T00:00:00.000Z')
    assert.equal(project.targetDeliveryDate, date + 'T00:00:00.000Z')
  }
})

test('creation rejects earlier or invalid delivery dates before creating records', async () => {
  const { post, creates, memberships } = createFixture()
  const early = await post({ targetDeliveryDate: '2027-01-13', startDate: '2027-01-01' })
  assert.equal(early.status, 400)
  assert.match((await early.json()).error, /on or after the start date/)
  for (const date of ['2027-02-29', '2027-01-14T00:00:00Z', '0000-01-01', 123]) {
    const response = await post({ targetDeliveryDate: date })
    assert.equal(response.status, 400)
    assert.match((await response.json()).error, /valid calendar date/)
  }
  assert.equal(creates.length, 0)
  assert.equal(memberships.length, 0)
})

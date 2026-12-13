import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import { handleApiError } from '../http-errors.js'
import { handleRazorpayWebhook } from './webhook-handler.js'
import { syncSubscriptionState } from './subscription-sync.js'
import { BILLING_SUCCESS_PATH, DASHBOARD_PATH, PRICING_PATH } from './paths.js'

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
const { createWorkspaceForUser } = await import('../workspace.js')
const { acceptInvite } = await import('../invites.js')
const { createWorkspaceRequestGuard, getSignInDestination, getWorkspaceBilling } = await import('./workspace-access.js')

const USER = 'member'
const OWNER = 'owner'
const PERSONAL = 'personal'
const TEAM = 'team'
const SUB_ID = 'sub_123'
const SECRET = 'test_webhook_secret'
const future = () => new Date(Date.now() + 86_400_000)
const subscription = (status = 'ACTIVE') => ({
  workspaceId: TEAM, status, plan: 'TEAM', currentPeriodEnd: future(), razorpaySubscriptionId: SUB_ID,
})

function database(teamSubscription) {
  const workspaces = [{ id: TEAM, name: 'Studio' }]
  const users = {
    [USER]: { id: USER, email: 'member@example.test' },
    [OWNER]: { id: OWNER, activeWorkspaceId: TEAM },
  }
  const members = [{ userId: OWNER, workspaceId: TEAM, role: 'OWNER', workspace: workspaces[0] }]
  const invite = {
    id: 'invite', token: 'valid', email: users[USER].email, workspaceId: TEAM,
    role: 'MEMBER', status: 'PENDING', expiresAt: future(), createdAt: new Date(),
  }
  const subscriptions = teamSubscription ? [teamSubscription] : []
  const events = []
  const db = {
    $executeRaw: async () => {},
    $transaction: async (fn) => fn(db),
    user: {
      findUnique: async ({ where }) => users[where.id],
      update: async ({ where, data }) => Object.assign(users[where.id], data),
    },
    workspace: {
      create: async ({ data }) => {
        const created = { id: PERSONAL, ...data }
        workspaces.push(created)
        return created
      },
    },
    workspaceMember: {
      findFirst: async ({ where }) => members.find((row) =>
        row.userId === where.userId && (!where.workspaceId || row.workspaceId === where.workspaceId)) ?? null,
      create: async ({ data }) => members.push({ ...data, workspace: workspaces.find(x => x.id === data.workspaceId) }),
      count: async ({ where }) => members.filter(x => x.workspaceId === where.workspaceId).length,
    },
    workspaceInvite: {
      findUnique: async ({ where }) => where.token === invite.token ? invite : null,
      update: async ({ data }) => Object.assign(invite, data),
    },
    subscription: {
      findUnique: async ({ where }) => subscriptions.find(row =>
        where.workspaceId ? row.workspaceId === where.workspaceId : row.razorpaySubscriptionId === where.razorpaySubscriptionId) ?? null,
      update: async ({ where, data }) => Object.assign(subscriptions.find(row => row.id === where.id), data),
    },
    project: {
      count: async () => 0,
      findUnique: async ({ where }) => where.id === 'team_project' && where.workspaceId === TEAM ? { id: where.id } : null,
    },
    client: { count: async () => 0 },
    webhookEvent: {
      findFirst: async ({ where }) => events.find(row => where.OR.some(condition =>
        Object.entries(condition).every(([key, value]) => row[key] === value))) ?? null,
      create: async ({ data }) => events.push(data),
    },
  }
  return { db, subscriptions, events }
}

function protectedRoute(db, userId, handler, options) {
  return createWorkspaceRequestGuard({
    db,
    authenticate: async () => ({ user: { id: userId } }),
    handleError: handleApiError,
  })(handler, options)
}

test('an ordinary new workspace signs in to pricing, with no subscription row', async () => {
  const { db, subscriptions } = database()
  await createWorkspaceForUser(USER, { name: 'Personal', db })
  assert.equal(await getSignInDestination(USER, null, db), PRICING_PATH)
  assert.equal(subscriptions.length, 0)
})

test('an unpaid API request returns 402 before reading or mutating any protected data', async () => {
  const { db } = database()
  await createWorkspaceForUser(USER, { name: 'Personal', db })
  const route = protectedRoute(db, USER, () => assert.fail('unpaid handler ran'))
  const result = await route(new Request('https://example.test/api/projects'), {})
  assert.equal(result.status, 402)
  assert.equal((await result.json()).code, 'SUBSCRIPTION_REQUIRED')
})

test('sign-in preserves a client answer link after the workspace access check', async () => {
  const { db } = database(subscription())
  const target = '/dashboard/projects/team_project?request=req_1'
  assert.equal(await getSignInDestination(OWNER, target, db), '/dashboard/projects/team_project?panel=requests&request=req_1')
  assert.equal(await getSignInDestination(USER, target, db), PRICING_PATH)
  assert.equal(await getSignInDestination(OWNER, 'https://example.test' + target, db), DASHBOARD_PATH)
  assert.equal(await getSignInDestination(OWNER, '/dashboard/projects/team_project?request=%2F%2Fevil.test', db), DASHBOARD_PATH)
})

test('a fake payment success URL cannot change the workspace status or open the dashboard', async () => {
  const { db, subscriptions } = database(subscription('PENDING'))
  const url = new URL(BILLING_SUCCESS_PATH + '?paid=1&status=ACTIVE&subscription_id=forged', 'https://example.test')
  assert.equal(await getSignInDestination(OWNER, url.pathname + url.search, db), PRICING_PATH)
  assert.deepEqual(await getWorkspaceBilling(TEAM, db), { plan: 'FREE', active: false, status: 'PENDING' })
  assert.equal(subscriptions[0].status, 'PENDING')
})

test('a verified webhook activates the workspace only once and reconciliation alone cannot do it', async () => {
  const { db, subscriptions, events } = database({ ...subscription('PENDING'), id: 'local' })
  const razorpay = { subscriptions: { fetch: async () => ({
    id: SUB_ID, status: 'active', paid_count: 1, current_end: Math.floor(future().getTime() / 1000),
  }) } }
  assert.equal(await syncSubscriptionState(db, razorpay, SUB_ID), 'IGNORED')
  assert.equal(subscriptions[0].status, 'PENDING')

  const rawBody = JSON.stringify({ event: 'subscription.charged', payload: {
    subscription: { entity: { id: SUB_ID } },
  } })
  const signature = createHmac('sha256', SECRET).update(rawBody).digest('hex')
  const args = { rawBody, eventId: 'evt_1', secret: SECRET, prisma: db, razorpay }
  assert.equal((await handleRazorpayWebhook({ ...args, signature: 'bad' })).status, 400)
  assert.equal(subscriptions[0].status, 'PENDING')
  assert.equal((await handleRazorpayWebhook({ ...args, signature })).body.status, 'processed')
  assert.equal((await handleRazorpayWebhook({ ...args, signature })).body.status, 'duplicate')
  assert.equal(await getSignInDestination(OWNER, null, db), DASHBOARD_PATH)
  assert.equal(events.length, 1)
})

test('an invite changes the selected workspace and grants member access from its paid subscription', async () => {
  const { db } = database(subscription())
  await createWorkspaceForUser(USER, { name: 'Personal', db })
  assert.equal(await getSignInDestination(USER, '/invite/valid', db), '/invite/valid')
  assert.equal(await getSignInDestination(USER, '//example.com/invite/valid', db), PRICING_PATH)

  const joined = await acceptInvite('valid', USER, db)
  assert.deepEqual(joined, { workspaceId: TEAM, role: 'MEMBER' })
  assert.equal(await getSignInDestination(USER, null, db), DASHBOARD_PATH)

  const route = protectedRoute(db, USER, (_request, _context, { membership }) =>
    Response.json({ role: membership.role }), { project: true })
  const request = new Request('https://example.test/api/projects/team_project')
  const result = await route(request, { params: Promise.resolve({ id: 'team_project' }) })
  assert.deepEqual(await result.json(), { role: 'MEMBER' })
  assert.equal((await route(request, { params: Promise.resolve({ id: 'unpaid_project' }) })).status, 404)
})

test('a verified checkout attempt creates the paid subscription without a browser-side write', async () => {
  const { db, subscriptions } = database()
  const attempt = {
    id: 'attempt', workspaceId: TEAM, status: 'CREATED', plan: 'STARTER', razorpaySubscriptionId: SUB_ID,
    billingCycle: 'MONTHLY', razorpayPlanId: 'plan_paid', currency: 'INR',
  }
  db.checkoutAttempt = {
    findUnique: async ({ where }) => where.razorpaySubscriptionId === SUB_ID ? attempt : null,
    update: async ({ data }) => Object.assign(attempt, data),
  }
  db.subscription.create = async ({ data }) => subscriptions.push({ id: 'created', ...data })

  const razorpay = {
    subscriptions: {
      fetch: async () => ({ id: SUB_ID, status: 'active', paid_count: 1 }),
    },
  }
  assert.equal(await syncSubscriptionState(db, razorpay, SUB_ID), 'IGNORED')
  assert.equal(await getSignInDestination(OWNER, null, db), PRICING_PATH)
  assert.equal(subscriptions.length, 0)

  const rawBody = JSON.stringify({ event: 'subscription.charged', payload: {
    subscription: { entity: { id: SUB_ID } },
  } })
  const signature = createHmac('sha256', SECRET).update(rawBody).digest('hex')
  const response = await handleRazorpayWebhook({
    rawBody, signature, eventId: 'evt_checkout', secret: SECRET, prisma: db, razorpay,
  })
  assert.equal(response.body.status, 'processed')
  assert.equal(attempt.status, 'COMPLETED')
  assert.equal(subscriptions[0].plan, 'STARTER')
  assert.equal(await getSignInDestination(OWNER, null, db), DASHBOARD_PATH)
})

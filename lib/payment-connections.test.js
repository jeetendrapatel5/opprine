import test from 'node:test'
import assert from 'node:assert/strict'
import { ValidationError } from './errors.js'
import {
  createPaymentConnection, disconnectPaymentConnection, parseConnectionUpdate,
  toPaymentConnectionSettings, updatePaymentConnection,
} from './payment-connections.js'
import {
  parseConnectionCredentials, PaymentProviderUnavailableError, verifyConnectionCredentials,
} from './payment-providers.js'

const razorpay = { provider: 'RAZORPAY', label: '  India  ', publicKey: 'rzp_test_ExampleAB12', secret: 'test-secret' }
const paypal = { provider: 'PAYPAL', label: 'International', publicKey: 'example-client-id', secret: 'test-secret' }

test('detects Razorpay mode and rejects mismatched or malformed keys', () => {
  assert.deepEqual(parseConnectionCredentials(razorpay), { ...razorpay, label: 'India', mode: 'TEST' })
  assert.equal(parseConnectionCredentials({ ...razorpay, publicKey: 'rzp_live_ExampleAB12', mode: 'LIVE' }).mode, 'LIVE')
  assert.throws(() => parseConnectionCredentials({ ...razorpay, mode: 'LIVE' }), /does not match/)
  assert.throws(() => parseConnectionCredentials({ ...razorpay, publicKey: 'rzp_fake_ExampleAB12' }), ValidationError)
})

test('requires an explicit PayPal environment and complete credentials', () => {
  assert.throws(() => parseConnectionCredentials(paypal), /Choose Test or Live/)
  assert.throws(() => parseConnectionCredentials({ ...paypal, mode: 'SANDBOX' }), ValidationError)
  assert.throws(() => parseConnectionCredentials({ ...paypal, mode: 'TEST', secret: '  ' }), ValidationError)
  assert.throws(() => parseConnectionCredentials({ ...paypal, mode: 'TEST', label: ' ' }), ValidationError)
  assert.equal(parseConnectionCredentials({ ...paypal, mode: 'LIVE' }).mode, 'LIVE')
})

test('allows rename and setting a default without accepting private field updates', () => {
  assert.deepEqual(parseConnectionUpdate({ label: ' New ', secretEnc: 'ignored' }), { label: 'New' })
  assert.deepEqual(parseConnectionUpdate({ isDefault: true }), { isDefault: true })
  assert.throws(() => parseConnectionUpdate({ isDefault: false }), ValidationError)
  assert.throws(() => parseConnectionUpdate({ secret: 'ignored' }), ValidationError)
})

test('returns a masked key and only allowed settings fields', () => {
  const connection = {
    ...parseConnectionCredentials(razorpay),
    id: 'connection', status: 'ACTIVE', isDefault: true, secretEnc: 'encrypted', webhookSecretEnc: 'encrypted',
    webhookId: 'webhook', createdById: 'user', createdAt: 'created', updatedAt: 'updated', workspaceId: 'workspace',
  }
  assert.deepEqual(toPaymentConnectionSettings(connection), {
    id: 'connection', provider: 'RAZORPAY', mode: 'TEST', label: 'India', maskedKey: 'rzp_test_••••AB12',
    status: 'ACTIVE', isDefault: true, createdAt: 'created', updatedAt: 'updated',
    webhookConfiguredAt: null, lastWebhookAt: null, lastPaymentAt: null,
  })
  assert.equal(toPaymentConnectionSettings({ ...connection, provider: 'PAYPAL', publicKey: 'short1234' }).maskedKey, '••••1234')
  assert.equal(toPaymentConnectionSettings({ ...connection, provider: 'PAYPAL', publicKey: 'tiny' }).maskedKey, '••••')
  const withWebhook = toPaymentConnectionSettings({
    ...connection, webhookConfiguredAt: 'configured', lastWebhookAt: 'delivered',
    invoicePaymentAttempts: [{ invoice: { payment: { paidAt: 'paid' } } }],
  })
  assert.equal(withWebhook.webhookConfiguredAt, 'configured')
  assert.equal(withWebhook.lastWebhookAt, 'delivered')
  assert.equal(withWebhook.lastPaymentAt, 'paid')
  assert.equal(withWebhook.invoicePaymentAttempts, undefined)
  assert.equal(withWebhook.webhookSecretEnc, undefined)
})

test('verifies Razorpay with a read-only authenticated request and blocks redirects', async () => {
  await verifyConnectionCredentials(parseConnectionCredentials(razorpay), async (url, request) => {
    assert.equal(url, 'https://api.razorpay.com/v1/orders?count=1')
    assert.equal(request.method, 'GET')
    assert.equal(request.redirect, 'error')
    assert.equal(request.headers.Authorization, `Basic ${Buffer.from(`${razorpay.publicKey}:${razorpay.secret}`).toString('base64')}`)
    return Response.json({ items: [] })
  })
})

test('verifies PayPal with the selected fixed host and a server token request', async () => {
  for (const [mode, host] of [['TEST', 'api-m.sandbox.paypal.com'], ['LIVE', 'api-m.paypal.com']]) {
    const credentials = parseConnectionCredentials({ ...paypal, mode, url: 'https://example.invalid' })
    await verifyConnectionCredentials(credentials, async (url, request) => {
      assert.equal(url, `https://${host}/v1/oauth2/token`)
      assert.equal(request.method, 'POST')
      assert.equal(request.redirect, 'error')
      assert.equal(request.body, 'grant_type=client_credentials')
      assert.equal(request.headers['Content-Type'], 'application/x-www-form-urlencoded')
      assert.equal(request.headers.Authorization, `Basic ${Buffer.from(`${paypal.publicKey}:${paypal.secret}`).toString('base64')}`)
      return Response.json({ access_token: 'provider-token' })
    })
  }
})

test('rejects failed verification without echoing provider data or thrown errors', async () => {
  const credentials = parseConnectionCredentials({ ...paypal, mode: 'TEST' })
  await assert.rejects(verifyConnectionCredentials(parseConnectionCredentials(razorpay), async () =>
    new Response('private-provider-response', { status: 400 })), {
    name: 'ValidationError', message: 'Razorpay rejected these credentials. Check the keys and mode.',
  })
  await assert.rejects(verifyConnectionCredentials(credentials, async () =>
    new Response('private-provider-response', { status: 401 })), {
    name: 'ValidationError', message: 'PayPal rejected these credentials. Check the keys and mode.',
  })
  await assert.rejects(verifyConnectionCredentials(credentials, async () =>
    Response.json({ error: 'private-provider-response' })), PaymentProviderUnavailableError)
  await assert.rejects(verifyConnectionCredentials(credentials, async () => {
    throw new Error('private-provider-response')
  }), { message: 'Could not reach or verify with PayPal right now. Try again shortly.' })
})

test('update and disconnect return not found for a connection outside the workspace', async () => {
  const attempts = []
  const db = {
    $transaction: (callback) => callback({
      $queryRaw: async (_query, workspaceId) => [{ id: workspaceId }],
      invoicePaymentAttempt: { findFirst: async () => null },
      paymentConnection: {
        findUnique: async ({ where }) => { attempts.push(where); return null },
        updateMany: async ({ where }) => { attempts.push(where); return { count: 0 } },
      },
    }),
  }
  await assert.rejects(updatePaymentConnection(db, 'mine', 'other', { isDefault: true }), { name: 'NotFoundError' })
  await assert.rejects(disconnectPaymentConnection(db, 'mine', 'other'), { name: 'NotFoundError' })
  assert.deepEqual(attempts, [
    { id: 'other', workspaceId: 'mine' }, { id: 'other', workspaceId: 'mine' },
  ])
})

test('only the first active connection becomes default and only ciphertext is persisted', async () => {
  const credentials = parseConnectionCredentials(razorpay)
  for (const existing of [null, { id: 'other-connection' }]) {
    const db = {
      $transaction: (callback) => callback({
        paymentSettingsAudit: { create: async ({ data }) => assert.deepEqual(data, {
          workspaceId: 'mine', actorUserId: 'owner', action: 'CONNECTION_ADDED', targetId: 'connection',
        }) },
        $queryRaw: async (_query, workspaceId) => {
          assert.equal(workspaceId, 'mine')
          return [{ id: workspaceId }]
        },
        paymentConnection: {
          findFirst: async ({ where }) => {
            assert.deepEqual(where, { workspaceId: 'mine', status: 'ACTIVE' })
            return existing
          },
          create: async ({ data, select }) => {
            assert.deepEqual(data, {
              provider: credentials.provider, mode: credentials.mode, label: credentials.label,
              publicKey: credentials.publicKey, workspaceId: 'mine', createdById: 'owner',
              secretEnc: 'ciphertext', isDefault: !existing,
            })
            assert.equal(select.secretEnc, undefined)
            return { ...data, id: 'connection', status: 'ACTIVE' }
          },
        },
      }),
    }
    const connection = await createPaymentConnection(db, 'mine', 'owner', credentials, 'ciphertext')
    assert.equal(connection.isDefault, !existing)
    assert.equal(connection.secretEnc, undefined)
  }
})

test('changes the default inside the transaction and clears credentials on disconnect', async () => {
  const calls = []
  const audit = []
  const db = {
    $transaction: (callback) => callback({
      paymentSettingsAudit: { create: async ({ data }) => audit.push(data) },
      $queryRaw: async (_query, workspaceId) => [{ id: workspaceId }],
      invoicePaymentAttempt: { findFirst: async () => null },
      paymentConnection: {
        findUnique: async () => ({ status: 'ACTIVE' }),
        updateMany: async ({ where, data }) => { calls.push({ where, data }); return { count: 1 } },
        update: async ({ where, data }) => {
          calls.push({ where, data })
          return { id: 'connection', provider: 'PAYPAL', mode: 'TEST', publicKey: 'example-client-id', ...data }
        },
      },
    }),
  }
  await updatePaymentConnection(db, 'mine', 'connection', { isDefault: true }, 'owner')
  await disconnectPaymentConnection(db, 'mine', 'connection', 'owner')
  assert.deepEqual(calls, [
    { where: { workspaceId: 'mine', isDefault: true, id: { not: 'connection' } }, data: { isDefault: false } },
    { where: { id: 'connection', workspaceId: 'mine' }, data: { isDefault: true } },
    {
      where: { id: 'connection', workspaceId: 'mine' },
      data: {
        status: 'DISCONNECTED', isDefault: false, secretEnc: '', webhookSecretEnc: null, webhookId: null,
        webhookConfiguredAt: null, lastWebhookAt: null,
      },
    },
  ])
  assert.deepEqual(audit, [
    { workspaceId: 'mine', actorUserId: 'owner', action: 'CONNECTION_DEFAULT_CHANGED', targetId: 'connection' },
    { workspaceId: 'mine', actorUserId: 'owner', action: 'CONNECTION_DISCONNECTED', targetId: 'connection' },
  ])
})

test('keeps credentials available for an open invoice checkout', async () => {
  const db = {
    $transaction: (callback) => callback({
      $queryRaw: async (_query, workspaceId) => [{ id: workspaceId }],
      invoicePaymentAttempt: { findFirst: async ({ where }) => {
        assert.equal(where.workspaceId, 'mine')
        assert.equal(where.connectionId, 'connection')
        return { id: 'open-checkout' }
      } },
    }),
  }
  await assert.rejects(disconnectPaymentConnection(db, 'mine', 'connection'), { name: 'ConflictError' })
})

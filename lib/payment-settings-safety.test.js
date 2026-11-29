import test from 'node:test'
import assert from 'node:assert/strict'
import bcrypt from 'bcryptjs'
import { encryptChangedBankWireFields, invoiceBankDetailsChangedRecently, invoiceBankFieldsChanged, parseBankWireChanges } from './payment-settings-safety.js'
import { canUseBankTransfer, invoiceCheckoutAvailability } from './invoice-bank-transfer.js'
import { confirmPaymentOwnerPassword } from './payment-owner-confirmation.js'
import { markPaymentConnectionInvalid, reconnectPaymentConnection } from './payment-connections.js'
import { createProviderOrder, InvoiceProviderError } from './invoice-payment-providers.js'

test('bank notices last exactly seven days and track only fields shown to the client', () => {
  const changedAt = new Date('2026-11-29T00:00:00Z')
  const expiry = changedAt.getTime() + 7 * 24 * 60 * 60 * 1000
  assert.equal(invoiceBankDetailsChangedRecently(null, expiry), false)
  assert.equal(invoiceBankDetailsChangedRecently(changedAt, changedAt.getTime() - 1), false)
  assert.equal(invoiceBankDetailsChangedRecently(changedAt, changedAt.getTime()), true)
  assert.equal(invoiceBankDetailsChangedRecently(changedAt, expiry - 1), true)
  assert.equal(invoiceBankDetailsChangedRecently(changedAt, expiry), false)
  assert.equal(invoiceBankFieldsChanged({ bankName: 'Bank', currency: 'INR' }, { label: 'New', bankName: 'Bank' }), false)
  assert.equal(invoiceBankFieldsChanged({ currency: 'INR' }, { currency: 'USD' }), true)
})

test('password confirmation verifies the current owner and stops at the shared limit', async () => {
  const owner = { workspaceId: 'workspace', userId: 'user' }
  const hash = await bcrypt.hash('current-password-fixture', 4)
  let own = true
  let allowed = true
  let attempts = 0
  let queries = 0
  const db = { user: { findFirst: async ({ where, select }) => {
    queries++
    assert.deepEqual(where, { id: 'user', workspaceMemberships: { some: { workspaceId: 'workspace', role: 'OWNER' } } })
    assert.deepEqual(select, { password: true })
    return own ? { password: hash } : null
  } } }
  const deps = { rateLimit: async (client, scope, identity, secret) => {
    attempts++
    assert.deepEqual([client, scope, identity, secret], [db, 'owner-password', 'user', 'fixture-key'])
    return allowed
  } }
  const confirm = (password) => confirmPaymentOwnerPassword(db, owner, password, 'fixture-key', deps)
  await assert.rejects(confirm(''), { status: 400 })
  await assert.rejects(confirm('incorrect-password'), { status: 403 })
  await confirm('current-password-fixture')
  own = false
  await assert.rejects(confirm('current-password-fixture'), { status: 403 })
  allowed = false
  await assert.rejects(confirm('current-password-fixture'), { status: 429 })
  assert.equal(attempts, 4)
  assert.equal(queries, 3)
})

test('wire changes encrypt new values and keep unchanged credentials out of the write', () => {
  const current = { accountNumberEnc: 'cipher:123456', routingCodeEnc: 'cipher:ABC000' }
  const crypto = { decrypt: (value) => value.slice(7), encrypt: (value) => `cipher:${value}` }
  const update = (data) => encryptChangedBankWireFields(current, parseBankWireChanges(data), crypto)
  assert.deepEqual(update({ accountNumber: ' 123456 ', routingCode: 'ABC000' }), {})
  assert.deepEqual(update({ accountNumber: '100023', routingCode: null }), {
    accountNumberEnc: 'cipher:100023', accountNumberLast4: '0023', routingCodeEnc: null,
  })
  assert.throws(() => update({ accountNumber: 'ab' }), { name: 'ValidationError' })
  assert.throws(() => update({ routingCode: true }), { name: 'ValidationError' })
})

test('only authentication failures from provider responses qualify for invalidation', async (t) => {
  let providerResponse
  t.mock.method(globalThis, 'fetch', async () => providerResponse)
  const attempt = {
    id: 'attempt', currency: 'INR', amountMinor: 10000n, provisioningUntil: new Date(),
    connection: { provider: 'RAZORPAY', publicKey: 'fixture-key' },
  }
  for (const [status, body, qualifies] of [
    [401, { error: { description: 'private provider error' } }, true],
    [403, { error: { reason: 'authentication_failed' } }, true],
    [403, { name: 'NOT_AUTHORIZED' }, false],
    [422, { details: [{ issue: 'UNPROCESSABLE_ENTITY' }] }, false],
    [429, { error: 'RATE_LIMIT' }, false],
    [500, { error: 'invalid_client' }, false],
  ]) {
    providerResponse = Response.json(body, { status })
    await assert.rejects(createProviderOrder(attempt, {}, 'fixture-secret'), (error) => {
      assert.ok(error instanceof InvoiceProviderError)
      assert.equal(error.authFailure, qualifies)
      assert.doesNotMatch(error.message, /private provider error|fixture-secret/)
      return true
    })
  }
  providerResponse = Response.json({ error: 'invalid_client' }, { status: 400 })
  const paypal = { ...attempt, connection: { ...attempt.connection, provider: 'PAYPAL', mode: 'TEST' } }
  await assert.rejects(createProviderOrder(paypal, {}, 'fixture-secret'), { authFailure: true })
})

test('invalidates once, audits without credentials, and ignores auth errors from an older secret', async () => {
  const connection = { workspaceId: 'workspace', id: 'connection', secretEnc: 'original-fixture' }
  let state = { ...connection, status: 'ACTIVE', isDefault: true }
  const audit = []
  const mail = []
  const db = { $transaction: (work) => work({
    $queryRaw: async (_sql, workspaceId) => {
      assert.equal(workspaceId, connection.workspaceId)
      return [{ id: workspaceId }]
    },
    paymentConnection: {
      findFirst: async () => null,
      updateMany: async ({ where, data }) => {
        const matches = Object.entries(where).every(([key, value]) => state[key] === value)
        if (matches) state = { ...state, ...data }
        return { count: Number(matches) }
      },
    },
    paymentSettingsAudit: { create: async ({ data }) => audit.push(data) },
    workspaceMember: { findMany: async ({ where }) => {
      assert.deepEqual(where, { workspaceId: 'workspace', role: 'OWNER' })
      return [{ user: { email: 'owner@example.invalid' } }]
    } },
    invoicePaymentEmail: { createMany: async ({ data }) => mail.push(...data) },
  }) }

  assert.equal(await markPaymentConnectionInvalid(db, connection), true)
  assert.equal(state.status, 'INVALID')
  assert.equal(state.isDefault, false)
  assert.equal(await markPaymentConnectionInvalid(db, connection), false)
  assert.equal(mail.length, 1)
  assert.equal(mail[0].invoiceId, null)
  assert.doesNotMatch(JSON.stringify(mail), /original-fixture/)
  await reconnectPaymentConnection(db, {
    workspaceId: 'workspace', id: 'connection', actorUserId: 'owner', previousSecretEnc: connection.secretEnc, secretEnc: 'current-fixture',
  })
  assert.equal(state.status, 'ACTIVE')
  assert.equal(state.isDefault, true)
  assert.equal(await markPaymentConnectionInvalid(db, connection), false)
  assert.deepEqual(audit, [
    { workspaceId: 'workspace', actorUserId: null, action: 'CONNECTION_INVALIDATED', targetId: 'connection' },
    { workspaceId: 'workspace', actorUserId: 'owner', action: 'CONNECTION_RECONNECTED', targetId: 'connection' },
  ])
})

test('checkout falls back to the bank unless an earlier provider order could settle', () => {
  const invoice = { status: 'UNPAID', paymentMode: 'LIVE', currency: 'INR' }
  const options = { workspaceId: 'workspace', mode: 'LIVE', onHold: false, hasOnlineConnection: false }
  const bank = { onHold: false, currency: 'INR', token: 'a'.repeat(43), hasOpenCheckout: false }
  const inactive = invoiceCheckoutAvailability(invoice, options)
  assert.deepEqual(inactive, { canPayOnline: false, checkoutNeedsReview: false })
  assert.equal(canUseBankTransfer(invoice, { ...bank, ...inactive }), true)
  const paymentAttempt = { providerOrderId: 'order', connection: { workspaceId: 'workspace', mode: 'LIVE', status: 'INVALID' } }
  const blocked = invoiceCheckoutAvailability({ ...invoice, paymentAttempt }, { ...options, hasOnlineConnection: true })
  assert.deepEqual(blocked, { canPayOnline: false, checkoutNeedsReview: true })
  assert.equal(canUseBankTransfer(invoice, { ...bank, ...blocked, hasOpenCheckout: true }), false)
  paymentAttempt.connection.status = 'ACTIVE'
  assert.deepEqual(invoiceCheckoutAvailability({ ...invoice, paymentAttempt }, options), {
    canPayOnline: true, checkoutNeedsReview: false,
  })
})

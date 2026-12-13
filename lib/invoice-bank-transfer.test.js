import test from 'node:test'
import assert from 'node:assert/strict'
import { createHmac } from 'node:crypto'
import {
  bankCheckoutIsOpen, bankRevealIp, canUseBankTransfer, consumeBankRevealLimit, getInvoiceBankCurrency,
  invoiceBankTransferBlocker, ownBankAccounts,
  revealInvoiceBankDetails, setInvoiceBankAccount,
} from './invoice-bank-transfer.js'
import { invoiceCurrencyOptions } from './invoice-currencies.js'

const token = 'A'.repeat(43)
const invoice = { status: 'UNPAID', paymentMode: 'LIVE', currency: 'INR' }
const eligibility = { token, currency: 'INR', onHold: false, canPayOnline: false, hasOpenCheckout: false }

test('explains failed bank transfer eligibility without exposing bank details', () => {
  assert.equal(invoiceBankTransferBlocker(invoice, eligibility), null)
  assert.equal(invoiceBankTransferBlocker(invoice, { ...eligibility, currency: ' inr ' }), null)
  assert.equal(invoiceBankTransferBlocker(invoice, { ...eligibility, currency: null }), 'NO_ACCOUNT')
  assert.equal(invoiceBankTransferBlocker({ ...invoice, currency: 'USD' }, eligibility), 'CURRENCY_MISMATCH')
  assert.equal(invoiceBankTransferBlocker(invoice, { ...eligibility, token: 'c' + 'a'.repeat(24) }), 'LINK_NEEDS_UPDATE')
  assert.equal(invoiceBankTransferBlocker({ ...invoice, paymentMode: 'TEST' }, eligibility), 'TEST_INVOICE')
  assert.equal(invoiceBankTransferBlocker(invoice, { ...eligibility, hasOpenCheckout: true }), 'CHECKOUT_OPEN')
  assert.equal(invoiceBankTransferBlocker(invoice, { ...eligibility, canPayOnline: true }), 'UNAVAILABLE')
})

test('invoice forms use only the selected account currency from their workspace', async () => {
  let reads = 0
  const db = { bankAccount: { findFirst: async (query) => {
    reads++
    assert.deepEqual(query, { where: { workspaceId: 'workspace', isInvoiceAccount: true }, select: { currency: true } })
    return { currency: ' inr ' }
  } } }
  assert.equal(await getInvoiceBankCurrency(db, undefined), null)
  assert.equal(reads, 0)
  assert.equal(invoiceCurrencyOptions(await getInvoiceBankCurrency(db, 'workspace')).defaultCurrency, 'INR')
  assert.equal(invoiceCurrencyOptions(null).defaultCurrency, 'USD')
  assert.equal(invoiceCurrencyOptions('invalid').defaultCurrency, 'USD')
  assert.ok(invoiceCurrencyOptions('NZD').currencies.includes('NZD'))
})

test('bank transfer is a fallback for matching live invoices behind strong portal links', () => {
  assert.equal(canUseBankTransfer(invoice, eligibility), true)
  assert.equal(canUseBankTransfer(invoice, { ...eligibility, token: '6f5a98ba-cdcf-4d98-8c55-860b84db7e23' }), true)
  for (const change of [
    { status: 'PAID' }, { status: 'CANCELLED' }, { paymentMode: 'TEST' },
    { stripePaymentLinkId: 'stripe-link' }, { stripePaymentLinkUrl: 'https://example.invalid' },
  ]) assert.equal(canUseBankTransfer({ ...invoice, ...change }, eligibility), false)
  for (const change of [
    { token: 'c' + 'a'.repeat(24) }, { onHold: true }, { currency: 'USD' },
    { canPayOnline: true }, { hasOpenCheckout: true },
  ]) assert.equal(canUseBankTransfer(invoice, { ...eligibility, ...change }), false)
  assert.equal(bankCheckoutIsOpen({ providerOrderId: 'order' }), true)
  assert.equal(bankCheckoutIsOpen({ provisioningUntil: new Date(Date.now() + 60_000) }), true)
  assert.equal(bankCheckoutIsOpen({ provisioningUntil: new Date(0) }), false)
})

test('account selection locks the workspace, scopes its claim, and replaces the old account in one transaction', async () => {
  const calls = []
  const audit = []
  const emails = []
  const timestamps = []
  let current = { id: 'previous' }
  const db = {
    $transaction: (work) => work({
      workspace: { update: async ({ where, data }) => {
        assert.equal(where.id, 'workspace')
        assert.ok(data.invoicePaymentDetailsChangedAt instanceof Date)
        timestamps.push(data.invoicePaymentDetailsChangedAt)
      } },
      workspaceMember: { findMany: async ({ where }) => {
        assert.deepEqual(where, { workspaceId: 'workspace', role: 'OWNER' })
        return [{ user: { email: 'owner@example.invalid' } }]
      } },
      invoicePaymentEmail: { createMany: async ({ data }) => emails.push(...data) },
      paymentSettingsAudit: { create: async ({ data }) => audit.push(data) },
      $queryRaw: async (_sql, workspaceId) => {
        calls.push('lock')
        assert.equal(workspaceId, 'workspace')
        return [{ id: workspaceId }]
      },
      bankAccount: {
        findFirst: async ({ where }) => {
          assert.deepEqual(where, { workspaceId: 'workspace', isInvoiceAccount: true })
          return current
        },
        updateMany: async ({ where, data }) => {
          calls.push({ where, data })
          return { count: where.id === 'other-workspace-account' ? 0 : 1 }
        },
        update: async ({ where, data }) => { current = { id: where.id }; calls.push({ where, data }) },
        findMany: async ({ where, select }) => {
          assert.deepEqual(where, { OR: [{ workspaceId: 'workspace' }, { workspaceId: null, userId: 'owner' }] })
          assert.equal(Object.hasOwn(select, 'accountNumberEnc'), false)
          return []
        },
      },
    }),
  }
  await setInvoiceBankAccount(db, 'workspace', 'owner', 'account')
  assert.deepEqual(calls, [
    'lock',
    { where: { id: 'account', OR: [{ workspaceId: 'workspace' }, { workspaceId: null, userId: 'owner' }] }, data: { workspaceId: 'workspace' } },
    { where: { workspaceId: 'workspace', isInvoiceAccount: true, id: { not: 'account' } }, data: { isInvoiceAccount: false } },
    { where: { id: 'account', workspaceId: 'workspace' }, data: { isInvoiceAccount: true } },
  ])
  await setInvoiceBankAccount(db, 'workspace', 'owner', 'account')
  assert.equal(audit.length, 1, 'saving the same account does not reset the seven-day notice')
  calls.length = 0
  await assert.rejects(setInvoiceBankAccount(db, 'workspace', 'owner', 'other-workspace-account'), { name: 'NotFoundError' })
  assert.equal(calls.length, 2)
  calls.length = 0
  await setInvoiceBankAccount(db, 'workspace', 'owner', null)
  assert.deepEqual(calls, ['lock', {
    where: { workspaceId: 'workspace', isInvoiceAccount: true }, data: { isInvoiceAccount: false },
  }])
  assert.equal(timestamps.length, 2)
  assert.equal(emails.length, 2)
  assert.deepEqual(audit, [
    { workspaceId: 'workspace', actorUserId: 'owner', action: 'INVOICE_ACCOUNT_SELECTED', targetId: 'account' },
    { workspaceId: 'workspace', actorUserId: 'owner', action: 'INVOICE_ACCOUNT_CLEARED', targetId: 'account' },
  ])
  assert.deepEqual(ownBankAccounts('owner'), { userId: 'owner', workspaceId: null })
  assert.deepEqual(ownBankAccounts('owner', 'workspace'), {
    userId: 'owner', OR: [{ workspaceId: null }, { workspaceId: 'workspace' }],
  })
})

test('only an exact scoped invoice can reveal the selected bank details, and the audit must succeed', async () => {
  const scope = { workspaceId: 'workspace', invoiceId: 'invoice', projectId: 'project', token }
  const calls = []
  let accessibleInvoice = { ...invoice, project: { status: 'ACTIVE' } }
  let hasAccount = true
  let failAudit = false
  const changedAt = new Date('2026-11-29T00:00:00Z')
  const db = {
    $transaction: (work) => work({
      $queryRaw: async () => [{ id: scope.workspaceId }],
      invoice: { findUnique: async ({ where }) => {
        assert.deepEqual(where, { id: 'invoice', projectId: 'project', project: { workspaceId: 'workspace', client: { magicToken: token } } })
        return accessibleInvoice
      } },
      bankAccount: { findFirst: async ({ where }) => {
        assert.deepEqual(where, { workspaceId: 'workspace', isInvoiceAccount: true })
        return hasAccount ? {
          accountHolderName: 'Holder', bankName: 'Example Bank', accountNumberEnc: 'encryptedAccount',
          routingCodeEnc: 'encryptedRouting', currency: ' inr ', label: 'Private nickname',
          workspace: { invoicePaymentDetailsChangedAt: changedAt },
        } : null
      } },
      paymentConnection: { findFirst: async ({ where }) => {
        assert.deepEqual(where, { workspaceId: 'workspace', mode: 'LIVE', status: 'ACTIVE', isDefault: true })
        return null
      } },
      invoiceBankReveal: { create: async ({ data }) => {
        assert.deepEqual(data, { workspaceId: 'workspace', invoiceId: 'invoice' })
        calls.push('audit')
        if (failAudit) throw new Error('audit unavailable')
      } },
    }),
  }
  const deps = {
    checkoutMode: 'LIVE',
    lockInvoice: async (_tx, input) => { assert.equal(input, scope); calls.push('lock') },
    decrypt: (value) => { calls.push('decrypt'); return value === 'encryptedAccount' ? '98765' : 'IFSC' },
  }
  const snapshot = await revealInvoiceBankDetails(db, scope, deps)
  const { details } = snapshot
  assert.equal(snapshot.changedAt, changedAt)
  assert.deepEqual(details, {
    accountHolderName: 'Holder', bankName: 'Example Bank', accountNumber: '98765', routingCode: 'IFSC', currency: 'INR',
  })
  assert.deepEqual(calls, ['lock', 'decrypt', 'decrypt', 'audit'])

  failAudit = true
  await assert.rejects(revealInvoiceBankDetails(db, scope, deps), /audit unavailable/)
  calls.length = 0
  accessibleInvoice.paymentAttempt = { providerOrderId: 'open-order' }
  await assert.rejects(revealInvoiceBankDetails(db, scope, deps), { name: 'NotFoundError' })
  hasAccount = false
  await assert.rejects(revealInvoiceBankDetails(db, scope, deps), { name: 'NotFoundError' })
  accessibleInvoice = null
  await assert.rejects(revealInvoiceBankDetails(db, scope, deps), { name: 'NotFoundError' })
  assert.deepEqual(calls, ['lock', 'lock', 'lock'])
})

test('rate limit keys are separate by scope and do not store the IP or magic token', async () => {
  const now = new Date('2026-11-29T00:00:00Z')
  const calls = []
  const db = {
    $executeRaw: async () => 0,
    $queryRaw: async (sql, ...values) => {
      assert.match(sql.join(' '), /ON CONFLICT/)
      calls.push(values)
      return [{ hits: values[3] }]
    },
  }
  const ip = '203.0.113.7'
  const request = { headers: new Headers({ 'x-vercel-forwarded-for': ip, 'x-forwarded-for': '198.51.100.2' }) }
  assert.equal(bankRevealIp(request, true), ip)
  assert.equal(bankRevealIp(request, false), 'unknown')
  assert.equal(bankRevealIp({ headers: new Headers({ 'x-vercel-forwarded-for': '2001:0db8::1' }) }, true), '[2001:db8::1]')
  assert.equal(await consumeBankRevealLimit(db, 'ip', ip, 'test-secret', now), false)
  assert.equal(await consumeBankRevealLimit(db, 'link', token, 'test-secret', now), false)
  assert.deepEqual(calls.map(([key, expiresAt, , cap]) => [key, expiresAt, cap]), [
    [createHmac('sha256', 'test-secret').update(`ip:${ip}`).digest('hex'), new Date('2026-11-29T00:10:00Z'), 31],
    [createHmac('sha256', 'test-secret').update(`link:${token}`).digest('hex'), new Date('2026-11-29T00:10:00Z'), 7],
  ])
})

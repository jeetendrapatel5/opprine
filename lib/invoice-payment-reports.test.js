import test from 'node:test'
import assert from 'node:assert/strict'
import { can } from './project-permissions.js'
import { validatePaymentProof } from './invoice-payment-proof.js'

process.env.DATABASE_URL ??= 'postgresql://test:test@127.0.0.1:1/test'
process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
process.env.BANK_ENCRYPTION_KEY ??= '00'.repeat(32)
process.env.NEXT_PUBLIC_APP_URL ??= 'https://example.invalid'
const { loadReportSubmission, parseReportId, reportText, submitInvoicePaymentReport, reviewInvoicePaymentReport } =
  await import('./invoice-payment-reports.js')
const { assertInvoiceStatusChange, finalizeInvoicePayment } = await import('./invoice-payments.js')
const { deliverInvoiceEmails } = await import('./invoice-payment-email.js')

const reportId = '6f5a98ba-cdcf-4d98-8c55-860b84db7e23'
const anotherId = '6f5a98ba-cdcf-4d98-8c55-860b84db7e24'
const scope = { workspaceId: 'workspace', projectId: 'project', invoiceId: 'invoice' }
const portal = { ...scope, token: 'A'.repeat(43) }
const action = { reportId, userId: 'owner', decision: 'confirm' }

function fixture() {
  const events = []
  const mail = []
  const reports = new Map()
  const invoice = { status: 'UNPAID', paymentMode: 'LIVE', currency: 'INR', amount: 100, number: 'INV-001', payment: null,
    project: { status: 'ACTIVE', client: { email: 'client@example.invalid' }, user: { email: 'creator@example.invalid' } } }
  const tx = {
    $queryRaw: async (_query, id) => [{ id }],
    invoice: {
      findUnique: async ({ where }) => {
        assert.equal(where.project.workspaceId, scope.workspaceId)
        return where.id === scope.invoiceId && where.projectId === scope.projectId &&
          (!where.project.client || where.project.client.magicToken === portal.token) ? invoice : null
      },
      update: async ({ data }) => Object.assign(invoice, data),
    },
    invoiceBankReveal: { findFirst: async () => ({ id: 'event' }) },
    invoicePaymentReport: {
      findFirst: async ({ where }) => where.workspaceId === scope.workspaceId && where.invoiceId === scope.invoiceId
        ? reports.get(where.id) : null,
      create: async ({ data }) => reports.set(data.id, { ...data, status: 'PENDING' }),
      update: async ({ where, data }) => Object.assign(reports.get(where.id), data),
    },
    invoicePayment: { create: async ({ data }) => { assert.equal(invoice.payment, null); invoice.payment = data } },
    projectActivity: { createMany: async ({ data }) => { events.push(...data); return { count: data.length } } },
    workspaceMember: { findMany: async ({ where }) => {
      assert.deepEqual(where, { workspaceId: scope.workspaceId, role: 'OWNER' })
      return [{ user: { email: 'owner@example.invalid' } }]
    } },
    invoicePaymentEmail: { createMany: async ({ data }) => mail.push(...data) },
  }
  return { db: { ...tx, $transaction: (work) => work(tx) }, invoice, reports, events, mail }
}

test('submissions are scoped, safe to retry, and email the workspace owner', async () => {
  const { db, invoice, reports, events, mail } = fixture()
  await assert.rejects(loadReportSubmission(db, { ...portal, invoiceId: 'different' }, reportId), { name: 'NotFoundError' })
  invoice.paymentAttempt = { providerOrderId: 'still-open' }
  await assert.rejects(loadReportSubmission(db, portal, reportId), { name: 'ConflictError' })
  invoice.paymentAttempt = null
  await assert.rejects(loadReportSubmission({ ...db, invoiceBankReveal: { findFirst: async () => null } }, portal, reportId),
    { name: 'ConflictError' })
  const input = { reportId, transactionReference: 'private ref', proof: { proofPublicId: 'private asset', proofExtension: 'pdf' } }
  assert.deepEqual(await submitInvoicePaymentReport(db, portal, input), { status: 'PAYMENT_REPORTED', duplicate: false })
  assert.deepEqual(await submitInvoicePaymentReport(db, portal, input), { status: 'PAYMENT_REPORTED', duplicate: true })
  assert.equal(reports.get(reportId).proofPublicId, 'private asset')
  assert.equal(mail.length, 1)
  assert.equal(mail[0].recipient, 'owner@example.invalid')
  assert.doesNotMatch(mail[0].html, /private ref|private asset/)
  assert.deepEqual(events.map(({ type, visibility }) => [type, visibility]), [['INVOICE_PAYMENT_REPORTED', 'INTERNAL']])
  await assert.rejects(assertInvoiceStatusChange(db, scope, 'PAID'), { name: 'ConflictError' })
})

test('rejecting exposes the supplied note and a later confirmed report pays and receipts once', async () => {
  const { db, invoice, reports, events, mail } = fixture()
  await submitInvoicePaymentReport(db, portal, { reportId })
  await assert.rejects(reviewInvoicePaymentReport(db, scope, { ...action, reportId: anotherId }), { name: 'NotFoundError' })
  assert.deepEqual(await reviewInvoicePaymentReport(db, scope, {
    ...action, decision: 'reject', note: 'Please check the reference.',
  }), { status: 'UNPAID' })
  assert.equal(reports.get(reportId).rejectionNote, 'Please check the reference.')
  assert.equal((await submitInvoicePaymentReport(db, portal, { reportId })).duplicate, true)
  await submitInvoicePaymentReport(db, portal, { reportId: anotherId })
  await assert.rejects(reviewInvoicePaymentReport(db, scope, action), { name: 'ConflictError' })
  for (let retry = 0; retry < 2; retry++) {
    assert.deepEqual(await reviewInvoicePaymentReport(db, scope, { ...action, reportId: anotherId }), { status: 'PAID' })
  }
  assert.equal(invoice.payment.provider, 'BANK_TRANSFER')
  assert.equal(invoice.payment.amountMinor, 10000n)
  assert.ok(invoice.paidAt instanceof Date)
  assert.deepEqual(events.map(({ type }) => type), [
    'INVOICE_PAYMENT_REPORTED', 'INVOICE_PAYMENT_REJECTED', 'INVOICE_PAYMENT_REPORTED', 'INVOICE_PAID',
  ])
  assert.equal(mail.filter((job) => job.recipient === 'client@example.invalid').length, 1)
})

test('manual live payments create one receipt and test payments create none', async () => {
  for (const mode of ['LIVE', 'TEST']) {
    const { db, invoice, mail } = fixture()
    invoice.paymentMode = mode
    const input = { invoice, expectedStatus: 'UNPAID', actor: { type: 'USER', userId: 'owner' } }
    await finalizeInvoicePayment(db, scope, input)
    assert.equal(await finalizeInvoicePayment(db, scope, input), null)
    assert.equal(mail.length, mode === 'LIVE' ? 1 : 0)
    assert.equal(invoice.payment, null)
  }
})

test('payment email claims one job and retries with the same delivery key', async () => {
  const now = new Date(0)
  const claim = []
  const sent = []
  let count = 1
  const job = { ...scope, id: 'email-job', recipient: 'private@example.invalid', subject: 'Receipt', html: '<p>Paid</p>', attempts: 0 }
  const db = { invoicePaymentEmail: {
    findMany: async () => [job],
    updateMany: async (query) => { claim.push(query); return { count } },
  } }
  const notify = async (message) => { sent.push(message.idempotencyKey); return { success: sent.length > 1 } }
  assert.equal((await deliverInvoiceEmails(db, scope, notify, now)).sent, 0)
  assert.equal(claim[1].data.nextAttempt.getTime(), 5 * 60_000)
  assert.equal((await deliverInvoiceEmails(db, scope, notify, now)).sent, 1)
  assert.ok(claim[3].data.sentAt instanceof Date)
  count = 0
  assert.equal((await deliverInvoiceEmails(db, scope, notify, now)).sent, 0)
  assert.deepEqual(sent, ['invoice-email/email-job', 'invoice-email/email-job'])
})

test('validates optional text and proof, and keeps review owner-only', async () => {
  assert.equal(parseReportId(reportId), reportId)
  assert.throws(() => parseReportId('wrong'), { name: 'ValidationError' })
  assert.equal(reportText('   A123 ', { max: 100, label: 'Reference' }), 'A123')
  assert.throws(() => reportText(' ', { max: 500, required: true, label: 'Note' }), { name: 'ValidationError' })
  assert.equal(await validatePaymentProof(null), null)
  assert.equal((await validatePaymentProof(new File(['%PDF-1.7'], 'proof.pdf'))).ext, 'pdf')
  await assert.rejects(validatePaymentProof(new File(['not an image'], 'proof.png')), { name: 'ValidationError' })
  await assert.rejects(validatePaymentProof(new File(['content'], 'proof.txt')), { name: 'ValidationError' })
  assert.equal(can('OWNER', 'reviewInvoicePayments'), true)
  for (const role of ['ADMIN', 'PROJECT_MANAGER', 'CONTRIBUTOR', 'CLIENT']) assert.equal(can(role, 'reviewInvoicePayments'), false)
})

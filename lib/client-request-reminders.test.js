import assert from 'node:assert/strict'
import test, { mock } from 'node:test'

process.env.DATABASE_URL ??= 'postgresql://test:test@localhost:5432/test'
process.env.RESEND_API_KEY ??= 're_dummy_key_for_tests'
process.env.NEXTAUTH_URL ??= 'http://localhost:3000'
const { sendDueRequestReminders } = await import('./client-request-reminders.js')

test('reminders skip held projects and restore counts when a hold starts after a claim', async () => {
  const now = new Date('2026-11-29T00:00:00Z')
  for (const heldAt of ['search', 'claim', 'send', null]) {
    const project = {
      id: 'project_1', workspaceId: 'workspace_1', name: 'Site',
      client: { name: 'Client', email: 'client@example.invalid', magicToken: 'test-token' },
    }
    const request = { id: 'request_1', title: 'Send assets', remindersSent: 1, lastRemindedAt: null, project }
    const writes = []
    const db = {
      clientRequest: {
        findMany: async ({ where }) => {
          assert.equal(where.project.status, 'ACTIVE')
          return heldAt === 'search' ? [] : [request]
        },
        findFirst: async () => null,
        updateMany: async ({ where, data }) => {
          writes.push({ where, data })
          assert.equal(where.projectId, project.id)
          assert.equal(where.project.workspaceId, project.workspaceId)
          return { count: heldAt === 'claim' ? 0 : 1 }
        },
      },
      project: {
        findUnique: async ({ where }) => {
          assert.deepEqual(where, { id: project.id, workspaceId: project.workspaceId, status: 'ACTIVE' })
          return heldAt === 'send' ? null : { id: project.id }
        },
      },
    }
    const deliverEmail = mock.fn(async () => ({ success: true }))
    const summary = await sendDueRequestReminders({ db, now, deliverEmail })
    assert.equal(deliverEmail.mock.callCount(), heldAt ? 0 : 1)
    assert.equal(summary.emailsSent, heldAt ? 0 : 1)
    if (heldAt === 'search') assert.equal(writes.length, 0)
    else assert.equal(writes[0].where.project.status, 'ACTIVE')
    if (heldAt === 'send') {
      assert.deepEqual(writes[1].data, { remindersSent: 1, lastRemindedAt: null })
      assert.equal(writes[1].where.lastRemindedAt, now)
    }
  }
})

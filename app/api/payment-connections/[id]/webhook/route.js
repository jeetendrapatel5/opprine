import { randomBytes } from 'node:crypto'
import { after } from 'next/server'
import prisma from '@/lib/prisma'
import { decrypt, encrypt } from '@/lib/encryption'
import { ConflictError, NotFoundError, ValidationError } from '@/lib/errors'
import { getSiteUrl } from '@/lib/seo/sitemap'
import { checkRateLimit } from '@/lib/rate-limit'
import { InvoiceProviderError, registerPayPalInvoiceWebhook } from '@/lib/invoice-payment-providers'
import { observeInvoiceConnection } from '@/lib/invoice-payments'
import { lockWorkspace } from '@/lib/payment-connections'
import { recordPaymentSettingsAudit } from '@/lib/payment-settings-safety'
import {
  paymentConnectionResponse, readConfirmedPaymentBody, requirePaymentConnectionOwner, withPaymentConnectionOwner,
} from '@/lib/payment-connection-api'

function configureWebhook(where, data, { workspaceId, userId, id }) {
  return prisma.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const saved = await tx.paymentConnection.updateMany({ where, data })
    if (saved.count) {
      await recordPaymentSettingsAudit(tx, {
        workspaceId, actorUserId: userId, action: 'CONNECTION_WEBHOOK_CONFIGURED', targetId: id,
      })
    }
    return saved
  })
}

export const POST = withPaymentConnectionOwner(async (request, { params }, { userId, workspaceId }) => {
  const { id } = await params
  const where = { id, workspaceId }
  const connection = await prisma.paymentConnection.findUnique({
    where,
    select: {
      id: true, workspaceId: true, provider: true, mode: true, publicKey: true, secretEnc: true, status: true,
      webhookId: true, webhookConfiguredAt: true,
    },
  })
  if (!connection) throw new NotFoundError('Payment connection not found.')
  if (connection.status !== 'ACTIVE') throw new ConflictError('Connect this account before setting up a webhook.')
  const windowMs = 10 * 60 * 1000
  if (!checkRateLimit(`payment-webhook-setup:${workspaceId}:${userId}`, { limit: 10, windowMs }).allowed) {
    return paymentConnectionResponse({ error: 'Too many setup attempts. Try again in a few minutes.' },
      429, { 'Retry-After': String(windowMs / 1000) })
  }
  await readConfirmedPaymentBody(request, { workspaceId, userId })

  const url = new URL(`/api/webhooks/payments/${encodeURIComponent(id)}`, getSiteUrl())
  if (url.protocol !== 'https:') {
    throw new ValidationError('Webhook setup requires a public HTTPS site URL.')
  }
  if (connection.provider === 'RAZORPAY') {
    if (connection.webhookConfiguredAt) throw new ConflictError('A signing secret was already generated for this connection.')
    const secret = randomBytes(32).toString('hex')
    const saved = await configureWebhook(
      { ...where, status: 'ACTIVE', webhookConfiguredAt: null },
      { webhookSecretEnc: encrypt(secret), webhookConfiguredAt: new Date() },
      { workspaceId, userId, id },
    )
    if (!saved.count) throw new ConflictError('Webhook setup changed. Refresh Payments and try again.')
    return paymentConnectionResponse({ url: url.href, secret }, 201)
  }

  if (connection.webhookId) return paymentConnectionResponse({ url: url.href })
  let webhookId
  try {
    webhookId = await observeInvoiceConnection(prisma, connection,
      () => registerPayPalInvoiceWebhook(connection, decrypt(connection.secretEnc), url.href), after)
  } catch (error) {
    if (!(error instanceof InvoiceProviderError)) throw error
    return paymentConnectionResponse({ error: 'PayPal could not register this webhook. Check the connection and try again.' }, 502)
  }
  await requirePaymentConnectionOwner(userId, workspaceId)
  const saved = await configureWebhook(
    { ...where, status: 'ACTIVE', webhookId: null, secretEnc: connection.secretEnc },
    { webhookId, webhookConfiguredAt: new Date() },
    { workspaceId, userId, id },
  )
  if (!saved.count) {
    const current = await prisma.paymentConnection.findUnique({
      where, select: { status: true, webhookId: true },
    })
    if (current?.status !== 'ACTIVE' || current.webhookId !== webhookId) {
      throw new ConflictError('Webhook setup changed. Refresh Payments and try again.')
    }
  }
  return paymentConnectionResponse({ url: url.href }, 201)
})

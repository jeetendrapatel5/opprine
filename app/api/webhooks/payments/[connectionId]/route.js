import { after } from 'next/server'
import prisma from '@/lib/prisma'
import { observeInvoiceConnection, recordInvoicePayment } from '@/lib/invoice-payments'
import {
  applyVerifiedInvoiceWebhook, InvoiceWebhookError, readInvoiceWebhookBody, verifyInvoiceWebhook,
} from '@/lib/invoice-payment-webhooks'

function respond(body, status = 200) {
  return Response.json(body, { status, headers: { 'Cache-Control': 'no-store' } })
}

export async function POST(request, { params }) {
  const { connectionId } = await params
  try {
    const connection = await prisma.paymentConnection.findUnique({
      where: { id: connectionId, status: { in: ['ACTIVE', 'INVALID'] }, webhookConfiguredAt: { not: null } },
      select: {
        id: true, workspaceId: true, provider: true, mode: true, publicKey: true, secretEnc: true, status: true,
        webhookSecretEnc: true, webhookId: true, webhookConfiguredAt: true,
      },
    })
    if (!connection || (connection.provider === 'RAZORPAY' ? !connection.webhookSecretEnc : !connection.webhookId)) {
      return respond({ error: 'Webhook not found.' }, 404)
    }
    if (connection.status === 'INVALID') return respond({ error: 'Webhook could not be processed. Try again.' }, 503)

    const rawBody = await readInvoiceWebhookBody(request)
    const event = await observeInvoiceConnection(prisma, connection,
      () => verifyInvoiceWebhook(connection, rawBody, request.headers), after)
    const verifiedAt = new Date()
    const updated = await prisma.paymentConnection.updateMany({
      where: {
        id: connection.id, workspaceId: connection.workspaceId, status: 'ACTIVE',
        webhookConfiguredAt: connection.webhookConfiguredAt,
        OR: [{ lastWebhookAt: null }, { lastWebhookAt: { lt: verifiedAt } }],
      },
      data: { lastWebhookAt: verifiedAt },
    })
    if (!updated.count) {
      const current = await prisma.paymentConnection.findFirst({
        where: {
          id: connection.id, workspaceId: connection.workspaceId, status: 'ACTIVE',
          webhookConfiguredAt: connection.webhookConfiguredAt,
        },
        select: { id: true },
      })
      if (!current) return respond({ error: 'Webhook not found.' }, 404)
    }
    await observeInvoiceConnection(prisma, connection, () =>
      applyVerifiedInvoiceWebhook(prisma, connection, event, (attempt, paymentId) =>
        recordInvoicePayment(attempt, paymentId, prisma, undefined, after)), after)
    return respond({ received: true })
  } catch (error) {
    if (error instanceof InvoiceWebhookError) return respond({ error: error.message }, error.status)
    return respond({ error: 'Webhook could not be processed. Try again.' }, 503)
  }
}

import prisma from '@/lib/prisma'
import { encrypt } from '@/lib/encryption'
import { checkRateLimit } from '@/lib/rate-limit'
import {
  paymentConnectionResponse,
  readConfirmedPaymentBody,
  requirePaymentConnectionOwner,
  withPaymentConnectionOwner,
} from '@/lib/payment-connection-api'
import { createPaymentConnection, listPaymentConnections } from '@/lib/payment-connections'
import { parseConnectionCredentials, verifyConnectionCredentials } from '@/lib/payment-providers'

export const GET = withPaymentConnectionOwner(async (_request, _context, { workspaceId }) => {
  return paymentConnectionResponse(await listPaymentConnections(prisma, workspaceId))
})

export const POST = withPaymentConnectionOwner(async (request, _context, { userId, workspaceId }) => {
  const windowMs = 10 * 60 * 1000
  const limit = checkRateLimit(`payment-connections:${workspaceId}:${userId}`, { limit: 10, windowMs })
  if (!limit.allowed) {
    return paymentConnectionResponse(
      { error: 'Too many connection attempts. Try again in a few minutes.' },
      429,
      { 'Retry-After': String(windowMs / 1000) },
    )
  }

  const credentials = parseConnectionCredentials(await readConfirmedPaymentBody(request, { workspaceId, userId }))
  await verifyConnectionCredentials(credentials)
  await requirePaymentConnectionOwner(userId, workspaceId)
  const connection = await createPaymentConnection(prisma, workspaceId, userId, credentials, encrypt(credentials.secret))
  return paymentConnectionResponse(connection, 201)
})

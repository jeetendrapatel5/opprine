import prisma from '@/lib/prisma'
import { encrypt } from '@/lib/encryption'
import { ConflictError, NotFoundError } from '@/lib/errors'
import { paymentConnectionResponse, readConfirmedPaymentBody, requirePaymentConnectionOwner, withPaymentConnectionOwner } from '@/lib/payment-connection-api'
import { disconnectPaymentConnection, parseConnectionUpdate, reconnectPaymentConnection, updatePaymentConnection } from '@/lib/payment-connections'
import { parseConnectionCredentials, verifyConnectionCredentials } from '@/lib/payment-providers'

export const PATCH = withPaymentConnectionOwner(async (request, { params }, { workspaceId, userId }) => {
  const { id } = await params
  const changes = parseConnectionUpdate(await readConfirmedPaymentBody(request, { workspaceId, userId }))
  return paymentConnectionResponse(await updatePaymentConnection(prisma, workspaceId, id, changes, userId))
})

export const DELETE = withPaymentConnectionOwner(async (request, { params }, { workspaceId, userId }) => {
  const { id } = await params
  await readConfirmedPaymentBody(request, { workspaceId, userId })
  await disconnectPaymentConnection(prisma, workspaceId, id, userId)
  return paymentConnectionResponse({ success: true })
})

export const POST = withPaymentConnectionOwner(async (request, { params }, { workspaceId, userId }) => {
  const { id } = await params
  const connection = await prisma.paymentConnection.findUnique({
    where: { id, workspaceId },
    select: { provider: true, mode: true, label: true, publicKey: true, secretEnc: true, status: true },
  })
  if (!connection) throw new NotFoundError('Payment connection not found.')
  if (connection.status !== 'INVALID') throw new ConflictError('This connection does not need to be reconnected.')
  const { secret } = await readConfirmedPaymentBody(request, { workspaceId, userId })
  const credentials = parseConnectionCredentials({ ...connection, secret })
  await verifyConnectionCredentials(credentials)
  await requirePaymentConnectionOwner(userId, workspaceId)
  await reconnectPaymentConnection(prisma, {
    workspaceId, id, actorUserId: userId, previousSecretEnc: connection.secretEnc, secretEnc: encrypt(credentials.secret),
  })
  return paymentConnectionResponse({ success: true })
})

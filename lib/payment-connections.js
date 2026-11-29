import { ConflictError, NotFoundError, ValidationError } from './errors.js'
import { parseConnectionLabel } from './payment-providers.js'
import { queuePaymentSettingsAlert, recordPaymentSettingsAudit } from './payment-settings-safety.js'

function settingsSelect(workspaceId) {
  return {
    id: true,
    provider: true,
    mode: true,
    label: true,
    publicKey: true,
    status: true,
    isDefault: true,
    createdAt: true,
    updatedAt: true,
    webhookConfiguredAt: true,
    lastWebhookAt: true,
    invoicePaymentAttempts: {
      where: { workspaceId, invoice: { project: { workspaceId }, payment: { is: { workspaceId } } } },
      orderBy: { invoice: { payment: { paidAt: 'desc' } } },
      take: 1,
      select: { invoice: { select: { payment: { select: { paidAt: true } } } } },
    },
  }
}

export function toPaymentConnectionSettings(connection) {
  const { id, provider, mode, label, publicKey, status, isDefault, createdAt, updatedAt } = connection
  const prefix = provider === 'RAZORPAY' ? `rzp_${mode.toLowerCase()}_` : ''
  const keyPart = prefix ? publicKey.slice(prefix.length) : publicKey
  const suffix = keyPart.length > 4 ? keyPart.slice(-4) : ''
  return {
    id, provider, mode, label, maskedKey: `${prefix}••••${suffix}`, status, isDefault, createdAt, updatedAt,
    webhookConfiguredAt: connection.webhookConfiguredAt ?? null,
    lastWebhookAt: connection.lastWebhookAt ?? null,
    lastPaymentAt: connection.invoicePaymentAttempts?.[0]?.invoice.payment?.paidAt ?? null,
  }
}

export function parseConnectionUpdate(body) {
  const { label, isDefault } = body
  if (isDefault !== undefined && isDefault !== true) {
    throw new ValidationError('Set isDefault to true to make this connection the default.')
  }
  if (label === undefined && isDefault === undefined) {
    throw new ValidationError('Provide a label or set this connection as default.')
  }
  return {
    ...(label !== undefined && { label: parseConnectionLabel(label) }),
    ...(isDefault === true && { isDefault: true }),
  }
}

export async function listPaymentConnections(db, workspaceId) {
  const connections = await db.paymentConnection.findMany({
    where: { workspaceId },
    select: settingsSelect(workspaceId),
    orderBy: [{ isDefault: 'desc' }, { createdAt: 'desc' }],
  })
  return connections.map(toPaymentConnectionSettings)
}

export async function lockWorkspace(tx, workspaceId) {
  // Serialize default changes, including the first connection in an empty workspace.
  const rows = await tx.$queryRaw`SELECT "id" FROM "Workspace" WHERE "id" = ${workspaceId} FOR NO KEY UPDATE`
  if (!rows.length) throw new NotFoundError('Workspace not found.')
}

export function createPaymentConnection(db, workspaceId, createdById, credentials, secretEnc) {
  const { provider, mode, label, publicKey } = credentials
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const active = await tx.paymentConnection.findFirst({
      where: { workspaceId, status: 'ACTIVE' },
      select: { id: true },
    })
    const connection = await tx.paymentConnection.create({
      data: { workspaceId, createdById, provider, mode, label, publicKey, secretEnc, isDefault: !active },
      select: settingsSelect(workspaceId),
    })
    await recordPaymentSettingsAudit(tx, {
      workspaceId, actorUserId: createdById, action: 'CONNECTION_ADDED', targetId: connection.id,
    })
    return toPaymentConnectionSettings(connection)
  }, { isolationLevel: 'ReadCommitted' })
}

export function updatePaymentConnection(db, workspaceId, id, changes, actorUserId) {
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const connection = await tx.paymentConnection.findUnique({
      where: { id, workspaceId },
      select: { status: true },
    })
    if (!connection) throw new NotFoundError('Payment connection not found.')
    if (changes.isDefault) {
      if (connection.status !== 'ACTIVE') {
        throw new ConflictError('Only a connected account can be the default.')
      }
      await tx.paymentConnection.updateMany({
        where: { workspaceId, isDefault: true, id: { not: id } },
        data: { isDefault: false },
      })
    }
    const updated = await tx.paymentConnection.update({
      where: { id, workspaceId },
      data: changes,
      select: settingsSelect(workspaceId),
    })
    await recordPaymentSettingsAudit(tx, {
      workspaceId, actorUserId, action: changes.isDefault ? 'CONNECTION_DEFAULT_CHANGED' : 'CONNECTION_UPDATED', targetId: id,
    })
    return toPaymentConnectionSettings(updated)
  }, { isolationLevel: 'ReadCommitted' })
}

export function disconnectPaymentConnection(db, workspaceId, id, actorUserId) {
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const pending = await tx.invoicePaymentAttempt.findFirst({
      where: {
        workspaceId, connectionId: id, invoice: { payment: null },
        OR: [{ providerOrderId: { not: null } }, { provisioningUntil: { gt: new Date() } }],
      },
      select: { id: true },
    })
    if (pending) throw new ConflictError('This connection has an open invoice checkout. Keep it connected until that payment is resolved.')
    const disconnected = await tx.paymentConnection.updateMany({
      where: { id, workspaceId },
      data: {
        status: 'DISCONNECTED', isDefault: false, secretEnc: '', webhookSecretEnc: null, webhookId: null,
        webhookConfiguredAt: null, lastWebhookAt: null,
      },
    })
    if (!disconnected.count) throw new NotFoundError('Payment connection not found.')
    await recordPaymentSettingsAudit(tx, { workspaceId, actorUserId, action: 'CONNECTION_DISCONNECTED', targetId: id })
  }, { isolationLevel: 'ReadCommitted' })
}

export function markPaymentConnectionInvalid(db, { workspaceId, id, secretEnc }) {
  if (!workspaceId || !id || !secretEnc) return false
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    // An older provider request must not invalidate credentials that were replaced.
    const updated = await tx.paymentConnection.updateMany({
      where: { id, workspaceId, secretEnc, status: 'ACTIVE' },
      data: { status: 'INVALID', isDefault: false },
    })
    if (!updated.count) return false
    await recordPaymentSettingsAudit(tx, { workspaceId, action: 'CONNECTION_INVALIDATED', targetId: id })
    await queuePaymentSettingsAlert(tx, workspaceId, 'connection')
    return true
  })
}

export function reconnectPaymentConnection(db, { workspaceId, id, actorUserId, previousSecretEnc, secretEnc }) {
  return db.$transaction(async (tx) => {
    await lockWorkspace(tx, workspaceId)
    const activeDefault = await tx.paymentConnection.findFirst({
      where: { workspaceId, status: 'ACTIVE', isDefault: true }, select: { id: true },
    })
    const updated = await tx.paymentConnection.updateMany({
      where: { id, workspaceId, status: 'INVALID', secretEnc: previousSecretEnc },
      data: { status: 'ACTIVE', secretEnc, isDefault: !activeDefault },
    })
    if (!updated.count) throw new ConflictError('The connection changed. Refresh Payments and try again.')
    await recordPaymentSettingsAudit(tx, { workspaceId, actorUserId, action: 'CONNECTION_RECONNECTED', targetId: id })
  })
}

import { getWorkspaceForUser, requireRole } from './workspace.js'
import { ForbiddenError } from './errors.js'
import { ownBankAccounts } from './invoice-bank-transfer.js'

export async function personalBankAccountScope(userId, db) {
  const membership = await getWorkspaceForUser(userId, db)
  if (membership) {
    try {
      requireRole(membership.role, ['OWNER'])
      return ownBankAccounts(userId, membership.workspaceId)
    } catch (error) {
      if (!(error instanceof ForbiddenError)) throw error
    }
  }
  return ownBankAccounts(userId)
}

import bcrypt from 'bcryptjs'
import { consumeBankRevealLimit } from './invoice-bank-transfer.js'

export class PaymentOwnerConfirmationError extends Error {
  constructor(message, status) {
    super(message)
    this.name = 'PaymentOwnerConfirmationError'
    this.status = status
  }
}

export async function confirmPaymentOwnerPassword(db, { workspaceId, userId }, password, secret, {
  rateLimit = consumeBankRevealLimit, compare = bcrypt.compare,
} = {}) {
  if (typeof password !== 'string' || !password || Buffer.byteLength(password, 'utf8') > 1024) {
    throw new PaymentOwnerConfirmationError('Enter your current Opprine password.', 400)
  }
  if (!await rateLimit(db, 'owner-password', userId, secret)) {
    throw new PaymentOwnerConfirmationError('Too many password attempts. Try again in a few minutes.', 429)
  }
  const user = await db.user.findFirst({
    where: { id: userId, workspaceMemberships: { some: { workspaceId, role: 'OWNER' } } },
    select: { password: true },
  })
  if (!user?.password || !await compare(password, user.password)) {
    throw new PaymentOwnerConfirmationError('The current password could not be confirmed.', 403)
  }
}

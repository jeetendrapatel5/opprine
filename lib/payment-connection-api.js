import { getServerSession } from 'next-auth'
import { after } from 'next/server'
import { authOptions } from '@/lib/auth'
import prisma from '@/lib/prisma'
import { deliverInvoiceEmails } from '@/lib/invoice-payment-email'
import { confirmPaymentOwnerPassword, PaymentOwnerConfirmationError } from '@/lib/payment-owner-confirmation'
import { ConflictError, ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors'
import { requireRole, requireWorkspaceMembership } from '@/lib/workspace'
import { PaymentProviderUnavailableError } from '@/lib/payment-providers'

export function paymentConnectionResponse(data, status = 200, headers = {}) {
  return Response.json(data, { status, headers: { 'Cache-Control': 'no-store', ...headers } })
}

export async function readPaymentConnectionBody(request) {
  const contentType = request.headers.get('content-type')?.split(';', 1)[0].trim().toLowerCase()
  if (contentType !== 'application/json') throw new ValidationError('Send the request as application/json.')
  const body = await request.json().catch(() => null)
  if (!body || typeof body !== 'object' || Array.isArray(body)) {
    throw new ValidationError('Send a valid JSON object.')
  }
  return body
}

export async function requirePaymentConnectionOwner(userId, expectedWorkspaceId) {
  const membership = await requireWorkspaceMembership(userId)
  requireRole(membership.role, ['OWNER'])
  if (expectedWorkspaceId && membership.workspaceId !== expectedWorkspaceId) {
    throw new NotFoundError('The active workspace changed. Reopen Payments and try again.')
  }
  return membership.workspaceId
}

export async function readConfirmedPaymentBody(request, owner) {
  if (!request.headers.get('x-active-workspace-id')) throw new ValidationError('Reopen Payments and try again.')
  const { password, ...body } = await readPaymentConnectionBody(request)
  await confirmPaymentOwnerPassword(prisma, owner, password, process.env.NEXTAUTH_SECRET)
  return body
}

export function deliverPaymentSettingsAlerts(workspaceId) {
  after(() => deliverInvoiceEmails(prisma, { workspaceId, invoiceId: null }).catch(() => {}))
}

export function withPaymentConnectionOwner(handler) {
  return async (request, context) => {
    try {
      const session = await getServerSession(authOptions)
      const userId = session?.user?.id
      if (!userId) return paymentConnectionResponse({ error: 'Unauthorized' }, 401)

      const workspaceId = await requirePaymentConnectionOwner(userId, request.headers.get('x-active-workspace-id'))
      return await handler(request, context, { userId, workspaceId })
    } catch (error) {
      if (error instanceof PaymentOwnerConfirmationError) {
        return paymentConnectionResponse({ error: error.message }, error.status, error.status === 429 ? { 'Retry-After': '600' } : {})
      }
      if (error instanceof ForbiddenError) {
        return paymentConnectionResponse({ error: 'Only a workspace owner can manage payment connections.' }, 403)
      }
      if (error instanceof NotFoundError) return paymentConnectionResponse({ error: error.message }, 404)
      if (error instanceof ConflictError) return paymentConnectionResponse({ error: error.message }, 409)
      if (error instanceof ValidationError) return paymentConnectionResponse({ error: error.message }, 400)
      if (error instanceof PaymentProviderUnavailableError) {
        return paymentConnectionResponse({ error: error.message }, 502)
      }
      return paymentConnectionResponse({ error: 'Could not manage payment connections. Try again shortly.' }, 500)
    }
  }
}

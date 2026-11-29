import { withActiveSubscription } from '@/lib/billing/protect'
import prisma from '@/lib/prisma'
import Stripe from 'stripe'
import { after } from 'next/server'
import { requireProjectMembership } from '@/lib/project'
import { can } from '@/lib/project-permissions'
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors'
import { handleApiError } from '@/lib/http-errors'
import { assertInvoiceStatusChange, finalizeInvoicePayment, invoiceWhere, lockInvoice } from '@/lib/invoice-payments'
import { deliverInvoiceEmails } from '@/lib/invoice-payment-email'

const ALLOWED_STATUSES = ['UNPAID', 'PAID', 'CANCELLED']

export const PATCH = withActiveSubscription(async (request, { params }, { session, membership: activeWorkspace }) => {
  try {
    const { id } = await params
    const { status } = await request.json().catch(() => ({})) ?? {}
    if (!ALLOWED_STATUSES.includes(status)) {
      throw new ValidationError(`status must be one of: ${ALLOWED_STATUSES.join(', ')}`)
    }

    const { workspaceId } = activeWorkspace
    const invoice = await prisma.invoice.findUnique({
      where: { id, project: { workspaceId } },
      select: { projectId: true, stripePaymentLinkId: true },
    })
    if (!invoice) throw new NotFoundError('Invoice not found.')
    const membership = await requireProjectMembership(session.user.id, invoice.projectId, prisma, workspaceId)
    if (!can(membership.role, 'editInvoices')) {
      throw new ForbiddenError('You do not have permission to update invoices on this project.')
    }

    if (status === 'CANCELLED' && invoice.stripePaymentLinkId) {
      try {
        const stripe = new Stripe(process.env.STRIPE_SECRET_KEY, { apiVersion: '2024-04-10' })
        await stripe.paymentLinks.update(invoice.stripePaymentLinkId, { active: false })
      } catch {
        console.error('[PATCH invoice] Stripe link deactivation failed.')
      }
    }

    const scope = { invoiceId: id, workspaceId, projectId: invoice.projectId }
    const { updated, sendReceipt } = await prisma.$transaction(async (tx) => {
      await lockInvoice(tx, scope)
      const current = await assertInvoiceStatusChange(tx, scope, status)
      const stripeLinked = current.stripePaymentLinkId || current.stripePaymentLinkUrl
      if (status === 'PAID' && current.status !== 'PAID' && !stripeLinked) {
        return { updated: await finalizeInvoicePayment(tx, scope, {
          invoice: current, expectedStatus: current.status, actor: { type: 'USER', userId: session.user.id },
        }), sendReceipt: current.paymentMode === 'LIVE' }
      }
      const data = { status, ...(!stripeLinked && current.status === 'PAID' && status !== 'PAID' && { paidAt: null }) }
      return { updated: await tx.invoice.update({ where: invoiceWhere(scope), data }) }
    })
    if (sendReceipt) after(() => deliverInvoiceEmails(prisma, { workspaceId, invoiceId: id }))
    return Response.json(updated)
  } catch (error) {
    return handleApiError(error)
  }
})

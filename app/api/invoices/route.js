import { withActiveSubscription } from '@/lib/billing/protect'
import prisma from '@/lib/prisma'
import { requireProjectMembership } from '@/lib/project'
import { can } from '@/lib/project-permissions'
import { ForbiddenError, NotFoundError, ValidationError } from '@/lib/errors'
import { handleApiError } from '@/lib/http-errors'
import { invoiceShareUrl } from '@/lib/invoice-payment-links'
import { invoiceCheckoutMode } from '@/lib/invoice-payments'
import { getNextInvoiceNumber } from '@/lib/invoice-number'

export const POST = withActiveSubscription(async (request, _context, { session, membership: activeWorkspace }) => {
  try {
    const body = await request.json().catch(() => null)
    const { projectId, amount, currency = 'USD', dueDate, note, milestoneId } = body ?? {}
    const value = typeof amount === 'number' || typeof amount === 'string' ? Number(amount) : NaN
    if (typeof projectId !== 'string' || !projectId) throw new ValidationError('projectId is required')
    if (!Number.isFinite(value) || value <= 0) throw new ValidationError('amount must be a positive number')
    if (typeof currency !== 'string' || !/^[A-Za-z]{3}$/.test(currency)) {
      throw new ValidationError('currency must be a three-letter code')
    }
    const due = dueDate ? new Date(dueDate) : null
    if (due && Number.isNaN(due.getTime())) throw new ValidationError('dueDate is invalid')
    if (note != null && typeof note !== 'string') throw new ValidationError('note must be text')

    const { workspaceId } = activeWorkspace
    const membership = await requireProjectMembership(session.user.id, projectId, prisma, workspaceId)
    if (!can(membership.role, 'createInvoices')) {
      throw new ForbiddenError('You do not have permission to create invoices on this project.')
    }

    const invoice = await prisma.$transaction(async (tx) => {
      const rows = await tx.$queryRaw`
        SELECT "id" FROM "Project" WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId} FOR UPDATE
      `
      if (!rows.length) throw new NotFoundError('Project not found.')
      if (milestoneId) {
        const milestone = typeof milestoneId === 'string' && await tx.milestone.findFirst({
          where: { id: milestoneId, projectId, project: { workspaceId } },
          select: { id: true },
        })
        if (!milestone) throw new ValidationError('Milestone not found or does not belong to this project')
      }
      const existingCount = await tx.invoice.count({ where: { projectId, project: { workspaceId } } })
      const saved = await tx.invoice.create({
        data: {
          number: getNextInvoiceNumber(existingCount),
          amount: value,
          currency: currency.toUpperCase(),
          status: 'UNPAID',
          paymentMode: invoiceCheckoutMode(),
          dueDate: due,
          note: note?.trim() || null,
          milestoneId: milestoneId || null,
          projectId,
        },
      })
      const client = can(membership.role, 'viewClient') && await tx.client.findFirst({
        where: { projectId, project: { workspaceId } },
        select: { magicToken: true },
      })
      return { ...saved, paymentUrl: invoiceShareUrl(client?.magicToken, saved.id) }
    })
    return Response.json(invoice, { status: 201 })
  } catch (error) {
    return handleApiError(error)
  }
})

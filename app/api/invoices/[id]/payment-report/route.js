import { after } from 'next/server'
import prisma from '@/lib/prisma'
import { NotFoundError, ValidationError } from '@/lib/errors'
import { deliverInvoiceEmails } from '@/lib/invoice-payment-email'
import { parseReportId, reportText, reviewInvoicePaymentReport } from '@/lib/invoice-payment-reports'
import { paymentConnectionResponse, readPaymentConnectionBody, withPaymentConnectionOwner } from '@/lib/payment-connection-api'

export const POST = withPaymentConnectionOwner(async (request, { params }, { workspaceId, userId }) => {
  const { id: invoiceId } = await params
  const invoice = await prisma.invoice.findUnique({
    where: { id: invoiceId, project: { workspaceId } }, select: { projectId: true },
  })
  if (!invoice) throw new NotFoundError('Invoice not found.')
  const body = await readPaymentConnectionBody(request)
  const reportId = parseReportId(body.reportId)
  const { decision } = body
  if (decision !== 'confirm' && decision !== 'reject') throw new ValidationError('Choose confirm or reject.')
  const note = decision === 'reject' ? reportText(body.note, { required: true, label: 'A note for the client', max: 500 }) : null
  const result = await reviewInvoicePaymentReport(prisma, { invoiceId, workspaceId, projectId: invoice.projectId }, {
    userId, reportId, decision, note,
  })
  if (decision === 'confirm') after(() => deliverInvoiceEmails(prisma, { workspaceId, invoiceId }).catch(() => {}))
  return paymentConnectionResponse(result)
})

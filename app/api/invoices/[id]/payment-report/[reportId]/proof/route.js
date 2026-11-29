import prisma from '@/lib/prisma'
import { NotFoundError } from '@/lib/errors'
import { fetchPaymentProof } from '@/lib/invoice-payment-proof'
import { parseReportId } from '@/lib/invoice-payment-reports'
import { paymentConnectionResponse, withPaymentConnectionOwner } from '@/lib/payment-connection-api'

export const GET = withPaymentConnectionOwner(async (_request, { params }, { workspaceId }) => {
  const { id: invoiceId, reportId } = await params
  const report = await prisma.invoicePaymentReport.findFirst({
    where: { id: parseReportId(reportId), invoiceId, workspaceId, invoice: { project: { workspaceId } } },
    select: { proofPublicId: true, proofExtension: true },
  })
  if (!report?.proofPublicId) throw new NotFoundError('Payment proof not found.')
  const body = await fetchPaymentProof(report).catch(() => null)
  if (!body) return paymentConnectionResponse({ error: 'Payment proof could not be downloaded. Try again.' }, 502)
  return new Response(body, {
    headers: {
      'Cache-Control': 'no-store', 'Content-Type': 'application/octet-stream', 'X-Content-Type-Options': 'nosniff',
      'Referrer-Policy': 'no-referrer',
      'Content-Disposition': `attachment; filename="payment-proof.${report.proofExtension}"`,
    },
  })
})

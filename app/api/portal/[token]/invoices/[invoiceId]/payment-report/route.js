import { after } from 'next/server'
import prisma from '@/lib/prisma'
import { ValidationError } from '@/lib/errors'
import { bankRevealIp, consumeBankRevealLimit, isBankTransferToken } from '@/lib/invoice-bank-transfer'
import { invoicePaymentError, portalInvoiceScope } from '@/lib/invoice-payments'
import { deliverInvoiceEmails } from '@/lib/invoice-payment-email'
import { loadReportSubmission, parseReportId, reportText, submitInvoicePaymentReport } from '@/lib/invoice-payment-reports'
import { PAYMENT_PROOF_MAX_BYTES, removeUnattachedPaymentProof, uploadPaymentProof, validatePaymentProof } from '@/lib/invoice-payment-proof'

export const maxDuration = 30
const MAX_BODY_SIZE = PAYMENT_PROOF_MAX_BYTES + 64 * 1024

function respond(body, status = 200, headers = {}) {
  return Response.json(body, {
    status, headers: { 'Cache-Control': 'no-store', 'Referrer-Policy': 'no-referrer', ...headers },
  })
}

function limited() {
  return respond({ error: 'Too many reports. Please wait a few minutes and try again.' }, 429, { 'Retry-After': '600' })
}

async function discardUnattachedProof(scope, proof) {
  if (!proof) return
  const attached = await prisma.invoicePaymentReport.findFirst({
    where: { workspaceId: scope.workspaceId, invoiceId: scope.invoiceId, proofPublicId: proof.proofPublicId },
    select: { id: true },
  })
  if (!attached) await removeUnattachedPaymentProof(proof.proofPublicId)
}

async function readReportForm(request) {
  const contentType = request.headers.get('content-type')
  if (!request.body || !contentType?.toLowerCase().startsWith('multipart/form-data;')) {
    throw new ValidationError('Send the payment report as a form.')
  }
  const reader = request.body.getReader()
  let received = 0
  const pieces = []
  try {
    for (;;) {
      const { done, value } = await reader.read()
      if (done) break
      received += value.byteLength
      if (received > MAX_BODY_SIZE) {
        await reader.cancel().catch(() => {})
        return null
      }
      pieces.push(value)
    }
  } finally {
    reader.releaseLock()
  }
  try {
    return await new Response(Buffer.concat(pieces, received), { headers: { 'Content-Type': contentType } }).formData()
  } catch {
    throw new ValidationError('The payment report could not be read. Check the file and try again.')
  }
}

export async function POST(request, { params }) {
  let scope
  let proof
  try {
    const { token, invoiceId } = await params
    const secret = process.env.NEXTAUTH_SECRET
    if (!await consumeBankRevealLimit(prisma, 'report-ip', bankRevealIp(request, process.env.VERCEL === '1'), secret)) {
      return limited()
    }
    if (!isBankTransferToken(token) || !invoiceId || invoiceId.length > 128) return respond({ error: 'Invoice not found.' }, 404)
    scope = await portalInvoiceScope(token, invoiceId)
    if (!await consumeBankRevealLimit(prisma, 'report-link', `${token}:${invoiceId}`, secret)) return limited()

    const length = Number(request.headers.get('content-length'))
    const form = length > MAX_BODY_SIZE ? null : await readReportForm(request)
    if (!form) return respond({ error: 'The proof file must be 4 MB or smaller.' }, 413)
    const reportId = parseReportId(form.get('reportId'))
    const prior = await loadReportSubmission(prisma, scope, reportId)
    if (prior) return respond({ status: prior.status })
    const transactionReference = reportText(form.get('transactionReference'), { label: 'Transaction reference', max: 100 })
    const file = await validatePaymentProof(form.get('proof'))
    if (file) proof = await uploadPaymentProof(file)

    const result = await submitInvoicePaymentReport(prisma, scope, { reportId, transactionReference, proof })
    if (result.duplicate && proof) after(() => discardUnattachedProof(scope, proof).catch(() => {}))
    if (!result.duplicate) after(() => deliverInvoiceEmails(prisma, { workspaceId: scope.workspaceId, invoiceId }).catch(() => {}))
    return respond({ status: result.status }, result.duplicate ? 200 : 201)
  } catch (error) {
    if (scope && proof) after(() => discardUnattachedProof(scope, proof).catch(() => {}))
    const { message, status } = invoicePaymentError(error)
    return respond({ error: status === 500 ? 'The payment report could not be saved. Please try again.' : message }, status)
  }
}

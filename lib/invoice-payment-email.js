const escapeHtml = (value) => String(value).replace(/[&<>"']/g, (character) =>
  ({ '&': '&amp;', '<': '&lt;', '>': '&gt;', '"': '&quot;', "'": '&#39;' })[character])

export async function queueInvoiceEmails(tx, { invoiceId = null, workspaceId }, recipients, { subject, html }) {
  const addresses = [...new Set(recipients.filter(Boolean))]
  if (!addresses.length) return
  await tx.invoicePaymentEmail.createMany({
    data: addresses.map((recipient) => ({ invoiceId, workspaceId, recipient, subject, html })),
  })
}

export function invoiceReceipt(invoice, paidAt) {
  const number = escapeHtml(invoice.number)
  const formatted = /^[A-Za-z]{3}$/.test(invoice.currency)
    ? new Intl.NumberFormat('en', { style: 'currency', currency: invoice.currency }).format(invoice.amount)
    : `${invoice.amount} ${invoice.currency}`
  const amount = escapeHtml(formatted)
  const date = new Intl.DateTimeFormat('en', { dateStyle: 'medium', timeZone: 'UTC' }).format(paidAt)
  return {
    subject: `Payment received for ${invoice.number}`,
    html: `<p>Payment received for <strong>${number}</strong>.</p><p>Amount paid: ${amount}<br>Paid on: ${date}</p>`,
  }
}

export async function deliverInvoiceEmails(db, scope, send, now = new Date()) {
  const jobs = await db.invoicePaymentEmail.findMany({
    where: { ...scope, sentAt: null, nextAttempt: { lte: now } },
    orderBy: [{ nextAttempt: 'asc' }, { id: 'asc' }],
    take: 20,
  })
  if (!jobs.length) return { checked: 0, sent: 0 }
  const deliver = send ?? (await import('./email.js')).sendEmail
  const results = await Promise.allSettled(jobs.map(async (job) => {
    const where = { id: job.id, workspaceId: job.workspaceId, invoiceId: job.invoiceId, sentAt: null }
    const lease = new Date(now.getTime() + 5 * 60_000)
    const claimed = await db.invoicePaymentEmail.updateMany({
      where: { ...where, nextAttempt: { lte: now } },
      data: { nextAttempt: lease, attempts: { increment: 1 } },
    })
    if (!claimed.count) return false
    const { success } = await deliver({
      to: job.recipient, subject: job.subject, html: job.html, idempotencyKey: `invoice-email/${job.id}`,
    })
    const retryMinutes = Math.min(60 * 12, 5 * 2 ** Math.min(job.attempts, 8))
    await db.invoicePaymentEmail.updateMany({
      where: { ...where, nextAttempt: lease },
      data: success ? { sentAt: new Date() } : { nextAttempt: new Date(now.getTime() + retryMinutes * 60_000) },
    })
    return success
  }))
  return { checked: jobs.length, sent: results.filter((result) => result.status === 'fulfilled' && result.value).length }
}

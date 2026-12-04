'use client'

import { useState } from 'react'
import { useRouter } from 'next/navigation'

const BUTTON = 'min-h-10 cursor-pointer sm:min-h-0 rounded-lg px-3 py-2 text-sm font-medium focus-visible:outline-2 focus-visible:outline-offset-2 focus-visible:outline-fp-accent disabled:cursor-not-allowed disabled:opacity-60'
const CONFIRM = `${BUTTON} bg-fp-accent-muted text-fp-accent hover:bg-fp-accent/15`
const SECONDARY = `${BUTTON} text-fp-text-secondary hover:bg-fp-surface-hover`

export default function PaymentReportReview({ invoiceId, workspaceId, report }) {
  const router = useRouter()
  const [rejecting, setRejecting] = useState(false)
  const [note, setNote] = useState('')
  const [busy, setBusy] = useState('')
  const [result, setResult] = useState('')
  const [error, setError] = useState('')
  const path = `/api/invoices/${encodeURIComponent(invoiceId)}/payment-report`

  async function review(decision) {
    setBusy(decision)
    setError('')
    try {
      const response = await fetch(path, {
        method: 'POST', cache: 'no-store',
        headers: { 'Content-Type': 'application/json', 'x-active-workspace-id': workspaceId },
        body: JSON.stringify({ reportId: report.id, decision, ...(decision === 'reject' && { note }) }),
      })
      const data = await response.json().catch(() => null)
      if (!response.ok || !data) throw new Error(data?.error ?? 'The payment report could not be reviewed. Try again.')
      setResult(data.status === 'PAID' ? 'Payment confirmed.' : 'Payment report rejected.')
      router.refresh()
    } catch (error) {
      setError(error.message)
    } finally {
      setBusy('')
    }
  }

  if (result) return <p role="status" className="mt-2 text-sm text-fp-text-secondary">{result}</p>

  return (
    <div className="mt-2 space-y-2">
      {report.transactionReference && <p className="break-all text-xs text-fp-text-secondary">UTR / reference {report.transactionReference}</p>}
      {report.proofExtension && (
        <a href={`${path}/${encodeURIComponent(report.id)}/proof`} download
          className="inline-flex min-h-10 items-center rounded text-sm sm:inline-block sm:min-h-0 font-medium text-fp-accent focus-visible:outline-2 focus-visible:outline-fp-accent">
          Download payment proof
        </a>
      )}
      {error && <p role="alert" className="break-words text-sm text-fp-danger sm:wrap-normal">{error}</p>}
      {rejecting ? (
        <form className="space-y-2" onSubmit={(event) => { event.preventDefault(); void review('reject') }}>
          <label className="block space-y-1 text-sm text-fp-text-secondary">
            <span>Note for the client</span>
            <textarea value={note} onChange={(event) => setNote(event.target.value)} maxLength={500} required
              disabled={Boolean(busy)} rows={3}
              className="w-full min-w-0 max-w-full rounded-lg border border-fp-border bg-fp-base px-3 py-2 text-base text-fp-text-primary sm:text-sm focus-visible:outline-2 focus-visible:outline-fp-accent" />
          </label>
          <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
            <button type="submit" className={CONFIRM} disabled={Boolean(busy) || !note.trim()}>
              {busy === 'reject' ? 'Saving…' : 'Reject payment report'}
            </button>
            <button type="button" className={SECONDARY} disabled={Boolean(busy)}
              onClick={() => { setRejecting(false); setError('') }}>Cancel</button>
          </div>
        </form>
      ) : (
        <div className="flex flex-col gap-2 sm:flex-row sm:flex-wrap">
          <button type="button" className={CONFIRM} disabled={Boolean(busy)} onClick={() => void review('confirm')}>
            {busy === 'confirm' ? 'Confirming…' : 'Confirm payment'}
          </button>
          <button type="button" className={SECONDARY} disabled={Boolean(busy)} onClick={() => setRejecting(true)}>Reject</button>
        </div>
      )}
    </div>
  )
}

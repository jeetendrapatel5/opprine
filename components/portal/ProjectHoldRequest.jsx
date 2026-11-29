'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CirclePause } from 'lucide-react'
import { Badge, Button, Card, FieldLabel, controlClass, focusRing } from './ui'

const labels = { PENDING: 'Pending review', APPROVED: 'Approved', DECLINED: 'Declined' }

export default function ProjectHoldRequest({ token, status, onHold, reasonMax }) {
  const reasonId = useId()
  const router = useRouter()
  const running = useRef(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [refreshing, refresh] = useTransition()
  const length = [...reason].length
  const tooLong = length > reasonMax
  const pending = submitting || refreshing
  const canSubmit = !onHold && status !== 'PENDING'

  async function submit(event) {
    event.preventDefault()
    if (!canSubmit || running.current || pending || tooLong || !reason.trim()) return
    running.current = true
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch(`/api/portal/${encodeURIComponent(token)}/hold-requests`, {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ reason }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        setError(payload?.error || 'Could not send your request. Try again.')
        if (response.status === 409) refresh(() => router.refresh())
        return
      }
      setReason('')
      refresh(() => router.refresh())
    } catch {
      setError('Could not send your request. Try again.')
    } finally {
      running.current = false
      setSubmitting(false)
    }
  }

  if (onHold && !status) return null

  return (
    <Card as="section" aria-labelledby={`${reasonId}-heading`} className="p-4 sm:p-5">
      <div className="flex flex-wrap items-center gap-2">
        <CirclePause className="size-4 shrink-0 text-fp-portal-accent-strong" aria-hidden="true" />
        <h2 id={`${reasonId}-heading`} className="text-sm font-semibold text-fp-portal-text-primary">Project hold request</h2>
        <span role="status">{status && <Badge tone={status === 'APPROVED' ? 'success' : 'neutral'}>{labels[status]}</Badge>}</span>
      </div>
      {status === 'PENDING' && (
        <p className="mt-2 text-sm text-fp-portal-text-secondary">Your project team will review your request.</p>
      )}
      {canSubmit && (
        <details className="mt-2">
          <summary className={`w-fit cursor-pointer rounded-md py-2 text-sm font-semibold text-fp-portal-accent-strong ${focusRing}`}>
            Request a hold
          </summary>
          <form onSubmit={submit} aria-busy={submitting} className="mt-2 max-w-xl space-y-3">
            <p className="text-pretty text-sm text-fp-portal-text-secondary">
              Tell your project team why you need to pause work. The project pauses if they approve.
            </p>
            <div className="space-y-2">
              <FieldLabel htmlFor={reasonId}>Reason</FieldLabel>
              <textarea
                id={reasonId}
                rows={3}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                required
                disabled={pending}
                aria-invalid={tooLong}
                aria-describedby={`${reasonId}-limit`}
                className={controlClass}
              />
              <p id={`${reasonId}-limit`} className={`text-xs ${tooLong ? 'text-fp-portal-danger' : 'text-fp-portal-text-muted'}`}>
                {tooLong ? `Use ${reasonMax} characters or fewer.` : `${length}/${reasonMax} characters`}
              </p>
            </div>
            {error && <p role="alert" className="text-sm text-fp-portal-danger">{error}</p>}
            <Button type="submit" disabled={pending || tooLong || !reason.trim()} className="cursor-pointer">
              {submitting ? 'Sending…' : 'Send hold request'}
            </Button>
          </form>
        </details>
      )}
    </Card>
  )
}

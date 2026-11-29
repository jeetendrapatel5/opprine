'use client'

import { useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { CirclePause } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger } from '@/components/ui/dialog'

const secondary = 'h-10 cursor-pointer rounded-lg border border-fp-text-tertiary/50 bg-transparent px-3 text-sm text-fp-text-primary hover:bg-fp-raised focus-visible:ring-fp-accent motion-reduce:transition-none'

export default function ProjectHoldRequestReview({ projectId, request, onHold, canDecide }) {
  const router = useRouter()
  const running = useRef(false)
  const [open, setOpen] = useState(false)
  const [decision, setDecision] = useState(null)
  const [error, setError] = useState('')
  const [refreshing, refresh] = useTransition()
  const busy = Boolean(decision) || refreshing

  async function decide(nextDecision) {
    if (!canDecide || running.current || busy || (onHold && nextDecision === 'approve')) return
    running.current = true
    setDecision(nextDecision)
    setError('')
    try {
      const response = await fetch(`/api/projects/${projectId}/hold-requests/${request.id}`, {
        method: 'PATCH',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ decision: nextDecision }),
      })
      if (!response.ok) {
        const payload = await response.json().catch(() => null)
        setError(payload?.error || 'Could not save the decision. Try again.')
        if (response.status === 409) refresh(() => router.refresh())
        return
      }
      setOpen(false)
      refresh(() => router.refresh())
    } catch {
      setError('Could not save the decision. Try again.')
    } finally {
      running.current = false
      setDecision(null)
    }
  }

  return (
    <Dialog open={open} onOpenChange={(value) => {
      if (busy) return
      if (value) setError('')
      setOpen(value)
    }}>
      <section aria-label="Client hold request" className="mt-6 flex flex-col items-start gap-3 rounded-xl border border-fp-border bg-fp-surface p-4 sm:flex-row sm:items-center sm:justify-between">
        <div className="flex items-start gap-3">
          <CirclePause className="size-5 shrink-0 text-fp-warning" aria-hidden="true" />
          <div>
            <h2 className="text-sm font-semibold text-fp-text-primary">Client requested a hold</h2>
            <p className="mt-1 text-sm text-fp-text-secondary">Pending review</p>
          </div>
        </div>
        <DialogTrigger asChild>
          <Button type="button" className={secondary} aria-disabled={busy}>Review hold request</Button>
        </DialogTrigger>
      </section>
      <DialogContent showCloseButton={!busy} className="max-h-[calc(100dvh-2rem)] overflow-y-auto motion-reduce:animate-none">
        <DialogHeader className="px-5 pt-5 pr-12 text-left">
          <DialogTitle className="text-base leading-normal">Review hold request</DialogTitle>
          <DialogDescription className="text-pretty text-sm text-fp-text-secondary">
            {onHold ? 'This project is already on hold. You can decline the pending request or review it again after resuming.'
              : 'Approving puts the project on hold and pauses client actions. The client will see your decision in the portal.'}
          </DialogDescription>
        </DialogHeader>
        <div className="mx-5 space-y-1 rounded-lg border border-fp-border bg-fp-base p-3">
          <p className="text-sm font-medium text-fp-text-primary">Client’s reason</p>
          <p className="wrap-anywhere text-sm text-fp-text-secondary">{request.reason}</p>
        </div>
        {error && <p role="alert" className="px-5 text-sm text-fp-danger">{error}</p>}
        {canDecide && (
          <DialogFooter className="px-5 pb-5">
            <DialogClose asChild>
              <Button type="button" className={secondary} disabled={busy}>Cancel</Button>
            </DialogClose>
            <Button type="button" className={secondary} disabled={busy} onClick={() => decide('decline')}>
              {decision === 'decline' ? 'Declining…' : 'Decline request'}
            </Button>
            <Button
              type="button"
              disabled={busy || onHold}
              onClick={() => decide('approve')}
              className="h-10 cursor-pointer rounded-lg bg-fp-accent px-3 text-sm font-semibold text-fp-base hover:bg-fp-accent-hover focus-visible:ring-fp-accent motion-reduce:transition-none"
            >
              {decision === 'approve' ? 'Approving…' : 'Approve and hold'}
            </Button>
          </DialogFooter>
        )}
      </DialogContent>
    </Dialog>
  )
}

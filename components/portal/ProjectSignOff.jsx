'use client'

import { useId, useRef, useState } from 'react'
import { CircleCheck, ExternalLink, Lock, Star } from 'lucide-react'
import { useRouter } from 'next/navigation'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { AlertDialog, AlertDialogCancel, AlertDialogContent, AlertDialogDescription, AlertDialogFooter, AlertDialogHeader, AlertDialogTitle, AlertDialogTrigger } from '@/components/ui/alert-dialog'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogDescription, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { usePortalView } from './PortalShell'
import { portalButton, portalField, portalPanel } from './overview-styles'

const stars = [1, 2, 3, 4, 5]

export default function ProjectSignOff({ token, unlocked, allMilestonesComplete, onHold, existingRating, existingTestimonial }) {
  const id = useId()
  const router = useRouter()
  const { setView } = usePortalView()
  const running = useRef(false)
  const triggerRef = useRef(null)
  const [manualOpen, setManualOpen] = useState(false)
  const [dismissed, setDismissed] = useState(false)
  const [rating, setRating] = useState(0)
  const [hoverRating, setHoverRating] = useState(0)
  const [testimonial, setTestimonial] = useState('')
  const [confirming, setConfirming] = useState(false)
  const [submitting, setSubmitting] = useState(false)
  const [error, setError] = useState('')
  const [success, setSuccess] = useState(null)

  async function submit() {
    if (!unlocked || onHold || !rating || running.current) return
    running.current = true
    setSubmitting(true)
    setError('')
    try {
      const response = await fetch('/api/portal/' + encodeURIComponent(token) + '/sign-off', {
        method: 'POST',
        headers: { 'Content-Type': 'application/json' },
        body: JSON.stringify({ clientRating: rating, testimonial: testimonial.trim() || null }),
      })
      if (!response.ok) {
        const body = await response.json().catch(() => null)
        setError(body?.error || 'Could not complete sign-off. Try again.')
        return
      }
      setSuccess(await response.json())
      setConfirming(false)
      setView('overview')
      router.refresh()
    } catch {
      setError('Could not complete sign-off. Try again.')
    } finally {
      running.current = false
      setSubmitting(false)
    }
  }

  const signedOff = Boolean(success || existingRating || existingTestimonial)
  if (signedOff) {
    return (
      <section className={cn(portalPanel, 'space-y-2 p-5')} aria-labelledby={id}>
        <h2 id={id} className="flex items-center gap-2 text-sm font-medium">
          <CircleCheck size={16} strokeWidth={1.5} className="text-fp-portal-success" aria-hidden="true" />
          Project signed off
        </h2>
        {(existingRating || success?.clientRating) && <p className="text-sm text-muted-foreground">Rating {existingRating || success.clientRating} of 5</p>}
        {(existingTestimonial || success?.testimonial) && <p className="text-sm text-muted-foreground wrap-anywhere">&ldquo;{existingTestimonial || success.testimonial}&rdquo;</p>}
        {success?.publicSlug && (
          <Button asChild variant="link" className={cn(portalButton, 'h-10 px-0 text-fp-portal-accent-strong')}>
            <a href={'/showcase/' + encodeURIComponent(success.publicSlug)} target="_blank" rel="noopener noreferrer">
              View public showcase <ExternalLink strokeWidth={1.5} />
            </a>
          </Button>
        )}
      </section>
    )
  }

  if (!unlocked || onHold) {
    return (
      <section className={cn(portalPanel, 'flex items-center gap-2 px-5 py-4 text-sm text-muted-foreground')} aria-labelledby={id}>
        <Lock size={16} strokeWidth={1.5} className="shrink-0" aria-hidden="true" />
        <h2 id={id}>{onHold ? 'Final sign-off is paused while the project is on hold' : 'Final sign-off unlocks at Client Review'}</h2>
      </section>
    )
  }

  return (
    <Dialog open={manualOpen || (allMilestonesComplete && !dismissed)} onOpenChange={(open) => {
      setManualOpen(open)
      if (!open && allMilestonesComplete) setDismissed(true)
    }}>
      <section className={cn(portalPanel, 'flex flex-wrap items-center justify-between gap-3 px-5 py-4')} aria-labelledby={id}>
        <h2 id={id} className="text-sm font-medium">Final sign-off</h2>
        <DialogTrigger asChild>
          <Button ref={triggerRef} type="button" variant="outline" className={cn(portalButton, 'min-h-10')}>Open sign-off</Button>
        </DialogTrigger>
      </section>
      <DialogContent
        showCloseButton={false}
        className="max-h-[calc(100dvh-2rem)] overflow-y-auto rounded-lg border-fp-portal-border bg-fp-portal-surface p-5 shadow-none data-[state=closed]:animate-none data-[state=open]:animate-none"
        overlayClassName="bg-fp-portal-text-primary/40 backdrop-blur-none data-[state=closed]:animate-none data-[state=open]:animate-none"
        onCloseAutoFocus={(event) => {
          if (triggerRef.current?.getClientRects().length) return
          event.preventDefault()
          document.querySelector('#main h1')?.focus({ preventScroll: true })
        }}
      >
        <div className="space-y-1">
          <DialogTitle className="text-base font-semibold text-fp-portal-text-primary">Final sign-off</DialogTitle>
          <DialogDescription className="text-sm text-fp-portal-text-muted">
            {allMilestonesComplete ? 'All milestones are complete. ' : ''}Rate your experience and leave a testimonial if you’d like.
          </DialogDescription>
        </div>
        <fieldset>
          <legend className="text-xs text-muted-foreground">Rate your experience</legend>
          <div className="mt-1 flex flex-wrap" onMouseLeave={() => setHoverRating(0)}>
            {stars.map((star) => (
              <label key={star} onMouseEnter={() => setHoverRating(star)} className="relative cursor-pointer">
                <input type="radio" name={id + '-rating'} value={star} checked={rating === star} onChange={() => setRating(star)} className="peer sr-only" />
                <span className="sr-only">{star} {star === 1 ? 'star' : 'stars'}</span>
                <span className="flex size-10 items-center justify-center rounded-md peer-focus-visible:outline-2 peer-focus-visible:outline-offset-2 peer-focus-visible:outline-fp-portal-accent-strong">
                  <Star size={16} strokeWidth={1.5} aria-hidden="true" className={cn('transition-colors duration-150', star <= (hoverRating || rating) ? 'fill-current text-fp-portal-accent-strong' : 'text-muted-foreground')} />
                </span>
              </label>
            ))}
          </div>
        </fieldset>
        <div className="max-w-xl space-y-2">
          <label htmlFor={id + '-testimonial'} className="block text-xs text-muted-foreground">Testimonial (optional)</label>
          <Textarea id={id + '-testimonial'} rows={3} value={testimonial} onChange={(event) => setTestimonial(event.target.value)} className={portalField} />
        </div>
        <div className="flex flex-wrap justify-end gap-2">
          <DialogClose asChild>
            <Button type="button" variant="outline" className={cn(portalButton, 'min-h-10')}>Not now</Button>
          </DialogClose>
          <AlertDialog open={confirming} onOpenChange={(open) => {
            if (running.current) return
            setError('')
            setConfirming(open)
          }}>
            <AlertDialogTrigger asChild>
              <Button type="button" size="lg" className={cn(portalButton, 'h-auto min-h-10 whitespace-normal')} disabled={!rating}>
                Approve and complete project
              </Button>
            </AlertDialogTrigger>
            <AlertDialogContent className="gap-4 border-fp-portal-border p-5 shadow-none data-[state=closed]:animate-none data-[state=open]:animate-none">
              <AlertDialogHeader>
                <AlertDialogTitle className="text-sm font-medium">Complete this project?</AlertDialogTitle>
                <AlertDialogDescription>This marks the project complete and shares your feedback with the project team. If the owner publishes a showcase, it can include your rating and testimonial. Sign-off is final.</AlertDialogDescription>
              </AlertDialogHeader>
              {error && <Alert variant="destructive"><AlertTitle>Sign-off was not saved</AlertTitle><AlertDescription>{error}</AlertDescription></Alert>}
              <AlertDialogFooter>
                <AlertDialogCancel className={cn(portalButton, 'min-h-10')} disabled={submitting}>Cancel</AlertDialogCancel>
                <Button type="button" size="lg" className={portalButton} disabled={submitting} onClick={submit}>
                  {submitting ? 'Completing…' : 'Confirm completion'}
                </Button>
              </AlertDialogFooter>
            </AlertDialogContent>
          </AlertDialog>
        </div>
      </DialogContent>
    </Dialog>
  )
}

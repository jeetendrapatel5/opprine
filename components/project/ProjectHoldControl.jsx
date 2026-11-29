'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import axios from 'axios'
import { CirclePause, Play } from 'lucide-react'
import { Button } from '@/components/ui/button'
import {
  Dialog, DialogClose, DialogContent, DialogDescription, DialogFooter, DialogHeader, DialogTitle, DialogTrigger,
} from '@/components/ui/dialog'

const secondaryButton = 'h-10 cursor-pointer rounded-lg border border-fp-text-tertiary/50 bg-transparent px-3 text-xs font-semibold text-fp-text-secondary hover:bg-fp-raised hover:text-fp-text-primary focus-visible:ring-fp-accent motion-reduce:transition-none'

export default function ProjectHoldControl({ projectId, onHold, previousStatus, reasonMax }) {
  const router = useRouter()
  const reasonId = useId()
  const running = useRef(false)
  const [open, setOpen] = useState(false)
  const [reason, setReason] = useState('')
  const [error, setError] = useState('')
  const [submitting, setSubmitting] = useState(false)
  const [refreshing, startRefresh] = useTransition()

  const action = onHold ? 'resume' : 'hold'
  const label = onHold ? 'Resume project' : 'Put on hold'
  const Icon = onHold ? Play : CirclePause
  const reasonLength = [...reason].length
  const tooLong = reasonLength > reasonMax
  const pending = submitting || refreshing

  function changeOpen(nextOpen) {
    if (pending) return
    if (nextOpen) {
      setReason('')
      setError('')
    }
    setOpen(nextOpen)
  }

  function refreshProject() {
    startRefresh(() => router.refresh())
  }

  async function submit(event) {
    event.preventDefault()
    if (running.current || pending || tooLong) return
    running.current = true
    setSubmitting(true)
    setError('')

    try {
      const body = onHold ? {} : { reason: reason.trim() }
      await axios.post(`/api/projects/${projectId}/${action}`, body)
      setOpen(false)
      refreshProject()
    } catch (requestError) {
      const message = requestError?.response?.data?.error
      setError(typeof message === 'string' ? message : 'Could not update the project. Please try again.')
      if (requestError?.response?.status === 409) {
        setOpen(false)
        refreshProject()
      }
    } finally {
      running.current = false
      setSubmitting(false)
    }
  }

  return (
    <Dialog open={open} onOpenChange={changeOpen}>
      <DialogTrigger asChild>
        <Button type="button" aria-disabled={pending} className={`${secondaryButton} aria-disabled:cursor-default aria-disabled:opacity-60`}>
          <Icon className="size-4" strokeWidth={1.5} aria-hidden="true" />
          {label}
        </Button>
      </DialogTrigger>
      {!open && error && (
        <p role="alert" className="max-w-xs basis-full text-sm text-fp-danger">{error}</p>
      )}
      <DialogContent showCloseButton={!submitting} className="max-h-[calc(100dvh-2rem)] overflow-y-auto motion-reduce:animate-none">
        <form onSubmit={submit} aria-busy={submitting} className="grid gap-4">
          <DialogHeader className="px-5 pt-5 pr-12 text-left">
            <DialogTitle className="text-base leading-normal">{onHold ? 'Resume project?' : 'Put project on hold?'}</DialogTitle>
            <DialogDescription className="text-pretty text-sm text-fp-text-secondary">
              {onHold
                ? `The project will return to ${previousStatus?.toLowerCase()} and client actions will be available again.`
                : 'Milestone reviews, reminders, and client actions will pause. You can resume the project when you’re ready.'}
            </DialogDescription>
          </DialogHeader>

          {!onHold && (
            <div className="grid gap-2 px-5">
              <label htmlFor={reasonId} className="text-sm font-medium text-fp-text-primary">
                Reason <span className="font-normal text-fp-text-secondary">(optional)</span>
              </label>
              <textarea
                id={reasonId}
                value={reason}
                onChange={(event) => setReason(event.target.value)}
                rows={3}
                disabled={submitting}
                aria-describedby={`${reasonId}-hint`}
                aria-invalid={tooLong}
                className="w-full resize-y rounded-lg border border-fp-text-tertiary/50 bg-fp-base px-3 py-2 text-sm text-fp-text-primary focus-visible:outline-2 focus-visible:outline-fp-accent disabled:opacity-60"
              />
              <p id={`${reasonId}-hint`} className={`flex flex-wrap justify-between gap-2 text-xs ${tooLong ? 'text-fp-danger' : 'text-fp-text-secondary'}`}>
                <span>{tooLong ? `Use ${reasonMax} characters or fewer.` : 'Visible to project managers and workspace owners or admins.'}</span>
                <span className="tabular-nums">{reasonLength}/{reasonMax}</span>
              </p>
            </div>
          )}

          {error && <p role="alert" className="px-5 text-sm text-fp-danger">{error}</p>}

          <DialogFooter className="px-5 pb-5">
            <DialogClose asChild>
              <Button type="button" disabled={submitting} className={secondaryButton}>Cancel</Button>
            </DialogClose>
            <Button
              type="submit"
              disabled={pending || tooLong}
              className="h-10 cursor-pointer rounded-lg bg-fp-accent px-3 text-xs font-semibold text-fp-base hover:bg-fp-accent-hover focus-visible:ring-fp-accent motion-reduce:transition-none"
            >
              {submitting ? (onHold ? 'Resuming…' : 'Putting on hold…') : label}
            </Button>
          </DialogFooter>
        </form>
      </DialogContent>
    </Dialog>
  )
}

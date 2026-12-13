'use client'

import { useId, useRef, useState, useTransition } from 'react'
import { useRouter } from 'next/navigation'
import { Badge } from '@/components/ui/badge'
import { Button } from '@/components/ui/button'
import { Popover, PopoverContent, PopoverDescription, PopoverHeader, PopoverTitle, PopoverTrigger } from '@/components/ui/popover'
import { Textarea } from '@/components/ui/textarea'
import { cn } from '@/lib/utils'
import { portalButton, portalField } from './overview-styles'

const labels = { PENDING: 'Hold requested', APPROVED: 'Hold approved', DECLINED: 'Hold declined' }

export default function ProjectHoldRequest({ token, status, onHold, reasonMax }) {
  const reasonId = useId()
  const titleId = useId()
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
      const response = await fetch('/api/portal/' + encodeURIComponent(token) + '/hold-requests', {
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

  if (!canSubmit) {
    return status ? <Badge role="status" variant="secondary" className="rounded-md">{labels[status]}</Badge> : null
  }

  return (
    <Popover>
      <PopoverTrigger asChild>
        <Button type="button" variant="outline" className={cn(portalButton, 'min-h-10 bg-fp-portal-surface')}>Request hold</Button>
      </PopoverTrigger>
      <PopoverContent align="end" sideOffset={8} collisionPadding={16} aria-labelledby={titleId} className="max-h-(--radix-popover-content-available-height) w-[min(22rem,calc(100vw-2rem))] overflow-y-auto rounded-lg p-5 data-[state=closed]:animate-none data-[state=open]:animate-none">
        <PopoverHeader>
          <PopoverTitle id={titleId}>Request a project hold</PopoverTitle>
          <PopoverDescription>Work pauses if your project team approves the request.</PopoverDescription>
        </PopoverHeader>
        {status && <p className="mt-3 text-xs text-muted-foreground">Previous request: {labels[status].toLowerCase()}.</p>}
        <form onSubmit={submit} aria-busy={pending} className="mt-4 space-y-3 tabular-nums">
          <label htmlFor={reasonId} className="block text-xs text-muted-foreground">Reason</label>
          <Textarea
            id={reasonId}
            rows={3}
            value={reason}
            onChange={(event) => setReason(event.target.value)}
            required
            disabled={pending}
            aria-invalid={tooLong}
            aria-describedby={reasonId + '-limit'}
            className={portalField}
          />
          <p id={reasonId + '-limit'} className={cn('text-xs', tooLong ? 'text-fp-portal-danger' : 'text-muted-foreground')}>
            {tooLong ? 'Use ' + reasonMax + ' characters or fewer.' : length + ' / ' + reasonMax + ' characters'}
          </p>
          {error && <p role="alert" className="text-sm text-fp-portal-danger">{error}</p>}
          <Button type="submit" size="lg" className={portalButton} disabled={pending || tooLong || !reason.trim()}>
            {pending ? 'Sending…' : 'Send hold request'}
          </Button>
        </form>
      </PopoverContent>
    </Popover>
  )
}

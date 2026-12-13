// The client timeline keeps each milestone's review, activity and files together.
'use client'

import { useEffect, useId, useState } from 'react'
import { useRouter } from 'next/navigation'
import axios from 'axios'
import { Check, CheckCircle2, ChevronDown, Paperclip, X, XCircle } from 'lucide-react'
import { plural } from '@/components/dashboard/requests/request-format'
import { buildMilestoneEntry, milestoneAnchor, milestoneIdFromHash, timelineOwner } from '@/lib/portal-milestones'
import { formatDateTime, timeAgo } from '@/lib/portal-format'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import Avatar, { AvatarStack } from './Avatar'
import { Button, Eyebrow, controlClass, focusRing } from './ui'
import FileCard from './milestone-updates/FileCard'
import MediaLightbox from './milestone-updates/MediaLightbox'
import MediaPreview from './milestone-updates/MediaPreview'
import MilestoneFiles from './milestone-updates/MilestoneFiles'
import MilestoneUpdates from './milestone-updates/MilestoneUpdates'

const defaultOwner = timelineOwner()
const shortDate = new Intl.DateTimeFormat('en-GB', { day: 'numeric', month: 'short', timeZone: 'UTC' })

function dateText(value) {
  const date = value ? new Date(value) : null
  return date && Number.isFinite(date.getTime()) ? shortDate.format(date) : ''
}

// Due dates are stored as calendar days at UTC midnight. Use the viewer's
// calendar day for overdue checks so western time zones don't lose a day.
function pastDue(value, now) {
  if (!value || now === null) return false
  const today = new Date(now)
  return new Date(value).getTime() < Date.UTC(today.getFullYear(), today.getMonth(), today.getDate())
}

function statusLabel(status, onHold) {
  if (status === 'COMPLETED') return 'Approved'
  if (status === 'IN_REVIEW') return onHold ? 'Review paused' : 'In review'
  if (status === 'IN_PROGRESS') return onHold ? 'Paused' : 'In progress'
  return 'Upcoming'
}

function StatusIcon({ status }) {
  const circle = 'relative grid size-5 shrink-0 place-items-center overflow-hidden rounded-full'
  if (status === 'COMPLETED') {
    return (
      <span aria-hidden="true" className={cn(circle, 'bg-fp-portal-success text-fp-portal-surface')}>
        <Check className="size-3.5" strokeWidth={3} />
      </span>
    )
  }
  if (status === 'IN_PROGRESS') {
    return (
      <span aria-hidden="true" className={cn(circle, 'border-2 border-fp-portal-accent')}>
        <span className="absolute inset-y-0 left-0 w-1/2 bg-fp-portal-accent" />
      </span>
    )
  }
  if (status === 'IN_REVIEW') {
    return (
      <span aria-hidden="true" className={cn(circle, 'border-2 border-fp-portal-border-control')}>
        <span className="size-1.5 rounded-full bg-fp-portal-text-secondary" />
      </span>
    )
  }
  return <span aria-hidden="true" className={cn(circle, 'border border-dashed border-fp-portal-border-control')} />
}

function TimelineSummary({ milestones, onHold }) {
  const review = milestones.find((milestone) => milestone.status === 'IN_REVIEW')
  const current = milestones.find((milestone) => milestone.status !== 'COMPLETED')
  const done = milestones.filter((milestone) => milestone.status === 'COMPLETED').length
  const active = milestones.filter((milestone) => milestone.status === 'IN_PROGRESS' || milestone.status === 'IN_REVIEW').length
  const total = milestones.length
  const due = dateText(current?.dueDate)
  const summary = done + ' of ' + total + ' milestones complete'

  return (
    <header className="space-y-3 px-4 py-4 sm:px-5">
      <div>
        <h2 id="timeline-title" className="text-base font-semibold tabular-nums text-fp-portal-text-primary">{summary}</h2>
        <p className={cn('mt-0.5 wrap-anywhere text-[13px] tabular-nums', review && !onHold ? 'text-fp-portal-accent-strong' : 'text-fp-portal-text-secondary')}>
          {review ? (onHold ? 'Review paused: ' : 'Waiting on you: ') + review.title
            : current ? 'Now: ' + current.title + (due ? ' · due ' + due : '')
            : 'All milestones complete'}
        </p>
      </div>
      <div
        role="img"
        aria-label={summary + ', ' + active + ' in progress or in review'}
        className={cn('flex h-1.5', total > 12 ? 'overflow-hidden rounded-md bg-fp-portal-raised' : 'gap-1')}
      >
        {total > 12 ? (
          <>
            {done > 0 && <span className="bg-fp-portal-success" style={{ width: 100 * done / total + '%' }} />}
            {active > 0 && <span className="bg-fp-portal-accent" style={{ width: 100 * active / total + '%' }} />}
          </>
        ) : milestones.map(({ id, status }) => (
          <span
            key={id}
            className={cn('min-w-0 flex-1 rounded-sm', status === 'COMPLETED' ? 'bg-fp-portal-success'
              : status === 'IN_PROGRESS' || status === 'IN_REVIEW' ? 'bg-fp-portal-accent' : 'bg-fp-portal-raised')}
          />
        ))}
      </div>
    </header>
  )
}

// ── Decision Map ──────────────────────────────────────────────────────────────
// Read-only pin viewer. Props:
//   imageUrl    Cloudinary URL of the delivery image
//   imageName   shown in the caption
//   annotations [{ id, x, y, title, note }] with x/y as 0..1 fractions; never
//               empty here, the caller checks `annotations.length > 0`

function AnnotationViewer({ imageUrl, imageName, annotations }) {
  // Pins the client has opened at least once. They render green.
  const [viewedPins, setViewedPins] = useState(new Set())
  // The pin whose note is open; only one at a time.
  const [activePinId, setActivePinId] = useState(null)

  const allViewed = annotations.length > 0 && annotations.every((pin) => viewedPins.has(pin.id))

  // Opens a pin (and marks it viewed); clicking the open pin closes it.
  const handlePinClick = (pinId) => {
    setViewedPins((prev) => new Set([...prev, pinId]))
    setActivePinId((prev) => (prev === pinId ? null : pinId))
  }

  // Keeps the note inside the image: below the pin in the top 40% of the image
  // and above it otherwise; pinned to the near edge when the pin is within the
  // outer quarter, centred otherwise. The image box has no overflow:hidden, so
  // a note may still extend past the image on narrow screens.
  const getPopoverStyle = (pin) => {
    const style = {}
    if (pin.y < 0.4) style.top = 'calc(100% + 14px)'
    else style.bottom = 'calc(100% + 14px)'

    if (pin.x > 0.75) {
      style.right = '0'
    } else if (pin.x < 0.25) {
      style.left = '0'
    } else {
      style.left = '50%'
      style.transform = 'translateX(-50%)'
    }
    return style
  }

  return (
    <div>
      <Eyebrow>Why we built it this way</Eyebrow>
      <p className="mb-3 mt-1 text-sm text-fp-portal-text-secondary">
        Select a numbered point to read the decision behind it.
      </p>

      <div
        className="relative rounded-xl border border-fp-portal-border"
        onClick={() => setActivePinId(null)}
        onKeyDown={(e) => e.key === 'Escape' && setActivePinId(null)}
      >
        <img src={imageUrl} alt={imageName ?? 'Deliverable'} className="block w-full rounded-xl" draggable={false} />

        {annotations.map((pin, index) => {
          const isActive = activePinId === pin.id
          const isViewed = viewedPins.has(pin.id)
          const label = `Decision ${index + 1}${pin.title ? `: ${pin.title}` : ''}${isViewed ? ' (read)' : ''}`

          return (
            <div key={pin.id} className="absolute" style={{ left: `${pin.x * 100}%`, top: `${pin.y * 100}%` }}>
              <span
                aria-hidden="true"
                className={`pointer-events-none absolute h-10 w-10 rounded-full border-2 opacity-60 motion-safe:animate-pulse ${
                  isViewed ? 'border-fp-portal-success' : 'border-fp-portal-accent'
                }`}
                style={{ transform: 'translate(-50%, -50%)' }}
              />

              <button
                type="button"
                aria-label={label}
                aria-expanded={isActive}
                onClick={(e) => {
                  e.stopPropagation()
                  handlePinClick(pin.id)
                }}
                className={`absolute z-10 flex h-8 w-8 items-center justify-center rounded-full text-sm font-bold text-white shadow-md ring-2 ring-white transition-transform duration-150 hover:scale-110 ${focusRing} ${
                  isViewed ? 'bg-fp-portal-success' : 'bg-fp-portal-accent-strong'
                }`}
                style={{ transform: 'translate(-50%, -50%)' }}
              >
                {index + 1}
              </button>

              {isActive && (
                <div
                  role="dialog"
                  aria-label={label}
                  className="absolute z-50 w-max max-w-[15rem] rounded-xl border border-fp-portal-border bg-fp-portal-surface p-4 shadow-fp-pop"
                  style={getPopoverStyle(pin)}
                  // Clicks inside the note must not reach the image's "close" handler.
                  onClick={(e) => e.stopPropagation()}
                >
                  <button
                    type="button"
                    aria-label="Close note"
                    onClick={() => setActivePinId(null)}
                    className={`absolute right-1.5 top-1.5 flex h-7 w-7 items-center justify-center rounded-lg text-fp-portal-text-muted transition-colors hover:bg-fp-portal-raised hover:text-fp-portal-text-primary ${focusRing}`}
                  >
                    <X className="h-4 w-4" aria-hidden="true" />
                  </button>

                  <div className="mb-2 flex items-center gap-2 pr-7">
                    <span className="flex h-5 w-5 shrink-0 items-center justify-center rounded-full bg-fp-portal-accent-strong text-[11px] font-bold text-white">
                      {index + 1}
                    </span>
                    {pin.title && (
                      <p className="text-xs font-bold uppercase tracking-wide text-fp-portal-accent-strong">{pin.title}</p>
                    )}
                  </div>

                  {pin.note ? (
                    <p className="text-sm leading-relaxed text-fp-portal-text-primary">{pin.note}</p>
                  ) : (
                    <p className="text-sm italic text-fp-portal-text-muted">No explanation added.</p>
                  )}
                </div>
              )}
            </div>
          )
        })}
      </div>

      {imageName && (
        <p className="mt-2 flex items-center gap-2 px-1 text-xs text-fp-portal-text-muted">
          <Paperclip className="h-3.5 w-3.5 shrink-0" aria-hidden="true" />
          <span className="truncate">{imageName}</span>
        </p>
      )}

      {allViewed && (
        <div role="status" className="mt-3 flex items-start gap-3 rounded-xl border border-fp-portal-success/20 bg-fp-portal-success/8 p-3.5">
          <CheckCircle2 className="mt-0.5 h-4 w-4 shrink-0 text-fp-portal-success" aria-hidden="true" />
          <div>
            <p className="text-sm font-semibold text-fp-portal-success">
              You&apos;ve read all {annotations.length} decision {annotations.length === 1 ? 'note' : 'notes'}.
            </p>
            <p className="mt-0.5 text-sm text-fp-portal-text-secondary">You&apos;re ready to approve.</p>
          </div>
        </div>
      )}
    </div>
  )
}

function DeliveryFile({ milestone, file, onOpen }) {
  const annotations = Array.isArray(milestone.deliveryAnnotations) ? milestone.deliveryAnnotations : []
  if (file.kind === 'image' && annotations.length > 0) {
    return <AnnotationViewer imageUrl={file.url} imageName={milestone.deliveryFileName} annotations={annotations} />
  }
  return file.kind === 'image'
    ? <MediaPreview file={file} onOpen={(trigger) => onOpen(file.id, trigger)} />
    : <FileCard file={file} />
}

function DeliveryCard({ milestone, file, owner, token, onHold, onOpen }) {
  const router = useRouter()
  const checklistId = useId()
  const reasonId = useId()

  const [checkedItems, setCheckedItems] = useState(new Set())
  const [isRejecting, setIsRejecting] = useState(false)
  const [rejectReason, setRejectReason] = useState('')
  const [isLoading, setIsLoading] = useState(false)

  const checklist = milestone.deliveryChecklist ?? []

  const toggleCheck = (index) => {
    setCheckedItems((prev) => {
      const next = new Set(prev)
      if (next.has(index)) next.delete(index)
      else next.add(index)
      return next
    })
  }

  const handleApprove = async () => {
    setIsLoading(true)
    try {
      await axios.patch(`/api/portal/${token}/approve`, {
        itemId: milestone.id,
        type: 'milestone',
        action: 'approve',
      })
      router.refresh()
    } catch (error) {
      if (error?.response?.status === 409) router.refresh()
      else alert('Failed to approve. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  const handleReject = async () => {
    if (!rejectReason.trim()) {
      alert('Please describe what needs to change.')
      return
    }
    setIsLoading(true)
    try {
      await axios.patch(`/api/portal/${token}/approve`, {
        itemId: milestone.id,
        type: 'milestone',
        action: 'reject',
        reason: rejectReason.trim(),
      })
      setIsRejecting(false)
      setRejectReason('')
      router.refresh()
    } catch (error) {
      if (error?.response?.status === 409) router.refresh()
      else alert('Failed to submit feedback. Please try again.')
    } finally {
      setIsLoading(false)
    }
  }

  return (
    <section aria-label="Delivery for review" className="min-w-0 rounded-md border border-fp-portal-accent/40 bg-fp-portal-surface p-3 sm:p-4">
      <div>
        <div className="flex items-center gap-2">
          <Avatar name={owner.name} src={owner.avatarUrl} size={24} />
          <p className="min-w-0 wrap-anywhere text-[13px] text-fp-portal-text-secondary">
            <span className="font-semibold text-fp-portal-text-primary">{owner.name}</span> sent this for review
          </p>
        </div>

        <h4 className="mt-3 wrap-anywhere text-lg font-semibold leading-snug text-fp-portal-text-primary">
          {milestone.deliveryHeadline ?? milestone.title}
        </h4>

        {milestone.deliverySummary && (
          <p className="mt-2 max-w-prose whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-fp-portal-text-secondary">{milestone.deliverySummary}</p>
        )}

        {file && (
          <div className="mt-4">
            <DeliveryFile milestone={milestone} file={file} onOpen={onOpen} />
          </div>
        )}

        {checklist.length > 0 && (
          <div className="mt-5">
            <h5 id={checklistId} className="mb-1 text-sm font-semibold text-fp-portal-text-primary">{onHold ? 'Review checklist' : 'Before you approve, please check'}</h5>
            <ul role="group" aria-labelledby={checklistId} className="divide-y divide-fp-portal-border">
              {checklist.map((item, index) => {
                const isChecked = checkedItems.has(index)
                return (
                  <li key={index}>
                    <button
                      type="button"
                      role="checkbox"
                      aria-checked={isChecked}
                      disabled={onHold}
                      onClick={() => toggleCheck(index)}
                      className={cn('flex min-h-11 w-full items-center gap-2 rounded-md px-1 py-2 text-left enabled:cursor-pointer enabled:hover:bg-fp-portal-raised/50', focusRing)}
                    >
                      <span
                        aria-hidden="true"
                        className={`flex h-5 w-5 shrink-0 items-center justify-center rounded-md border-2 transition-colors duration-150 ${
                          isChecked
                            ? 'border-fp-portal-border-control bg-fp-portal-raised text-fp-portal-text-primary'
                            : 'border-fp-portal-border-control bg-fp-portal-surface'
                        }`}
                      >
                        {isChecked && <Check className="h-3.5 w-3.5" strokeWidth={3} />}
                      </span>
                      <span className="text-sm text-fp-portal-text-primary">{item}</span>
                    </button>
                  </li>
                )
              })}
            </ul>
          </div>
        )}

        {!onHold && <div className="mt-5">
          {!isRejecting ? (
            <div className="flex flex-col-reverse gap-3 sm:flex-row">
              <Button icon={XCircle} className="rounded-md sm:min-h-11 sm:flex-1" disabled={isLoading} onClick={() => setIsRejecting(true)}>
                Request changes
              </Button>
              <Button
                variant="primary"
                icon={CheckCircle2}
                className="rounded-md text-fp-portal-surface sm:min-h-11 sm:flex-1"
                loading={isLoading}
                onClick={handleApprove}
              >
                {isLoading ? 'Approving…' : 'Approve'}
              </Button>
            </div>
          ) : (
            <div className="border-t border-fp-portal-border pt-4">
              <label htmlFor={reasonId} className="mb-2 block text-sm font-semibold text-fp-portal-text-primary">What needs to change?</label>
              <textarea
                id={reasonId}
                value={rejectReason}
                onChange={(e) => setRejectReason(e.target.value)}
                placeholder="e.g. The colour scheme doesn't match our brand guidelines."
                rows={3}
                className={cn(controlClass, 'rounded-md')}
              />
              <div className="mt-3 flex flex-col-reverse gap-2 sm:flex-row">
                <Button
                  className="rounded-md sm:min-h-11 sm:flex-1"
                  onClick={() => {
                    setIsRejecting(false)
                    setRejectReason('')
                  }}
                >
                  Cancel
                </Button>
                <Button
                  variant="primary"
                  className="rounded-md text-fp-portal-surface sm:min-h-11 sm:flex-1"
                  loading={isLoading}
                  disabled={!rejectReason.trim()}
                  onClick={handleReject}
                >
                  Submit feedback
                </Button>
              </div>
            </div>
          )}
        </div>}

      </div>
    </section>
  )
}

function Delivered({ milestone, file, onOpen }) {
  const { deliveryHeadline, deliverySummary } = milestone
  const approved = dateText(milestone.approvedAt ?? milestone.completedAt)
  return (
    <section aria-label="Delivered" className="min-w-0 space-y-2">
      <h4 className="text-sm font-semibold text-fp-portal-text-primary">
        {milestone.status === 'COMPLETED' ? 'Delivered' : 'Last delivery'}
      </h4>
      {deliveryHeadline && <p className="wrap-anywhere text-base font-semibold text-fp-portal-text-primary">{deliveryHeadline}</p>}
      {deliverySummary && (
        <p className="max-w-prose whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-fp-portal-text-secondary">{deliverySummary}</p>
      )}
      {file && <DeliveryFile milestone={milestone} file={file} onOpen={onOpen} />}
      {milestone.status === 'COMPLETED' && approved && (
        <p className="text-[13px] font-medium tabular-nums text-fp-portal-success">Approved on {approved}</p>
      )}
    </section>
  )
}

function MilestoneDetails({ entry, now, onHold }) {
  const { milestone, updates, files } = entry
  const complete = milestone.status === 'COMPLETED'
  const date = dateText(complete ? milestone.approvedAt ?? milestone.completedAt : milestone.dueDate)
  const last = updates[0]?.createdAt
  const details = [
    ['Status', statusLabel(milestone.status, onHold)],
    ...(date ? [[complete ? 'Approved' : 'Due', date]] : []),
    ...(last && now !== null ? [['Last update', <time key="last-update" dateTime={new Date(last).toISOString()} title={formatDateTime(last)}>{timeAgo(last, { now })}</time>]] : []),
    ['Updates', updates.length],
    ['Files', files.length],
  ]

  return (
    <section aria-label="Details" className="min-w-0">
      <h4 className="text-sm font-semibold text-fp-portal-text-primary">Details</h4>
      <dl className="mt-2 grid grid-cols-2 gap-x-4 gap-y-2 text-[13px] lg:block lg:space-y-2">
        {details.map(([label, value]) => (
          <div key={label} className="min-w-0 lg:flex lg:justify-between lg:gap-2">
            <dt className="text-fp-portal-text-muted">{label}</dt>
            <dd className={cn('wrap-anywhere font-medium tabular-nums lg:text-right', label === 'Status' && complete ? 'text-fp-portal-success' : 'text-fp-portal-text-primary')}>{value}</dd>
          </div>
        ))}
      </dl>
    </section>
  )
}

function MilestonePeople({ people }) {
  if (!people.length) return null
  return (
    <section aria-label="People" className="min-w-0">
      <h4 className="text-sm font-semibold text-fp-portal-text-primary">People</h4>
      <div className="mt-2 flex items-start gap-3">
        <AvatarStack people={people} />
        <p className="min-w-0 wrap-anywhere text-[13px] text-fp-portal-text-secondary">
          {people.map((person) => person.name).join(', ')}
        </p>
      </div>
    </section>
  )
}

function MilestonePanel({ entry, owner, token, onHold, now }) {
  const { milestone, description, hasDelivery, deliveryFile, updates, files, people } = entry
  const [preview, setPreview] = useState(null)
  const visuals = files.filter((file) => file.kind === 'image' || file.kind === 'video')
  const activeIndex = preview ? visuals.findIndex((file) => file.id === preview.id) : -1
  const isReview = milestone.status === 'IN_REVIEW'
  const hasLead = isReview || hasDelivery || Boolean(description)

  function openFile(id, trigger) {
    setPreview({ id, trigger })
  }

  return (
    <div className="grid min-w-0 gap-y-5 lg:grid-cols-[minmax(0,1fr)_280px] lg:grid-rows-[auto_1fr] lg:gap-x-8">
      {hasLead && (
        <div className="min-w-0 space-y-4 lg:col-start-1 lg:row-start-1">
          {isReview ? <DeliveryCard milestone={milestone} file={deliveryFile} owner={owner} token={token} onHold={onHold} onOpen={openFile} />
            : hasDelivery && <Delivered milestone={milestone} file={deliveryFile} onOpen={openFile} />}
          {description && <p className="max-w-prose wrap-anywhere text-sm leading-relaxed text-fp-portal-text-secondary">{description}</p>}
        </div>
      )}
      <div className="lg:hidden"><MilestoneDetails entry={entry} now={now} onHold={onHold} /></div>
      <div className={cn('min-w-0 lg:col-start-1', hasLead ? 'lg:row-start-2' : 'lg:row-start-1 lg:row-span-2')}>
        <MilestoneUpdates updates={updates} now={now} onOpen={openFile} />
      </div>
      <aside aria-label="Milestone information" className="min-w-0 space-y-5 lg:sticky lg:top-4 lg:col-start-2 lg:row-start-1 lg:row-span-2 lg:self-start">
        <div className="hidden lg:block"><MilestoneDetails entry={entry} now={now} onHold={onHold} /></div>
        <MilestoneFiles files={files} onOpen={openFile} />
        <MilestonePeople people={people} />
      </aside>
      {activeIndex >= 0 && (
        <MediaLightbox
          items={visuals}
          activeIndex={activeIndex}
          trigger={preview.trigger}
          onNavigate={(index) => setPreview({ ...preview, id: visuals[index].id })}
          onClose={() => setPreview(null)}
        />
      )}
    </div>
  )
}

function MilestoneRow({ entry, open, onToggle, now, onHold, children }) {
  const { milestone, updates, files, people, canExpand } = entry
  const anchor = milestoneAnchor(milestone.id)
  const titleId = anchor + '-title'
  const panelId = anchor + '-content'
  const complete = milestone.status === 'COMPLETED'
  const review = milestone.status === 'IN_REVIEW' && !onHold
  const date = dateText(complete ? milestone.approvedAt ?? milestone.completedAt : milestone.dueDate)
  const status = statusLabel(milestone.status, onHold)
  const overdue = !complete && pastDue(milestone.dueDate, now)
  const counts = plural(updates.length, 'update') + ' · ' + plural(files.length, 'file')

  const content = (
    <>
      <StatusIcon status={milestone.status} />
      <span className="min-w-0 flex-1">
        <span id={titleId} className="block wrap-anywhere text-sm font-medium text-fp-portal-text-primary">{milestone.title}</span>
        <span className="flex flex-wrap gap-x-1.5 text-[13px] font-normal tabular-nums text-fp-portal-text-muted">
          <span className={cn(complete && 'text-fp-portal-success')}>
            {complete && date ? 'Approved ' + date : status}
          </span>
          {!complete && date && <span>· Due {date}</span>}
          {overdue && <span className="font-semibold text-fp-portal-warning">· Overdue</span>}
          {canExpand && <span className={cn('sm:hidden', overdue && 'basis-full')}>{overdue ? counts : '· ' + counts}</span>}
        </span>
      </span>
      {canExpand && (
        <>
          {review && (
            <span className="hidden shrink-0 rounded-md bg-fp-portal-accent/10 px-2 py-1 text-xs font-semibold text-fp-portal-accent-strong sm:inline">
              Needs your review
            </span>
          )}
          <span className="hidden shrink-0 items-center gap-2 sm:flex">
            <AvatarStack people={people} size={20} />
            <span className="text-xs font-normal tabular-nums text-fp-portal-text-muted">{counts}</span>
          </span>
          <ChevronDown aria-hidden="true" className={cn('size-4 shrink-0 text-fp-portal-text-secondary', open && 'rotate-180')} />
        </>
      )}
    </>
  )
  const rowClass = 'flex min-h-16 w-full items-center gap-3 px-4 py-2.5 text-left sm:px-5'
  return (
    <li id={anchor} className="min-w-0 scroll-mt-6 border-t border-fp-portal-border max-lg:scroll-mt-20">
      <h3 className="min-w-0">
        {canExpand ? (
          <button
            type="button"
            aria-labelledby={titleId}
            aria-expanded={open}
            aria-controls={panelId}
            onClick={onToggle}
            className={cn(rowClass, 'cursor-pointer rounded-md hover:bg-fp-portal-raised/50 focus-visible:-outline-offset-2', focusRing)}
          >
            {content}
          </button>
        ) : <span className={rowClass}>{content}</span>}
      </h3>
      {canExpand && (
        <div
          id={panelId}
          role="region"
          aria-labelledby={titleId}
          hidden={!open}
          className="border-t border-fp-portal-border py-4 pr-4 pl-12 sm:pr-5 sm:pl-13 lg:py-5"
        >
          {/* Mount only the open panel so closed files don't load. */}
          {open && <div className="fp-rise min-w-0">{children}</div>}
        </div>
      )}
    </li>
  )
}

export default function ProjectMilestones({ milestones = [], owner = defaultOwner, token, onHold = false }) {
  const now = useNow()
  const [selection, setSelection] = useState(undefined)
  const [linkedRow, setLinkedRow] = useState(null)
  const defaultOpen = milestones.find((milestone) => milestone.status === 'IN_REVIEW')
    ?? milestones.find((milestone) => milestone.status === 'IN_PROGRESS' && milestone.milestoneUpdates?.length)
  const openId = selection === undefined ? defaultOpen?.id : selection

  // Read the hash after hydration. PortalShell reveals Timeline for these links.
  useEffect(() => {
    function followLink() {
      const id = milestoneIdFromHash(window.location.hash)
      if (id && document.getElementById(milestoneAnchor(id))) {
        setSelection(id)
        setLinkedRow({ id })
      }
    }
    followLink()
    window.addEventListener('hashchange', followLink)
    window.addEventListener('popstate', followLink)
    return () => {
      window.removeEventListener('hashchange', followLink)
      window.removeEventListener('popstate', followLink)
    }
  }, [])

  useEffect(() => {
    if (!linkedRow) return
    const frame = requestAnimationFrame(() => {
      document.getElementById(milestoneAnchor(linkedRow.id))?.scrollIntoView({ block: 'nearest' })
    })
    return () => cancelAnimationFrame(frame)
  }, [linkedRow])

  function toggle(id) {
    const next = openId === id ? null : id
    setSelection(next)
    // Keep Timeline active on refresh when the client closes the accordion.
    window.history.replaceState(null, '', next ? '#' + milestoneAnchor(next) : '#timeline')
  }

  if (!milestones.length) return null
  return (
    <section aria-labelledby="timeline-title" className="min-w-0 rounded-lg border border-fp-portal-border bg-fp-portal-surface">
      <TimelineSummary milestones={milestones} onHold={onHold} />
      <ol>
        {milestones.map((milestone) => {
          const entry = buildMilestoneEntry(milestone, owner)
          const open = entry.canExpand && openId === milestone.id
          return (
            <MilestoneRow key={milestone.id} entry={entry} open={open} onToggle={() => toggle(milestone.id)} now={now} onHold={onHold}>
              {open && <MilestonePanel entry={entry} owner={owner} token={token} onHold={onHold} now={now} />}
            </MilestoneRow>
          )
        })}
      </ol>
    </section>
  )
}

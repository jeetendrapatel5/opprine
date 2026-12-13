'use client'

import { useId, useState } from 'react'
import { safeHttpUrl } from '@/lib/file-kind'
import { formatClock, formatDateTime } from '@/lib/portal-format'
import { cn } from '@/lib/utils'
import Avatar from '../Avatar'
import { focusRing } from '../ui'
import MediaPreview from './MediaPreview'

const LONG_NOTE_LENGTH = 300

// Leave sentence punctuation outside links without dropping a closing bracket
// that was part of the URL itself.
function trimLink(candidate) {
  let value = candidate.replace(/[.,!?;:]+$/, '')
  for (const [open, close] of [['(', ')'], ['[', ']'], ['{', '}']]) {
    while (value.endsWith(close) && value.split(close).length > value.split(open).length) {
      value = value.slice(0, -1)
    }
  }
  return value
}

function LinkedNote({ note }) {
  const parts = []
  let start = 0
  for (const match of note.matchAll(/\bhttps?:\/\/[^\s<>"“”]+/gi)) {
    const label = trimLink(match[0])
    const href = safeHttpUrl(label)
    if (!href) continue
    parts.push(note.slice(start, match.index))
    parts.push(
      <a
        key={match.index}
        href={href}
        target="_blank"
        rel="noopener noreferrer"
        className={cn('rounded-sm text-fp-portal-accent-strong underline underline-offset-2', focusRing)}
      >
        {label}
      </a>,
    )
    start = match.index + label.length
  }
  parts.push(note.slice(start))
  return parts
}

function UpdateNote({ note }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const isLong = note.length > LONG_NOTE_LENGTH
  return (
    <div>
      <p
        id={id}
        onFocusCapture={isLong && !expanded ? () => setExpanded(true) : undefined}
        className={cn(
          'max-w-prose whitespace-pre-wrap wrap-anywhere text-sm leading-relaxed text-fp-portal-text-secondary',
          isLong && !expanded && 'line-clamp-5',
        )}
      >
        <LinkedNote note={note} />
      </p>
      {isLong && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id}
          onClick={() => setExpanded(!expanded)}
          className={cn('min-h-11 cursor-pointer rounded-md text-xs font-semibold text-fp-portal-accent-strong hover:underline', focusRing)}
        >
          {expanded ? 'Show less' : 'Read more'}
        </button>
      )}
    </div>
  )
}

export default function UpdateCard({ entry, ready, isLatest, onOpen }) {
  const time = ready && entry.createdAt ? new Date(entry.createdAt) : null
  const hasTime = time && Number.isFinite(time.getTime())
  return (
    <li className="flex min-w-0 items-start gap-2.5">
      <Avatar name={entry.author.name} src={entry.author.avatarUrl} size={28} />
      <div className="min-w-0 flex-1 space-y-1.5">
        <div className="flex min-h-7 flex-wrap items-baseline gap-x-1.5 pt-0.5">
          <span className="wrap-anywhere text-sm font-semibold text-fp-portal-text-primary">{entry.author.name}</span>
          {hasTime && (
            <>
              <span aria-hidden="true" className="text-xs text-fp-portal-text-muted">·</span>
              <time dateTime={time.toISOString()} title={formatDateTime(time)} className="text-xs tabular-nums text-fp-portal-text-muted">
                {formatClock(time)}
              </time>
            </>
          )}
        </div>
        {entry.note && <UpdateNote note={entry.note} />}
        {entry.file && <MediaPreview file={entry.file} isLatest={isLatest} onOpen={onOpen} />}
      </div>
    </li>
  )
}

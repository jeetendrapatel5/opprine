'use client'

import { useId, useState } from 'react'
import { ChevronDown } from 'lucide-react'
import { groupByDay } from '@/lib/portal-format'
import { cn } from '@/lib/utils'
import { focusRing } from '../ui'
import UpdateCard from './UpdateCard'

const INITIAL_COUNT = 5

function dateLabel(group, now) {
  if (!group.label || group.isToday || group.label === 'Yesterday') return group.label
  const date = new Date(group.items[0].createdAt)
  return new Intl.DateTimeFormat('en-GB', {
    day: 'numeric', month: 'short',
    ...(date.getFullYear() !== new Date(now).getFullYear() ? { year: 'numeric' } : {}),
  }).format(date)
}

export default function MilestoneUpdates({ updates, now, onOpen }) {
  const id = useId()
  const [expanded, setExpanded] = useState(false)
  const entries = expanded ? updates : updates.slice(0, INITIAL_COUNT)
  const groups = groupByDay(entries, { now })
  const hiddenCount = updates.length - INITIAL_COUNT

  return (
    <section aria-labelledby={id + '-activity'} className="min-w-0 max-w-[680px]">
      <div className="flex items-baseline gap-2">
        <h4 id={id + '-activity'} className="text-sm font-semibold text-fp-portal-text-primary">Activity</h4>
        <span className="text-xs tabular-nums text-fp-portal-text-muted">{updates.length}</span>
      </div>
      {updates.length ? (
        <div id={id + '-entries'} className="mt-3 space-y-6">
          {groups.map((group) => (
            <div key={group.items[0].id} className="min-w-0">
              <div className="mb-3 flex items-center gap-3">
                {group.label && <p className="text-xs tabular-nums text-fp-portal-text-muted">{dateLabel(group, now)}</p>}
                <span aria-hidden="true" className="h-px flex-1 bg-fp-portal-border" />
              </div>
              <ul className="space-y-4">
                {group.items.map((entry) => (
                  <UpdateCard
                    key={entry.id}
                    entry={entry}
                    ready={now !== null}
                    isLatest={entry.id === updates[0].id}
                    onOpen={(trigger) => onOpen(entry.id, trigger)}
                  />
                ))}
              </ul>
            </div>
          ))}
        </div>
      ) : (
        <p className="mt-2 text-sm text-fp-portal-text-secondary">No updates yet. Your developer will post progress here.</p>
      )}
      {hiddenCount > 0 && (
        <button
          type="button"
          aria-expanded={expanded}
          aria-controls={id + '-entries'}
          onClick={() => setExpanded(!expanded)}
          className={cn('mt-2 inline-flex min-h-11 cursor-pointer items-center gap-1.5 rounded-md text-sm font-medium text-fp-portal-accent-strong hover:underline', focusRing)}
        >
          {expanded ? 'Show fewer updates' : 'Show ' + hiddenCount + (hiddenCount === 1 ? ' earlier update' : ' earlier updates')}
          <ChevronDown aria-hidden="true" className={cn('size-4', expanded && 'rotate-180')} />
        </button>
      )}
    </section>
  )
}

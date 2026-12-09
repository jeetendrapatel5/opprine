'use client'

import { useEffect, useId, useRef, useState } from 'react'
import { Check, ExternalLink, GitCommitHorizontal } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { formatDueDate } from '@/components/dashboard/requests/request-format'
import { safeHttpUrl } from '@/lib/file-kind'
import { timeAgo } from '@/lib/portal-format'
import { useNow } from '@/lib/use-now'
import { cn } from '@/lib/utils'
import Avatar from './Avatar'
import { portalButton, portalFocus, portalPanel, portalPanelHeader } from './overview-styles'

const initialCount = 4
const filters = [['all', 'All'], ['progress', 'Progress'], ['deploys', 'Deploys']]
const labels = { IN_PROGRESS: 'In progress', IN_REVIEW: 'In review', DONE: 'Completed' }
const isDeploy = (update) => update.type === 'AUTO_DEPLOY'

function CommitButton({ sha }) {
  const [copyState, setCopyState] = useState('')
  const timer = useRef(null)
  useEffect(() => () => clearTimeout(timer.current), [])

  async function copy() {
    clearTimeout(timer.current)
    try {
      await navigator.clipboard.writeText(sha)
      setCopyState('Copied')
    } catch {
      setCopyState('Could not copy')
    }
    timer.current = setTimeout(() => setCopyState(''), 1800)
  }

  const Icon = copyState === 'Copied' ? Check : GitCommitHorizontal
  return (
    <>
      <Button type="button" variant="ghost" className={cn(portalButton, 'h-10 px-2 font-mono text-xs')} onClick={copy} aria-label={'Copy commit ID ' + sha.slice(0, 7)}>
        <Icon strokeWidth={1.5} />{copyState || sha.slice(0, 7)}
      </Button>
      <span role="status" className="sr-only">{copyState}</span>
    </>
  )
}

export default function UpdateFeed({ updates, owner, initialNow }) {
  const now = useNow() ?? initialNow
  const listId = useId()
  const [filter, setFilter] = useState('all')
  const [showAll, setShowAll] = useState(false)
  const deployCount = updates.filter(isDeploy).length
  const counts = { all: updates.length, progress: updates.length - deployCount, deploys: deployCount }
  const showFilters = updates.length > initialCount && counts.deploys > 0 && counts.progress > 0
  const active = showFilters ? filter : 'all'
  const filtered = active === 'all' ? updates : updates.filter((update) => isDeploy(update) === (active === 'deploys'))
  const visible = showAll ? filtered : filtered.slice(0, initialCount)

  return (
    <section className={portalPanel} aria-labelledby="updates-title">
      <div className={portalPanelHeader}><h2 id="updates-title" className="text-sm font-medium">Recent activity</h2></div>
      {!updates.length ? <p className="px-5 py-4 text-sm text-muted-foreground">No updates yet.</p> : (
        <>
          {showFilters && (
            <div role="group" aria-label="Filter updates" className="flex flex-wrap gap-1 border-b border-fp-portal-border px-4 py-2">
              {filters.map(([id, label]) => (
                <Button
                  key={id}
                  type="button"
                  variant="ghost"
                  aria-pressed={active === id}
                  aria-controls={listId}
                  onClick={() => { setFilter(id); setShowAll(false) }}
                  className={cn(portalButton, 'h-10 px-2 text-xs', active === id && 'bg-fp-portal-raised')}
                >
                  {label} <span className="text-muted-foreground">{counts[id]}</span>
                </Button>
              ))}
            </div>
          )}
          <ol id={listId} className="divide-y divide-fp-portal-border">
            {visible.map((update) => {
              const deploy = isDeploy(update)
              const preview = deploy && safeHttpUrl(update.previewUrl)
              return (
                <li key={update.id} className="flex min-h-13 items-start gap-3 px-5 py-3">
                  <Avatar name={deploy ? 'Deploy' : owner.name} src={deploy ? null : owner.avatarUrl} size={20} />
                  <div className="min-w-0 flex-1 wrap-anywhere">
                    <p className="text-sm">{update.text}</p>
                    <p className="mt-1 text-xs text-muted-foreground">
                      {deploy ? 'Deployed' : labels[update.status] ?? 'Update'} · <time dateTime={new Date(update.createdAt).toISOString()} title={formatDueDate(update.createdAt)}>{timeAgo(update.createdAt, { now, long: true })}</time>
                    </p>
                    {deploy && (update.commitSha || preview) && (
                      <div className="mt-1 flex flex-wrap items-center gap-2">
                        {update.commitSha && <CommitButton sha={update.commitSha} />}
                        {preview && (
                          <a href={preview} target="_blank" rel="noopener noreferrer" className={cn('inline-flex min-h-10 cursor-pointer items-center gap-1 rounded-md text-xs font-medium text-fp-portal-accent-strong hover:underline', portalFocus)}>
                            Preview <ExternalLink size={16} strokeWidth={1.5} aria-hidden="true" /><span className="sr-only"> (opens in a new tab)</span>
                          </a>
                        )}
                      </div>
                    )}
                  </div>
                </li>
              )
            })}
          </ol>
          {filtered.length > initialCount && (
            <div className="border-t border-fp-portal-border px-3 py-1">
              <Button type="button" variant="ghost" aria-controls={listId} aria-expanded={showAll} onClick={() => setShowAll(!showAll)} className={cn(portalButton, 'h-10 text-xs')}>
                {showAll ? 'Show fewer updates' : 'Show earlier updates (' + (filtered.length - initialCount) + ')'}
              </Button>
            </div>
          )}
        </>
      )}
    </section>
  )
}

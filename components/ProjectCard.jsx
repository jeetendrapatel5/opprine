import Link from 'next/link'
import { ChevronRight } from 'lucide-react'
import DeleteProjectButton from '@/components/DeleteProjectButton'

const statusConfig = {
  ACTIVE: { label: 'Active', dotClass: 'bg-fp-accent' },
  COMPLETED: { label: 'Completed', dotClass: 'bg-fp-success' },
  ON_HOLD: { label: 'On hold', dotClass: 'bg-fp-warning' },
}

function timeAgo(date) {
  const seconds = Math.floor((new Date() - new Date(date)) / 1000)
  if (seconds < 60) return 'just now'
  if (seconds < 3600) return `${Math.floor(seconds / 60)}m ago`
  if (seconds < 86400) return `${Math.floor(seconds / 3600)}h ago`
  if (seconds < 604800) return `${Math.floor(seconds / 86400)}d ago`
  return new Date(date).toLocaleDateString('en-GB', { day: 'numeric', month: 'short' })
}

export default function ProjectCard({ project, canDelete = false }) {
  const status = statusConfig[project.status] ?? statusConfig.ACTIVE
  const { details } = project
  const { clientName, lastUpdate } = details ?? {}
  const milestones = project.milestones ?? []
  const completedMilestones = milestones.filter((milestone) => milestone.status === 'COMPLETED').length
  const totalMilestones = milestones.length
  const progressPct = totalMilestones > 0
    ? Math.round((completedMilestones / totalMilestones) * 100)
    : null

  return (
    <article className="relative isolate flex min-w-0 flex-col rounded-xl border border-fp-text-tertiary/15 bg-fp-surface transition-colors duration-200 ease-out has-[a:hover]:border-fp-text-tertiary/40 has-[a:active]:bg-fp-raised motion-reduce:transition-none">
      <div className="flex flex-1 flex-col gap-6 p-4 sm:p-6">
        <div className="flex items-start justify-between gap-4">
          <div className="min-w-0">
            <h3 className="text-base font-semibold text-fp-text-primary">
              <Link
                href={`/dashboard/projects/${project.id}`}
                className="inline-flex max-w-full cursor-pointer items-start gap-2 outline-none after:absolute after:inset-0 after:rounded-xl after:content-[''] focus-visible:after:ring-2 focus-visible:after:ring-inset focus-visible:after:ring-fp-accent"
              >
                <span className="min-w-0 wrap-anywhere">{project.name}</span>
                <ChevronRight
                  aria-hidden="true"
                  className="mt-1 size-4 shrink-0 text-fp-text-secondary"
                  strokeWidth={1.5}
                />
              </Link>
            </h3>
            {details && (
              <p className="mt-1 truncate text-sm text-fp-text-secondary" title={clientName || undefined}>
                {clientName ? (
                  <><span className="sr-only">Client: </span>{clientName}</>
                ) : 'No client assigned'}
              </p>
            )}
          </div>
          {details && (
            <span className="mt-1 inline-flex shrink-0 items-center gap-2 text-xs font-medium text-fp-text-secondary">
              <span aria-hidden="true" className={`size-2 rounded-full ${status.dotClass}`} />
              {status.label}
            </span>
          )}
        </div>

        <div className="mt-auto space-y-2">
          <div className="flex flex-wrap items-baseline justify-between gap-x-2 text-xs tabular-nums">
            <span className="font-medium text-fp-text-primary">Milestones</span>
            <span className="text-fp-text-secondary">
              {progressPct === null ? 'No milestones yet' : `${completedMilestones} of ${totalMilestones} complete`}
            </span>
          </div>
          {progressPct !== null && (
            <progress
              aria-label="Milestone completion"
              value={progressPct}
              max={100}
              className="block h-1 w-full appearance-none overflow-hidden rounded-full bg-fp-raised [&::-moz-progress-bar]:bg-fp-accent [&::-webkit-progress-bar]:bg-fp-raised [&::-webkit-progress-value]:bg-fp-accent"
            />
          )}
        </div>
      </div>

      {details && (
        <div className="flex min-h-12 min-w-0 items-center justify-between gap-2 border-t border-fp-text-tertiary/25 py-1 ps-4 pe-2 sm:ps-6 sm:pe-4">
          <p className="min-w-0 text-xs text-fp-text-secondary tabular-nums">
            {lastUpdate ? (
              <>Updated <time dateTime={new Date(lastUpdate).toISOString()}>{timeAgo(lastUpdate)}</time></>
            ) : 'No updates yet'}
          </p>
          {canDelete && (
            <div className="relative z-10 shrink-0">
              <DeleteProjectButton projectId={project.id} projectName={project.name} />
            </div>
          )}
        </div>
      )}
    </article>
  )
}

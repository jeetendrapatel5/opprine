import Link from 'next/link'
import { ArrowLeft, CirclePause, ExternalLink, Star } from 'lucide-react'
import CopyButton from '@/components/project/CopyButton'
import { Button } from '@/components/ui/button'

export default function ProjectHeader({ name, description, status, rating, client, portalLink, hold, holdAction, holdRequestReview }) {
  return (
    <header id="overview" className="@container mb-8 scroll-mt-24 border-b border-fp-text-tertiary/25 pb-6">
      <nav aria-label="Project navigation">
        <Link
          href="/dashboard"
          className="inline-flex min-h-10 cursor-pointer items-center gap-2 rounded-md text-sm font-medium text-fp-text-secondary transition-colors hover:text-fp-text-primary focus-visible:outline-2 focus-visible:outline-offset-4 focus-visible:outline-fp-accent motion-reduce:transition-none"
        >
          <ArrowLeft className="size-4" strokeWidth={1.5} aria-hidden="true" />
          Dashboard
        </Link>
      </nav>

      <div className="mt-4 flex flex-col gap-5 @3xl:flex-row @3xl:items-start @3xl:justify-between">
        <div className="min-w-0">
          <h1 className="max-w-4xl wrap-anywhere text-2xl font-semibold tracking-tight text-fp-text-primary sm:text-4xl">
            {name}
          </h1>
          {description && (
            <p className="mt-3 max-w-2xl wrap-anywhere text-pretty text-sm leading-relaxed text-fp-text-secondary">
              {description}
            </p>
          )}

          <dl className="mt-5 grid grid-cols-2 gap-x-4 gap-y-3 text-xs text-fp-text-secondary @lg:flex @lg:flex-wrap @lg:gap-x-8 [&_dd]:mt-1 [&_dd]:text-sm [&_dd]:font-medium [&_dd]:text-fp-text-primary">
            <div>
              <dt>Status</dt>
              <dd className="flex items-center gap-2">
                <span className={`size-2 shrink-0 rounded-full bg-current ${status.className}`} aria-hidden="true" />
                <span role="status">{status.label}</span>
              </dd>
            </div>

            {client && (
              <>
                <div className="min-w-0 max-w-full">
                  <dt>Client</dt>
                  <dd className="wrap-anywhere">{client.name ?? 'Unassigned'}</dd>
                </div>
                {(client.name || client.lastSeen) && (
                  <div>
                    <dt>Last seen</dt>
                    <dd className="tabular-nums">{client.lastSeen ?? 'Not viewed yet'}</dd>
                  </div>
                )}
              </>
            )}

            <div>
              <dt>Review</dt>
              <dd className="flex items-center gap-2 tabular-nums">
                {rating ? (
                  <>
                    <Star className="size-4 text-fp-text-secondary" strokeWidth={1.5} aria-hidden="true" />
                    {rating}/5
                  </>
                ) : 'No review yet'}
              </dd>
            </div>
          </dl>
        </div>

        {(holdAction || client) && (
          <div className="flex shrink-0 flex-wrap items-center gap-2">
            {holdAction}
            {client && (portalLink ? (
              <>
                <CopyButton
                  value={portalLink}
                  label="Copy portal link"
                  className="h-10 min-w-36 cursor-pointer justify-center rounded-lg border border-fp-text-tertiary/50 px-3 text-fp-text-secondary hover:bg-fp-surface hover:text-fp-text-primary active:bg-fp-raised motion-reduce:transition-none"
                />
                <Button
                  asChild
                  className="h-10 cursor-pointer rounded-lg bg-fp-accent px-3 text-xs font-semibold text-fp-base transition-colors hover:bg-fp-accent-hover active:bg-fp-accent-hover focus-visible:ring-fp-accent motion-reduce:transition-none"
                >
                  <Link
                    href={portalLink}
                    target="_blank"
                    rel="noopener noreferrer"
                    aria-label={`Open portal for ${name} (opens in a new tab)`}
                  >
                    Open portal
                    <ExternalLink className="size-4" strokeWidth={1.5} aria-hidden="true" />
                  </Link>
                </Button>
              </>
            ) : (
              <p className="shrink-0 text-xs text-fp-text-secondary">Portal link unavailable</p>
            ))}
          </div>
        )}
      </div>

      {hold && (
        <section aria-labelledby="project-hold-heading" className="mt-6 flex items-start gap-3 rounded-xl border border-fp-warning/25 bg-fp-warning/5 p-4">
          <CirclePause className="size-5 shrink-0 text-fp-warning" aria-hidden="true" />
          <div className="min-w-0 space-y-1">
            <h2 id="project-hold-heading" className="text-sm font-semibold text-fp-text-primary">Project on hold</h2>
            <p className="text-pretty text-sm text-fp-text-secondary">
              Milestone reviews, reminders, and client actions are paused.
            </p>
            {hold.reason && (
              <p className="wrap-anywhere text-sm text-fp-text-secondary">
                <span className="font-medium text-fp-text-primary">Reason</span>{' · '}{hold.reason}
              </p>
            )}
            {hold.missingPreviousStatus && (
              <p className="text-pretty text-sm text-fp-text-secondary">
                This project has no saved status to restore. Resume is unavailable.
              </p>
            )}
          </div>
        </section>
      )}
      {holdRequestReview}
    </header>
  )
}

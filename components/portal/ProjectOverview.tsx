import type { ReactNode } from 'react'
import { ArrowRight, Circle, CircleCheck, CircleDot } from 'lucide-react'
import { Badge } from '@/components/ui/badge'
import { Tooltip, TooltipContent, TooltipProvider, TooltipTrigger } from '@/components/ui/tooltip'
import { formatDueDate, TYPE_LABEL } from '@/components/dashboard/requests/request-format'
import { milestoneAnchor } from '@/lib/portal-milestones'
import { invoiceAnchor, requestAnchor } from '@/lib/portal-record-links'
import { summarizeInvoices } from '@/lib/portal-format'
import { daysUntilDate, getProjectStatus, relativeDueDate } from '@/lib/project-status'
import { cn } from '@/lib/utils'
import UpdateFeed from './UpdateFeed'
import OverviewDetail from './OverviewDetail'
import { overviewGrid, portalFocus, portalPanel, portalPanelHeader, statusCell, statusGrid } from './overview-styles'

type DateValue = Date | string
type Phase = { id: string; title: string; order: number; status: string; dueDate?: DateValue | null; completedAt?: DateValue | null; approvedAt?: DateValue | null; deliverySummary?: string | null }
type Invoice = { id: string; status: string; number: string; amount: number; currency: string; dueDate: DateValue | null }
type Request = { id: string; title: string; type: keyof typeof TYPE_LABEL; status: string; dueDate: DateValue | null }
type Activity = { id: string; text: string; status: string; type: string; createdAt: DateValue; commitSha?: string | null; previewUrl?: string | null }
type Owner = { name: string; avatarUrl?: string | null }
type ListItem = { id: string; title: string; type: string; href: string; date?: DateValue | null }
type Status = ReturnType<typeof getProjectStatus<Phase>>

function Panel({ id, title, aside, children }: { id: string; title: string; aside?: ReactNode; children: ReactNode }) {
  return (
    <section className={portalPanel} aria-labelledby={id}>
      <div className={portalPanelHeader}>
        <h2 id={id} className="text-sm font-medium">{title}</h2>
        {aside}
      </div>
      {children}
    </section>
  )
}

function Stat({ label, children }: { label: string; children: ReactNode }) {
  return (
    <div className={cn(statusCell, 'border-fp-portal-border')}>
      <dt className="text-xs text-muted-foreground">{label}</dt>
      <dd className="mt-2">{children}</dd>
    </div>
  )
}

const detail = 'mt-1 text-xs text-muted-foreground'
const empty = 'px-5 py-4 text-sm text-muted-foreground'
const scheduleStyle = {
  Complete: { dot: 'bg-fp-portal-success', reason: 'All phases are complete.' },
  Delayed: { dot: 'bg-fp-portal-danger', reason: 'The target date has passed.' },
  'On track': { dot: 'bg-fp-portal-success', reason: 'Progress matches the timeline.' },
  'At risk': { dot: 'bg-fp-portal-warning', reason: 'Progress is behind schedule.' },
  'Not scheduled': { dot: 'bg-fp-portal-border-control', reason: 'A start and target date are needed.' },
}

function phaseDate(phase: Phase, current: boolean) {
  if (phase.status === 'COMPLETED') return { label: 'Done', date: phase.completedAt ?? phase.approvedAt }
  return { label: current ? 'Due' : 'Planned', date: phase.dueDate }
}

function DateText({ value, className }: { value: DateValue; className?: string }) {
  return <time className={className} dateTime={new Date(value).toISOString().slice(0, 10)}>{formatDueDate(value)}</time>
}

function PhaseLink({ phase }: { phase: Phase }) {
  return (
    <a href={'#' + milestoneAnchor(phase.id)} className={cn('cursor-pointer rounded-sm text-fp-portal-accent-strong underline underline-offset-2 hover:text-fp-portal-text-primary', portalFocus)}>
      {phase.title}
    </a>
  )
}

function StatusPanel({ status, startDate, targetDate }: { status: Status; startDate?: DateValue | null; targetDate?: DateValue | null }) {
  const { phases, progressPct, completedCount, currentPhase, phaseIndex, daysRemaining, scheduleStatus } = status
  const percentage = currentPhase ? Math.min(99, Math.round(progressPct)) : Math.round(progressPct)
  const schedule = scheduleStyle[scheduleStatus]
  let scheduleReason: ReactNode = schedule.reason
  if (scheduleStatus === 'At risk' && status.overduePhase) {
    const { phase, daysUntilDue } = status.overduePhase
    scheduleReason = (
      <>
        <PhaseLink phase={phase} />{' is ' + relativeDueDate(daysUntilDue) + '.'}
      </>
    )
  } else if (scheduleStatus === 'On track' && status.hasPhaseDueDates) {
    scheduleReason = 'No phases are overdue.'
  }
  return (
    <section className={portalPanel} aria-label="Project status">
      <dl className={statusGrid}>
        <Stat label="Progress">
          <p className="text-4xl font-semibold tracking-tight">{percentage}%</p>
          <p className={detail}>{completedCount} of {phases.length} {phases.length === 1 ? 'phase' : 'phases'} complete</p>
        </Stat>
        <Stat label="Current phase">
          <p className="text-base font-medium text-muted-foreground">
            {currentPhase ? <PhaseLink phase={currentPhase} /> : phases.length ? 'All phases complete' : 'No phases planned'}
          </p>
          {phaseIndex !== null && <p className={detail}>Phase {phaseIndex} of {phases.length}</p>}
        </Stat>
        <Stat label="Target delivery">
          {targetDate && daysRemaining !== null ? (
            <>
              <DateText value={targetDate} className="text-base font-medium" />
              {scheduleStatus !== 'Complete' && (
                <p className={cn(detail, daysRemaining < 0 && 'text-fp-portal-danger')}>{relativeDueDate(daysRemaining)}</p>
              )}
            </>
          ) : <p className="text-sm text-muted-foreground">Not scheduled yet</p>}
        </Stat>
        <Stat label="Schedule">
          <p className="flex items-center gap-2 text-base font-medium">
            <span className={cn('size-2 shrink-0 rounded-full', schedule.dot)} aria-hidden="true" />
            {scheduleStatus}
          </p>
          <p className={cn(detail, 'wrap-anywhere')}>{scheduleReason}</p>
        </Stat>
      </dl>
      <div className="border-t border-fp-portal-border px-5 py-4">
        <div role="progressbar" aria-label="Project progress" aria-valuemin={0} aria-valuemax={100} aria-valuenow={percentage} className="sr-only" />
        <div className="flex items-center gap-1" role="group" aria-label="Phase progress">
          {phases.length ? (
            <TooltipProvider delayDuration={150}>
              {phases.map((phase) => {
                const done = phase.status === 'COMPLETED'
                const current = phase.id === currentPhase?.id
                const { label, date } = phaseDate(phase, current)
                const state = done ? 'Complete' : current ? 'Current phase' : 'Upcoming'
                const tooltip = phase.title + ' · ' + state + (date ? ' · ' + label + ' ' + formatDueDate(date) : '')
                return (
                  <Tooltip key={phase.id}>
                    <TooltipTrigger asChild>
                      <span role="img" tabIndex={0} aria-label={tooltip} className={cn('flex min-w-0 flex-1 items-center rounded-sm py-1', portalFocus)}>
                        <span aria-hidden="true" className="h-1.5 w-full overflow-hidden rounded-sm bg-fp-portal-border">
                          {(done || current) && <span className={cn('fp-overview-segment block h-full', done ? 'bg-fp-portal-text-primary' : 'bg-fp-portal-accent')} />}
                        </span>
                      </span>
                    </TooltipTrigger>
                    <TooltipContent className="max-w-70 animate-none tabular-nums data-[state=closed]:animate-none" sideOffset={4}>{tooltip}</TooltipContent>
                  </Tooltip>
                )
              })}
            </TooltipProvider>
          ) : <span className="my-1 h-1.5 w-full rounded-sm bg-fp-portal-border" />}
        </div>
      </div>
      <p className="flex flex-wrap gap-x-2 gap-y-1 border-t border-fp-portal-border px-5 py-3 text-xs text-muted-foreground">
        <span>{startDate ? <>Started <DateText value={startDate} /></> : 'Start date not set'}</span>
        <span aria-hidden="true">·</span>
        <span>{targetDate ? <>Target <DateText value={targetDate} /></> : 'Target date not set'}</span>
      </p>
    </section>
  )
}

function PhaseList({ status, now }: { status: Status; now: Date }) {
  return (
    <Panel id="phases-title" title="Phases" aside={<span className="text-right text-xs text-muted-foreground">{status.completedCount} of {status.phases.length} complete</span>}>
      {status.phases.length ? (
        <ol className="divide-y divide-fp-portal-border">
          {status.phases.map((phase) => {
            const done = phase.status === 'COMPLETED'
            const current = phase.id === status.currentPhase?.id
            const Icon = done ? CircleCheck : current ? CircleDot : Circle
            const { label, date } = phaseDate(phase, current)
            const remaining = done ? 0 : daysUntilDate(date, now) ?? 0
            return (
              <li key={phase.id} aria-current={current ? 'step' : undefined} className={cn(
                'flex min-h-13 items-start gap-3 border-l-2 py-4 pr-5 pl-[18px] text-sm last:rounded-b-lg',
                current ? 'border-l-fp-portal-accent bg-fp-portal-ink' : 'border-l-transparent',
              )}>
                <Icon size={16} strokeWidth={1.5} aria-hidden="true" className={cn('mt-0.5 shrink-0', done ? 'text-fp-portal-success' : current ? 'text-fp-portal-accent-strong' : 'text-fp-portal-border-control')} />
                <div className="min-w-0 flex-1 wrap-anywhere">
                  <span className="sr-only">{done ? 'Completed: ' : current ? 'Current phase: ' : 'Upcoming: '}</span>
                  <p className="font-medium">{phase.title}</p>
                  {phase.deliverySummary?.trim() && <p className="mt-0.5 line-clamp-1 text-xs text-muted-foreground">{phase.deliverySummary}</p>}
                </div>
                <div className={cn('max-w-[45%] text-right text-xs leading-5', remaining < 0 ? 'text-fp-portal-danger' : 'text-muted-foreground')}>
                  {date ? (
                    <>
                      <span>{label} <DateText value={date} /></span>
                      {remaining < 0 && <span className="block leading-4">{relativeDueDate(remaining)}</span>}
                    </>
                  ) : <span>{done ? 'Completed' : 'Date not set'}</span>}
                </div>
              </li>
            )
          })}
        </ol>
      ) : <p className={empty}>No phases have been planned yet.</p>}
    </Panel>
  )
}

function LinkedItems({ items, now }: { items: ListItem[]; now: Date }) {
  return (
    <ul className="divide-y divide-fp-portal-border">
      {items.map((item) => {
        const days = daysUntilDate(item.date, now)
        return (
          <li key={item.id}>
            <a href={item.href} className={cn('flex min-h-13 cursor-pointer items-start gap-3 px-5 py-3 transition-colors duration-150 hover:bg-fp-portal-ink focus-visible:relative focus-visible:z-10', portalFocus)}>
              <div className="min-w-0 flex-1 wrap-anywhere">
                <p className="text-sm font-medium">{item.title}</p>
                <p className={cn('mt-1 text-xs', days !== null && days < 0 ? 'text-fp-portal-danger' : 'text-muted-foreground')}>
                  {item.type}{item.date && days !== null && <> · <DateText value={item.date} /> · {relativeDueDate(days)}</>}
                </p>
              </div>
              <ArrowRight size={16} strokeWidth={1.5} className="mt-0.5 shrink-0 text-fp-portal-accent-strong" aria-hidden="true" />
            </a>
          </li>
        )
      })}
    </ul>
  )
}

export default function ProjectOverview({
  status, requests, invoices, actionItems, updates, owner, startDate, targetDate, onHold, now,
  legacyReview, signOff, team, requestsUnavailable,
}: {
  status: Status; requests: Request[]; invoices: Invoice[]; actionItems: { id: string; text: string }[]
  updates: Activity[]; owner: Owner; startDate?: DateValue | null; targetDate?: DateValue | null
  onHold: boolean; now: Date; legacyReview: ReactNode; signOff: ReactNode; team: ReactNode; requestsUnavailable: boolean
}) {
  const payable = invoices.filter((invoice) => invoice.status === 'UNPAID')
  const openPhases = status.phases.filter((phase) => phase.status !== 'COMPLETED')
  const invoiceItem = (invoice: Invoice, type: string): ListItem => ({
    id: invoiceAnchor(invoice.id), title: 'Invoice ' + invoice.number, type, date: invoice.dueDate, href: '#' + invoiceAnchor(invoice.id),
  })
  const phaseItem = (phase: Phase, type: string): ListItem => ({
    id: 'phase-' + phase.id, title: phase.title, type, date: phase.dueDate, href: '#' + milestoneAnchor(phase.id),
  })
  const attention = onHold ? [] : [
    ...actionItems.map((item) => ({ id: 'update-' + item.id, title: item.text, type: 'Update review', href: '#review-panel' })),
    ...openPhases.filter((phase) => phase.status === 'IN_REVIEW').map((phase) => phaseItem(phase, 'Phase review')),
    ...requests.filter((request) => request.status === 'OPEN').map((request) => ({
      id: requestAnchor(request.id), title: request.title, type: TYPE_LABEL[request.type] ?? 'Request', href: '#' + requestAnchor(request.id), date: request.dueDate,
    })),
    ...payable.map((invoice) => invoiceItem(invoice, 'Invoice payment')),
  ]
  const upcoming = [
    ...openPhases.map((phase) => phaseItem(phase, 'Phase')),
    ...payable.map((invoice) => invoiceItem(invoice, 'Invoice')),
  ].filter((item) => (daysUntilDate(item.date, now) ?? -1) >= 0)
    .sort((a, b) => (daysUntilDate(a.date, now) ?? 0) - (daysUntilDate(b.date, now) ?? 0)).slice(0, 3)
  const { outstandingText } = summarizeInvoices(invoices, now.getTime())
  const hasAttention = attention.length > 0
  const requestsMissing = requestsUnavailable && !onHold
  const attentionSummary = onHold ? 'Client actions are paused.'
    : requestsMissing ? 'Client requests are temporarily unavailable.'
    : hasAttention ? null : 'Nothing is waiting on you.'
  const nextDue = upcoming[0]?.date
  const latestUpdate = updates[0]?.createdAt

  return (
    <div className="space-y-6 tabular-nums">
      <StatusPanel status={status} startDate={startDate} targetDate={targetDate} />
      {signOff}
      <div className={overviewGrid}>
        <aside aria-label="Project details" className={cn(portalPanel, 'lg:col-start-2 lg:row-start-1')}>
          <ul className="divide-y divide-fp-portal-border">
            <li>
              <OverviewDetail
                title="Needs your attention"
                summary={attentionSummary}
                highlighted={hasAttention}
                badge={hasAttention && <Badge variant="secondary" className="shrink-0 rounded-md bg-fp-portal-accent-strong/10 text-fp-portal-accent-strong">{attention.length}<span className="sr-only"> items</span></Badge>}
              >
                {hasAttention && <>
                  <LinkedItems items={attention} now={now} />
                  {requestsMissing && <p className={cn(empty, 'border-t border-fp-portal-border')}>Client requests are temporarily unavailable.</p>}
                </>}
              </OverviewDetail>
            </li>
            <li>
              <OverviewDetail title="Upcoming" summary={nextDue ? <>Next due <DateText value={nextDue} /></> : 'Nothing scheduled.'}>
                {upcoming.length > 0 && <LinkedItems items={upcoming} now={now} />}
              </OverviewDetail>
            </li>
            <li><OverviewDetail title="Invoices" summary={invoices.length ? `Outstanding ${outstandingText}` : 'No invoices yet.'} href={invoices.length ? '#invoices' : undefined} /></li>
            <li>
              <OverviewDetail title="Recent activity" summary={latestUpdate ? <>Last update <DateText value={latestUpdate} /></> : 'No updates yet.'}>
                {updates.length > 0 && <UpdateFeed updates={updates} owner={owner} initialNow={now.getTime()} />}
              </OverviewDetail>
            </li>
          </ul>
          {team}
        </aside>
        <div className="order-1 grid min-w-0 gap-6 lg:col-start-1 lg:row-start-1">
          <PhaseList status={status} now={now} />
          {legacyReview}
        </div>
      </div>
    </div>
  )
}

import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { redirect } from 'next/navigation'
import Link from 'next/link'
import { requirePaidDashboardWorkspace } from '@/lib/billing/protect'
import { getDashboardProjects } from '@/lib/dashboard-projects'
import { can } from '@/lib/project-permissions'
import { getOpenRequestSummaries } from '@/lib/client-request-ledger'
import NewProjectModal from '@/components/NewProjectModal'
import ProjectCard from '@/components/ProjectCard'
import { Briefcase, ChevronDown, ChevronRight, Lock } from 'lucide-react'


export const dynamic = 'force-dynamic'

const DAY_MS = 24 * 60 * 60 * 1000
const daysSince = (date) => Math.floor((Date.now() - new Date(date).getTime()) / DAY_MS)
const plural = (n, word) => `${n} ${word}${n === 1 ? '' : 's'}`

// attention panel row: project with a milestone in review and/or client requests
// still waiting on the client; links to the project
function AttentionRow({ project, requests }) {
  const inReview = (project.milestones ?? []).filter(
    (milestone) => milestone.status === 'IN_REVIEW'
  )
  const [first, ...rest] = inReview
  const waitingDays = requests ? daysSince(requests.oldestOpenSince) : 0

  return (
    <li>
      <Link
        href={`/dashboard/projects/${project.id}`}
        className="grid min-w-0 cursor-pointer grid-cols-[minmax(0,1fr)_auto] items-start gap-x-4 gap-y-1 px-4 py-3 transition-colors duration-200 ease-out hover:bg-fp-raised active:bg-fp-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fp-accent motion-reduce:transition-none @lg:grid-cols-[minmax(0,2fr)_minmax(0,3fr)_auto] @lg:items-center @lg:px-6"
      >
        <p className="min-w-0 wrap-anywhere text-sm font-medium text-fp-text-primary">
          {project.name}
        </p>
        <div className="col-span-2 col-start-1 min-w-0 space-y-1 text-xs leading-5 text-fp-text-secondary @lg:col-span-1 @lg:col-start-2 @lg:row-start-1">
          {(first || !requests) && (
            <p className="wrap-anywhere">
              <span className="font-medium">Approval pending</span>
              {' · '}{first?.title ?? 'Untitled milestone'}
              {rest.length > 0 && (
                <>
                  {' '}<span className="whitespace-nowrap tabular-nums">+{rest.length} more</span>
                </>
              )}
            </p>
          )}
          {requests && (
            <p className="tabular-nums">
              <span className="font-medium">{plural(requests.openCount, 'client request')}</span>
              {waitingDays >= 1 && ` · Oldest open for ${plural(waitingDays, 'day')}`}
            </p>
          )}
        </div>
        <ChevronRight
          className="col-start-2 row-start-1 size-4 self-center text-fp-text-secondary @lg:col-start-3"
          strokeWidth={1.5}
          aria-hidden="true"
        />
      </Link>
    </li>
  )
}

// unassigned project: id + name only, nothing else is ever loaded for it
// still links to the project page, which renders the "access restricted" screen
function LockedProjectCard({ id, name }) {
  return (
    <Link
      href={`/dashboard/projects/${id}`}
      className="group/locked flex items-center gap-3 rounded-2xl border border-fp-border bg-fp-surface px-4 py-4 transition-colors hover:bg-fp-raised focus-visible:bg-fp-raised focus-visible:outline-none focus-visible:ring-1 focus-visible:ring-inset focus-visible:ring-fp-accent"
    >
      <div className="flex h-10 w-10 shrink-0 items-center justify-center rounded-xl border border-fp-border bg-fp-base/70">
        <Lock className="h-4 w-4 text-fp-text-tertiary" aria-hidden="true" />
      </div>
      <div className="min-w-0 flex-1">
        <p className="truncate text-sm font-medium text-fp-text-primary">{name}</p>
        <p className="mt-0.5 text-xs text-fp-text-secondary">
          You&apos;re not assigned to this project.
        </p>
      </div>
      <ChevronRight
        className="h-4 w-4 shrink-0 text-fp-text-tertiary transition-colors group-hover/locked:text-fp-text-secondary"
        aria-hidden="true"
      />
    </Link>
  )
}

export default async function DashboardPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/signin')

  const userId = session.user.id
  const membership = await requirePaidDashboardWorkspace(userId)
  const { openable, locked } = await getDashboardProjects({
    workspaceId: membership.workspaceId,
    workspaceRole: membership.role,
    userId,
  })

  // one list, newest first, locked and open mixed
  const rows = [
    ...openable.map((project) => ({ project, isLocked: false })),
    ...locked.map((project) => ({ project, isLocked: true })),
  ].sort((a, b) => b.project.createdAt - a.project.createdAt)

  // stats only cover projects the user can open
  const activeProjects = openable.filter((project) => project.status === 'ACTIVE').length

  // Open client requests that block work, only for projects where this user's role
  // may see client requests (can() decides). A failure here must never break the
  // dashboard, so it falls back to "nothing waiting".
  let requestSummaries = new Map()
  try {
    const visibleIds = openable
      .filter((project) => can(project.viewerRole, 'viewClientRequests'))
      .map((project) => project.id)
    requestSummaries = await getOpenRequestSummaries(visibleIds)
  } catch (err) {
    console.error('[dashboard] Could not load open client requests:', err)
  }

  const projectsNeedingAttention = openable.filter(
    (project) =>
      project.milestones?.some((milestone) => milestone.status === 'IN_REVIEW') ||
      requestSummaries.has(project.id)
  )

  const attentionCount = projectsNeedingAttention.length
  const firstName = session.user.name?.split(' ')[0] ?? 'there'
  const hour = new Date().getHours()
  const greeting = hour < 12 ? 'Good morning' : hour < 17 ? 'Good afternoon' : 'Good evening'

  let subtitle
  if (rows.length === 0) {
    subtitle = "Let's get your first project set up."
  } else if (openable.length === 0) {
    subtitle = "You're not assigned to any projects yet."
  } else if (attentionCount > 0) {
    subtitle = `${attentionCount} project${attentionCount > 1 ? 's' : ''} waiting on your client.`
  } else if (activeProjects > 0) {
    subtitle = `${activeProjects} active project${activeProjects > 1 ? 's' : ''} in progress`
  } else {
    subtitle = 'All projects completed. Well done.'
  }

  return (
    <div className="space-y-6">
      <section className="relative overflow-hidden rounded-lg">
        <div className="relative p-4">
          <div className="flex flex-col gap-6 lg:flex-row lg:items-start lg:justify-between">
            <div className="max-w-2xl space-y-3">
              <div className="inline-flex items-center gap-2 rounded-full  px-1 py-1 text-[10px] font-semibold uppercase tracking-[0.28em] text-fp-text-secondary">
                Dashboard overview
              </div>

              <div className="space-y-3">
                <h1 className="font-sans text-3xl font-medium leading-tight text-fp-text-primary sm:text-4xl lg:text-5xl">
                  {greeting}, <span className="text-fp-accent">{firstName}</span>
                </h1>
                <p className="max-w-xl text-sm leading-relaxed text-fp-text-secondary sm:text-base">
                  {subtitle}
                </p>
              </div>
            </div>
          </div>
        </div>
      </section>

      {attentionCount > 0 && (
        <details className="group/panel @container overflow-hidden rounded-xl border border-fp-text-tertiary/15 bg-fp-surface">
          <summary className="flex min-h-12 cursor-pointer list-none items-center justify-between gap-3 rounded-xl px-4 py-3 transition-colors duration-200 ease-out group-open/panel:rounded-b-none hover:bg-fp-raised active:bg-fp-base focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-fp-accent motion-reduce:transition-none @lg:px-6 [&::-webkit-details-marker]:hidden">
            <span className="flex min-w-0 items-center gap-2 text-sm font-semibold text-fp-text-primary">
              <span className="size-2 shrink-0 rounded-full bg-fp-warning" aria-hidden="true" />
              Waiting on clients
            </span>

            <span className="flex shrink-0 items-center gap-3 text-fp-text-secondary">
              <span className="text-xs font-medium tabular-nums">
                {plural(attentionCount, 'project')}
              </span>
              <ChevronDown
                className="size-4 group-open/panel:rotate-180 motion-safe:transition-transform motion-safe:duration-200 motion-safe:ease-out"
                strokeWidth={1.5}
                aria-hidden="true"
              />
            </span>
          </summary>

          <ul role="list" className="divide-y divide-fp-text-tertiary/25 border-t border-fp-text-tertiary/25">
            {projectsNeedingAttention.map((project) => (
              <AttentionRow
                key={project.id}
                project={project}
                requests={requestSummaries.get(project.id)}
              />
            ))}
          </ul>
        </details>
      )}

      <section className="space-y-4">
        <div className="flex gap-2 flex-row items-end justify-between">
          <div className="pl-4">
            <h2 className="text-xs font-semibold uppercase tracking-[0.28em] text-fp-text-secondary">
              Your Projects
            </h2>
          </div>

          <div className="shrink-0">
            <NewProjectModal userId={userId} />
          </div>
        </div>

        {rows.length === 0 ? (
          <div className="rounded-3xl border border-dashed border-fp-border bg-fp-surface/70 px-6 py-16 text-center sm:px-10">
            <div className="mx-auto mb-4 flex h-12 w-12 items-center justify-center rounded-2xl border border-fp-border bg-fp-base/70">
              <Briefcase className="h-5 w-5 text-fp-text-tertiary" />
            </div>
            <p className="text-sm font-medium text-fp-text-primary">
              Start your first project
            </p>
            <p className="mx-auto mt-2 max-w-md text-xs leading-relaxed text-fp-text-tertiary">
              Add a project and invite your client. They&apos;ll get a private portal with their own link.
            </p>
          </div>
        ) : (
          <div className="grid grid-cols-1 gap-4 xl:grid-cols-2">
            {rows.map(({ project, isLocked }) =>
              isLocked ? (
                <LockedProjectCard key={project.id} id={project.id} name={project.name} />
              ) : (
                <ProjectCard
                  key={project.id}
                  project={project}
                  canDelete={can(project.viewerRole, 'deleteProject')}
                />
              )
            )}
          </div>
        )}
      </section>
    </div>
  )
}

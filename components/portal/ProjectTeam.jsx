// components/portal/ProjectTeam.jsx
// Everyone staffed on the project, as a compact avatar stack. `members` arrive
// already portal-safe (see listProjectMembersForPortal in lib/project.js).
// Server Component; hover/tap behaviour lives in ProjectTeamMember.

import { X } from 'lucide-react'
import { Button } from '@/components/ui/button'
import { Dialog, DialogClose, DialogContent, DialogTitle, DialogTrigger } from '@/components/ui/dialog'
import { getProjectRoleLabel } from '@/lib/projectRoleLabels'
import { cn } from '@/lib/utils'
import Avatar from './Avatar'
import ProjectTeamMember from './ProjectTeamMember'
import { portalButton, portalFocus } from './overview-styles'

// Avatars shown before the rest collapse into a "+N" chip.
const MAX_VISIBLE = 6

export default function ProjectTeam({ members, bare = false }) {
  // Projects without staffing rows yet (older projects) hide the card entirely.
  if (!members || members.length === 0) return null

  const visibleMembers = members.slice(0, MAX_VISIBLE)
  const overflowCount = members.length - visibleMembers.length

  const avatars = (
    <ul className="flex flex-wrap items-center gap-y-2 -space-x-2">
      {visibleMembers.map((member) => (
        <li key={member.userId}>
          <ProjectTeamMember member={member} />
        </li>
      ))}

      {overflowCount > 0 && (
        <li className="shrink-0">
          <Dialog>
            <DialogTrigger
              aria-label={`View all ${members.length} team members`}
              className={cn('relative flex size-10 cursor-pointer items-center justify-center rounded-full border border-fp-portal-border bg-fp-portal-raised text-xs font-semibold text-fp-portal-text-secondary tabular-nums ring-2 ring-fp-portal-surface transition-colors duration-150 hover:text-fp-portal-accent-strong focus-visible:z-10', portalFocus)}
            >
              +{overflowCount}
            </DialogTrigger>
            <DialogContent
              showCloseButton={false}
              aria-describedby={undefined}
              className="max-h-[calc(100dvh-2rem)] grid-rows-[auto_minmax(0,1fr)] gap-0 overflow-hidden rounded-lg border-fp-portal-border bg-fp-portal-surface text-fp-portal-text-primary shadow-none data-[state=closed]:animate-none data-[state=open]:animate-none"
              overlayClassName="bg-fp-portal-text-primary/40 backdrop-blur-none data-[state=closed]:animate-none data-[state=open]:animate-none"
            >
              <div className="flex items-center justify-between gap-3 border-b border-fp-portal-border px-5 py-2">
                <DialogTitle className="text-sm font-medium text-fp-portal-text-primary">Team behind your project</DialogTitle>
                <DialogClose asChild>
                  <Button type="button" variant="ghost" size="icon-lg" aria-label="Close" className={cn(portalButton, '-mr-2 text-fp-portal-text-muted')}>
                    <X strokeWidth={1.5} />
                  </Button>
                </DialogClose>
              </div>
              <div role="region" aria-label="Team members" tabIndex={0} className={cn('min-h-0 overflow-y-auto overscroll-contain focus-visible:-outline-offset-2', portalFocus)}>
                <ul className="divide-y divide-fp-portal-border">
                  {members.map((member) => (
                    <li key={member.userId} className="flex min-h-13 items-center gap-3 px-5 py-2.5">
                      <Avatar name={member.name} src={member.avatarUrl} size={32} />
                      <div className="min-w-0 wrap-anywhere">
                        <p className="text-sm font-medium">{member.name}</p>
                        <p className="text-xs text-fp-portal-text-muted">{getProjectRoleLabel(member.role)}</p>
                      </div>
                    </li>
                  ))}
                </ul>
              </div>
            </DialogContent>
          </Dialog>
        </li>
      )}
    </ul>
  )

  if (bare) {
    return (
      <>
        {avatars}
        <span className="sr-only">Select a photo to see who they are.</span>
      </>
    )
  }

  return (
    <section className="border-t border-fp-portal-border px-4 py-3 sm:px-5" aria-labelledby="team-title">
      <h2 id="team-title" className="mb-2 text-sm font-medium">Team behind your project</h2>
      {avatars}
    </section>
  )
}

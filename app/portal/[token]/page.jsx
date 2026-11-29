// app/portal/[token]/page.jsx
// Client-facing project portal, opened with a per-client magic-link token (no
// login). This Server Component loads the data; layout and presentation live in
// components/portal/PortalView.jsx. Interactive pieces (approvals, requests,
// sign-off, file preview) are Client Components further down.

import { notFound } from 'next/navigation'
import prisma from '@/lib/prisma'
import { getProjectProgress } from '@/lib/projectProgress'
import { listProjectMembersForPortal } from '@/lib/project'
import { listPortalRequests, markRequestsViewed } from '@/lib/client-requests'
import { HOLD_REASON_MAX } from '@/lib/project-hold'
import { getPortalHoldRequestStatus } from '@/lib/project-hold-requests'
import PortalView from '@/components/portal/PortalView'

export default async function PortalPage({ params }) {
  const { token } = await params

  const client = await prisma.client.findUnique({
    where: { magicToken: token },
    select: {
      name: true,
      project: {
        select: {
          id: true,
          workspaceId: true,
          name: true,
          status: true,
          clientRating: true,
          testimonial: true,
          // Only name and email are shown to the client.
          user: {
            select: {
              name: true,
              email: true,
            },
          },
          updates: { orderBy: { createdAt: 'desc' }, take: 10 },
          files: { orderBy: { createdAt: 'desc' } },
          milestones: {
            orderBy: { order: 'asc' },
            omit: { createdByUserId: true },
          },
          invoices: {
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              number: true,
              amount: true,
              currency: true,
              status: true,
              dueDate: true,
              note: true,
              paidAt: true,
              stripePaymentLinkUrl: true,
              milestone: { select: { title: true } },
            },
          },
        },
      },
    },
  })

  if (!client) notFound()
  const { project } = client
  const onHold = project.status === 'ON_HOLD'

  // Fire-and-forget: record when the client opened the portal. The catch keeps
  // a failure from becoming an unhandled rejection.
  if (!onHold) prisma.client
    .update({
      where: { magicToken: token },
      data: { lastViewedAt: new Date() },
    })
    .catch(() => {})

  // Everyone staffed on this project, shaped for client eyes (no email, no
  // workspace role). Scoped to the project resolved from the valid token, so
  // it can never surface another project's people.
  const [teamMembers, holdRequestStatus] = await Promise.all([
    listProjectMembersForPortal(project.id),
    getPortalHoldRequestStatus({ token, projectId: project.id, workspaceId: project.workspaceId }).catch((error) => {
      console.error('[portal] Could not load the project hold request:', error.code ?? error.name)
      return undefined
    }),
  ])

  // Staff work notes and attachments are separate from the shared delivery.
  const { milestones } = project

  const progress = getProjectProgress(milestones)

  // Client requests (lib/client-requests.js decides what the client may see).
  // A failure here, for example a migration not applied yet, must never take
  // the whole portal down: the page just renders without the requests card.
  // markRequestsViewed is awaited, not fire-and-forget, so serverless hosts
  // can't cut it off; its own failure is only logged.
  let requestData = {
    requests: [],
    blocked: { blockedDays: 0, openBlockingCount: 0, oldestOpenSince: null },
  }
  try {
    const [data] = await Promise.all([
      listPortalRequests(token),
      onHold ? null : markRequestsViewed(token).catch((err) => console.error('[portal] markRequestsViewed failed:', err)),
    ])
    requestData = data
  } catch (err) {
    console.error('[portal] Could not load client requests:', err)
  }

  // Update-level items waiting on approval (legacy Update model).
  // Milestone approvals live inside the timeline's DeliveryCard.
  const actionItems = project.updates.filter((u) => u.status === 'IN_REVIEW')

  return (
    <PortalView
      token={token}
      client={client}
      project={project}
      milestones={milestones}
      progress={progress}
      teamMembers={teamMembers}
      requestData={requestData}
      actionItems={actionItems}
      holdRequestStatus={holdRequestStatus}
      holdReasonMax={HOLD_REASON_MAX}
    />
  )
}

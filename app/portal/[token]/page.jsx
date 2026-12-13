// app/portal/[token]/page.jsx
// Client-facing project portal, opened with a per-client magic-link token (no
// login). This Server Component loads the data; layout and presentation live in
// components/portal/PortalView.jsx. Interactive pieces (approvals, requests,
// sign-off, file preview) are Client Components further down.

import { notFound } from 'next/navigation'
import prisma from '@/lib/prisma'
import { listProjectMembersForPortal } from '@/lib/project'
import { timelineOwner, timelinePerson } from '@/lib/portal-milestones'
import { listPortalRequests, markRequestsViewed } from '@/lib/client-requests'
import { HOLD_REASON_MAX } from '@/lib/project-hold'
import { getPortalHoldRequestStatus } from '@/lib/project-hold-requests'
import PortalView from '@/components/portal/PortalView'
import { hasDefaultInvoiceConnection, invoiceCheckoutMode } from '@/lib/invoice-payments'
import { bankCheckoutIsOpen, getInvoiceBankCurrency, invoiceBankTransferBlocker, invoiceCheckoutAvailability } from '@/lib/invoice-bank-transfer'
import { invoiceBankDetailsChangedRecently } from '@/lib/payment-settings-safety'

export const metadata = { referrer: 'no-referrer' }

// User stores its public profile photo as avatarUrl.
const personSelect = { id: true, name: true, avatarUrl: true }

export default async function PortalPage({ params, searchParams }) {
  const { token } = await params
  const { invoice: requestedInvoiceId, payment: paymentResult } = await searchParams

  const client = await prisma.client.findUnique({
    where: { magicToken: token },
    select: {
      name: true,
      project: {
        select: {
          id: true,
          workspaceId: true,
          workspace: {
            select: {
              name: true,
              invoicePaymentDetailsChangedAt: true,
              members: {
                where: { role: 'OWNER' },
                orderBy: [{ joinedAt: 'asc' }, { id: 'asc' }],
                take: 1,
                select: { user: { select: personSelect } },
              },
            },
          },
          name: true,
          status: true,
          startDate: true,
          targetDeliveryDate: true,
          clientRating: true,
          testimonial: true,
          user: { select: personSelect },
          updates: { orderBy: { createdAt: 'desc' }, take: 10 },
          files: { orderBy: { createdAt: 'desc' } },
          milestones: {
            orderBy: [{ order: 'asc' }, { id: 'asc' }],
            omit: { createdByUserId: true },
            include: {
              milestoneUpdates: {
                where: { visibility: 'CLIENT' },
                orderBy: [{ createdAt: 'asc' }, { id: 'asc' }],
                select: {
                  id: true, note: true, createdAt: true, fileUrl: true, fileName: true, fileType: true, fileSize: true,
                  author: { select: personSelect },
                },
              },
            },
          },
          invoices: {
            orderBy: { createdAt: 'desc' },
            select: {
              id: true,
              number: true,
              bankTransferReference: true,
              amount: true,
              currency: true,
              status: true,
              paymentMode: true,
              dueDate: true,
              note: true,
              paidAt: true,
              stripePaymentLinkUrl: true,
              stripePaymentLinkId: true,
              paymentAttempt: { select: { providerOrderId: true, provisioningUntil: true, connection: { select: { mode: true, status: true, workspaceId: true } } } },
              milestone: { select: { title: true } },
            },
          },
        },
      },
    },
  })

  if (!client) notFound()
  const { workspace, user, milestones: savedMilestones, ...project } = client.project
  const owner = timelineOwner(user, workspace.members[0]?.user, workspace.name)
  const bankChange = workspace.invoicePaymentDetailsChangedAt
  const recentBankChange = invoiceBankDetailsChangedRecently(bankChange)
  const onHold = project.status === 'ON_HOLD'
  const mode = invoiceCheckoutMode()
  const unpaidInvoiceIds = project.invoices.filter((invoice) => invoice.status === 'UNPAID').map((invoice) => invoice.id)
  const [hasOnlineConnection, bankCurrency, rejectedReports] = await Promise.all([
    !onHold && project.invoices.some((invoice) =>
      invoice.status === 'UNPAID' && invoice.paymentMode === mode && !invoice.stripePaymentLinkUrl && !invoice.stripePaymentLinkId)
      && hasDefaultInvoiceConnection(project.workspaceId),
    !onHold && project.invoices.some((invoice) => invoice.status === 'UNPAID' && invoice.paymentMode === 'LIVE'
      && !invoice.stripePaymentLinkUrl && !invoice.stripePaymentLinkId)
      && getInvoiceBankCurrency(prisma, project.workspaceId),
    unpaidInvoiceIds.length ? prisma.invoicePaymentReport.findMany({
      where: {
        workspaceId: project.workspaceId, invoiceId: { in: unpaidInvoiceIds }, status: 'REJECTED',
        invoice: { projectId: project.id, project: { workspaceId: project.workspaceId, client: { magicToken: token } } },
      },
      orderBy: [{ createdAt: 'desc' }, { id: 'desc' }],
      distinct: ['invoiceId'],
      select: { invoiceId: true, rejectionNote: true },
    }) : [],
  ])
  const rejectionNotes = new Map(rejectedReports.map((report) => [report.invoiceId, report.rejectionNote]))
  const invoices = project.invoices.map(({ paymentAttempt, stripePaymentLinkId, ...invoice }) => {
    const { canPayOnline, checkoutNeedsReview } = invoiceCheckoutAvailability(
      { ...invoice, paymentAttempt, stripePaymentLinkId }, { onHold, mode, workspaceId: project.workspaceId, hasOnlineConnection },
    )
    const bankTransferBlocker = invoiceBankTransferBlocker({ ...invoice, stripePaymentLinkId }, {
      onHold, currency: bankCurrency, canPayOnline, token,
      hasOpenCheckout: bankCheckoutIsOpen(paymentAttempt),
    })
    const canPayByBank = bankTransferBlocker === null
    const hasBankNotice = recentBankChange && invoice.paymentMode === 'LIVE' && ['UNPAID', 'PAYMENT_REPORTED'].includes(invoice.status)
      && !stripePaymentLinkId && !invoice.stripePaymentLinkUrl
    return {
      ...invoice, canPayOnline, canPayByBank, bankTransferBlocker, checkoutNeedsReview, hasBankNotice,
      bankRevision: canPayByBank ? bankChange?.getTime() ?? null : null,
      paymentRejectionNote: rejectionNotes.get(invoice.id) ?? null,
    }
  })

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

  // Shape profiles explicitly before sending milestones to the client timeline.
  const milestones = savedMilestones.map((milestone) => ({
    ...milestone,
    milestoneUpdates: milestone.milestoneUpdates.map((update) => ({
      ...update, author: timelinePerson(update.author),
    })),
  }))

  // Client requests (lib/client-requests.js decides what the client may see).
  // A failure here, for example a migration not applied yet, must never take
  // the whole portal down: the page just renders without the requests card.
  // markRequestsViewed is awaited, not fire-and-forget, so serverless hosts
  // can't cut it off; its own failure is only logged.
  let requestData = {
    requests: [],
    blocked: { blockedDays: 0, openBlockingCount: 0, oldestOpenSince: null },
    unavailable: true,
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
      client={{ name: client.name }}
      project={{ ...project, invoices }}
      milestones={milestones}
      timelineOwner={owner}
      teamMembers={teamMembers}
      requestData={requestData}
      actionItems={actionItems}
      holdRequestStatus={holdRequestStatus}
      holdReasonMax={HOLD_REASON_MAX}
      requestedInvoiceId={requestedInvoiceId}
      paymentResult={paymentResult}
    />
  )
}

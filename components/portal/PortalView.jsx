import { CirclePause, ClipboardList, ListChecks } from 'lucide-react'
import { Alert, AlertDescription, AlertTitle } from '@/components/ui/alert'
import { getProjectStatus } from '@/lib/project-status'
import PortalShell from './PortalShell'
import ProjectOverview from './ProjectOverview'
import ActionPanel from './ActionPanel'
import ClientRequests from './ClientRequests'
import ProjectMilestones from './ProjectMilestones'
import ProjectTeam from './ProjectTeam'
import InvoicePanel from './InvoicePanel'
import FileDeliverables from './FileDeliverables'
import ProjectSignOff from './ProjectSignOff'
import ProjectHoldRequest from './ProjectHoldRequest'
import { Card, CardBody, EmptyState } from './ui'

function ScreenEmpty({ icon, title, description }) {
  return (
    <Card>
      <CardBody>
        <EmptyState icon={icon} title={title} description={description} />
      </CardBody>
    </Card>
  )
}

export default function PortalView({
  token,
  client,
  project,
  milestones,
  timelineOwner,
  teamMembers,
  requestData,
  actionItems,
  holdRequestStatus,
  holdReasonMax,
  requestedInvoiceId,
  paymentResult,
}) {
  const onHold = project.status === 'ON_HOLD'
  const freelancerName = timelineOwner.name
  const requests = requestData.requests
  const invoices = project.invoices.filter((invoice) => invoice.status !== 'CANCELLED')
  const now = new Date()
  const status = getProjectStatus({
    phases: milestones,
    startDate: project.startDate,
    targetDeliveryDate: project.targetDeliveryDate,
    now,
  })
  const inReview = milestones.filter((milestone) => milestone.status === 'IN_REVIEW').length
  const openRequests = requests.filter((request) => request.status === 'OPEN').length
  const unpaid = invoices.filter((invoice) => invoice.status === 'UNPAID' || invoice.status === 'PAYMENT_REPORTED').length
  const navItems = [
    { id: 'overview', label: 'Overview', badge: onHold ? 0 : actionItems.length, title: 'Overview', description: 'Prepared for ' + client.name },
    { id: 'timeline', label: 'Timeline', badge: onHold ? 0 : inReview, title: 'Project timeline', description: 'Milestones, deliveries and approvals.' },
    { id: 'requests', label: 'Requests', badge: onHold ? 0 : openRequests, title: 'Requests', description: 'Requests from your project team.' },
    { id: 'files', label: 'Files', badge: 0, title: 'Files', description: 'Deliverables shared with you.' },
    { id: 'invoices', label: 'Invoices', badge: onHold ? 0 : unpaid, title: 'Invoices', description: 'Your invoices and payment status.' },
  ]

  const views = {
    overview: (
      <ProjectOverview
        status={status}
        startDate={project.startDate}
        targetDate={project.targetDeliveryDate}
        requests={requests}
        requestsUnavailable={Boolean(requestData.unavailable)}
        invoices={invoices}
        actionItems={actionItems}
        updates={project.updates}
        owner={timelineOwner}
        onHold={onHold}
        now={now}
        legacyReview={!onHold && <ActionPanel items={actionItems} token={token} />}
        team={<ProjectTeam members={teamMembers} />}
        signOff={
          <ProjectSignOff
            token={token}
            unlocked={status.signOffUnlocked}
            allMilestonesComplete={status.scheduleStatus === 'Complete'}
            onHold={onHold}
            existingRating={project.clientRating}
            existingTestimonial={project.testimonial}
          />
        }
      />
    ),
    timeline: milestones.length > 0 ? (
      <ProjectMilestones milestones={milestones} owner={timelineOwner} token={token} onHold={onHold} />
    ) : (
      <ScreenEmpty icon={ListChecks} title="No milestones yet" description="The project plan is being set up." />
    ),
    requests: requestData.unavailable ? (
      <Alert><AlertTitle>Couldn&apos;t load client requests</AlertTitle><AlertDescription>Try refreshing the portal.</AlertDescription></Alert>
    ) : requests.length > 0 ? (
      <ClientRequests
        requests={requests}
        blocked={requestData.blocked}
        token={token}
        onHold={onHold}
        uploadLimitBytes={requestData.uploadLimitBytes}
        fileAccept={requestData.fileAccept}
      />
    ) : (
      <ScreenEmpty icon={ClipboardList} title="Nothing needed from you" description="Requests from your developer will show up here." />
    ),
    files: <FileDeliverables files={project.files} />,
    invoices: (
      <InvoicePanel
        invoices={onHold ? project.invoices.map((invoice) => ({ ...invoice, stripePaymentLinkUrl: null })) : project.invoices}
        onHold={onHold}
        token={token}
        requestedInvoiceId={requestedInvoiceId}
        paymentResult={paymentResult}
      />
    ),
  }

  return (
    <PortalShell
      holdBanner={onHold && (
        <Alert role="status" className="mb-6">
          <CirclePause strokeWidth={1.5} />
          <AlertTitle className="tracking-normal">Project on hold</AlertTitle>
          <AlertDescription>Work is paused. Files, updates and invoices are still available.</AlertDescription>
        </Alert>
      )}
      overviewAction={holdRequestStatus !== undefined && <ProjectHoldRequest token={token} status={holdRequestStatus} onHold={onHold} reasonMax={holdReasonMax} />}
      navItems={navItems}
      views={views}
      identity={{ freelancerName, clientName: client.name }}
      project={{ name: project.name }}
    />
  )
}

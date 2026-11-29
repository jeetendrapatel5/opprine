import { withActiveSubscription } from '@/lib/billing/protect'
import { handleProjectHold } from '@/lib/project-hold-api'

export const POST = withActiveSubscription(handleProjectHold, { project: true })

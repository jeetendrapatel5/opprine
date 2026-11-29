import { withActiveSubscription } from '@/lib/billing/protect'
import { handleProjectResume } from '@/lib/project-hold-api'

export const POST = withActiveSubscription(handleProjectResume, { project: true })

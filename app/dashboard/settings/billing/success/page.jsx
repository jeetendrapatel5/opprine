import { getServerSession } from 'next-auth'
import { redirect } from 'next/navigation'
import { authOptions } from '@/lib/auth'
import { getWorkspaceDestination } from '@/lib/billing/workspace-access'
import { DASHBOARD_PATH } from '@/lib/billing/paths'
import PaymentStatus from '@/components/billing/PaymentStatus'

export default async function BillingSuccessPage() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) redirect('/signin')
  if (await getWorkspaceDestination(session.user.id) === DASHBOARD_PATH) redirect(DASHBOARD_PATH)

  return <PaymentStatus />
}

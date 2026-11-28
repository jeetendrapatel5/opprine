import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getWorkspaceForUser } from '@/lib/workspace'
import { getWorkspaceBilling } from '@/lib/billing/workspace-access'

export async function GET() {
  const session = await getServerSession(authOptions)
  if (!session?.user?.id) return Response.json({ error: 'Unauthorized' }, { status: 401 })

  const membership = await getWorkspaceForUser(session.user.id)
  const billing = membership ? await getWorkspaceBilling(membership.workspaceId) : { active: false, status: null }
  return Response.json(billing, { headers: { 'Cache-Control': 'no-store' } })
}

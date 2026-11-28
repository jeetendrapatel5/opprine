import { getServerSession } from 'next-auth'
import { authOptions } from '@/lib/auth'
import { getSignInDestination } from '@/lib/billing/workspace-access'

export async function GET(request) {
  const session = await getServerSession(authOptions)
  const url = new URL(request.url)
  if (!session?.user?.id) return Response.redirect(new URL('/signin', url))

  const destination = await getSignInDestination(session.user.id, url.searchParams.get('callbackUrl'))
  return Response.redirect(new URL(destination, url))
}

import { getToken } from 'next-auth/jwt'
import { NextResponse } from 'next/server'
import { getWorkspaceDestination } from '@/lib/billing/workspace-access'
import { clientRequestContinuation, isBillingSettingsPath, PRICING_PATH } from '@/lib/billing/paths'

export async function proxy(req) {
  const token = await getToken({ req })
  const userId = token?.invalidated ? null : token?.id
  const path = req.nextUrl.pathname

  if (!userId) {
    if (path !== '/') {
      const signIn = new URL('/signin', req.url)
      const callback = clientRequestContinuation(path + req.nextUrl.search)
      if (callback) signIn.searchParams.set('callbackUrl', callback)
      return NextResponse.redirect(signIn)
    }
    return
  }

  if (isBillingSettingsPath(path)) return

  const destination = await getWorkspaceDestination(userId)
  if (path === '/' || destination === PRICING_PATH) {
    return NextResponse.redirect(new URL(destination, req.url))
  }
}

export const config = {
  matcher: ['/', '/dashboard/:path*'],
}

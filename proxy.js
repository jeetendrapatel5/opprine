import { getToken } from 'next-auth/jwt'
import { NextResponse } from 'next/server'
import { getWorkspaceDestination } from '@/lib/billing/workspace-access'
import { isBillingSettingsPath, PRICING_PATH } from '@/lib/billing/paths'

export async function proxy(req) {
  const token = await getToken({ req })
  const userId = token?.invalidated ? null : token?.id
  const path = req.nextUrl.pathname

  if (!userId) {
    if (path !== '/') return NextResponse.redirect(new URL('/signin', req.url))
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

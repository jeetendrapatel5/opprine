// app/api/notifications/route.js
//
// GET /api/notifications?cursor=xxx&limit=20
//
// Returns the CURRENT user's notifications, scoped to their CURRENTLY
// ACTIVE workspace — never all workspaces they belong to at once. That
// scoping is what makes cross-workspace leaking structurally impossible
// here, not just "checked" — the query in service.js physically cannot
// return a row from a different workspace, because workspaceId is part
// of its WHERE clause, not a filter applied afterward.

import { withActiveSubscription } from '@/lib/billing/protect'
import { NextResponse } from 'next/server'
import { getNotificationsForUser, getUnreadNotificationCount } from '@/lib/notifications/service.js'

export const GET = withActiveSubscription(async (request, _context, { session, membership }) => {
  const { searchParams } = new URL(request.url)
  const cursor = searchParams.get('cursor') || undefined
  const requestedLimit = Number(searchParams.get('limit'))
  const limit = Number.isFinite(requestedLimit) && requestedLimit > 0 ? requestedLimit : 20

  // The count and the page are independent reads — neither needs the
  // other's result — so they run in parallel instead of one after
  // another. Both hit the same composite index on Notification.
  const [unreadCount, page] = await Promise.all([
    getUnreadNotificationCount(session.user.id, membership.workspaceId),
    getNotificationsForUser(session.user.id, membership.workspaceId, { cursor, limit }),
  ])

  return NextResponse.json({
    notifications: page.notifications,
    unreadCount,
    nextCursor: page.nextCursor,
  })
})
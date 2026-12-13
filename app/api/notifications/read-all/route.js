// app/api/notifications/read-all/route.js
//
// POST /api/notifications/read-all
//
// Marks every UNREAD notification for this user, IN THEIR CURRENTLY
// ACTIVE WORKSPACE, as read. Scoped to the active workspace only — this
// must never mark read a notification that belongs to a DIFFERENT
// workspace the same user also happens to be a member of. Same boundary
// the GET route enforces, kept consistent on purpose.

import { withActiveSubscription } from '@/lib/billing/protect'
import { NextResponse } from 'next/server'
import { markAllNotificationsAsRead } from '@/lib/notifications/service.js'

export const POST = withActiveSubscription(async (_request, _context, { session, membership }) => {
  const result = await markAllNotificationsAsRead(session.user.id, membership.workspaceId)
  return NextResponse.json(result)
})
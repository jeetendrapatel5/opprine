// app/api/workspace/members/[userId]/route.js
//
// DELETE — remove a member from the caller's active workspace.
//
// The base role check here (OWNER/ADMIN) is just a fast-fail — the
// REAL, fine-grained permission check (can THIS role remove THAT
// specific target's role) happens inside removeMember, because it
// needs the target's role too, which isn't known until after a DB
// lookup this route doesn't need to duplicate.

import { withActiveSubscription } from '@/lib/billing/protect'
import { NextResponse } from 'next/server'
import { requireRole, removeMember } from '@/lib/workspace'
import { handleApiError } from '@/lib/http-errors'

export const DELETE = withActiveSubscription(async (request, { params }, { session, membership: activeWorkspace }) => {
  try {
    const { userId } = await params

    const membership = activeWorkspace
    requireRole(membership.role, ['OWNER', 'ADMIN'])

    await removeMember(userId, membership.workspaceId, session.user.id)

    return NextResponse.json({ success: true })
  } catch (error) {
    return handleApiError(error)
  }
})
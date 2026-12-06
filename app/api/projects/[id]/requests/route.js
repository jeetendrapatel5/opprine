// app/api/projects/[id]/requests/route.js
//
//   GET   /api/projects/:id/requests   list requests + the blocked-time ledger
//   POST  /api/projects/:id/requests   create one or more requests (and email the client)
//
// This file is deliberately thin. The real work - permission checks, input
// validation, database queries, email - lives in lib/client-requests.js.
// A route only does three things: check there is a logged-in user, hand the
// request to the lib function, and turn the result (or error) into a response.
//
// POST body:
//   {
//     "milestoneId": "optional milestone id",
//     "notifyClient": true,                     // optional, default true
//     "requests": [
//       { "title": "Brand logo", "type": "TEXT", "instructions": "...",
//         "blocksWork": true, "dueDate": "2026-12-01" }
//     ]
//   }

import { withActiveSubscription } from '@/lib/billing/protect'
import { NextResponse } from 'next/server'
import { handleApiError } from '@/lib/http-errors'
import { readJsonBody } from '@/lib/client-request-validation'
import { countUnseenProjectRequests, createClientRequests, listProjectRequests } from '@/lib/client-requests'

export const GET = withActiveSubscription(async (request, { params }, { session, membership }) => {
  try {
    const { id: projectId } = await params
    const scope = { userId: session.user.id, workspaceId: membership.workspaceId, projectId }
    const data = request.nextUrl.searchParams.get('view') === 'unseen'
      ? { unseenCount: await countUnseenProjectRequests(scope) }
      : await listProjectRequests({ ...scope, requestId: request.nextUrl.searchParams.get('request') })
    return NextResponse.json(data, { headers: { 'Cache-Control': 'private, no-store' } })
  } catch (error) {
    return handleApiError(error)
  }
}, { project: true })

export const POST = withActiveSubscription(async (request, { params }, { session }) => {
  try {
    const { id: projectId } = await params
    const input = await readJsonBody(request)
    const data = await createClientRequests({ userId: session.user.id, projectId, input })
    return NextResponse.json(data, { status: 201 })
  } catch (error) {
    return handleApiError(error)
  }
}, { project: true })

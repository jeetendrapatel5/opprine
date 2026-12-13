// app/api/milestones/[id]/updates/route.js
// Responsibility: Accept a POST request from the freelancer to add
// a progress note (and optional file) to a specific milestone.
// Why FormData and not JSON?
// Because JSON cannot carry binary file data. FormData is the standard
// multipart format that handles both text fields and file blobs together.

import { withActiveSubscription } from '@/lib/billing/protect'
import { NextResponse } from 'next/server'
import prisma from '@/lib/prisma'
import cloudinary from '@/lib/cloudinary'
import { requireProjectMembership } from '@/lib/project'
import { can } from '@/lib/project-permissions'
import { ForbiddenError } from '@/lib/errors'
import { handleApiError } from '@/lib/http-errors'
import { recordActivity } from '@/lib/project-activity'

export const POST = withActiveSubscription(async (request, { params }, { session, membership: activeWorkspace }) => {
  try {
    // ── 1. Auth check ──────────────────────────────────────────────────────
    const { id: milestoneId } = await params

    const milestone = await prisma.milestone.findUnique({
      where: { id: milestoneId, project: { workspaceId: activeWorkspace.workspaceId } },
      select: { projectId: true, title: true },
    })

    if (!milestone) {
      return NextResponse.json({ error: 'Milestone not found' }, { status: 404 })
    }

    const { role } = await requireProjectMembership(
      session.user.id, milestone.projectId, prisma, activeWorkspace.workspaceId,
    )

    // ── 3. Parse FormData ──────────────────────────────────────────────────
    const formData = await request.formData()
    const note = formData.get('note')         // required text
    const file = formData.get('file')         // optional File object (can be null)
    const shareWithClient = formData.get('shareWithClient') === 'true'

    if (typeof note !== 'string' || !note.trim()) {
      return NextResponse.json({ error: 'Note is required' }, { status: 400 })
    }

    if (shareWithClient && !can(role, 'postToClientThread')) {
      throw new ForbiddenError('You can only post internal milestone updates.')
    }

    // ── 4. Upload to Cloudinary if file was attached ───────────────────────
    // file.size === 0 means the input was submitted empty — treat as no file
    let fileUrl  = null
    let fileName = null
    let fileType = null
    let fileSize = null

    if (file && file.size > 0) {
      // Convert Web API File → base64 data URI (what Cloudinary SDK expects)
      const arrayBuffer = await file.arrayBuffer()
      const base64      = Buffer.from(arrayBuffer).toString('base64')
      const dataUri     = `data:${file.type};base64,${base64}`

      const result = await cloudinary.uploader.upload(dataUri, {
        folder:        `freeport/milestones/${milestoneId}`,
        resource_type: 'auto',   // auto-detects image, pdf, video etc.
        public_id:     `${Date.now()}-${file.name.replace(/\s+/g, '-')}`,
      })

      fileUrl  = result.secure_url
      fileName = file.name
      fileType = file.type
      fileSize = result.bytes
    }

    // ── 5. Save to DB ──────────────────────────────────────────────────────
    // The note and its activity event are saved in ONE transaction. (The
    // Cloudinary upload above stays outside it: it is not a database write.)
    // A note with a file counts as a deliverable; a note without one is a
    // plain progress note.
    const milestoneUpdate = await prisma.$transaction(async (tx) => {
      const created = await tx.milestoneUpdate.create({
        data: {
          note:     note.trim(),
          fileUrl,
          fileName,
          fileType,
          fileSize,
          milestoneId,
          authorId: session.user.id,
          visibility: shareWithClient ? 'CLIENT' : 'INTERNAL',
        },
        include: { author: { select: { id: true, name: true } } },
      })

      await recordActivity(tx, {
        projectId: milestone.projectId,
        type: fileUrl ? 'DELIVERABLE_UPLOADED' : 'MILESTONE_UPDATE_POSTED',
        actor: { type: 'USER', userId: session.user.id, name: session.user.name },
        entityId: created.id,
        occurredAt: created.createdAt,
        metadata: { milestoneId, milestoneTitle: milestone.title },
      })

      return created
    })

    return NextResponse.json(milestoneUpdate, { status: 201 })

  } catch (error) {
    return handleApiError(error)
  }
})

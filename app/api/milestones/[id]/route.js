// app/api/milestones/[id]/route.js

import { withActiveSubscription, requireProjectInWorkspace } from '@/lib/billing/protect'
import { NextResponse } from "next/server";
import prisma from "@/lib/prisma";
import { v2 as cloudinary } from "cloudinary";
import { sendEmail } from "@/lib/email";
import { milestoneReadyForReviewEmail } from "@/lib/emailTemplates";
import { requireProjectMembership } from "@/lib/project";
import { can } from "@/lib/project-permissions";
import { ForbiddenError, ConflictError } from "@/lib/errors";
import { handleApiError } from "@/lib/http-errors";
import { notifyMilestoneAwaitingApproval } from "@/lib/notifications/triggers";
import { recordActivity } from "@/lib/project-activity";
import { lockProjectForWork } from "@/lib/project-hold";

// Staff status changes that are worth a timeline entry. Other moves
// (e.g. PENDING <-> IN_PROGRESS) are not recorded yet.
const STATUS_CHANGE_EVENTS = {
  IN_REVIEW: "MILESTONE_SUBMITTED",
  COMPLETED: "MILESTONE_COMPLETED",
};

export const PATCH = withActiveSubscription(async (request, { params }, { session, membership: activeWorkspace }) => {
  try {
    const { id } = await params;
    const contentType = request.headers.get("content-type") ?? "";
    const isMultipart = contentType.includes("multipart/form-data");

    let updateData = {};

    if (isMultipart) {
      const formData = await request.formData();

      const deliveryHeadline = formData.get("deliveryHeadline");
      const deliverySummary  = formData.get("deliverySummary");
      const file             = formData.get("file");
      const checklistRaw     = formData.get("deliveryChecklist");

      if (deliveryHeadline !== null) updateData.deliveryHeadline = deliveryHeadline;
      if (deliverySummary  !== null) updateData.deliverySummary  = deliverySummary;
      if (checklistRaw)              updateData.deliveryChecklist = JSON.parse(checklistRaw);

      if (file && file.size > 0) {
        const arrayBuffer = await file.arrayBuffer();
        const buffer      = Buffer.from(arrayBuffer);

        const uploadResult = await new Promise((resolve, reject) => {
          const stream = cloudinary.uploader.upload_stream(
            { folder: "freeport/deliveries", resource_type: "auto" },
            (error, result) => {
              if (error) reject(error);
              else resolve(result);
            }
          );
          stream.end(buffer);
        });

        updateData.deliveryFileUrl  = uploadResult.secure_url;
        updateData.deliveryFileName = file.name;
        updateData.deliveryFileType = file.type;
      }

    } else {
      const body = await request.json();

      const {
        status,
        dueDate,
        deliveryHeadline,
        deliverySummary,
        deliveryFileUrl,
        deliveryFileName,
        deliveryFileType,
        deliveryChecklist,
        deliveryAnnotations,
      } = body;

      if (status !== undefined) {
        updateData.status = status;
        if (status === "COMPLETED") {
          updateData.completedAt = new Date();
        } else {
          updateData.completedAt = null;
        }
      }

      if (dueDate             !== undefined) updateData.dueDate             = dueDate ? new Date(dueDate) : null;
      if (deliveryHeadline    !== undefined) updateData.deliveryHeadline    = deliveryHeadline;
      if (deliverySummary     !== undefined) updateData.deliverySummary     = deliverySummary;
      if (deliveryFileUrl     !== undefined) updateData.deliveryFileUrl     = deliveryFileUrl;
      if (deliveryFileName    !== undefined) updateData.deliveryFileName    = deliveryFileName;
      if (deliveryFileType    !== undefined) updateData.deliveryFileType    = deliveryFileType;
      if (deliveryChecklist   !== undefined) updateData.deliveryChecklist   = deliveryChecklist;

      if (deliveryAnnotations !== undefined) {
        updateData.deliveryAnnotations = deliveryAnnotations;
      }
    }

    const { workspaceId } = activeWorkspace;
    const milestone = await prisma.milestone.findUnique({
      where: { id, project: { workspaceId } },
      include: {
        project: {
          include: {
            client: {
              select: {
                name:       true,
                email:      true,
                magicToken: true,
              },
            },
            user: {
              select: {
                name: true,
              },
            },
          },
        },
      },
    });

    if (!milestone) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // CHANGED: was requireProjectRole(membership.role, ['PROJECT_MANAGER']).
    // Same 'manageMilestones' check as the create route — see the
    // comment there for why a raw 'PROJECT_MANAGER' string compare is
    // now wrong for implicit Owner/Admin access.
    //
    // Note: `milestone.project.client` (with the client's name/email/
    // magicToken) is fetched here only to build the review email
    // below — it is NEVER put into the JSON response. `updated`
    // (returned at the bottom) comes from a separate, narrower
    // prisma.milestone.update() call. If you ever change this route
    // to return `milestone` directly instead of `updated`, that
    // client data would leak straight into a Contributor's response —
    // worth a comment at the return site so nobody "simplifies" this
    // later without noticing.
    const { projectId } = milestone;
    const membership = await requireProjectMembership(session.user.id, projectId, prisma, workspaceId);
    if (!can(membership.role, 'manageMilestones')) {
      throw new ForbiddenError('You do not have permission to update this milestone.');
    }

    // Is this request an actual status CHANGE? Re-sending the status the
    // milestone already has (a retry, a double click) is not a transition,
    // so it must not create a second timeline entry.
    const writesStatus = updateData.status !== undefined;
    const statusChanged = writesStatus && updateData.status !== milestone.status;
    const eventType = statusChanged ? STATUS_CHANGE_EVENTS[updateData.status] : undefined;

    // The update and its activity event are saved in ONE transaction.
    // For a status change the update only matches if the milestone STILL has
    // the status we read above. If someone else changed it in the meantime
    // nothing is written (P2025) and we answer 409 instead of recording a
    // transition that did not really happen.
    let updated;
    try {
      updated = await prisma.$transaction(async (tx) => {
        if (writesStatus) await lockProjectForWork(tx, { projectId, workspaceId });
        const row = await tx.milestone.update({
          where: { id, projectId, project: { workspaceId }, ...(writesStatus && { status: milestone.status }) },
          data:  updateData,
        });

        if (eventType) {
          await recordActivity(tx, {
            projectId:  milestone.projectId,
            type:       eventType,
            actor:      { type: "USER", userId: session.user.id, name: session.user.name },
            entityId:   id,
            // The committed row's updatedAt: same change -> same dedupe key.
            occurredAt: row.updatedAt,
            metadata:   { milestoneTitle: milestone.title },
          });
        }

        return row;
      });
    } catch (err) {
      if (writesStatus && err?.code === "P2025") {
        throw new ConflictError("This milestone was just changed by someone else. Refresh the page and try again.");
      }
      throw err;
    }

    if (updateData.status === "IN_REVIEW") {
      const { project } = milestone;
      const client = project?.client;

      if (client?.email) {
        const portalUrl = `${process.env.NEXTAUTH_URL}/portal/${client.magicToken}`;

        const { subject, html } = milestoneReadyForReviewEmail({
          clientName:       client.name,
          freelancerName:   project.user.name,
          projectName:      project.name,
          milestoneTitle:   milestone.title,
          deliveryHeadline: updated.deliveryHeadline,
          deliverySummary:  updated.deliverySummary,
          portalUrl,
        });

        sendEmail({ to: client.email, subject, html }).catch((err) => {
          console.error("[PATCH milestone] Failed to send review email:", err);
        });
      }

      // NEW — internal notification: tell the project's PMs the client
      // now has this milestone to review. Deliberately a SIBLING of the
      // `if (client?.email)` block above, not nested inside it — the
      // internal team should hear about this regardless of whether the
      // client happens to have an email on file. Fire-and-forget with
      // its own .catch(), same pattern as sendEmail() right above: a
      // notification failing to write must never fail this PATCH
      // request, since the milestone update itself already succeeded.
      //
      // `updated` already has everything notifyMilestoneAwaitingApproval
      // needs (id, title, projectId) — it's the fresh row straight from
      // prisma.milestone.update() a few lines up, no extra query.
      //
      // CAVEAT worth knowing: the dedupe key for this notification type
      // is scoped to the milestone only (see buildDedupeKey in
      // lib/notifications/constants.js), so if this milestone is later
      // REJECTED and resubmitted (status leaves IN_REVIEW and comes back
      // to it), this call will silently create nothing the second time —
      // the first notification row still exists. If you want a second
      // submission to notify again, the fix goes in whatever route
      // handles the client's reject action (not this one): delete the
      // existing notification there, using the same dedupeKey format,
      // right when the milestone leaves IN_REVIEW. I don't have that
      // route, so this isn't wired up — flagging it rather than guessing.
      notifyMilestoneAwaitingApproval(updated).catch((err) => {
        console.error("[PATCH milestone] Failed to create approval notification:", err);
      });
    }

    return NextResponse.json(updated);

  } catch (error) {
    return handleApiError(error);
  }
})

export const DELETE = withActiveSubscription(async (request, { params }, { session, membership: activeWorkspace }) => {
  try {
    const { id } = await params;

    const milestone = await prisma.milestone.findUnique({
      where: { id },
      select: { projectId: true },
    });

    if (!milestone) {
      return NextResponse.json({ error: "Not found" }, { status: 404 });
    }

    // CHANGED — same reason as PATCH above.
    await requireProjectInWorkspace(milestone.projectId, activeWorkspace.workspaceId)
    const membership = await requireProjectMembership(session.user.id, milestone.projectId);
    if (!can(membership.role, 'manageMilestones')) {
      throw new ForbiddenError('You do not have permission to delete this milestone.');
    }

    await prisma.milestone.delete({ where: { id } });

    return NextResponse.json({ success: true });

  } catch (error) {
    return handleApiError(error);
  }
})

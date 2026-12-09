import { ConflictError, ForbiddenError, NotFoundError } from './errors.js'
import { isProjectSignOffUnlocked } from './portal-milestones.js'
import { recordActivity } from './project-activity.js'
import { assertProjectNotOnHold } from './project-hold.js'
import { can } from './project-permissions.js'

const invalidLink = () => new NotFoundError('This portal link is no longer valid.')

export async function signOffProject({ token, clientRating, testimonial }, db) {
  if (typeof token !== 'string' || !token || token.length > 200) throw invalidLink()
  const client = await db.client.findUnique({
    where: { magicToken: token },
    select: { id: true, projectId: true, project: { select: { workspaceId: true } } },
  })
  if (!client) throw invalidLink()
  if (!can('CLIENT', 'project:sign-off')) throw new ForbiddenError('Final sign-off is unavailable.')
  const { projectId, project: { workspaceId } } = client

  try {
    return await db.$transaction(async (tx) => {
      const [project] = await tx.$queryRaw`
        SELECT "status"::text AS "status", "clientRating", "testimonial",
          CASE WHEN "isPublic" OR "caseStudyEnabled" THEN "publicSlug" END AS "publicSlug"
        FROM "Project"
        WHERE "id" = ${projectId} AND "workspaceId" = ${workspaceId}
        FOR UPDATE
      `
      if (!project) throw invalidLink()

      // Keep the token valid through the commit, including during rotation.
      const [currentClient] = await tx.$queryRaw`
        SELECT "name" FROM "Client"
        WHERE "id" = ${client.id} AND "projectId" = ${projectId} AND "magicToken" = ${token}
        FOR SHARE
      `
      if (!currentClient) throw invalidLink()
      assertProjectNotOnHold(project.status)

      if (project.clientRating !== null || project.testimonial) {
        if (project.status === 'COMPLETED') return project
        throw new ConflictError('This project already has final feedback.')
      }

      // Hold phase rows against concurrent edits or reordering until completion commits.
      const phases = await tx.$queryRaw`
        SELECT m."title", m."status"::text AS "status", m."order"
        FROM "Milestone" m
        JOIN "Project" p ON p."id" = m."projectId"
        WHERE p."id" = ${projectId} AND p."workspaceId" = ${workspaceId}
        ORDER BY m."id" ASC
        FOR SHARE OF m
      `
      phases.sort((a, b) => a.order - b.order)
      if (!isProjectSignOffUnlocked(phases)) {
        throw new ConflictError('Final sign-off unlocks at Client Review.')
      }

      const saved = await tx.project.update({
        where: { id: projectId, workspaceId },
        data: { status: 'COMPLETED', clientRating, testimonial },
        select: { status: true, clientRating: true, testimonial: true },
      })
      await recordActivity(tx, {
        projectId,
        type: 'PROJECT_SIGNED_OFF',
        entityId: projectId,
        actor: { type: 'CLIENT', name: currentClient.name },
      })
      return { ...saved, publicSlug: project.publicSlug }
    })
  } catch (error) {
    if (error?.code === 'P2034' || (error?.code === 'P2010' && ['40001', '40P01'].includes(error.meta?.code))) {
      throw new ConflictError('The project changed during sign-off. Refresh and try again.')
    }
    throw error
  }
}

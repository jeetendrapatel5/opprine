import { ProjectRole } from '@prisma/client'
import prisma from './prisma.js'
import { hasImplicitProjectAccess } from './project.js'
import { can } from './project-permissions.js'

const PROJECT_LIST_SELECT = { id: true, name: true, createdAt: true }

const CARD_DETAILS_SELECT = {
  client: { select: { name: true } },
  updates: {
    orderBy: { createdAt: 'desc' },
    take: 1,
    select: { createdAt: true },
  },
}

const CLIENT_VISIBLE_PROJECT_ROLES = Object.values(ProjectRole).filter((role) => can(role, 'viewClient'))

function clientMembershipScope(userId) {
  return { members: { some: { userId, role: { in: CLIENT_VISIBLE_PROJECT_ROLES } } } }
}

export function getProjectsSearch({ query, userId, workspaceRole, projectMemberships }) {
  const seesAll = hasImplicitProjectAccess(workspaceRole)
  const canSearchClients = seesAll
    ? can(workspaceRole, 'viewClient')
    : projectMemberships.some(({ role }) => can(role, 'viewClient'))

  if (!query) return { canSearchClients, searchFilter: {} }

  const name = { contains: query, mode: 'insensitive' }
  if (!canSearchClients) return { canSearchClients, searchFilter: { name } }

  // A client match must still pass the role check on that same project.
  const clientMatch = { ...(seesAll ? {} : clientMembershipScope(userId)), client: { name } }
  return { canSearchClients, searchFilter: { OR: [{ name }, clientMatch] } }
}

export async function getDashboardProjects({ workspaceId, userId, workspaceRole }, db = prisma) {
  const seesAll = hasImplicitProjectAccess(workspaceRole)
  const workspaceCanViewClient = seesAll && can(workspaceRole, 'viewClient')
  const [openable, locked] = await Promise.all([
    db.project.findMany({
      where: seesAll ? { workspaceId } : { workspaceId, members: { some: { userId } } },
      orderBy: { createdAt: 'desc' },
      select: {
        ...PROJECT_LIST_SELECT,
        status: true,
        milestones: { select: { title: true, status: true } },
        ...(workspaceCanViewClient ? CARD_DETAILS_SELECT : {}),
        members: seesAll ? false : { where: { userId }, select: { role: true } },
      },
    }),
    seesAll
      ? []
      : db.project.findMany({
          where: { workspaceId, members: { none: { userId } } },
          orderBy: { createdAt: 'desc' },
          select: PROJECT_LIST_SELECT,
        }),
  ])

  const clientVisibleProjectIds = seesAll ? [] : openable
    .filter((project) => can(project.members[0]?.role, 'viewClient'))
    .map((project) => project.id)

  // Recheck the project role in the details query before selecting client data.
  const assignedDetails = clientVisibleProjectIds.length === 0 ? [] : await db.project.findMany({
    where: {
      workspaceId,
      id: { in: clientVisibleProjectIds },
      ...clientMembershipScope(userId),
    },
    select: { id: true, ...CARD_DETAILS_SELECT },
  })
  const detailsById = new Map(assignedDetails.map((project) => [project.id, project]))

  return {
    openable: openable.map(({ members, client, updates, ...project }) => {
      const details = workspaceCanViewClient ? { client, updates } : detailsById.get(project.id)
      return {
        ...project,
        viewerRole: seesAll ? workspaceRole : members[0]?.role,
        details: details ? {
          clientName: details.client?.name ?? null,
          lastUpdate: details.updates[0]?.createdAt ?? null,
        } : null,
      }
    }),
    locked,
  }
}

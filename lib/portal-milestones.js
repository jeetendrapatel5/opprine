import { getMediaItem, safeHttpUrl } from './file-kind.js'

export const milestoneAnchor = (id) => 'milestone-' + id

export function isProjectSignOffUnlocked(orderedPhases) {
  const current = orderedPhases.findIndex((phase) => phase.status !== 'COMPLETED')
  if (current === -1) return orderedPhases.length > 0

  const review = orderedPhases.findIndex((phase) => /^(client review\b|review\s*&\s*revisions\b)/i.test(phase.title.trim()))
  return review !== -1 && current >= review
}

export function milestoneIdFromHash(hash) {
  return /^#milestone-(.+)$/.exec(hash)?.[1] ?? null
}

// Only these public profile fields cross into the portal's client components.
export function timelinePerson(person) {
  const name = person?.name?.trim()
  return name ? { id: person.id ?? null, name, avatarUrl: safeHttpUrl(person.avatarUrl) } : null
}

// Older updates and milestone deliveries use the same attribution fallback.
export function timelineOwner(projectOwner, workspaceOwner, workspaceName) {
  return timelinePerson(projectOwner) ?? timelinePerson(workspaceOwner)
    ?? timelinePerson({ name: workspaceName }) ?? timelinePerson({ name: 'Your developer' })
}

export function buildMilestoneEntry(milestone, owner) {
  const updates = (milestone.milestoneUpdates ?? []).map((update) => {
    const note = update.note?.trim() ?? ''
    return { ...update, note, author: update.author ?? owner, file: getMediaItem({ ...update, note }) }
  }).sort((a, b) => new Date(b.createdAt).getTime() - new Date(a.createdAt).getTime())
  const deliveryFile = getMediaItem({
    id: 'delivery-' + milestone.id,
    fileUrl: milestone.deliveryFileUrl,
    fileType: milestone.deliveryFileType,
    fileName: milestone.deliveryFileName || 'Deliverable',
    note: milestone.deliverySummary,
  })
  const files = updates.flatMap((update) => update.file ? [update.file] : [])
  if (deliveryFile) files.unshift(deliveryFile)
  const people = [...new Map(updates.map(({ author }) => [author.id ?? author.name, author])).values()]
  const description = milestone.description?.trim()
  const hasDelivery = Boolean(milestone.deliveryHeadline?.trim() || milestone.deliverySummary?.trim()
    || deliveryFile || milestone.deliveryChecklist?.length || milestone.deliveryAnnotations?.length)

  return {
    milestone, updates, deliveryFile, files, people, description, hasDelivery,
    canExpand: milestone.status === 'IN_REVIEW' || Boolean(updates.length || hasDelivery || description),
  }
}

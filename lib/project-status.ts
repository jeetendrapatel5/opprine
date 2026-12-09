import { isProjectSignOffUnlocked } from './portal-milestones.js'

type DateValue = Date | string

type Phase = {
  title: string
  status: string
  order: number
  weight?: number | null
  dueDate?: DateValue | null
}

const dayMs = 86_400_000

function calendarDay(value?: DateValue | null) {
  if (!value) return null
  const time = new Date(value).getTime()
  return Number.isFinite(time) ? Math.floor(time / dayMs) : null
}

export function daysUntilDate(date: DateValue | null | undefined, now: DateValue) {
  const today = calendarDay(now)
  const due = calendarDay(date)
  return today === null || due === null ? null : due - today
}

export function relativeDueDate(days: number) {
  if (days === 0) return 'due today'
  const magnitude = Math.abs(days)
  const duration = `${magnitude} ${magnitude === 1 ? 'day' : 'days'}`
  return days < 0 ? `${duration} overdue` : `in ${duration}`
}

function phaseWeight({ weight }: Phase) {
  return typeof weight === 'number' && Number.isFinite(weight) && weight > 0 ? weight : 1
}

export function getProjectStatus<T extends Phase>({
  phases, startDate, targetDeliveryDate, now,
}: {
  phases: readonly T[]
  startDate?: DateValue | null
  targetDeliveryDate?: DateValue | null
  now: DateValue
}) {
  const ordered = [...phases].sort((a, b) => a.order - b.order)
  const completed = ordered.filter((phase) => phase.status === 'COMPLETED')
  const complete = ordered.length > 0 && completed.length === ordered.length
  const totalWeight = ordered.reduce((sum, phase) => sum + phaseWeight(phase), 0)
  const doneWeight = completed.reduce((sum, phase) => sum + phaseWeight(phase), 0)
  const progress = totalWeight ? doneWeight / totalWeight : 0
  const currentIndex = ordered.findIndex((phase) => phase.status !== 'COMPLETED')
  const daysRemaining = daysUntilDate(targetDeliveryDate, now)
  const elapsed = startDate ? daysUntilDate(now, startDate) : null
  const duration = startDate ? daysUntilDate(targetDeliveryDate, startDate) : null

  let hasPhaseDueDates = false
  let overduePhase: { title: string; daysUntilDue: number } | null = null
  for (const phase of ordered) {
    const daysUntilDue = daysUntilDate(phase.dueDate, now)
    if (daysUntilDue === null) continue
    hasPhaseDueDates = true
    if (phase.status !== 'COMPLETED' && daysUntilDue < 0 &&
        (!overduePhase || daysUntilDue < overduePhase.daysUntilDue)) {
      overduePhase = { title: phase.title, daysUntilDue }
    }
  }

  let scheduleStatus: 'Complete' | 'Delayed' | 'On track' | 'At risk' | 'Not scheduled' = 'Not scheduled'
  if (complete) scheduleStatus = 'Complete'
  else if (daysRemaining !== null && daysRemaining < 0) scheduleStatus = 'Delayed'
  else if (hasPhaseDueDates) scheduleStatus = overduePhase ? 'At risk' : 'On track'
  else if (elapsed !== null && duration !== null && duration >= 0) {
    const expected = duration === 0 ? Number(elapsed >= 0) : Math.min(1, Math.max(0, elapsed / duration))
    scheduleStatus = progress >= expected - 0.1 ? 'On track' : 'At risk'
  }

  return {
    phases: ordered,
    completedCount: completed.length,
    progressPct: progress * 100,
    currentPhase: ordered[currentIndex] ?? null,
    // Older projects can have either zero-based or one-based stored order.
    phaseIndex: currentIndex === -1 ? null : currentIndex + 1,
    daysRemaining,
    scheduleStatus,
    hasPhaseDueDates,
    overduePhase,
    signOffUnlocked: isProjectSignOffUnlocked(ordered),
  }
}

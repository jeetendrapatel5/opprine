import assert from 'node:assert/strict'
import { readFileSync } from 'node:fs'
import test from 'node:test'
import { runInThisContext } from 'node:vm'
import ts from 'typescript'
import * as portalMilestones from './portal-milestones.js'

const statusSource = readFileSync(new URL('./project-status.ts', import.meta.url), 'utf8')
const { outputText } = ts.transpileModule(statusSource, { compilerOptions: { module: ts.ModuleKind.CommonJS, target: ts.ScriptTarget.ES2017 } })
const statusExports = {}
runInThisContext('(function(exports, require) { ' + outputText + '\n})')(statusExports, (path) => {
  assert.equal(path, './portal-milestones.js')
  return portalMilestones
})
const { daysUntilDate, getProjectStatus, relativeDueDate } = statusExports

const phases = [
  { title: 'Design', status: 'COMPLETED', order: 0 },
  { title: 'Development', status: 'IN_PROGRESS', order: 1 },
  { title: 'Client Review & Testing', status: 'PENDING', order: 2 },
]
const schedule = { startDate: '2026-12-01', targetDeliveryDate: '2027-01-10' }
const statusAt = (now, overrides = {}) => getProjectStatus({ phases, ...schedule, now, ...overrides })

test('missing dates leave the schedule neutral while progress remains available', () => {
  assert.equal(statusAt('2026-12-10', { targetDeliveryDate: null }).scheduleStatus, 'Not scheduled')
  const status = statusAt('2026-12-10', { startDate: null })
  assert.equal(status.scheduleStatus, 'Not scheduled')
  assert.equal(status.daysRemaining, 31)
  assert.equal(Math.round(status.progressPct), 33)
})

test('on track within ten percentage points of expected progress', () => {
  const status = statusAt('2026-12-18')
  assert.equal(status.scheduleStatus, 'On track')
  assert.equal(status.daysRemaining, 23)
})

test('at risk when progress is behind the tolerance', () => {
  assert.equal(statusAt('2026-12-19').scheduleStatus, 'At risk')
  assert.equal(statusAt('2027-01-10T23:59:59Z').scheduleStatus, 'At risk')
})

test('dated phases replace the progress comparison, including phases due today', () => {
  const dated = [phases[0], { ...phases[1], dueDate: '2027-01-09' }, phases[2]]
  const status = statusAt('2027-01-09T23:59:59Z', { phases: dated })
  assert.equal(status.scheduleStatus, 'On track')
  assert.equal(status.hasPhaseDueDates, true)
  assert.equal(status.overduePhase, null)

  const nextDay = statusAt('2027-01-10', { phases: dated })
  assert.equal(nextDay.scheduleStatus, 'At risk')
  assert.deepEqual(nextDay.overduePhase, { phase: dated[1], daysUntilDue: -1 })
})

test('the earliest missed deadline is reported even if the phase is in review', () => {
  const dated = [
    { ...phases[0], dueDate: '2026-11-30' },
    { ...phases[1], id: 'development', dueDate: '2026-12-08' },
    { ...phases[2], id: 'client-review', title: phases[1].title, status: 'IN_REVIEW', dueDate: '2026-12-07' },
  ]
  const now = '2026-12-09'
  const status = statusAt(now, { phases: dated, startDate: null, targetDeliveryDate: null })
  assert.equal(status.scheduleStatus, 'At risk')
  assert.deepEqual(status.overduePhase, { phase: dated[2], daysUntilDue: -2 })

  const reviewed = { ...dated[2], status: 'COMPLETED' }
  const remaining = statusAt(now, { phases: [dated[0], dated[1], reviewed] })
  assert.deepEqual(remaining.overduePhase, { phase: dated[1], daysUntilDue: -1 })

  const undated = statusAt(now, { phases: [dated[0], phases[1], reviewed], startDate: null, targetDeliveryDate: null })
  assert.equal(undated.scheduleStatus, 'On track')
  assert.equal(undated.overduePhase, null)
})

test('delayed after the full target calendar day', () => {
  const status = statusAt('2027-01-11')
  assert.equal(status.scheduleStatus, 'Delayed')
  assert.equal(relativeDueDate(status.daysRemaining), '1 day overdue')
  assert.equal(relativeDueDate(0), 'due today')
  assert.equal(relativeDueDate(2), 'in 2 days')
})

test('a past target takes priority over phase deadlines even without a start date', () => {
  const dated = [phases[0], { ...phases[1], dueDate: '2027-01-08' }, phases[2]]
  const status = statusAt('2027-01-11', { phases: dated, startDate: null })
  assert.equal(status.scheduleStatus, 'Delayed')
  assert.equal(statusAt('2027-01-11', { startDate: null }).scheduleStatus, 'Delayed')
})

test('all phases complete takes priority over an old target or missing dates', () => {
  const done = phases.map((phase) => ({ ...phase, status: 'COMPLETED' }))
  const status = statusAt('2027-02-01', { phases: done })
  assert.equal(status.scheduleStatus, 'Complete')
  assert.equal(status.progressPct, 100)
  assert.equal(status.currentPhase, null)
  assert.equal(statusAt('2027-02-01', { phases: done, startDate: null }).scheduleStatus, 'Complete')
})

test('no phases gives zero progress, no phase number, and no sign-off', () => {
  const status = statusAt('2026-12-01', { phases: [], startDate: null, targetDeliveryDate: null })
  assert.equal(status.progressPct, 0)
  assert.equal(status.phaseIndex, null)
  assert.equal(status.scheduleStatus, 'Not scheduled')
  assert.equal(status.signOffUnlocked, false)
})

test('completed weights contribute the full weight and unfinished weights earn zero', () => {
  const weighted = [{ ...phases[2], weight: 2 }, { ...phases[1], weight: 3 }, phases[0]]
  const status = statusAt('2026-12-10', { phases: weighted })
  assert.equal(Math.round(status.progressPct), 17)
  assert.equal(status.currentPhase.title, 'Development')
  assert.equal(status.phaseIndex, 2)
  assert.equal(weighted[0].title, 'Client Review & Testing')
})

test('sign-off unlocks at the review phase or later, including one-based templates', () => {
  assert.equal(statusAt('2026-12-10').signOffUnlocked, false)
  const later = [{ title: 'Launch', status: 'PENDING', order: 4 }]
  const inReview = phases.map((phase) => ({ ...phase, order: phase.order + 1, status: phase.order === 2 ? 'IN_REVIEW' : 'COMPLETED' }))
  assert.equal(statusAt('2026-12-10', { phases: [...inReview, ...later] }).signOffUnlocked, true)
  inReview[2].status = 'COMPLETED'
  assert.equal(statusAt('2026-12-10', { phases: [...later, ...inReview] }).signOffUnlocked, true)
})

test('calendar days match UTC date-only storage across DST and invalid schedules stay neutral', () => {
  assert.equal(daysUntilDate('2027-03-15', '2027-03-13T23:59:59Z'), 2)
  assert.equal(statusAt('2026-12-10', { startDate: '2027-02-01' }).scheduleStatus, 'Not scheduled')
  const sameDay = { startDate: '2026-12-10', targetDeliveryDate: '2026-12-10' }
  assert.equal(statusAt('2026-12-09', sameDay).scheduleStatus, 'On track')
  assert.equal(statusAt('2026-12-10', sameDay).scheduleStatus, 'At risk')
})

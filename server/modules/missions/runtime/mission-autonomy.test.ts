import { beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import {
  MISSION_AUTONOMY_DEFAULTS, autoContinueDecision, autoContinueNote, autonomyBackgroundMaxMs, forgetMissionAutonomy,
  normalizeAutonomyPatch, readMissionAutonomy, recordAutoContinue, writeMissionAutonomy,
} from './mission-autonomy'

describe('mission autonomy', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })

  it('works with nothing configured: on, 6 per day, 8 h of background, the plan reminder on at 10 min', () => {
    expect(readMissionAutonomy(db, 'c1')).toEqual({ settings: MISSION_AUTONOMY_DEFAULTS, overrides: {}, defaults: MISSION_AUTONOMY_DEFAULTS, continues: [] })
    expect(MISSION_AUTONOMY_DEFAULTS).toEqual({ autoContinue: true, maxAutoContinuesPerDay: 6, backgroundMaxHours: 8, planNudge: true, planStaleMinutes: 10 })
  })

  it('keeps only real overrides, clamps values and resets to the defaults', () => {
    expect(normalizeAutonomyPatch({ autoContinue: 'yes', maxAutoContinuesPerDay: 99, backgroundMaxHours: 0.2, other: 1 })).toEqual({ maxAutoContinuesPerDay: 24, backgroundMaxHours: 1 })
    expect(writeMissionAutonomy(db, 'c1', { autoContinue: false, backgroundMaxHours: 8 }).overrides).toEqual({ autoContinue: false })
    expect(writeMissionAutonomy(db, 'c1', { maxAutoContinuesPerDay: 2 }).settings).toEqual({ autoContinue: false, maxAutoContinuesPerDay: 2, backgroundMaxHours: 8, planNudge: true, planStaleMinutes: 10 })
    // The stale-plan reminder: off, or another window (clamped to 2–240 minutes).
    expect(normalizeAutonomyPatch({ planNudge: 'no', planStaleMinutes: 1 })).toEqual({ planStaleMinutes: 2 })
    expect(writeMissionAutonomy(db, 'c1', { planNudge: false, planStaleMinutes: 500 }).overrides).toEqual({ autoContinue: false, maxAutoContinuesPerDay: 2, planNudge: false, planStaleMinutes: 240 })
    expect(writeMissionAutonomy(db, 'c1', null).overrides).toEqual({})
  })

  it('counts automatic continuations of the last 24 h only, and forgets a deleted mission', () => {
    const now = Date.parse('2026-12-12T12:00:00.000Z')
    recordAutoContinue(db, 'c1', '2026-12-11T11:00:00.000Z', now)
    recordAutoContinue(db, 'c1', '2026-12-12T11:00:00.000Z', now)
    expect(readMissionAutonomy(db, 'c1', now).continues).toEqual(['2026-12-12T11:00:00.000Z'])
    forgetMissionAutonomy(db, 'c1')
    expect(readMissionAutonomy(db, 'c1', now).continues).toEqual([])
  })

  it('continues only an autonomous mission with plan work left, after limit or stalled, under its cap', () => {
    const autonomy = { settings: MISSION_AUTONOMY_DEFAULTS, continues: [] as string[] }
    const base = { reason: 'limit', tierLevel: 3, archived: false, planPending: true, autonomy }
    expect(autoContinueDecision(base)).toEqual({ go: true })
    expect(autoContinueDecision({ ...base, reason: 'stalled' })).toEqual({ go: true })
    expect(autoContinueDecision({ ...base, reason: 'idle' })).toEqual({ go: false, why: 'reason' })
    expect(autoContinueDecision({ ...base, reason: null })).toEqual({ go: false, why: 'reason' })
    expect(autoContinueDecision({ ...base, tierLevel: 2 })).toEqual({ go: false, why: 'not_autonomous' })
    expect(autoContinueDecision({ ...base, archived: true })).toEqual({ go: false, why: 'archived' })
    expect(autoContinueDecision({ ...base, planPending: false })).toEqual({ go: false, why: 'no_plan_work' })
    expect(autoContinueDecision({ ...base, autonomy: { ...autonomy, settings: { ...MISSION_AUTONOMY_DEFAULTS, autoContinue: false } } })).toEqual({ go: false, why: 'off' })
    expect(autoContinueDecision({ ...base, autonomy: { ...autonomy, continues: Array(6).fill('x') } })).toEqual({ go: false, why: 'cap' })
    // Core 5.23 says which cap: a time cap continues, a spending cap the person set never does.
    expect(autoContinueDecision({ ...base, limit: { kind: 'time' } })).toEqual({ go: true })
    expect(autoContinueDecision({ ...base, limit: { kind: 'budget' } })).toEqual({ go: false, why: 'budget' })
  })

  it('gives autonomous missions the longer background window and a short continuation note', () => {
    expect(autonomyBackgroundMaxMs(3, { settings: MISSION_AUTONOMY_DEFAULTS })).toBe(8 * 3_600_000)
    expect(autonomyBackgroundMaxMs(2, { settings: MISSION_AUTONOMY_DEFAULTS })).toBeNull()
    expect(autonomyBackgroundMaxMs(3, { settings: { ...MISSION_AUTONOMY_DEFAULTS, autoContinue: false } })).toBeNull()
    expect(autoContinueNote({ reason: 'stalled', at: '2026-12-12T02:00:00Z', attempt: 2, max: 6 })).toMatch(/stopped at 2026-12-12T02:00:00Z[\s\S]*stalled[\s\S]*2 of 6[\s\S]*open plan/)
    const note = autoContinueNote({ reason: 'limit', at: '2026-12-12T02:00:00Z', attempt: 1, max: 6, limit: { kind: 'time', sinceLastUserTurnMs: 8 * 3_600_000, turnCut: true, toolCut: false } })
    expect(note).toMatch(/time limit after 480 min on its own[\s\S]*was cut/)
  })
})

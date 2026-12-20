import { beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import {
  MISSION_PLAN_REMINDER_DEFAULTS, forgetMissionPlanReminder, normalizePlanReminderPatch, readMissionPlanReminder, writeMissionPlanReminder,
} from './mission-plan-reminder'

describe('mission plan reminder', () => {
  let db: DbInstance
  beforeEach(() => { db = initDesktopDb(':memory:') })

  it('works with nothing configured: the reminder on at 10 min', () => {
    expect(readMissionPlanReminder(db, 'c1')).toEqual({ settings: MISSION_PLAN_REMINDER_DEFAULTS, overrides: {}, defaults: MISSION_PLAN_REMINDER_DEFAULTS })
    expect(MISSION_PLAN_REMINDER_DEFAULTS).toEqual({ planNudge: true, planStaleMinutes: 10 })
  })

  it('keeps only real overrides, clamps values and resets to the defaults', () => {
    expect(normalizePlanReminderPatch({ planNudge: 'no', planStaleMinutes: 1 })).toEqual({ planStaleMinutes: 2 })
    // What a mission no longer has (it never continues on its own) is not a setting.
    expect(normalizePlanReminderPatch({ autoContinue: false, maxAutoContinuesPerDay: 2, backgroundMaxHours: 8 })).toEqual({})
    expect(writeMissionPlanReminder(db, 'c1', { planNudge: false, planStaleMinutes: 10 }).overrides).toEqual({ planNudge: false })
    expect(writeMissionPlanReminder(db, 'c1', { planStaleMinutes: 500 }).settings).toEqual({ planNudge: false, planStaleMinutes: 240 })
    expect(writeMissionPlanReminder(db, 'c1', null).overrides).toEqual({})
  })

  it('reads the plan part of what an older version stored, and forgets a deleted mission', () => {
    setDesktopSetting(db, 'mission_autonomy:c1', JSON.stringify({ autoContinue: false, maxAutoContinuesPerDay: 2, planStaleMinutes: 30 }))
    setDesktopSetting(db, 'mission_auto_continues:c1', JSON.stringify(['2026-12-12T11:00:00.000Z']))
    expect(readMissionPlanReminder(db, 'c1').overrides).toEqual({ planStaleMinutes: 30 })
    forgetMissionPlanReminder(db, 'c1')
    expect(readMissionPlanReminder(db, 'c1').overrides).toEqual({})
    expect(db.prepare("SELECT COUNT(*) AS n FROM desktop_settings WHERE key LIKE 'mission_%:c1'").get()).toEqual({ n: 0 })
  })
})

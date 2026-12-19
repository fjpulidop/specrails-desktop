/**
 * The plan reminder of a mission: Specrails reminds the agent (at a tool boundary)
 * when its plan drifts from the work in progress (mission-plan-nudge.ts). On for
 * every mission with a 10-minute window; the person can change it per mission
 * (mission menu ▸ Advanced, MCP v2 `specrails_missions(update, options.plan)`).
 *
 * A mission never continues on its own: only a rail does (its supervisor pushes
 * the turns of a Spec built alone).
 *
 * Stored in desktop_settings (no migration): `mission_autonomy:<id>` holds the
 * mission's overrides (the key predates this module; other fields an older
 * version stored there are ignored).
 */
import type { DbInstance } from '../../../db'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'

export interface MissionPlanReminderSettings {
  /** Remind the agent (at a tool boundary) when its plan drifts from the work in progress. */
  planNudge: boolean
  /** The plan counts as stale after this many minutes without a change while work goes on. */
  planStaleMinutes: number
}

export const MISSION_PLAN_REMINDER_DEFAULTS: Readonly<MissionPlanReminderSettings> = Object.freeze({
  planNudge: true,
  planStaleMinutes: 10,
})

const MISSION_PLAN_REMINDER_BOUNDS = Object.freeze({
  planStaleMinutes: [2, 240] as const,
})

const settingsKey = (conversationId: string) => `mission_autonomy:${conversationId}`
/** Automatic continuations an older version counted; only deleted with the mission. */
const legacyLedgerKey = (conversationId: string) => `mission_auto_continues:${conversationId}`

export interface MissionPlanReminderView {
  /** The effective values. */
  settings: MissionPlanReminderSettings
  /** Only what this mission changed (empty = the defaults). */
  overrides: Partial<MissionPlanReminderSettings>
  defaults: MissionPlanReminderSettings
}

function clampInt(value: unknown, [min, max]: readonly [number, number]): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** Valid overrides out of loose input; unknown or invalid fields are dropped. */
export function normalizePlanReminderPatch(input: unknown): Partial<MissionPlanReminderSettings> {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const planStaleMinutes = clampInt(raw.planStaleMinutes, MISSION_PLAN_REMINDER_BOUNDS.planStaleMinutes)
  return {
    ...(typeof raw.planNudge === 'boolean' ? { planNudge: raw.planNudge } : {}),
    ...(planStaleMinutes !== undefined ? { planStaleMinutes } : {}),
  }
}

function readJson(db: DbInstance, key: string): unknown {
  const raw = getDesktopSetting(db, key)
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

export function readMissionPlanReminder(db: DbInstance, conversationId: string): MissionPlanReminderView {
  const overrides = normalizePlanReminderPatch(readJson(db, settingsKey(conversationId)))
  return {
    settings: { ...MISSION_PLAN_REMINDER_DEFAULTS, ...overrides },
    overrides,
    defaults: { ...MISSION_PLAN_REMINDER_DEFAULTS },
  }
}

/** Merge a patch into the mission's overrides (`null` resets them to the defaults). Returns the new view. */
export function writeMissionPlanReminder(db: DbInstance, conversationId: string, patch: Partial<MissionPlanReminderSettings> | null): MissionPlanReminderView {
  const key = settingsKey(conversationId)
  if (patch === null) {
    db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key)
    return readMissionPlanReminder(db, conversationId)
  }
  const next = { ...normalizePlanReminderPatch(readJson(db, key)), ...normalizePlanReminderPatch(patch) }
  // A value equal to the default is not an override.
  for (const field of Object.keys(next) as Array<keyof MissionPlanReminderSettings>) {
    if (next[field] === MISSION_PLAN_REMINDER_DEFAULTS[field]) delete next[field]
  }
  if (Object.keys(next).length === 0) db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key)
  else setDesktopSetting(db, key, JSON.stringify(next))
  return readMissionPlanReminder(db, conversationId)
}

/** Forget a deleted mission's rows (and the continuation count an older version kept). Never throws. */
export function forgetMissionPlanReminder(db: DbInstance, conversationId: string): void {
  try { db.prepare('DELETE FROM desktop_settings WHERE key IN (?, ?)').run(settingsKey(conversationId), legacyLedgerKey(conversationId)) } catch { /* best-effort */ }
}

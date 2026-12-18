/**
 * Autonomy that survives limits: an autonomous mission (permission level 3)
 * whose plan still has work left continues on its own when Core retires its
 * session for its background time limit or because nothing moved (`limit`,
 * `stalled`), up to a daily cap. On by default with safe caps: nothing to
 * configure. Power users can change it per mission (mission menu ▸ Advanced,
 * MCP v2 `specrails_missions(update, options.autonomy)`). The same Advanced
 * settings tune the stale-plan reminder of every mission (`planNudge`,
 * `planStaleMinutes`; mission-plan-nudge.ts).
 *
 * Stored in desktop_settings (no migration): `mission_autonomy:<id>` holds the
 * mission's overrides, `mission_auto_continues:<id>` the times it continued on
 * its own (the cap counts the last 24 h, across restarts).
 */
import type { DbInstance } from '../../../db'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'

export interface MissionAutonomySettings {
  /** Continue on its own after Core retires the session for `limit` or `stalled` (autonomous missions only). */
  autoContinue: boolean
  /** At most this many automatic continuations in any 24 h. 0 = never. */
  maxAutoContinuesPerDay: number
  /** How long an autonomous Intent may keep working in the background after the last user turn. */
  backgroundMaxHours: number
  /** Remind the agent (at a tool boundary) when its plan drifts from the work in progress (every mission). */
  planNudge: boolean
  /** The plan counts as stale after this many minutes without a change while work goes on. */
  planStaleMinutes: number
}

export const MISSION_AUTONOMY_DEFAULTS: Readonly<MissionAutonomySettings> = Object.freeze({
  autoContinue: true,
  maxAutoContinuesPerDay: 6,
  backgroundMaxHours: 8,
  planNudge: true,
  planStaleMinutes: 10,
})

export const MISSION_AUTONOMY_BOUNDS = Object.freeze({
  maxAutoContinuesPerDay: [0, 24] as const,
  // Core accepts up to 7 days.
  backgroundMaxHours: [1, 168] as const,
  planStaleMinutes: [2, 240] as const,
})

/** Core retirement reasons a mission continues after. Others (idle, config_change, user_stop…) are normal. */
export const AUTO_CONTINUE_REASONS: ReadonlySet<string> = new Set(['limit', 'stalled'])

const DAY_MS = 24 * 60 * 60 * 1000
const settingsKey = (conversationId: string) => `mission_autonomy:${conversationId}`
const ledgerKey = (conversationId: string) => `mission_auto_continues:${conversationId}`

export interface MissionAutonomyView {
  /** The effective values. */
  settings: MissionAutonomySettings
  /** Only what this mission changed (empty = the defaults). */
  overrides: Partial<MissionAutonomySettings>
  defaults: MissionAutonomySettings
  /** Automatic continuations in the last 24 h, newest last. */
  continues: string[]
}

function clampInt(value: unknown, [min, max]: readonly [number, number]): number | undefined {
  if (typeof value !== 'number' || !Number.isFinite(value)) return undefined
  return Math.min(max, Math.max(min, Math.round(value)))
}

/** Valid overrides out of loose input; unknown or invalid fields are dropped. */
export function normalizeAutonomyPatch(input: unknown): Partial<MissionAutonomySettings> {
  const raw = input && typeof input === 'object' && !Array.isArray(input) ? input as Record<string, unknown> : {}
  const maxAutoContinuesPerDay = clampInt(raw.maxAutoContinuesPerDay, MISSION_AUTONOMY_BOUNDS.maxAutoContinuesPerDay)
  const backgroundMaxHours = clampInt(raw.backgroundMaxHours, MISSION_AUTONOMY_BOUNDS.backgroundMaxHours)
  const planStaleMinutes = clampInt(raw.planStaleMinutes, MISSION_AUTONOMY_BOUNDS.planStaleMinutes)
  return {
    ...(typeof raw.autoContinue === 'boolean' ? { autoContinue: raw.autoContinue } : {}),
    ...(maxAutoContinuesPerDay !== undefined ? { maxAutoContinuesPerDay } : {}),
    ...(backgroundMaxHours !== undefined ? { backgroundMaxHours } : {}),
    ...(typeof raw.planNudge === 'boolean' ? { planNudge: raw.planNudge } : {}),
    ...(planStaleMinutes !== undefined ? { planStaleMinutes } : {}),
  }
}

function readJson(db: DbInstance, key: string): unknown {
  const raw = getDesktopSetting(db, key)
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

function recentContinues(db: DbInstance, conversationId: string, now: number): string[] {
  const raw = readJson(db, ledgerKey(conversationId))
  return (Array.isArray(raw) ? raw : [])
    .filter((at): at is string => typeof at === 'string' && Number.isFinite(Date.parse(at)) && now - Date.parse(at) < DAY_MS)
    .sort()
}

export function readMissionAutonomy(db: DbInstance, conversationId: string, now = Date.now()): MissionAutonomyView {
  const overrides = normalizeAutonomyPatch(readJson(db, settingsKey(conversationId)))
  return {
    settings: { ...MISSION_AUTONOMY_DEFAULTS, ...overrides },
    overrides,
    defaults: { ...MISSION_AUTONOMY_DEFAULTS },
    continues: recentContinues(db, conversationId, now),
  }
}

/** Merge a patch into the mission's overrides (`null` resets them to the defaults). Returns the new view. */
export function writeMissionAutonomy(db: DbInstance, conversationId: string, patch: Partial<MissionAutonomySettings> | null): MissionAutonomyView {
  const key = settingsKey(conversationId)
  if (patch === null) {
    db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key)
    return readMissionAutonomy(db, conversationId)
  }
  const next = { ...normalizeAutonomyPatch(readJson(db, key)), ...normalizeAutonomyPatch(patch) }
  // A value equal to the default is not an override.
  for (const field of Object.keys(next) as Array<keyof MissionAutonomySettings>) {
    if (next[field] === MISSION_AUTONOMY_DEFAULTS[field]) delete next[field]
  }
  if (Object.keys(next).length === 0) db.prepare('DELETE FROM desktop_settings WHERE key = ?').run(key)
  else setDesktopSetting(db, key, JSON.stringify(next))
  return readMissionAutonomy(db, conversationId)
}

/** Count one automatic continuation (the ledger keeps the last 24 h). */
export function recordAutoContinue(db: DbInstance, conversationId: string, at: string, now = Date.now()): void {
  setDesktopSetting(db, ledgerKey(conversationId), JSON.stringify([...recentContinues(db, conversationId, now), at]))
}

/** Forget a deleted mission's autonomy rows. Never throws. */
export function forgetMissionAutonomy(db: DbInstance, conversationId: string): void {
  try { db.prepare('DELETE FROM desktop_settings WHERE key IN (?, ?)').run(settingsKey(conversationId), ledgerKey(conversationId)) } catch { /* best-effort */ }
}

export type AutoContinueDecision =
  | { go: true }
  | { go: false; why: 'reason' | 'budget' | 'not_autonomous' | 'off' | 'no_plan_work' | 'cap' | 'archived' }

/** What Core says about a `limit` retirement (contract 5.23; absent on older Cores). */
export interface RetirementLimit {
  kind: 'time' | 'budget'
  sinceLastUserTurnMs?: number | null
  spentUsd?: number | null
  limitMs?: number
  budgetUsd?: number
  turnCut?: boolean
  toolCut?: boolean
}

/** Whether a Core retirement starts an automatic continuation. Pure. */
export function autoContinueDecision(input: {
  reason: string | null
  /** A spending cap the person set is a stop, never a reason to go on. */
  limit?: Pick<RetirementLimit, 'kind'> | null
  tierLevel: number
  archived: boolean
  planPending: boolean
  autonomy: Pick<MissionAutonomyView, 'settings' | 'continues'>
}): AutoContinueDecision {
  if (!input.reason || !AUTO_CONTINUE_REASONS.has(input.reason)) return { go: false, why: 'reason' }
  if (input.limit?.kind === 'budget') return { go: false, why: 'budget' }
  if (input.archived) return { go: false, why: 'archived' }
  if (input.tierLevel !== 3) return { go: false, why: 'not_autonomous' }
  if (!input.autonomy.settings.autoContinue) return { go: false, why: 'off' }
  if (!input.planPending) return { go: false, why: 'no_plan_work' }
  if (input.autonomy.continues.length >= input.autonomy.settings.maxAutoContinuesPerDay) return { go: false, why: 'cap' }
  return { go: true }
}

/** The short note an automatic continuation sends (an automatic briefing, never the person's speech). */
export function autoContinueNote(input: { reason: string; at: string; attempt: number; max: number; limit?: RetirementLimit | null }): string {
  const elapsed = typeof input.limit?.sinceLastUserTurnMs === 'number' ? ` after ${Math.max(1, Math.round(input.limit.sinceLastUserTurnMs / 60_000))} min on its own` : ''
  const why = input.reason === 'limit'
    ? `it reached its background time limit${elapsed}`
    : 'nothing moved for a long time (stalled)'
  const cut = input.limit?.turnCut || input.limit?.toolCut
    ? ' A step that was still running was cut: check whether it finished before relying on it.'
    : ''
  return `[Specrails] Your session stopped at ${input.at} because ${why}.${cut} This is automatic continuation ${input.attempt} of ${input.max} in 24 h. ` +
    'Continue the open plan from the first step that is not completed: first check what the earlier steps already did (files, commits, running processes) so nothing is repeated, then keep going step by step. ' +
    'If the plan can no longer be completed, say why and stop.'
}

/** The autonomy window an autonomous mission's Intent session gets (ms), or null for Core's default. */
export function autonomyBackgroundMaxMs(tierLevel: number, view: Pick<MissionAutonomyView, 'settings'>): number | null {
  if (tierLevel !== 3 || !view.settings.autoContinue) return null
  return view.settings.backgroundMaxHours * 60 * 60 * 1000
}

/**
 * The two app settings of this capability (desktop_settings rows; both default on):
 * keep the machine awake while work runs, and continue runs after an app restart.
 */
import { getDesktopSetting, setDesktopSetting } from '../../desktop-db'
import type { DbInstance } from '../../db'
import { KEEP_AWAKE_MODES, parseKeepAwakeMode, type KeepAwakeMode } from './domain'

export const KEEP_AWAKE_KEY = 'keep_awake_mode'
export const RESUME_RUNS_AFTER_RESTART_KEY = 'resume_runs_after_restart'

export function getKeepAwakeMode(db: DbInstance): KeepAwakeMode {
  try { return parseKeepAwakeMode(getDesktopSetting(db, KEEP_AWAKE_KEY)) } catch { return parseKeepAwakeMode(undefined) }
}

export function isKeepAwakeMode(value: unknown): value is KeepAwakeMode {
  return KEEP_AWAKE_MODES.includes(value as KeepAwakeMode)
}

export function setKeepAwakeMode(db: DbInstance, mode: KeepAwakeMode): void {
  setDesktopSetting(db, KEEP_AWAKE_KEY, mode)
}

/** Runs a restart interrupted continue by themselves once (when their step can safely run again). */
export function getResumeRunsAfterRestart(db: DbInstance): boolean {
  try { return getDesktopSetting(db, RESUME_RUNS_AFTER_RESTART_KEY) !== 'false' } catch { return true }
}

export function setResumeRunsAfterRestart(db: DbInstance, enabled: boolean): void {
  setDesktopSetting(db, RESUME_RUNS_AFTER_RESTART_KEY, enabled ? 'true' : 'false')
}

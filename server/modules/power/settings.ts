/**
 * The app setting of this capability (a desktop_settings row): keep the machine awake
 * while work runs (missions and Specs built on a rail).
 */
import { getDesktopSetting, setDesktopSetting } from '../../desktop-db'
import type { DbInstance } from '../../db'
import { KEEP_AWAKE_MODES, parseKeepAwakeMode, type KeepAwakeMode } from './domain'

export const KEEP_AWAKE_KEY = 'keep_awake_mode'

export function getKeepAwakeMode(db: DbInstance): KeepAwakeMode {
  try { return parseKeepAwakeMode(getDesktopSetting(db, KEEP_AWAKE_KEY)) } catch { return parseKeepAwakeMode(undefined) }
}

export function isKeepAwakeMode(value: unknown): value is KeepAwakeMode {
  return KEEP_AWAKE_MODES.includes(value as KeepAwakeMode)
}

export function setKeepAwakeMode(db: DbInstance, mode: KeepAwakeMode): void {
  setDesktopSetting(db, KEEP_AWAKE_KEY, mode)
}

/**
 * The app setting in `desktop_settings` (one JSON value; absent = carry on).
 * No migration: the table is a key/value store.
 */
import type { DbInstance } from '../../../db'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'
import { parseUserEnvironmentSetting, validateUserEnvironmentPatch, type UserEnvironmentSetting } from '../domain'

export const USER_ENVIRONMENT_SETTING_KEY = 'user_environment'

export function readUserEnvironmentSetting(db: DbInstance): UserEnvironmentSetting {
  try { return parseUserEnvironmentSetting(getDesktopSetting(db, USER_ENVIRONMENT_SETTING_KEY)) } catch { return parseUserEnvironmentSetting(null) }
}

/** Strict patch (`UserEnvironmentSettingError`), stored; answers the effective setting. */
export function writeUserEnvironmentSetting(db: DbInstance, patch: unknown): UserEnvironmentSetting {
  const next = validateUserEnvironmentPatch(patch)
  setDesktopSetting(db, USER_ENVIRONMENT_SETTING_KEY, JSON.stringify(next))
  return next
}

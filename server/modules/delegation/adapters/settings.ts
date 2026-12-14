/**
 * App-wide delegation settings in `desktop_settings` (one JSON value; absent =
 * the defaults, so nothing is configured to start). No migration: the table is
 * a key/value store.
 */
import type { DbInstance } from '../../../db'
import { DELEGATION_DEFAULTS, normalizeDelegationSettings, validateDelegationSettingsPatch, type DelegationSettings } from '../domain'

export const DELEGATION_SETTINGS_KEY = 'delegation_settings'

function readRaw(db: DbInstance): unknown {
  try {
    const row = db.prepare('SELECT value FROM desktop_settings WHERE key = ?').get(DELEGATION_SETTINGS_KEY) as { value: string } | undefined
    return row ? JSON.parse(row.value) as unknown : null
  } catch {
    return null
  }
}

export function readDelegationSettings(db: DbInstance): DelegationSettings {
  return normalizeDelegationSettings(readRaw(db))
}

/** Which keys the person set (the rest are defaults). */
export function delegationSettingsSources(db: DbInstance): Record<keyof DelegationSettings, 'default' | 'app'> {
  const raw = readRaw(db)
  const stored = raw && typeof raw === 'object' ? raw as Record<string, unknown> : {}
  const effective = normalizeDelegationSettings(stored)
  const source = (key: keyof DelegationSettings) => key in stored && effective[key] === stored[key] ? 'app' as const : 'default' as const
  return { maxConcurrentSteps: source('maxConcurrentSteps'), defaultBudgetUsd: source('defaultBudgetUsd'), autoIntegrate: source('autoIntegrate'), preHandOffCheck: source('preHandOffCheck'), preHandOffReview: source('preHandOffReview') }
}

/** Validates the patch strictly and stores the merged value; answers the effective settings. */
export function writeDelegationSettings(db: DbInstance, patch: unknown): DelegationSettings {
  const changes = validateDelegationSettingsPatch(patch)
  const stored = readRaw(db)
  const next = { ...(stored && typeof stored === 'object' ? stored as Record<string, unknown> : {}), ...changes }
  // A value equal to the default is removed, so the default can move later.
  for (const key of Object.keys(next) as Array<keyof DelegationSettings>) if (next[key] === DELEGATION_DEFAULTS[key]) delete next[key]
  db.prepare('INSERT OR REPLACE INTO desktop_settings (key, value) VALUES (?, ?)').run(DELEGATION_SETTINGS_KEY, JSON.stringify(next))
  return normalizeDelegationSettings(next)
}

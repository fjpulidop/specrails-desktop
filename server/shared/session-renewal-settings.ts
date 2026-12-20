/**
 * Automatic session renewal settings (pure, shared by the app setting, the
 * project override, the policy and the MCP). A Core-session surface may renew
 * its agent session at a plan-step boundary once the session's context passes
 * a share of the window OR an absolute token count: cost scales with the tokens
 * every request re-reads, so a large window alone is no reason to keep going.
 *
 * Zero-config: on for Intent sessions, off for plain missions. The app value
 * and a project's override are partial objects over the defaults (absent keys
 * follow the level below them); `null` clears an override.
 */

type SessionRenewalMode = 'off' | 'step-boundary'

export interface SessionRenewalSettings {
  mode: SessionRenewalMode
  /** Renew once the context window is at least this full (percent). */
  atPercent: number
  /** ...or once the context holds at least this many tokens. */
  atTokens: number
}

/** An app value or a project override: only what it changes. */
export type SessionRenewalOverride = Partial<SessionRenewalSettings>

/** The Core-session surfaces that can renew (Intent first; plain missions stay off). */
export type SessionRenewalSurface = 'intent' | 'mission'

export const SESSION_RENEWAL_DEFAULTS: Readonly<SessionRenewalSettings> = Object.freeze({ mode: 'step-boundary', atPercent: 60, atTokens: 200_000 })

const SESSION_RENEWAL_BOUNDS = Object.freeze({
  percent: { min: 10, max: 95 },
  tokens: { min: 20_000, max: 2_000_000 },
})

export class SessionRenewalSettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionRenewalSettingsError'
  }
}

const KEYS = new Set(['mode', 'atPercent', 'atTokens'])

/**
 * Strict parse of an app value or project override. `null` clears it (returns
 * null); unknown keys, a bad mode or out-of-range numbers throw.
 */
export function parseSessionRenewalSetting(value: unknown): SessionRenewalOverride | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SessionRenewalSettingsError('sessionRenewal must be an object or null')
  const input = value as Record<string, unknown>
  for (const key of Object.keys(input)) if (!KEYS.has(key)) throw new SessionRenewalSettingsError(`sessionRenewal.${key} is not a setting (mode, atPercent, atTokens)`)
  const out: SessionRenewalOverride = {}
  if (input.mode !== undefined) {
    if (input.mode !== 'off' && input.mode !== 'step-boundary') throw new SessionRenewalSettingsError("sessionRenewal.mode must be 'off' or 'step-boundary'")
    out.mode = input.mode
  }
  if (input.atPercent !== undefined) {
    const { min, max } = SESSION_RENEWAL_BOUNDS.percent
    if (typeof input.atPercent !== 'number' || !Number.isInteger(input.atPercent) || input.atPercent < min || input.atPercent > max) {
      throw new SessionRenewalSettingsError(`sessionRenewal.atPercent must be a whole number from ${min} to ${max}`)
    }
    out.atPercent = input.atPercent
  }
  if (input.atTokens !== undefined) {
    const { min, max } = SESSION_RENEWAL_BOUNDS.tokens
    if (typeof input.atTokens !== 'number' || !Number.isInteger(input.atTokens) || input.atTokens < min || input.atTokens > max) {
      throw new SessionRenewalSettingsError(`sessionRenewal.atTokens must be a whole number from ${min} to ${max}`)
    }
    out.atTokens = input.atTokens
  }
  return Object.keys(out).length ? out : null
}

/**
 * A stored value (JSON text): anything unreadable reads as "no override".
 * `resumeWith` (how a paused Intent resumed; earlier versions stored it) is
 * dropped, so an older value keeps its other keys.
 */
export function readSessionRenewalSetting(raw: string | null | undefined): SessionRenewalOverride | null {
  if (!raw) return null
  try {
    const value = JSON.parse(raw) as unknown
    if (value && typeof value === 'object' && !Array.isArray(value) && 'resumeWith' in value) {
      const { resumeWith: _earlier, ...rest } = value as Record<string, unknown>
      return parseSessionRenewalSetting(rest)
    }
    return parseSessionRenewalSetting(value)
  } catch { return null }
}

type SessionRenewalSource = 'default' | 'app' | 'project'

interface ResolvedSessionRenewal extends SessionRenewalSettings {
  /** Where each value came from. */
  source: Record<keyof SessionRenewalSettings, SessionRenewalSource>
}

/**
 * The effective settings of a surface: project override > app value > the
 * surface default. Plain missions are off in this version whatever the values
 * say (their renewal is the person's "Start fresh with a summary"); their
 * thresholds still resolve, so a forced renewal reports them.
 */
export function resolveSessionRenewal(input: { surface: SessionRenewalSurface; app?: SessionRenewalOverride | null; project?: SessionRenewalOverride | null }): ResolvedSessionRenewal {
  const pick = <K extends keyof SessionRenewalSettings>(key: K): [SessionRenewalSettings[K], SessionRenewalSource] => {
    if (input.project?.[key] !== undefined) return [input.project[key] as SessionRenewalSettings[K], 'project']
    if (input.app?.[key] !== undefined) return [input.app[key] as SessionRenewalSettings[K], 'app']
    return [SESSION_RENEWAL_DEFAULTS[key], 'default']
  }
  const [mode, modeSource] = pick('mode')
  const [atPercent, percentSource] = pick('atPercent')
  const [atTokens, tokensSource] = pick('atTokens')
  const missionOff = input.surface === 'mission'
  return {
    mode: missionOff ? 'off' : mode,
    atPercent,
    atTokens,
    source: { mode: missionOff ? 'default' : modeSource, atPercent: percentSource, atTokens: tokensSource },
  }
}

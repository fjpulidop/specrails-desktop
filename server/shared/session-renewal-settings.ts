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
 *
 * `resumeWith` is how a paused Intent's next session starts: from the
 * structured handoff Specrails builds when it pauses (`handoff`, the default,
 * no AI call) or by re-reading the persisted conversation (`history`).
 */

export type SessionRenewalMode = 'off' | 'step-boundary'

/** How a resumed Intent session is seeded: the handoff built at pause, or the conversation history. */
export type SessionResumeWith = 'handoff' | 'history'

export interface SessionRenewalSettings {
  mode: SessionRenewalMode
  /** Renew once the context window is at least this full (percent). */
  atPercent: number
  /** ...or once the context holds at least this many tokens. */
  atTokens: number
  /** How a paused Intent's next session starts (pause, restart, Back to Intent). */
  resumeWith: SessionResumeWith
}

/** An app value or a project override: only what it changes. */
export type SessionRenewalOverride = Partial<SessionRenewalSettings>

/** The Core-session surfaces that can renew (Intent first; plain missions stay off). */
export type SessionRenewalSurface = 'intent' | 'mission'

export const SESSION_RENEWAL_DEFAULTS: Readonly<SessionRenewalSettings> = Object.freeze({ mode: 'step-boundary', atPercent: 60, atTokens: 200_000, resumeWith: 'handoff' })

export const SESSION_RENEWAL_BOUNDS = Object.freeze({
  percent: { min: 10, max: 95 },
  tokens: { min: 20_000, max: 2_000_000 },
})

export class SessionRenewalSettingsError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'SessionRenewalSettingsError'
  }
}

const KEYS = new Set(['mode', 'atPercent', 'atTokens', 'resumeWith'])

/**
 * Strict parse of an app value or project override. `null` clears it (returns
 * null); unknown keys, a bad mode or out-of-range numbers throw.
 */
export function parseSessionRenewalSetting(value: unknown): SessionRenewalOverride | null {
  if (value === null) return null
  if (!value || typeof value !== 'object' || Array.isArray(value)) throw new SessionRenewalSettingsError('sessionRenewal must be an object or null')
  const input = value as Record<string, unknown>
  for (const key of Object.keys(input)) if (!KEYS.has(key)) throw new SessionRenewalSettingsError(`sessionRenewal.${key} is not a setting (mode, atPercent, atTokens, resumeWith)`)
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
  if (input.resumeWith !== undefined) {
    if (input.resumeWith !== 'handoff' && input.resumeWith !== 'history') throw new SessionRenewalSettingsError("sessionRenewal.resumeWith must be 'handoff' or 'history'")
    out.resumeWith = input.resumeWith
  }
  return Object.keys(out).length ? out : null
}

/** A stored value (JSON text): anything unreadable reads as "no override". */
export function readSessionRenewalSetting(raw: string | null | undefined): SessionRenewalOverride | null {
  if (!raw) return null
  try { return parseSessionRenewalSetting(JSON.parse(raw)) } catch { return null }
}

export type SessionRenewalSource = 'default' | 'app' | 'project'

export interface ResolvedSessionRenewal extends SessionRenewalSettings {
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
  const [resumeWith, resumeSource] = pick('resumeWith')
  const missionOff = input.surface === 'mission'
  return {
    mode: missionOff ? 'off' : mode,
    atPercent,
    atTokens,
    resumeWith,
    source: { mode: missionOff ? 'default' : modeSource, atPercent: percentSource, atTokens: tokensSource, resumeWith: resumeSource },
  }
}

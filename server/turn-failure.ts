/**
 * Why a turn ended for something that says nothing about the work and that passes: the same turn can run again later.
 * Read from what the provider's own CLI says, as provider-outage.ts does, or from why Core could not open it.
 */
import { classifyProviderLimit } from './provider-limit'
import { isProviderNetworkFailure, parseTurnFailure, providerOutageOf } from './provider-outage'

/** `quota`: its usage limit. `network`: no way to it. `provider`: it fails or says nothing. `signin`: it asks for a session. `engine`: nothing opens here. */
export type PassingFailure = 'quota' | 'network' | 'provider' | 'signin' | 'engine'
/** How a turn failed, as it is kept with it: why, when it passes, and what was said, in one line. */
export interface TurnFailed { why: PassingFailure | null; said: string }
/** What was said, as it is kept and shown. */
export const inOneLine = (said: string): string => said.replace(/\s+/g, ' ').trim().slice(0, 200)
export const turnFailed = (failed: { error?: string | null; failure?: unknown; code?: string | null }, why: PassingFailure | null = passingFailure(failed)): TurnFailed => ({ why, said: inOneLine(failed.error ?? '') })

// The words of Core's PROVIDER_AUTH_TEXT, which it only uses for its own runs.
const SIGNED_OUT = /\bFailed to authenticate\b|\bPlease run \/login\b|\bInvalid API key\b|\bauthentication_error\b|\bOAuth token (?:has )?(?:been )?(?:expired|revoked)\b|\bNot logged in\b|\bcodex login\b|\b(?:access token|authentication session) could not be refreshed\b|\bsecurity unlock-keychain\b/i
// Two agents of Claude Code that renew the session at once: the next one finds it renewed.
const NOT_NOW = /\bNo provider activity before the inactivity limit\b|\bmodel is at capacity\b|\bClaude Code process is refreshing it\b/i
/** Core or its host refused before any turn began. */
const NOT_OPENED: ReadonlySet<string> = new Set(['driver_unavailable', 'host_degraded', 'protocol_mismatch', 'journal_locked', 'flow_sessions_unavailable', 'not_started'])

/** What Core types since contract 6.1, which is not read again from what was said. Null: it does not pass by itself. */
const TYPED: Readonly<Record<string, PassingFailure | null>> = { limit: 'quota', signed_out: 'signin', not_installed: 'engine', not_started: 'engine', exited: null, refused: null }

export function passingFailure({ error, failure, code }: { error?: string | null; failure?: unknown; code?: string | null }): PassingFailure | null {
  const typed = parseTurnFailure(failure)
  if (typed && typed.kind in TYPED) return TYPED[typed.kind]!
  if (code && NOT_OPENED.has(code)) return 'engine'
  if (classifyProviderLimit(error ?? '')) return 'quota'
  if (isProviderNetworkFailure(failure, error)) return 'network'
  if (error && SIGNED_OUT.test(error)) return 'signin'
  return typed?.kind === 'provider_unavailable' || providerOutageOf(error) || (error && NOT_NOW.test(error)) ? 'provider' : null
}

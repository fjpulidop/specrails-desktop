/**
 * How a turn that failed is told to the person: a code, which every client says in their language (the `turn-end` rows of
 * README.md), and under it what the provider said last, without their secrets or the path of their home. Pure.
 */
import { stripHome } from '../../../mobile/mobile-redact'
import { passingFailure, type PassingFailure } from '../../../turn-failure'
import type { TurnFailure } from '../../agent-sessions'
import { redactProse } from '../../audit'

/** What is known of it. `code`: the one with which Core did not take the turn. `hasExited`: its program ended with nothing else said. */
export interface FailedTurn { error: string; code?: string; failure?: TurnFailure | null; hasExited?: boolean }
export interface FailedTurnEnd { code: string; detail: string | null }

const MAX_WORDS = 300

/** What Core types, since contract 6.1. An outage says besides whether it is of the network. */
const TYPED: ReadonlySet<string> = new Set(['signed_out', 'limit', 'refused', 'not_installed', 'not_started', 'exited'])
/** What is read from the words, for the Cores that type nothing else than an outage. */
const PASSING: Readonly<Record<PassingFailure, string>> = { quota: 'limit', network: 'no_network', provider: 'service_down', signin: 'signed_out', engine: 'not_started' }
const REFUSED = /\bviolate our Usage Policy\b|\banthropic\.com\/legal\/aup\b|\bflagged (?:as|for) (?:possibl|potential)/i
const EXITED = /^Provider process exited \(code/
/** Of Specrails, and say in English no more than the code does. */
const SAYS_NO_MORE = /^(?:The agent (?:did not start this turn \((?:crashed|delivery_failed)\)|turn \w+)\.|Could not start \w+|Could not deliver input: \w+ input is closed)$/

function codeOf({ error, code, failure, hasExited }: FailedTurn): string {
  if (code === 'policy_unenforceable') return code
  if (/A tool call produced no provider activity before the tool inactivity limit/i.test(error)) return 'tool_inactivity'
  if (/No provider activity before the inactivity limit/i.test(error)) return 'provider_inactivity'
  if (failure && TYPED.has(failure.kind)) return failure.kind
  if (REFUSED.test(error)) return 'refused'
  // Of what does not open, only this is the provider's program: the rest is the engine that Specrails runs it with.
  const why = passingFailure({ error, failure, ...(code === 'driver_unavailable' ? { code } : {}) })
  if (why) return PASSING[why]
  return hasExited || EXITED.test(error) ? 'exited' : 'other'
}

export function failedTurnEnd(failed: FailedTurn): FailedTurnEnd {
  const code = codeOf(failed)
  if (code === 'tool_inactivity' || code === 'provider_inactivity') return { code, detail: null }
  const said = failed.failure?.said ?? (code === 'not_installed' || SAYS_NO_MORE.test(failed.error) ? '' : failed.error)
  return { code, detail: providerWords(said) || null }
}

/** Some give the answer of their API as it came: what it says is its message. */
function sentenceOf(said: string): string {
  const start = said.indexOf('{')
  if (start < 0) return said
  try {
    const { error, message } = JSON.parse(said.slice(start)) as { error?: { message?: unknown } | string; message?: unknown }
    const sentence = (typeof error === 'object' ? error?.message : error) ?? message
    return typeof sentence === 'string' && sentence.trim() ? said.slice(0, start) + sentence : said
  } catch { return said }
}

/** The words of a provider for the person to read, in one line. */
export function providerWords(said: string, max = MAX_WORDS): string {
  const words = stripHome(redactProse(sentenceOf(said.slice(0, 8_000)))).replace(/\s+/g, ' ').trim()
  return words.length > max ? `${words.slice(0, max - 1).trimEnd()}…` : words
}

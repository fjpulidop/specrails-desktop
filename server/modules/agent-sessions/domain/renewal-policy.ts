/**
 * Automatic session renewal policy (pure). Desktop owns WHEN a Core session is
 * renewed and what the handoff carries (it owns the plan, cards and steps);
 * Core owns the context measurement and the session lifecycle. Surface- and
 * provider-neutral: any Core-session surface passes what it knows.
 *
 * A renewal is REQUESTED at a plan-step boundary once the session's context
 * passes the threshold (a share of the window or an absolute token count), or
 * forced. It is CARRIED OUT only at a safe point: no live turn, no turn the
 * agent runs on its own, no queued input and no live sub-agents. Until then
 * it is pending, and the caller re-checks when that work settles.
 */
import type { SessionRenewalSettings } from '../../../shared/session-renewal-settings'

export interface RenewalContext {
  /** Tokens in the context at the last request; null when unknown. */
  usedTokens: number | null
  /** The model's context window; null when unknown. */
  windowTokens: number | null
  /** Percent as already measured (wins over the tokens when given). */
  percent?: number | null
}

/** Work that would be lost or cut if the session were closed now. */
export interface RenewalLiveWork {
  /** A turn Desktop runs or is preparing (the conversation is reserved). */
  turn: boolean
  /** A turn the agent runs on its own in its session (continuation after sub-agents, policy). */
  backgroundTurn: boolean
  /** Input waiting to be delivered (it must run in the session it was written for). */
  queuedInputs: number
  /** Sub-agents still running in the session. */
  liveSubagents: number
}

/** What a pending renewal waits for, in the order they usually clear. */
export type RenewalWait = 'turn' | 'background-turn' | 'queued-input' | 'sub-agents'

export type RenewalTrigger =
  /** A plan step moved to completed. */
  | 'step-boundary'
  /** Live work settled (a turn, the session going idle, a delegated step): re-check a pending renewal. */
  | 'recheck'
  /** The person or an MCP client asked for a renewal now. */
  | 'force'

export interface RenewalInput {
  settings: Pick<SessionRenewalSettings, 'mode' | 'atPercent' | 'atTokens'>
  context: RenewalContext | null
  trigger: RenewalTrigger
  /** A renewal already pending for this session: `threshold` (requested at a boundary) or `forced`. */
  pending: 'threshold' | 'forced' | null
  live: RenewalLiveWork
}

export type RenewalDecision =
  | { kind: 'none'; reason: 'off' | 'no-boundary' | 'unmeasured' | 'below-threshold' }
  | { kind: 'pending'; reason: 'threshold' | 'forced'; waitsOn: RenewalWait[] }
  | { kind: 'renew'; reason: 'threshold' | 'forced' }

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

/** The context share in percent, or null when it cannot be known. */
export function renewalContextPercent(context: RenewalContext | null): number | null {
  if (!context) return null
  if (finite(context.percent)) return context.percent
  return finite(context.usedTokens) && finite(context.windowTokens) && context.windowTokens > 0
    ? Math.round((context.usedTokens / context.windowTokens) * 100)
    : null
}

/** True once the context is at or past either threshold (a measured fact; never estimated). */
export function renewalThresholdReached(settings: Pick<SessionRenewalSettings, 'atPercent' | 'atTokens'>, context: RenewalContext | null): boolean {
  if (!context) return false
  const percent = renewalContextPercent(context)
  if (percent !== null && percent >= settings.atPercent) return true
  return finite(context.usedTokens) && context.usedTokens >= settings.atTokens
}

/** What the session still runs, or [] when it is at a safe point. */
export function renewalWaitsOn(live: RenewalLiveWork): RenewalWait[] {
  const waits: RenewalWait[] = []
  if (live.turn) waits.push('turn')
  if (live.backgroundTurn) waits.push('background-turn')
  if (live.queuedInputs > 0) waits.push('queued-input')
  if (live.liveSubagents > 0) waits.push('sub-agents')
  return waits
}

/**
 * The policy table:
 * - forced (now or earlier) → renew at the next safe point, whatever the mode and context;
 * - mode off → nothing (a threshold request pending from before is dropped);
 * - a threshold request pending → renew at the next safe point;
 * - a re-check with nothing pending → nothing (only a step boundary requests);
 * - a step boundary: unmeasured or below both thresholds → nothing; else renew
 *   at once when safe, otherwise pending with what it waits on.
 */
export function decideRenewal(input: RenewalInput): RenewalDecision {
  const forced = input.trigger === 'force' || input.pending === 'forced'
  const at = (reason: 'threshold' | 'forced'): RenewalDecision => {
    const waitsOn = renewalWaitsOn(input.live)
    return waitsOn.length ? { kind: 'pending', reason, waitsOn } : { kind: 'renew', reason }
  }
  if (forced) return at('forced')
  if (input.settings.mode === 'off') return { kind: 'none', reason: 'off' }
  if (input.pending === 'threshold') return at('threshold')
  if (input.trigger !== 'step-boundary') return { kind: 'none', reason: 'no-boundary' }
  if (!input.context || (renewalContextPercent(input.context) === null && !finite(input.context.usedTokens))) return { kind: 'none', reason: 'unmeasured' }
  if (!renewalThresholdReached(input.settings, input.context)) return { kind: 'none', reason: 'below-threshold' }
  return at('threshold')
}

/**
 * The mission delivery supervisor: a cheap periodic check of every live
 * mission that makes sure a message never sits forever between Desktop and
 * Core. Pure rules here; the mission manager gathers the facts every
 * {@link SUPERVISOR_INTERVAL_MS} and applies the action.
 *
 * - A Desktop turn whose input Core is not running (still parked, accepted but
 *   never started, or a turn Core already finished) while Core runs no turn
 *   for {@link STUCK_AFTER_MS}: heal it (the runner sends a parked input now,
 *   or settles), then the queue drains.
 * - Pending input with no turn holding the mission (a lost drain): deliver it.
 * - Steers waiting while the agent runs a turn of its own: deliver them into it.
 *
 * Every heal that changed something leaves one quiet system row in the
 * mission and is readable in MCP v2 (`supervisor` in the mission's state).
 */
import type { CoreTurnProbe } from './core-session-runner'

export const SUPERVISOR_INTERVAL_MS = 15_000
/** How long Desktop may hold a turn Core does not run before the supervisor heals it. */
export const STUCK_AFTER_MS = 60_000
/** An input still parked behind a deferred prompt this long is released (the runner's own grace normally does it). */
export const PARKED_PROMPT_MS = 10_000

export interface SupervisorFacts {
  now: number
  /** Desktop holds a turn: its runner's probe (null for legacy transports, which have their own timeouts). */
  desktopTurn: { probe: CoreTurnProbe | null } | null
  /** Desktop is preparing a turn or writing a summary (the drain owns the queue). */
  reserved: boolean
  /** Core runs a turn the agent started on its own. */
  agentTurn: boolean
  /** The projected Core phase of the mission's sessions (null: never ran in Core). */
  corePhase: 'idle' | 'turn' | 'background' | null
  /** Queued input: total, and steers not yet handed to any transport. */
  pending: { total: number; steersWaiting: number }
  /** Since when (epoch ms) the current suspicion holds; null when none was recorded. */
  suspectSince: number | null
}

export type SupervisorAction =
  | { kind: 'heal-turn'; why: 'parked-prompt' | 'not-running' }
  | { kind: 'drain' }
  | { kind: 'deliver-steers' }

export interface SupervisorDecision {
  action: SupervisorAction | null
  /** The suspicion to remember for the next tick (null clears it). */
  suspectSince: number | null
}

/** What to do for one mission now. Pure. */
export function superviseMission(facts: SupervisorFacts): SupervisorDecision {
  const probe = facts.desktopTurn?.probe ?? null
  if (facts.desktopTurn) {
    if (!probe || probe.stage === 'settled' || probe.stage === 'opening') return { action: null, suspectSince: null }
    if (probe.stage === 'awaiting-prompt') {
      return facts.now - probe.stageSince >= PARKED_PROMPT_MS
        ? { action: { kind: 'heal-turn', why: 'parked-prompt' }, suspectSince: null }
        : { action: null, suspectSince: null }
    }
    // Core runs a turn (ours, or one ahead of ours): nothing is stuck.
    if (facts.corePhase === 'turn' || facts.agentTurn) return { action: null, suspectSince: null }
    // Desktop holds the turn while Core runs nothing: give it STUCK_AFTER_MS, then heal.
    const since = facts.suspectSince ?? facts.now
    return facts.now - since >= STUCK_AFTER_MS
      ? { action: { kind: 'heal-turn', why: 'not-running' }, suspectSince: null }
      : { action: null, suspectSince: since }
  }
  if (facts.reserved || facts.pending.total === 0) return { action: null, suspectSince: null }
  if (facts.agentTurn) return { action: facts.pending.steersWaiting > 0 ? { kind: 'deliver-steers' } : null, suspectSince: null }
  // Nothing holds the mission, yet input waits: its drain was lost. Deliver it.
  return { action: { kind: 'drain' }, suspectSince: null }
}

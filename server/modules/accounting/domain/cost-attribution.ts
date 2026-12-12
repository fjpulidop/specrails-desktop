import { distributeIntByWeight } from '../../../util/distribute-int'

/**
 * Who spent a Core session turn's cost.
 *
 * A provider-native sub-agent (Claude's Task agents) runs inside its parent's
 * provider process, so its spend is folded into the parent session's cost: Core
 * reports each turn's cost as the delta of the provider's session-cumulative
 * figure since the previous priced turn, while the turn's tokens are the main
 * thread's own. Every background sub-agent therefore lands on whichever turn
 * happens to settle next (a 0-minute continuation turn reporting $23).
 *
 * The turn's reported cost stays the authoritative total. Its own share is
 * bounded by pricing its own tokens with the rate card; what the main thread
 * cannot have spent (the residual) is carved out to the sub-agents that ran in
 * the turn's accrual window, in proportion to the tokens they reported there.
 * Shares are estimates and are flagged so; together with the turn's own share
 * they always sum exactly to the reported figure (integer micro-dollars,
 * largest remainder), so nothing is double counted and totals reconcile with
 * the provider (COST-ACCOUNTING-AUDIT ground truth: sub-agent usage gaps).
 */

export const MICROS_PER_USD = 1_000_000

export function toMicros(usd: number): number {
  return Math.round(usd * MICROS_PER_USD)
}

export function fromMicros(micros: number): number {
  return micros / MICROS_PER_USD
}

/** A sub-agent's usage reports since the session's previous priced turn. */
export interface MeteredWindow {
  subagentId: string
  /** Sum of the reported sizes (tokens per request); the weight of its share. */
  tokens: number
  /** Number of usage reports (≈ provider requests). */
  calls: number
}

export interface TurnCostInput {
  /** Turn cost as Core reported it (USD); null when the provider reported none. */
  reportedCostUsd: number | null
  /** Core estimated that figure itself (no billed cost to carve from). */
  costEstimated: boolean
  /**
   * The most the turn's own tokens can cost on the rate card (highest cache
   * write tier); null when the model is not on the rate card.
   */
  ownCeilingUsd: number | null
  windows: readonly MeteredWindow[]
}

export type AttributionOutcome =
  /** Residual carved out to the sub-agents of the window. */
  | 'carved'
  /** No cost reported: the window stays open for the next priced turn. */
  | 'unreported'
  /** The turn's cost is an estimate; nothing billed to split. */
  | 'estimated'
  /** No included sub-agent reported usage in the window. */
  | 'no-subagents'
  /** The turn's own tokens cannot be priced: the whole cost stays on the turn. */
  | 'unpriced'
  /** The main thread alone can explain the reported cost. */
  | 'no-residual'

export interface SubagentShare extends MeteredWindow {
  micros: number
}

export interface TurnCostAttribution {
  outcome: AttributionOutcome
  reportedMicros: number | null
  /** The turn's own share (reported − Σ shares); null when unreported. */
  ownMicros: number | null
  shares: SubagentShare[]
  /**
   * The window's spend is inside this turn's figure, so the meters advance.
   * False only when the provider reported no cost (the next delta holds it).
   */
  settlesWindow: boolean
}

export function attributeTurnCost(input: TurnCostInput): TurnCostAttribution {
  if (input.reportedCostUsd === null || !Number.isFinite(input.reportedCostUsd)) {
    return { outcome: 'unreported', reportedMicros: null, ownMicros: null, shares: [], settlesWindow: false }
  }
  const reportedMicros = toMicros(input.reportedCostUsd)
  const whole = (outcome: AttributionOutcome): TurnCostAttribution => ({ outcome, reportedMicros, ownMicros: reportedMicros, shares: [], settlesWindow: true })
  if (input.costEstimated) return whole('estimated')
  const windows = input.windows.filter((window) => window.calls > 0)
  if (windows.length === 0) return whole('no-subagents')
  if (input.ownCeilingUsd === null || !Number.isFinite(input.ownCeilingUsd)) return whole('unpriced')
  const residual = reportedMicros - toMicros(input.ownCeilingUsd)
  if (residual <= 0) return whole('no-residual')
  const split = distributeIntByWeight(residual, windows.map((window) => window.tokens))
  const shares = windows.map((window, index) => ({ ...window, micros: split[index] ?? 0 }))
  return { outcome: 'carved', reportedMicros, ownMicros: reportedMicros - residual, shares, settlesWindow: true }
}

// ─── Efficiency metrics (pure) ────────────────────────────────────────────────

export interface ConversationMessage {
  role: string
  /** Who started the turn that wrote an assistant message (null: a user turn of an older row). */
  origin: string | null
  /** Epoch milliseconds. */
  atMs: number
}

/**
 * User message → first assistant reply of a user turn, in milliseconds. A
 * queued message waits for the next reply too; a reply of a background
 * (sub-agent or system) turn is not an answer. Messages still unanswered are
 * not samples.
 */
export function replyLatencies(messages: readonly ConversationMessage[]): number[] {
  const out: number[] = []
  let waiting: number[] = []
  for (const message of messages) {
    if (message.role === 'user') waiting.push(message.atMs)
    else if (message.role === 'assistant' && (message.origin === null || message.origin === 'user') && waiting.length > 0) {
      for (const sent of waiting) out.push(Math.max(0, message.atMs - sent))
      waiting = []
    }
  }
  return out
}

export interface TurnContextSample {
  coreSessionId: string
  /** Prompt size of the turn's newest main-agent request; null when not measured. */
  contextTokens: number | null
  /** Core's own compaction flag; null when not reported. */
  compacted: boolean | null
}

/** A context this much smaller than the previous turn's, with no flag, was compacted. */
export const COMPACTION_DROP_RATIO = 0.6

/**
 * Compactions over a session's turns, in order. Core's flag is authoritative;
 * without it a context that shrank by more than 40% between consecutive turns
 * of the same session counts as a detected compaction (`detected`).
 */
export function countCompactions(turns: readonly TurnContextSample[]): { reported: number; detected: number } {
  let reported = 0, detected = 0
  const previous = new Map<string, number>()
  for (const turn of turns) {
    const before = previous.get(turn.coreSessionId)
    if (turn.compacted === true) reported += 1
    else if (turn.compacted === null && before !== undefined && turn.contextTokens !== null && turn.contextTokens < before * COMPACTION_DROP_RATIO) detected += 1
    if (turn.contextTokens !== null) previous.set(turn.coreSessionId, turn.contextTokens)
  }
  return { reported, detected }
}

/**
 * Turn telemetry: one compact, agent-facing line on the USER turn (never the
 * byte-stable system prompt) so a long-running agent sees what its own work
 * costs and when to delegate. Surface- and provider-neutral: missions, Intent
 * and any other conversational session pass what they know; unknown facts are
 * simply left out. Pure.
 *
 * The values are the only volatile part of a turn's context, so they are
 * rounded (whole minutes, cost to the cent below $1, a tenth below $10, else
 * whole dollars; context down to a multiple of 5%) and the line goes last in
 * Desktop's part of the turn (docs/internals/prompt-caching.md).
 *
 * Example: `Telemetry: turn 12m | mission $41 | context 60% of 200k over half: delegate | sub-agents 2 live`
 */

export interface TurnTelemetryInput {
  /** When the running turn started (a message delivered into it); omit for a new turn. */
  turnStartedAt?: string | number | Date | null
  /** Now (injected for tests). */
  now: string | number | Date
  /** Provider-billed (or estimated) cost of the mission so far, USD. */
  missionCostUsd?: number | null
  /** The cost is an estimate, not billed (keeps the distinction visible). */
  costEstimated?: boolean
  /** Context used at the last request and the model's window, tokens. */
  contextTokens?: number | null
  contextWindowTokens?: number | null
  /** Context percent as already measured (wins over tokens when given). */
  contextPercent?: number | null
  /** Sub-agents still running in this session. */
  liveSubagents?: number | null
}

/** Context share at which the line tells the agent to delegate (persona: "about half"). */
export const CONTEXT_DELEGATE_PERCENT = 50

function epoch(value: string | number | Date): number {
  return value instanceof Date ? value.getTime() : typeof value === 'number' ? value : Date.parse(value)
}

/** `45s`, `12m 4s`, `3h 2m`. */
export function formatElapsed(ms: number): string {
  const seconds = Math.max(0, Math.floor(ms / 1000))
  if (seconds < 60) return `${seconds}s`
  const minutes = Math.floor(seconds / 60)
  if (minutes < 60) return `${minutes}m ${seconds % 60}s`
  return `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** Whole minutes: `<1m`, `12m`, `3h 2m`. */
function elapsedMinutes(ms: number): string {
  const minutes = Math.max(0, Math.floor(ms / 60_000))
  if (minutes < 1) return '<1m'
  return minutes < 60 ? `${minutes}m` : `${Math.floor(minutes / 60)}h ${minutes % 60}m`
}

/** `$0.41`, `$3.2`, `$41`. */
function dollars(usd: number): string {
  return usd < 1 ? usd.toFixed(2) : usd < 10 ? usd.toFixed(1) : String(Math.round(usd))
}

function tokens(value: number): string {
  return value >= 1_000_000 ? `${(value / 1_000_000).toFixed(1).replace(/\.0$/, '')}M` : value >= 1000 ? `${Math.round(value / 1000)}k` : String(value)
}

const finite = (value: number | null | undefined): value is number => typeof value === 'number' && Number.isFinite(value)

/** The telemetry line, or null when nothing is known. */
export function buildTurnTelemetryLine(input: TurnTelemetryInput): string | null {
  const parts: string[] = []
  if (input.turnStartedAt !== undefined && input.turnStartedAt !== null) {
    const started = epoch(input.turnStartedAt)
    const now = epoch(input.now)
    if (Number.isFinite(started) && Number.isFinite(now)) parts.push(`turn ${elapsedMinutes(now - started)}`)
  }
  if (finite(input.missionCostUsd) && input.missionCostUsd >= 0) {
    parts.push(`mission ${input.costEstimated ? '~' : ''}$${dollars(input.missionCostUsd)}`)
  }
  const percent = finite(input.contextPercent)
    ? Math.round(input.contextPercent)
    : finite(input.contextTokens) && finite(input.contextWindowTokens) && input.contextWindowTokens > 0
      ? Math.round((input.contextTokens / input.contextWindowTokens) * 100)
      : null
  if (percent !== null) {
    // Shown down to a multiple of 5; the delegate threshold reads the measured value.
    const window = finite(input.contextWindowTokens) && input.contextWindowTokens > 0 ? ` of ${tokens(input.contextWindowTokens)}` : ''
    parts.push(`context ${Math.max(0, Math.floor(percent / 5) * 5)}%${window}${percent >= CONTEXT_DELEGATE_PERCENT ? ' over half: delegate' : ''}`)
  }
  if (finite(input.liveSubagents) && input.liveSubagents > 0) parts.push(`sub-agents ${input.liveSubagents} live`)
  return parts.length ? `Telemetry: ${parts.join(' | ')}` : null
}

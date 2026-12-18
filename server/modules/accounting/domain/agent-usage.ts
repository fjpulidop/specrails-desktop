/**
 * Consumption by agent (pure): tokens by kind in one meaning for every
 * provider, and what a provider reported in total but never itemized.
 *
 * `inputTokens` is fresh input only — never cache reads or writes — and output
 * includes reasoning (Core contract 5.26 `TokenCounts`). `null` means "not
 * reported", never zero; sums stay `null` only when every part is unknown.
 * Nothing here estimates a token.
 */

export interface UsageTokens {
  inputTokens: number | null
  cacheReadTokens: number | null
  cacheWriteTokens: number | null
  outputTokens: number | null
}

export const TOKEN_KINDS = ['inputTokens', 'cacheReadTokens', 'cacheWriteTokens', 'outputTokens'] as const
export type TokenKind = (typeof TOKEN_KINDS)[number]

export const NO_TOKENS: UsageTokens = Object.freeze({ inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null })

const finite = (value: unknown): number | null => (typeof value === 'number' && Number.isFinite(value) && value >= 0 ? value : null)

/** Sum by kind; a kind is null only when it is null in every part. */
export function addTokens(...parts: ReadonlyArray<UsageTokens | null | undefined>): UsageTokens {
  const total: Record<TokenKind, number | null> = { inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null }
  for (const part of parts) {
    if (!part) continue
    for (const kind of TOKEN_KINDS) {
      const value = finite(part[kind])
      if (value !== null) total[kind] = (total[kind] ?? 0) + value
    }
  }
  return total
}

/** True when at least one kind is known. */
export function hasTokens(tokens: UsageTokens | null | undefined): tokens is UsageTokens {
  return !!tokens && TOKEN_KINDS.some((kind) => finite(tokens[kind]) !== null)
}

/**
 * The work an agent did beyond re-reading its cache: fresh input + cache
 * writes + output. The headline figure, because cache reads repeat the same
 * context on every request (×5–×20) and cost a tenth of fresh input.
 */
export function processedTokens(tokens: UsageTokens): number | null {
  const parts = [tokens.inputTokens, tokens.cacheWriteTokens, tokens.outputTokens].map(finite)
  return parts.every((part) => part === null) ? null : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
}

/** Every kind, cache reads included. */
export function allTokens(tokens: UsageTokens): number | null {
  const parts = TOKEN_KINDS.map((kind) => finite(tokens[kind]))
  return parts.every((part) => part === null) ? null : parts.reduce<number>((sum, part) => sum + (part ?? 0), 0)
}

/**
 * A provider's raw figures in the common meaning. Claude reports input
 * exclusive of the cache; OpenAI-style providers (Codex included) count cached
 * input inside `inputTokens`, so the cached part is taken out.
 */
export function normalizeTokens(raw: { inputTokens?: number | null; cacheReadTokens?: number | null; cacheWriteTokens?: number | null; outputTokens?: number | null }, inputIncludesCacheReads: boolean): UsageTokens {
  const input = finite(raw.inputTokens)
  const cacheRead = finite(raw.cacheReadTokens)
  return {
    inputTokens: input === null ? null : inputIncludesCacheReads ? Math.max(0, input - (cacheRead ?? 0)) : input,
    cacheReadTokens: cacheRead,
    cacheWriteTokens: finite(raw.cacheWriteTokens),
    outputTokens: finite(raw.outputTokens),
  }
}

/** A stored `TokenCounts` (free-form JSON column), validated. */
export function parseTokenCounts(value: unknown): UsageTokens | null {
  if (!value || typeof value !== 'object') return null
  const record = value as Record<string, unknown>
  const tokens: UsageTokens = {
    inputTokens: finite(record.inputTokens),
    cacheReadTokens: finite(record.cacheReadTokens),
    cacheWriteTokens: finite(record.cacheWriteTokens),
    outputTokens: finite(record.outputTokens),
  }
  return hasTokens(tokens) ? tokens : null
}

/**
 * What the provider reported for every agent of a session but never itemized:
 * `allAgents` (Claude's total of every request) minus the main agent's own
 * turns and the sub-agents' itemized consumption. It holds the sub-agents'
 * output (Claude streams a partial output count per sub-agent request), a
 * foreground sub-agent's last answer (not always streamed) and the CLI's
 * auxiliary calls (titles, summaries). Never negative: a live sub-agent can be
 * itemized before the turn that will include it in `allAgents` has closed.
 */
export function unitemizedTokens(allAgents: UsageTokens, main: UsageTokens, subagents: UsageTokens): UsageTokens {
  const out: Record<TokenKind, number | null> = { inputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, outputTokens: null }
  for (const kind of TOKEN_KINDS) {
    const all = finite(allAgents[kind])
    if (all === null) continue
    out[kind] = Math.max(0, all - (finite(main[kind]) ?? 0) - (finite(subagents[kind]) ?? 0))
  }
  return out
}

/** At or above this share of a window the main agent warns; at the second it is at risk. */
export const CONTEXT_WARNING_PERCENT = 75
export const CONTEXT_DANGER_PERCENT = 90

export type ContextLevel = 'normal' | 'warning' | 'danger' | 'unknown'

export function contextLevel(percent: number | null | undefined): ContextLevel {
  if (typeof percent !== 'number' || !Number.isFinite(percent)) return 'unknown'
  if (percent >= CONTEXT_DANGER_PERCENT) return 'danger'
  if (percent >= CONTEXT_WARNING_PERCENT) return 'warning'
  return 'normal'
}

export function contextPercentOf(used: number | null | undefined, window: number | null | undefined): number | null {
  if (typeof used !== 'number' || typeof window !== 'number' || !(window > 0) || used < 0) return null
  return Math.round((used / window) * 100)
}

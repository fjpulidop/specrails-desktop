/**
 * What-if pricing (CD5): "price the last N days with this model instead".
 *
 * Re-prices RECORDED token usage with the local rate card (`pricing.ts`). The
 * answer is an estimate on both sides (the current model is re-priced the same
 * way, so the delta compares like with like) and is never shown as billed.
 * A model with no rate-card entry is reported as `noPricing` — never guessed.
 * Recorded usage is per invocation (provider + model), so the source is a
 * `provider:model` bucket.
 *
 * A long-context price goes by the prompt of each request, and a row holds the sums
 * of a run. How full an agent turn left its context is beside its cost
 * (`agent_turn_costs`), and it is priced by that; any other run, at the standard
 * rates. Both sides alike.
 *
 * Two ledgers feed it: the project's own `ai_invocations` and the agent turns
 * pinned to the project in the desktop DB (`agent_invocations`: missions and
 * the Specs they build, most of the spend). An agent turn without a model
 * cannot be re-priced as any model, so it is counted apart (`unattributed`),
 * never as zero; one without recorded tokens is a skipped invocation.
 */
import type { DbInstance } from '../../../db'
import { PRICING, estimateCostUsd, resolvePriceEntry } from './pricing'

const WHAT_IF_DEFAULT_DAYS = 30
const WHAT_IF_MAX_DAYS = 365

interface ModelRef { provider: string; model: string }

interface WhatIfSource extends ModelRef {
  invocations: number
  /** Of `invocations`, the agent turns (missions and their Specs) from the desktop ledger. */
  agentInvocations: number
  /** Recorded cost (billed + estimated) of those invocations; null when none carries a cost. */
  recordedUsd: number | null
  /** Whether the rate card can price this model (so it can be the "from" side of a delta). */
  priced: boolean
}

interface WhatIfResult {
  from: ModelRef
  to: ModelRef
  days: number
  invocations: number
  /** Of `invocations`, the agent turns (missions and their Specs) from the desktop ledger. */
  agentInvocations: number
  /** Invocations with recorded token usage (the ones that could be re-priced). */
  repriced: number
  /** Invocations without usable usage or price on the current model: left out of both estimates. */
  skipped: number
  tokens: { in: number; out: number; cacheRead: number; cacheCreate: number }
  /** Recorded cost of the same invocations (provider-reported plus estimated). Not an input to the delta. */
  recordedUsd: number | null
  estimateCurrentUsd: number | null
  estimateWhatIfUsd: number | null
  /** estimateWhatIf − estimateCurrent, in cents precision; null when either side is unpriced. */
  deltaUsd: number | null
  /** Which side the rate card cannot price, if any. */
  noPricing: { side: 'from' | 'to'; provider: string; model: string } | null
}

interface WhatIfOverview {
  days: number
  sources: WhatIfSource[]
  /**
   * Invocations in the window that recorded no model (from either ledger): they
   * cannot be re-priced, so they are in no source and no estimate.
   */
  unattributed: { invocations: number; agentInvocations: number; recordedUsd: number | null }
  /** Whether the agent ledger (missions and their Specs) was read; `unavailable` means only the project's own ledger counted. */
  agentLedger: 'included' | 'unavailable'
  /** Every provider:model the rate card can price (the possible "to" sides). */
  targets: ModelRef[]
  result: WhatIfResult | null
}

/** Round once, at the end: summing per-invocation cents would zero out many small calls. */
const toUsd = (usd: number): number => Math.round(usd * 100) / 100

export function listPricedModels(): ModelRef[] {
  return Object.keys(PRICING).map((key) => {
    const at = key.indexOf(':')
    return { provider: key.slice(0, at), model: key.slice(at + 1) }
  })
}

export function hasPricing(ref: ModelRef): boolean {
  return resolvePriceEntry(ref.provider, ref.model) !== undefined
}

interface Row {
  provider: string; model: string | null; tokens_in: number | null; tokens_out: number | null
  tokens_cache_read: number | null; tokens_cache_create: number | null; total_cost_usd: number | null
  /** Rows of the agent ledger only: null when Core did not measure the turn. */
  context_tokens?: number | null
  /** Set on rows read from the agent ledger. */
  agent?: true
}

const COLUMNS = `COALESCE(provider, 'claude') AS provider, NULLIF(model, '') AS model, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create, total_cost_usd`
const SELECT = `SELECT ${COLUMNS} FROM ai_invocations WHERE project_id = ? AND started_at >= ?`
/** The turn behind a row is the one of its conversation with the very same tokens: a person's turns carry ids of their own. */
const CONTEXT_TOKENS = `(SELECT MAX(MIN(t.context_tokens, COALESCE(t.context_window, t.context_tokens))) FROM agent_turn_costs t
  WHERE t.conversation_id = a.conversation_id AND t.tokens_in IS a.tokens_in AND t.tokens_out IS a.tokens_out
    AND t.tokens_cache_read IS a.tokens_cache_read AND t.tokens_cache_create IS a.tokens_cache_create)`
const SELECT_AGENT = `SELECT ${COLUMNS}, ${CONTEXT_TOKENS} AS context_tokens FROM agent_invocations a WHERE project_id = ? AND started_at >= ?`

/** The agent turns pinned to the project; null when the desktop ledger cannot be read. */
function agentRows(agentLedgerDb: DbInstance | undefined, projectId: string, since: string): Row[] | null {
  if (!agentLedgerDb || typeof agentLedgerDb.prepare !== 'function') return null
  try {
    return (agentLedgerDb.prepare(SELECT_AGENT).all(projectId, since) as Row[]).map((row) => ({ ...row, agent: true as const }))
  } catch (error) {
    console.warn('[what-if] agent ledger unavailable; only the project ledger is re-priced:', error instanceof Error ? error.message : error)
    return null
  }
}

interface WhatIfOptions {
  now?: Date
  /** The desktop DB whose `agent_invocations` holds the agent turns pinned to the project. */
  agentLedgerDb?: DbInstance
}

export function clampDays(raw: unknown): number {
  const value = typeof raw === 'string' ? parseInt(raw, 10) : typeof raw === 'number' ? Math.trunc(raw) : NaN
  return Number.isFinite(value) && value >= 1 ? Math.min(value, WHAT_IF_MAX_DAYS) : WHAT_IF_DEFAULT_DAYS
}

export function computeWhatIf(db: DbInstance, projectId: string, days: number, pair: { from: ModelRef; to: ModelRef } | null, options: WhatIfOptions = {}): WhatIfOverview {
  const now = options.now ?? new Date()
  const since = new Date(now.getTime() - days * 86_400_000).toISOString()
  const agents = agentRows(options.agentLedgerDb, projectId, since)
  const all = [...db.prepare(SELECT).all(projectId, since) as Row[], ...(agents ?? [])]
  const rows = all.filter((row) => row.model !== null)

  const unattributed = { invocations: 0, agentInvocations: 0, cost: 0, anyCost: false }
  for (const row of all) {
    if (row.model !== null) continue
    unattributed.invocations++
    if (row.agent) unattributed.agentInvocations++
    if (row.total_cost_usd != null) { unattributed.cost += row.total_cost_usd; unattributed.anyCost = true }
  }

  const buckets = new Map<string, WhatIfSource & { cost: number; anyCost: boolean }>()
  for (const row of rows) {
    const key = `${row.provider}:${row.model}`
    const bucket = buckets.get(key) ?? { provider: row.provider, model: row.model as string, invocations: 0, agentInvocations: 0, recordedUsd: null, priced: hasPricing({ provider: row.provider, model: row.model as string }), cost: 0, anyCost: false }
    bucket.invocations++
    if (row.agent) bucket.agentInvocations++
    if (row.total_cost_usd != null) { bucket.cost += row.total_cost_usd; bucket.anyCost = true }
    buckets.set(key, bucket)
  }
  const sources: WhatIfSource[] = [...buckets.values()]
    .map(({ cost, anyCost, ...rest }) => ({ ...rest, recordedUsd: anyCost ? toUsd(cost) : null }))
    .sort((a, b) => (b.recordedUsd ?? 0) - (a.recordedUsd ?? 0) || b.invocations - a.invocations)

  let result: WhatIfResult | null = null
  if (pair) {
    const { from, to } = pair
    const mine = rows.filter((row) => row.provider === from.provider && row.model === from.model)
    const tokens = { in: 0, out: 0, cacheRead: 0, cacheCreate: 0 }
    let current = 0, whatIf = 0, repriced = 0, recorded = 0, anyRecorded = false
    for (const row of mine) {
      if (row.total_cost_usd != null) { recorded += row.total_cost_usd; anyRecorded = true }
      const usage = { tokens_in: row.tokens_in ?? 0, tokens_out: row.tokens_out ?? 0, tokens_cache_read: row.tokens_cache_read ?? 0, tokens_cache_create: row.tokens_cache_create ?? 0 }
      tokens.in += usage.tokens_in; tokens.out += usage.tokens_out; tokens.cacheRead += usage.tokens_cache_read; tokens.cacheCreate += usage.tokens_cache_create
      const measured = { ...usage, ...(row.context_tokens ? { prompt_range: { first: row.context_tokens, largest: row.context_tokens } } : {}) }
      const was = estimateCostUsd(from.provider, from.model, measured)
      const would = estimateCostUsd(to.provider, to.model, measured)
      if (was === null || would === null) continue
      current += was; whatIf += would; repriced++
    }
    const fromPriced = hasPricing(from)
    const toPriced = hasPricing(to)
    const noPricing = !toPriced ? { side: 'to' as const, ...to } : !fromPriced ? { side: 'from' as const, ...from } : null
    result = {
      from, to, days,
      invocations: mine.length,
      agentInvocations: mine.filter((row) => row.agent).length,
      repriced,
      skipped: mine.length - repriced,
      tokens,
      recordedUsd: anyRecorded ? toUsd(recorded) : null,
      estimateCurrentUsd: noPricing ? null : toUsd(current),
      estimateWhatIfUsd: noPricing ? null : toUsd(whatIf),
      deltaUsd: noPricing ? null : toUsd(whatIf - current),
      noPricing,
    }
  }
  return {
    days, sources,
    unattributed: { invocations: unattributed.invocations, agentInvocations: unattributed.agentInvocations, recordedUsd: unattributed.anyCost ? toUsd(unattributed.cost) : null },
    agentLedger: agents ? 'included' : 'unavailable',
    targets: listPricedModels(), result,
  }
}

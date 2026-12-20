/**
 * Cost forecasts for confirmable spending actions, from the app's own data:
 * `turnCostBand`, one conversational turn's band from that surface's own
 * provider-billed history (a mission's turns).
 *
 * Null means unknown, which the confirmation protocol treats as above the
 * "Ask before spending" threshold.
 */
import type { DbInstance } from '../../../db'

const cents = (usd: number) => Math.round(usd * 100) / 100

interface TurnCostOptions {
  /** Fewer billed turns than this: unknown (default 2). */
  minSamples?: number
  /** Lower bound: the cheapest turn (default) or the median one. */
  low?: 'min' | 'median'
}

/** `[low, max]` of a turn's past provider-billed costs (non-negative numbers only). */
export function turnCostBand(costs: ReadonlyArray<number | null | undefined>, options: TurnCostOptions = {}): [number, number] | null {
  const sorted = costs.filter((cost): cost is number => typeof cost === 'number' && Number.isFinite(cost) && cost >= 0).sort((a, b) => a - b)
  if (sorted.length < (options.minSamples ?? 2)) return null
  const low = options.low === 'median' ? sorted[Math.floor(sorted.length / 2)] : sorted[0]
  return [cents(low), cents(sorted[sorted.length - 1])]
}

/** Runs a `SELECT … AS cost` over a ledger and bands it; any read failure is unknown. */
export function turnCostFromLedger(db: DbInstance | null | undefined, sql: string, params: readonly unknown[] = [], options: TurnCostOptions = {}): [number, number] | null {
  if (!db) return null
  try {
    return turnCostBand((db.prepare(sql).all(...params) as Array<{ cost: number | null }>).map((row) => row.cost), options)
  } catch { return null }
}

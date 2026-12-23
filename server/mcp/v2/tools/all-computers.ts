import { cloudName } from '../core/cloud'
import type { V2CallContext } from '../core/registry'

type Row = Record<string, unknown>
const row = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(row) : []
const num = (value: unknown): number => typeof value === 'number' && Number.isFinite(value) ? value : 0
const cents = (value: number): number => Math.round(value * 100) / 100

/** `row` with every figure of `other` added to its own. */
const plus = (mine: Row, other: Row): Row => ({ ...mine, ...Object.fromEntries(Object.entries(other).filter(([, value]) => typeof value === 'number').map(([key, value]) => [key, num(mine[key]) + num(value)])) })
function joined(mine: unknown, theirs: Row[], ...keys: string[]): Row[] {
  const all = rows(mine)
  for (const other of theirs) {
    const at = all.findIndex((entry) => keys.every((key) => entry[key] === other[key]))
    if (at < 0) all.push(other); else all[at] = plus(all[at]!, other)
  }
  return all
}
/** What was spent elsewhere, with the names that a total has here. */
const totalOf = (spent: Row): Row => ({ totalCostUsd: num(spent.costUsd), estimatedCostUsd: num(spent.estimatedCostUsd), pricedRuns: num(spent.count) - num(spent.unpricedCount), unpricedRuns: num(spent.unpricedCount) })
const byDate = (a: Row, b: Row): number => String(a.date) < String(b.date) ? -1 : 1

export interface ComputerShare extends Row { usd: number; runs: number; name?: string; here?: true; before?: true }
export interface AllComputers {
  /** The same read model, with what the person's other computers spent added: an answer has one total, the one of the analytics pages. */
  body: Row
  /** How much of it is of each computer, this one first. Null when nobody else spent anything: there is nothing to tell apart. */
  byComputer: ComputerShare[] | null
}

/**
 * Shares: `here`, this computer; with `before`, what it spent before it was set up again; without a name, one that is not in the
 * account any more. `nobodyHere`: a phone answers, which spends nothing itself.
 */
const sharesOf = (elsewhere: Row, usd: number, runs: number): ComputerShare[] | null => !rows(elsewhere.computers).length ? null : [...(elsewhere.nobodyHere === true ? [] : [{ here: true as const, usd: cents(usd), runs }]), ...rows(elsewhere.computers).map((computer): ComputerShare => ({
  ...(computer.here === true ? { here: true, before: true } : typeof computer.name === 'string' && computer.name ? { name: cloudName(computer.name, String(computer.id)) } : {}), usd: cents(num(computer.costUsd)), runs: num(computer.count),
}))]

/** `GET /projects/:id/spending`. Specs, missions and surfaces stay of this computer: the others say sums, not what each run was for. */
export function projectSpending(body: Row): AllComputers {
  const summary = row(body.summary), elsewhere = row(body.elsewhere)
  if (!body.elsewhere) return { body, byComputer: null }
  const before = row(elsewhere.prev), added = totalOf(elsewhere)
  const totalCostUsd = num(summary.totalCostUsd) + num(elsewhere.costUsd), prevTotalCostUsd = num(summary.prevTotalCostUsd) + num(before.costUsd)
  const known = num(summary.unpricedRuns) + num(elsewhere.unpricedCount) + num(summary.prevUnpricedRuns) + num(before.unpricedCount) === 0
  return {
    byComputer: sharesOf(elsewhere, num(summary.totalCostUsd), num(summary.totalRuns)),
    body: {
      ...body,
      summary: { ...plus(summary, { pricedRuns: added.pricedRuns, unpricedRuns: added.unpricedRuns, totalEstimatedCostUsd: added.estimatedCostUsd, totalRuns: num(elsewhere.count), ...(num(elsewhere.tokens) ? { totalTokens: num(elsewhere.tokens) } : {}) }), totalCostUsd, prevTotalCostUsd, deltaPct: known && prevTotalCostUsd > 0 ? (totalCostUsd - prevTotalCostUsd) / prevTotalCostUsd * 100 : null },
      byCategory: joined(body.byCategory, rows(elsewhere.byCategory), 'category'),
      // Of a provider, `costUsd` is only what it said itself.
      byProvider: joined(body.byProvider, rows(elsewhere.byProvider).map((entry) => ({ ...entry, costUsd: num(entry.costUsd) - num(entry.estimatedCostUsd) })), 'provider'),
      byModel: joined(body.byModel, rows(elsewhere.byModel), 'provider', 'model'),
      dailyTimeline: joined(body.dailyTimeline, rows(elsewhere.byDay).map((day) => ({ date: day.date, totalCostUsd: num(day.costUsd) })), 'date').sort(byDate),
    },
  }
}

/** `GET /analytics`. */
export function appSpending(body: Row): AllComputers {
  const kpi = row(body.kpi), elsewhere = row(body.elsewhere), today = row(elsewhere.today)
  if (!body.elsewhere) return { body, byComputer: null }
  return {
    byComputer: sharesOf(elsewhere, num(kpi.totalCostUsd), num(kpi.pricedRuns) + num(kpi.unpricedRuns)),
    body: {
      ...body,
      kpi: plus(kpi, { ...totalOf(elsewhere), costToday: num(today.costUsd), estimatedCostToday: num(today.estimatedCostUsd) }),
      projectBreakdown: joined(body.projectBreakdown, rows(elsewhere.byProject).map((entry) => ({ projectId: entry.projectId, ...totalOf(entry) })), 'projectId'),
      costTimeline: joined(body.costTimeline, rows(elsewhere.byDay).map((day) => ({ date: day.date, costUsd: num(day.costUsd), estimatedCostUsd: num(day.estimatedCostUsd) })), 'date').sort(byDate),
      byCategory: joined(body.byCategory, rows(elsewhere.byCategory), 'category'),
    },
  }
}

/** The same in words, when this computer and another one are in it. */
export function computersSentence(ctx: V2CallContext, shares: readonly ComputerShare[] | null, usd: (value: number) => string): string | null {
  const others = shares?.filter((share) => !share.here) ?? []
  if (!shares || !others.length || others.length === shares.length) return null
  const sum = (list: readonly ComputerShare[]) => usd(cents(list.reduce((total, share) => total + share.usd, 0)))
  return ctx.v2.t('insights.summary.computers', { here: sum(shares.filter((share) => share.here)), others: sum(others) })
}

import { addDays, format, parseISO } from 'date-fns'
import type { DesktopAnalyticsResponse, Spent } from '../../../types'
import { SPEND_CATEGORIES, type DailyEntry, type SpendingResponse } from '../types/spending'

/** Whose spending a page shows: of every computer of the person, or only of this one. */
export type ComputersShown = 'all' | 'here'

/**
 * The entries of a list with the ones of the other computers added to them, and theirs that were not in it, costliest first.
 * `fresh`: the entry one of theirs goes into when there is none.
 */
function joined<T, S>(mine: readonly T[], theirs: readonly S[], sameAs: (entry: T, other: S) => boolean, fresh: (other: S) => T, add: (entry: T, other: S) => T, cost: (entry: T) => number): T[] {
  const entries = [...mine]
  for (const other of theirs) {
    const at = entries.findIndex((entry) => sameAs(entry, other))
    if (at < 0) entries.push(add(fresh(other), other)); else entries[at] = add(entries[at]!, other)
  }
  return entries.sort((a, b) => cost(b) - cost(a))
}
const nothing: Spent = { costUsd: 0, estimatedCostUsd: 0, count: 0, unpricedCount: 0, tokens: 0 }
const plus = (a: Spent, b: Spent): Spent => ({ costUsd: a.costUsd + b.costUsd, estimatedCostUsd: a.estimatedCostUsd + b.estimatedCostUsd, count: a.count + b.count, unpricedCount: a.unpricedCount + b.unpricedCount, tokens: a.tokens + b.tokens })
const priced = ({ count, unpricedCount }: Spent): number => count - unpricedCount
const unpriced = (count: number): { unpricedCount?: number } => (count > 0 ? { unpricedCount: count } : {})

const emptyDay = (date: string): DailyEntry => ({
  date, jobsCostUsd: 0, quickCostUsd: 0, exploreCostUsd: 0, aiEditCostUsd: 0, smashCostUsd: 0, fileSummaryCostUsd: 0, loopCostUsd: 0, missionCostUsd: 0, totalCostUsd: 0,
  byCategory: Object.fromEntries(SPEND_CATEGORIES.map((category) => [category, 0])) as NonNullable<DailyEntry['byCategory']>,
})

/**
 * The analytics of a project with what the other computers spent in them, in the same shape, so every chart shows both.
 * What is told call by call (Specs, conversations, the calls themselves) stays of this computer: the others do not send it.
 */
export function withElsewhere(data: SpendingResponse): SpendingResponse {
  const { elsewhere, summary } = data
  if (!elsewhere) return data
  const totalCostUsd = summary.totalCostUsd + elsewhere.costUsd, prevTotalCostUsd = summary.prevTotalCostUsd + elsewhere.prev.costUsd
  const unpricedRuns = (summary.unpricedRuns ?? 0) + elsewhere.unpricedCount, prevUnpricedRuns = (summary.prevUnpricedRuns ?? 0) + elsewhere.prev.unpricedCount
  const days = new Map(data.dailyTimeline.map((day) => [day.date, day]))
  // The others may have started before this computer did: "All" begins with the first day of any of them, and no day is missing.
  const dates = [...days.keys(), ...elsewhere.byDay.map((day) => day.date)].sort()
  for (let date = dates[0]!; date <= dates[dates.length - 1]!; date = format(addDays(parseISO(date), 1), 'yyyy-MM-dd')) if (!days.has(date)) days.set(date, emptyDay(date))
  for (const { date, costUsd, unpricedCount, byCategory } of elsewhere.byDay) {
    const day = days.get(date)!, split = day.byCategory ?? emptyDay(date).byCategory!
    days.set(date, { ...day, totalCostUsd: day.totalCostUsd + costUsd, byCategory: Object.fromEntries(SPEND_CATEGORIES.map((category) => [category, split[category] + byCategory[category]])) as typeof split, ...unpriced((day.unpricedCount ?? 0) + unpricedCount) })
  }
  return {
    ...data,
    summary: {
      ...summary, totalCostUsd, prevTotalCostUsd, unpricedRuns, prevUnpricedRuns,
      totalEstimatedCostUsd: (summary.totalEstimatedCostUsd ?? 0) + elsewhere.estimatedCostUsd,
      totalTokens: summary.totalTokens === null && elsewhere.tokens === 0 ? null : (summary.totalTokens ?? 0) + elsewhere.tokens,
      totalRuns: summary.totalRuns + elsewhere.count,
      pricedRuns: (summary.pricedRuns ?? summary.totalRuns - (summary.unpricedRuns ?? 0)) + priced(elsewhere),
      ...(elsewhere.tokens > 0 && typeof summary.usageReportedRuns === 'number' ? { usageReportedRuns: summary.usageReportedRuns + elsewhere.count } : {}),
      deltaPct: unpricedRuns === 0 && prevUnpricedRuns === 0 && prevTotalCostUsd > 0 ? ((totalCostUsd - prevTotalCostUsd) / prevTotalCostUsd) * 100 : null,
    },
    byCategory: joined(data.byCategory ?? [], elsewhere.byCategory, (entry, other) => entry.category === other.category,
      ({ category }) => ({ category, ...nothing, surfaces: [] }), (entry, other) => ({ ...entry, ...plus(entry, other), elsewhere: other }),
      (entry) => entry.costUsd),
    byProvider: joined(data.byProvider, elsewhere.byProvider, (entry, other) => entry.provider === other.provider,
      ({ provider }) => ({ provider, count: 0, costUsd: 0, estimatedCostUsd: 0, pricedCount: 0, unpricedCount: 0 }),
      // Here `costUsd` is only what the provider said.
      (entry, other) => ({ ...entry, count: entry.count + other.count, costUsd: entry.costUsd + other.costUsd - other.estimatedCostUsd, estimatedCostUsd: entry.estimatedCostUsd + other.estimatedCostUsd, pricedCount: (entry.pricedCount ?? entry.count - (entry.unpricedCount ?? 0)) + priced(other), unpricedCount: (entry.unpricedCount ?? 0) + other.unpricedCount }),
      (entry) => entry.costUsd + entry.estimatedCostUsd),
    byModel: joined(data.byModel, elsewhere.byModel, (entry, other) => entry.provider === other.provider && entry.model === other.model,
      ({ provider, model }) => ({ provider, model, count: 0, costUsd: 0, estimatedCostUsd: 0 }),
      (entry, other) => ({ ...entry, count: entry.count + other.count, costUsd: entry.costUsd + other.costUsd, estimatedCostUsd: entry.estimatedCostUsd + other.estimatedCostUsd, ...unpriced((entry.unpricedCount ?? 0) + other.unpricedCount) }),
      (entry) => entry.costUsd),
    dailyTimeline: [...days.values()].sort((a, b) => (a.date < b.date ? -1 : 1)),
  }
}

/** The same for the analytics of the app. */
export function appWithElsewhere(data: DesktopAnalyticsResponse): DesktopAnalyticsResponse {
  const { elsewhere, kpi } = data
  if (!elsewhere) return data
  const { today } = elsewhere, estimatedCostUsd = (kpi.estimatedCostUsd ?? 0) + elsewhere.estimatedCostUsd
  return {
    ...data,
    kpi: {
      ...kpi, totalCostUsd: kpi.totalCostUsd + elsewhere.costUsd, estimatedCostUsd, includesEstimated: estimatedCostUsd > 0,
      pricedRuns: (kpi.pricedRuns ?? 0) + priced(elsewhere), unpricedRuns: (kpi.unpricedRuns ?? 0) + elsewhere.unpricedCount,
      costToday: kpi.costToday + today.costUsd, estimatedCostToday: (kpi.estimatedCostToday ?? 0) + today.estimatedCostUsd,
      pricedTodayRuns: (kpi.pricedTodayRuns ?? 0) + priced(today), unpricedTodayRuns: (kpi.unpricedTodayRuns ?? 0) + today.unpricedCount,
    },
    projectBreakdown: data.projectBreakdown.map((project) => {
      const other = elsewhere.byProject.find(({ projectId }) => projectId === project.projectId)
      // How many turns of the agent the others had is not told: a count of this computer would not go with a cost of all.
      return other ? { ...project, agentTurns: undefined, totalCostUsd: project.totalCostUsd + other.costUsd, estimatedCostUsd: (project.estimatedCostUsd ?? 0) + other.estimatedCostUsd, pricedRuns: (project.pricedRuns ?? 0) + priced(other), unpricedRuns: (project.unpricedRuns ?? 0) + other.unpricedCount } : project
    }).sort((a, b) => b.totalCostUsd - a.totalCostUsd),
    costTimeline: joined(data.costTimeline, elsewhere.byDay, (day, other) => day.date === other.date, ({ date }) => ({ date, costUsd: 0 }),
      (day, other) => ({ ...day, costUsd: day.costUsd + other.costUsd, estimatedCostUsd: (day.estimatedCostUsd ?? 0) + other.estimatedCostUsd, ...unpriced((day.unpricedCount ?? 0) + other.unpricedCount) }),
      () => 0).sort((a, b) => (a.date < b.date ? -1 : 1)),
    byCategory: joined(data.byCategory ?? [], elsewhere.byCategory, (entry, other) => entry.category === other.category, ({ category }) => ({ category, ...nothing }), (entry, other) => ({ ...entry, ...plus(entry, other) }), (entry) => entry.costUsd),
  }
}

/**
 * What the other computers of the person spent in the projects of this one, for the analytics to add it. This module does
 * not know where it comes from: whoever does says so at startup, and until then nobody else spent anything.
 *
 * It comes added up by day, category, provider and model. What those four do not say (a status, a ticket, a surface, a
 * minimum cost) cannot be asked of it, and it is never mixed into what this computer has: it goes beside it, whole.
 */
import { isStartOfLocalDay, localDayOf } from '../../../util/local-day'
import type { SpendSum } from '../domain/spend-sum'
import { SPEND_CATEGORIES, isSpendCategory, type SpendCategory } from './spend-categories'

/** `here`: spent by this same computer, in runs that are no longer in it (it was set up again, or an older copy of it was brought back). */
export interface ComputerSpend { id: string; /** Empty when it is not in the account any more. */ name: string; here: boolean; rows: SpendSum[] }
export interface SpentElsewhereSource {
  /** Other computers may be working in it. */
  isShared(projectId: string): boolean
  /**
   * Everything between two days (`YYYY-MM-DD`), both included. `inApp`: for a total of the whole app, which already has what it
   * still counts of this project under the id it had before (it was removed, or left the profile, and opened again): that part is not told.
   */
  between(projectId: string, from: string, to: string, inApp?: boolean): ComputerSpend[]
}

let bound: SpentElsewhereSource | null = null
export function bindSpentElsewhere(source: SpentElsewhereSource | null): void { bound = source }

export interface DayWindow { from: string; to: string }
const DAY = 86_400_000
/**
 * The days are the ones of the computer that spent, and one further east may already be in the tomorrow of whoever looks. What it
 * spends there is spent by now: a stretch that reaches `today` has it, as of today. One that ended before has nothing of it.
 * Without an answer the page still says what this computer spent.
 */
function ask(projectId: string, { from, to }: DayWindow, today: string, inApp = false): ComputerSpend[] {
  const tomorrow = new Date(Date.parse(`${today}T00:00:00Z`) + DAY).toISOString().slice(0, 10)
  try {
    return (bound?.between(projectId, from, to === today ? tomorrow : to, inApp) ?? []).map(spend => ({ ...spend, rows: spend.rows.map(row => row.day === tomorrow ? { ...row, day: today } : row) }))
  } catch (error) { console.error('[spending] what the other computers spent is not available:', error); return [] }
}
/** Said with every spending limit: what it is held against is spent here, whoever else works in the project. */
export const limitsReach = (projectIds: readonly string[]): { onlyThisComputer?: true } => projectIds.some(projectId => bound?.isShared(projectId)) ? { onlyThisComputer: true } : {}

/** `costUsd` has the estimated part in it, here and in everything below. */
export interface Spent { costUsd: number; estimatedCostUsd: number; count: number; unpricedCount: number; tokens: number }
export interface ElsewhereSpending extends Spent {
  prev: Spent
  /** Costliest first. */
  computers: Array<Spent & { id: string; name: string; here?: true }>
  byDay: Array<Spent & { date: string; byCategory: Record<SpendCategory, number> }>
  byCategory: Array<Spent & { category: SpendCategory }>
  byProvider: Array<Spent & { provider: string }>
  byModel: Array<Spent & { provider: string; model: string }>
}
/** For all the projects at once. */
export interface AppElsewhereSpending extends Omit<ElsewhereSpending, 'prev' | 'byProvider' | 'byModel'> { today: Spent; byProject: Array<Spent & { projectId: string }> }

const nothing = (): Spent => ({ costUsd: 0, estimatedCostUsd: 0, count: 0, unpricedCount: 0, tokens: 0 })
const micros = (usd: number): number => Math.round(usd * 1e6)
function add(to: Spent, row: SpendSum): void {
  to.costUsd = (micros(to.costUsd) + micros(row.usd) + micros(row.estimatedUsd)) / 1e6
  to.estimatedCostUsd = (micros(to.estimatedCostUsd) + micros(row.estimatedUsd)) / 1e6
  to.count += row.runs
  to.unpricedCount += row.unpriced
  to.tokens += row.tokensIn + row.tokensOut + row.cacheRead + row.cacheCreate
}
const total = (rows: readonly SpendSum[]): Spent => { const sum = nothing(); for (const row of rows) add(sum, row); return sum }
/** One entry for each thing the rows are about, the costliest first. */
function by<T extends object>(rows: readonly SpendSum[], of: (row: SpendSum) => T | null): Array<Spent & T> {
  const found = new Map<string, Spent & T>()
  for (const row of rows) {
    const about = of(row)
    if (!about) continue
    const key = JSON.stringify(about), entry = found.get(key) ?? { ...about, ...nothing() }
    found.set(key, entry)
    add(entry, row)
  }
  return [...found.values()].sort((a, b) => b.costUsd - a.costUsd || b.count - a.count)
}
const categoryOf = ({ category }: SpendSum): SpendCategory => isSpendCategory(category) ? category : 'support'
const byDay = (rows: readonly SpendSum[]): ElsewhereSpending['byDay'] => {
  const days = by(rows, ({ day }) => ({ date: day })).sort((a, b) => (a.date < b.date ? -1 : 1))
  const found = new Map(days.map(day => [day.date, { ...day, byCategory: Object.fromEntries(SPEND_CATEGORIES.map(category => [category, 0])) as Record<SpendCategory, number> }]))
  for (const row of rows) { const split = found.get(row.day)!.byCategory, category = categoryOf(row); split[category] = (micros(split[category]) + micros(row.usd) + micros(row.estimatedUsd)) / 1e6 }
  return [...found.values()]
}
const sections = (rows: SpendSum[], computers: Array<Omit<ComputerSpend, 'rows'> & { spent: SpendSum[] }>) => ({
  ...total(rows),
  computers: computers.filter(({ spent }) => spent.length).map(({ id, name, here, spent }) => ({ id, name, ...(here ? { here: true as const } : {}), ...total(spent) })).sort((a, b) => b.costUsd - a.costUsd || b.count - a.count),
  byDay: byDay(rows),
  byCategory: by(rows, row => ({ category: categoryOf(row) })),
})

/** The day of an instant for whoever looks. */
export const dayAt = (at: number, tzOffsetMinutes: number): string => new Date(at + tzOffsetMinutes * 60_000).toISOString().slice(0, 10)
/**
 * The days of a stretch of time that ends in `to` (not included), with the clock of whoever looks. The first one counts when
 * it is whole (to the millisecond a stretch may lack): of a day that is cut nobody knows what was spent after the cut, and
 * this way two stretches in a row never count it twice. The clock is the one of now, and before a change of the hour it was
 * another: an instant in which a day began on this computer is known by its calendar.
 */
export function wholeDays(from: string, to: string, tzOffsetMinutes: number): DayWindow {
  const start = new Date(from), end = new Date(to), offset = tzOffsetMinutes * 60_000
  return {
    from: isStartOfLocalDay(start) ? localDayOf(start) : dayAt(Math.ceil((start.getTime() + offset - 1) / DAY) * DAY, 0),
    to: isStartOfLocalDay(end) ? localDayOf(new Date(end.getTime() - 1)) : dayAt(end.getTime() - 1, tzOffsetMinutes),
  }
}
const inside = ({ from, to }: DayWindow) => ({ day }: SpendSum): boolean => day >= from && day <= to

export interface ElsewhereFilters { category?: string[]; provider?: string[]; model?: string[]; modelKeys?: Array<{ provider: string; model: string }>; surface?: unknown[]; status?: unknown; minCostUsd?: number; ticketId?: number }
const cannotBeAsked = ({ surface, status, minCostUsd, ticketId }: ElsewhereFilters): boolean => !!surface?.length || !!status || (minCostUsd ?? 0) > 0 || typeof ticketId === 'number'
const asked = ({ category, provider, model, modelKeys }: ElsewhereFilters) => (row: SpendSum): boolean =>
  (!category?.length || category.includes(categoryOf(row))) && (!provider?.length || provider.includes(row.provider))
  && (modelKeys?.length ? modelKeys.some(key => key.provider === row.provider && key.model === row.model) : !model?.length || (row.model !== null && model.includes(row.model)))

/**
 * The part of a project's analytics that is of the other computers. Nothing when nobody else spent anything in the period nor in
 * the one before it, which it is compared with; `elsewhereLeftOut` when they did in the period and what is asked for is not in their sums.
 */
export function projectSpentElsewhere(projectId: string, filters: ElsewhereFilters, now: DayWindow, before: DayWindow, today: string): { elsewhere?: ElsewhereSpending; elsewhereLeftOut?: true } {
  const isAsked = asked(filters), isNow = inside(now), isBefore = inside(before)
  const spends = ask(projectId, { from: before.from <= before.to && before.from < now.from ? before.from : now.from, to: now.to }, today).map(({ rows, ...computer }) => ({ ...computer, rows: rows.filter(isAsked) }))
  const computers = spends.map(({ rows, ...computer }) => ({ ...computer, spent: rows.filter(isNow) })), rows = computers.flatMap(({ spent }) => spent)
  const earlier = spends.flatMap(spend => spend.rows.filter(isBefore))
  if (cannotBeAsked(filters)) return rows.length ? { elsewhereLeftOut: true } : {}
  if (!rows.length && !earlier.length) return {}
  return {
    elsewhere: {
      ...sections(rows, computers), prev: total(earlier),
      byProvider: by(rows, ({ provider }) => ({ provider })),
      byModel: by(rows, ({ provider, model }) => model === null ? null : { provider, model }),
    },
  }
}

/** The same for all the projects of the app. */
export function appSpentElsewhere(projectIds: readonly string[], now: DayWindow, today: string): AppElsewhereSpending | undefined {
  const isNow = inside(now), all = projectIds.flatMap(projectId => ask(projectId, { from: today < now.from ? today : now.from, to: today > now.to ? today : now.to }, today, true).map(spend => ({ projectId, ...spend })))
  const computers = new Map<string, Omit<ComputerSpend, 'rows'> & { spent: SpendSum[] }>()
  for (const { id, name, here, rows } of all) {
    const known = computers.get(id) ?? { id, name, here, spent: [] }
    known.name ||= name
    known.spent.push(...rows.filter(isNow))
    computers.set(id, known)
  }
  const rows = [...computers.values()].flatMap(({ spent }) => spent), ofToday = total(all.flatMap(spend => spend.rows.filter(({ day }) => day === today)))
  if (!rows.length && !ofToday.count) return undefined
  return {
    ...sections(rows, [...computers.values()]), today: ofToday,
    byProject: projectIds.flatMap(projectId => { const sum = total(all.filter(spend => spend.projectId === projectId).flatMap(spend => spend.rows.filter(isNow))); return sum.count ? [{ projectId, ...sum }] : [] }),
  }
}
/** `hereBefore`: the part of it that was spent on this same computer, and its ledgers no longer have. */
export interface SpentToday extends Spent { hereBefore?: Spent }
/** What was spent today and is not in the ledgers of this computer, for whoever shows only what they say. `inApp` as in `between`. */
export function spentElsewhereOn(projectIds: readonly string[], today: string, inApp = false): { elsewhereToday?: SpentToday } {
  const spends = projectIds.flatMap(projectId => ask(projectId, { from: today, to: today }, today, inApp))
  const sum = total(spends.flatMap(({ rows }) => rows)), before = total(spends.flatMap(({ here, rows }) => here ? rows : []))
  return sum.count ? { elsewhereToday: { ...sum, ...(before.count ? { hereBefore: before } : {}) } } : {}
}

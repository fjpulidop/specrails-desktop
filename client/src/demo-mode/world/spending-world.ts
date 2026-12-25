/**
 * What the demo's agents have spent: a ledger of turns, invented once per scene, and the sums the
 * analytics screens ask for. Every figure on screen comes from the same rows, so a filter, a period
 * or a click on a category adds up the way it does in the app.
 */
import type { ByModelEntry, ByProviderEntry, DailyEntry, InvocationRow, InvocationsResponse, SpendCategory, SpendingResponse, Surface } from '../../features/analytics/types/spending'
import { SPEND_CATEGORIES, categoryForSurface } from '../../features/analytics/types/spending'
import type { DesktopAnalyticsResponse, Spent } from '../../types'
import { addSpent, nothingSpent, spendKey, type SpendSum } from '../../../../server/modules/accounting/domain/spend-sum'
import { estimateCostUsd } from '../../../../server/modules/accounting/runtime/pricing'
import type { SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import { computers } from './computers'
import type { PastBuild } from './scene'

const DAY = 86_400_000
/** A Spec that has cost something: who built it, between when and when, and what it used when its own panel says so. */
export interface SpentOnSpec { id: number; title: string; conversationId: string; from: string; to: string; usd?: number }
/** What a computer does in a project. */
interface Work { /** Share of the work, 0 to 1. */ weight: number; specs: SpentOnSpec[]; missions: string[] }
/** What the ledger is about: the Specs and missions of each project, by name. */
export interface SpendingSeed {
  projects: Array<Work & { id: string; name: string; /** What other computers of the person do in it, by the id of each one. */ elsewhere?: Record<string, Work> }>
}
/** Those of a scene that have been built, or are being: one that is only saved has cost nothing yet. */
export const spentOn = (records: readonly SpecRecord[], past: Record<number, PastBuild> = {}): SpentOnSpec[] =>
  records.filter(({ mode }) => mode !== undefined).map(({ id, title, conversationId = `demo-mission-${id}`, savedAt, createdAt, updatedAt, delivery }) => {
    const known = past[id], to = delivery?.deliveredAt ?? updatedAt
    return { id, title, conversationId, to, ...(known ? { from: new Date(Date.parse(to) - known.minutes * 60_000).toISOString(), usd: known.spentUsd } : { from: savedAt ?? createdAt }) }
  })

interface Stretch { from: number; to: number }
/**
 * What the person's other computers have spent goes beside what this one answers, by the server's own rule. By pattern, so that the
 * app's own program does not include that code (`server-code.ts`).
 */
interface Beside {
  /** `between`: what each of them says that it spent in a project between two days (`YYYY-MM-DD`), both included. */
  bind(source: { isShared(projectId: string): boolean; between(projectId: string, from: string, to: string): Array<{ id: string; name: string; here: boolean; rows: SpendSum[] }> }): void
  ofProject(projectId: string, filters: ReturnType<typeof filtersIn>, now: Stretch, before: Stretch): Pick<SpendingResponse, 'elsewhere' | 'elsewhereLeftOut'>
  ofApp(projectIds: string[], now: Stretch): Pick<DesktopAnalyticsResponse, 'elsewhere'>
  ofLimits(projectIds: string[]): { onlyThisComputer?: true }
  ofToday(projectIds: string[], inApp: boolean): { onlyThisComputer?: true; elsewhereToday?: Spent }
}
const beside = import.meta.glob<Beside>('../companion/spent-elsewhere.ts', { eager: true })['../companion/spent-elsewhere.ts']!

let rows: InvocationRow[] = []
/** Those of the other computers, by their id: they tell this one their sums, and no more. */
let others = new Map<string, InvocationRow[]>()
let names = new Map<string, string>()
interface Limits { day: number | null; week: number | null; month: number | null }
/** A project that has limits from the start, and what the person changed in each one. */
const LIMITS: Limits = { day: null, week: 40, month: 140 }, NONE: Limits = { day: null, week: null, month: null }
const limitsOf = new Map<string, Limits>()
/** Those of the whole app, over every project. */
let everywhere = NONE
/** A project, or all of them. */
const idsOf = (projectId: string | null): string[] => projectId ? [projectId] : [...names.keys()]
/** The names that the routes give to the limits of a project, and to those of the whole app. */
const keysOf = (projectId: string | null) => projectId ? { day: 'dailyBudgetUsd', week: 'weeklyBudgetUsd', month: 'monthlyBudgetUsd' } : { day: 'desktopDailyBudgetUsd', week: 'desktopWeeklyBudgetUsd', month: 'desktopMonthlyBudgetUsd' }

/** The same numbers on every visit: a small generator with a fixed seed. */
function generator(seed: number): () => number {
  let state = seed
  return () => { state = (state * 1_664_525 + 1_013_904_223) >>> 0; return state / 4_294_967_296 }
}

const round = (usd: number): number => Math.round(usd * 100) / 100
const sum = (list: readonly InvocationRow[]): number => round(list.reduce((total, row) => total + (row.total_cost_usd ?? 0), 0))
const estimated = (list: readonly InvocationRow[]): number => sum(list.filter(row => row.total_cost_usd_estimated === 1))
const tokensOf = (row: InvocationRow): number => (row.tokens_in ?? 0) + (row.tokens_out ?? 0) + (row.tokens_cache_read ?? 0) + (row.tokens_cache_create ?? 0)
const tokens = (list: readonly InvocationRow[]): number => list.reduce((total, row) => total + tokensOf(row), 0)
function groups<Key extends string>(list: readonly InvocationRow[], key: (row: InvocationRow) => Key): Map<Key, InvocationRow[]> {
  const found = new Map<Key, InvocationRow[]>()
  for (const row of list) { const name = key(row), group = found.get(name); if (group) group.push(row); else found.set(name, [row]) }
  return found
}
const byCost = <Row extends { costUsd: number }>(list: Row[]): Row[] => list.sort((a, b) => b.costUsd - a.costUsd)
/** The midnight a day begins with, some days before or after: counted in days of the calendar, as one with a clock change does not have 24 hours. */
const midnightOf = (at: number | Date, days = 0): Date => { const date = new Date(at); return new Date(date.getFullYear(), date.getMonth(), date.getDate() + days) }
/** The person's own calendar day. */
const dayOf = (at: string | number): string => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }

function range(query: URLSearchParams, fallback: string): Stretch {
  const period = query.get('period') ?? fallback, to = Date.now()
  if (period === 'custom' && query.get('from') && query.get('to')) return { from: Date.parse(`${query.get('from')}T00:00:00`), to: Date.parse(`${query.get('to')}T23:59:59`) }
  if (period === 'all') return { from: rows.reduce((first, row) => Math.min(first, Date.parse(row.started_at)), to), to }
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30
  return { from: midnightOf(to, 1 - days).getTime(), to }
}
const within = (list: readonly InvocationRow[], { from, to }: Stretch): InvocationRow[] => list.filter(row => { const at = Date.parse(row.started_at); return at >= from && at <= to })

/** What a project's analytics screen asks for, besides its period. */
const filtersIn = (query: URLSearchParams) => {
  const list = (name: string): string[] => (query.get(name) ?? '').split(',').filter(Boolean)
  return { surface: list('surface'), category: list('category'), provider: list('provider'), model: list('model'), status: query.get('status'), minCostUsd: Number(query.get('minCostUsd') ?? 0), ticketId: Number(query.get('ticketId') ?? 0) || undefined }
}
/** The rows of it, before its period. */
function matching(projectId: string, { surface, category, provider, model, status, minCostUsd, ticketId }: ReturnType<typeof filtersIn>): InvocationRow[] {
  return rows.filter(row => row.project_id === projectId
    && (!surface.length || surface.includes(row.surface)) && (!category.length || category.includes(categoryForSurface(row.surface)))
    && (!provider.length || provider.includes(row.provider ?? '')) && (!model.length || model.includes(row.model ?? ''))
    && (!status || row.status === status) && (row.total_cost_usd ?? 0) >= minCostUsd && (!ticketId || row.ticket_id === ticketId))
}

/** What a computer tells the others: its rows added up by day, category and model. */
function told(list: readonly InvocationRow[]): SpendSum[] {
  const sums = new Map<string, SpendSum>()
  for (const row of list) {
    const about = { day: dayOf(row.started_at), category: categoryForSurface(row.surface), provider: row.provider ?? 'claude', model: row.model ?? null }, key = spendKey(about)
    const spent = sums.get(key) ?? { ...about, ...nothingSpent() }, usd = row.total_cost_usd ?? 0, isEstimated = row.total_cost_usd_estimated === 1
    addSpent(spent, { usd: isEstimated ? 0 : usd, estimatedUsd: isEstimated ? usd : 0, unpriced: 0, runs: 1, workedMs: row.duration_ms ?? 0, tokensIn: row.tokens_in ?? 0, tokensOut: row.tokens_out ?? 0, cacheRead: row.tokens_cache_read ?? 0, cacheCreate: row.tokens_cache_create ?? 0 })
    sums.set(key, spent)
  }
  return [...sums.values()]
}

const categoriesOf = (list: readonly InvocationRow[]) => byCost(SPEND_CATEGORIES.map(category => {
  const own = list.filter(row => categoryForSurface(row.surface) === category)
  return {
    category, costUsd: sum(own), estimatedCostUsd: estimated(own), count: own.length, tokens: tokens(own), unpricedCount: 0,
    surfaces: byCost([...groups(own, row => row.surface)].map(([surface, group]) => ({ surface: surface as Surface, costUsd: sum(group), count: group.length, tokens: tokens(group) }))),
  }
}))
function daysOf(list: readonly InvocationRow[], { from, to }: Stretch): Array<{ date: string; own: InvocationRow[] }> {
  const days = groups(list, row => dayOf(row.started_at)), found: Array<{ date: string; own: InvocationRow[] }> = []
  for (let at = from; at <= to; at = midnightOf(at, 1).getTime()) found.push({ date: dayOf(at), own: days.get(dayOf(at)) ?? [] })
  return found
}

function periodSpend(list: readonly InvocationRow[], from: Date, resets: Date) {
  const own = within(list, { from: from.getTime(), to: Date.now() })
  return {
    startsAt: from.toISOString(), resetsAt: resets.toISOString(), usd: sum(own), estimatedUsd: estimated(own),
    byProvider: [...groups(own, row => row.provider ?? 'claude')].map(([provider, group]) => ({ provider, usd: sum(group), estimatedUsd: estimated(group), invocations: group.length, turns: group.reduce((total, row) => total + (row.num_turns ?? 0), 0) })),
  }
}

type Usage = Pick<InvocationRow, 'tokens_in' | 'tokens_out' | 'tokens_cache_read' | 'tokens_cache_create'>
type Engine = { provider: string; model: string }

/** What an agent reads and writes for an amount of work. Codex counts what it reads again inside its input, and not what it keeps. */
const tokensFor = (work: number, { provider }: Engine): Usage => {
  const fresh = Math.round(work * 20_000), kept = Math.round(work * 134_000), again = Math.round(work * 1_520_000), out = Math.round(work * 31_000)
  return provider === 'codex' ? { tokens_in: fresh + kept + again, tokens_out: out, tokens_cache_read: again, tokens_cache_create: 0 } : { tokens_in: fresh, tokens_out: out, tokens_cache_read: again, tokens_cache_create: kept }
}

/** What it cost comes from its tokens with the app's own rate card: priced on another model, it is compared with itself. */
const costOf = (usage: Usage, { provider, model }: Engine): number =>
  estimateCostUsd(provider, model, { tokens_in: usage.tokens_in ?? 0, tokens_out: usage.tokens_out ?? 0, tokens_cache_read: usage.tokens_cache_read ?? 0, tokens_cache_create: usage.tokens_cache_create ?? 0 }) ?? 0

/** The tokens an amount of money pays for with that engine. */
export const tokensWorth = (usd: number, engine: Engine): Usage => {
  const unit = costOf(tokensFor(1, engine), engine)
  return tokensFor(unit > 0 ? usd / unit : 0, engine)
}

export const spendingWorld = {
  /** `isShared`: other computers may be working in that project. One that is not in the account any more has no name. */
  reset(seed: SpendingSeed | undefined, isShared: (projectId: string) => boolean = () => false, now = Date.now()): void {
    rows = []
    others = new Map()
    beside.bind({ isShared, between: (projectId, from, to) => !isShared(projectId) ? [] : [...others].map(([id, list]) =>
      ({ id, name: computers.hasLeft(id) ? '' : computers.name(id), here: false, rows: told(list.filter(row => row.project_id === projectId)).filter(({ day }) => day >= from && day <= to) })) })
    names = new Map(seed?.projects.map(project => [project.id, project.name]))
    limitsOf.clear()
    everywhere = NONE
    if (!seed) return
    const random = generator(41)
    let count = 0
    const pick = (): Engine => random() < 0.22 ? { provider: 'codex', model: 'gpt-6.2-sol' } : random() < 0.2 ? { provider: 'claude', model: 'claude-opus-5-6' } : { provider: 'claude', model: 'claude-sonnet-5-6' }
    const ledgerOf = (computer: string): InvocationRow[] => { const ledger = others.get(computer) ?? []; others.set(computer, ledger); return ledger }
    const works = [...seed.projects.map(project => ({ ...project, ledger: rows })), ...seed.projects.flatMap(({ id, elsewhere = {} }) => Object.entries(elsewhere).map(([computer, work]) => ({ id, ...work, ledger: ledgerOf(computer) })))]
    const add = ({ id: project, ledger }: { id: string; ledger: InvocationRow[] }, surface: Surface, at: number, usage: Usage, turns: number, ref: Partial<InvocationRow>, engine: Engine): void => {
      const minutes = Math.max(1, Math.round(turns * (0.4 + random() * 0.5)))
      ledger.push({
        id: `demo-turn-${++count}`, project_id: project, surface, surface_ref_id: null, ticket_id: null, conversation_id: null, ticket_title: null,
        status: random() < 0.03 ? 'failed' : 'success', started_at: new Date(at).toISOString(), finished_at: new Date(at + minutes * 60_000).toISOString(), created_at: new Date(at).toISOString(),
        duration_ms: minutes * 60_000, duration_api_ms: minutes * 48_000, session_id: null, ...usage,
        total_cost_usd: round(costOf(usage, engine)), total_cost_usd_estimated: engine.provider === 'codex' ? 1 : 0, num_turns: turns, ...engine, ...ref,
      })
    }
    for (let back = 89; back >= 0; back--) {
      const midnight = midnightOf(now, -back)
      const weekend = midnight.getDay() === 0 || midnight.getDay() === 6
      for (const project of works) {
        // Talk grows over the months, and rests on weekends.
        const pace = project.weight * (weekend ? 0.25 : 1) * (0.55 + 0.5 * (89 - back) / 89)
        for (let turn = 0; turn < 4; turn++) {
          if (random() > pace) continue
          const at = midnight.getTime() + (8 + random() * 11) * 3_600_000
          if (at > now) continue
          const engine = pick()
          if (random() < 0.76) {
            if (!project.missions.length) continue
            const index = Math.floor(random() * project.missions.length)
            add(project, 'mission', at, tokensFor(0.08 + random() * 0.5, engine), 3 + Math.round(random() * 12), { ticket_title: project.missions[index]!, conversation_id: `demo-talk-${project.id}-${index}`, ledger: 'agent' }, engine)
          } else add(project, 'file-summary', at, { tokens_in: 60_000 + Math.round(random() * 35_000), tokens_out: 3_000, tokens_cache_read: 0, tokens_cache_create: 0 }, 1, {}, { provider: 'claude', model: 'claude-haiku-5-5' })
        }
      }
    }
    // A build is a few turns of one agent, from its start to its end: together they are what its Spec says it used.
    for (const project of works) for (const { id, title, conversationId, from, to, usd = 1.2 + random() * 2.4 } of project.specs) {
      const engine = pick(), shares = Array.from({ length: 3 + Math.floor(random() * 3) }, () => 0.5 + random()), whole = shares.reduce((total, share) => total + share)
      const begun = Date.parse(from), step = (Date.parse(to) - begun) / shares.length
      let left = round(usd)
      shares.forEach((share, index) => {
        const cost = index === shares.length - 1 ? left : round(usd * share / whole)
        left = round(left - cost)
        add(project, 'intent', begun + index * step, tokensWorth(cost, engine), Math.max(4, Math.round(step / 60_000 * 1.4)), { total_cost_usd: cost, ticket_id: id, ticket_title: title, conversation_id: conversationId, ledger: 'agent' }, engine)
      })
    }
    rows.sort((a, b) => b.started_at.localeCompare(a.started_at))
  },

  /** GET …/spending of a project. */
  spending(projectId: string, query: URLSearchParams): SpendingResponse {
    const window = range(query, '30d'), filters = filtersIn(query), all = matching(projectId, filters), list = within(all, window), before = within(all, { from: window.from - (window.to - window.from), to: window.from - 1 })
    const total = sum(list), previous = sum(before), agent = list.filter(row => row.ledger === 'agent')
    // The others may have begun before this one did.
    const since = query.get('period') === 'all' ? 0 : window.from
    const models: ByModelEntry[] = byCost([...groups(list, row => `${row.provider}|${row.model}`)].map(([key, group]) => ({ provider: key.split('|')[0]!, model: key.split('|')[1]!, count: group.length, costUsd: sum(group), estimatedCostUsd: estimated(group) })))
    const providers: ByProviderEntry[] = [...groups(list, row => row.provider ?? 'claude')].sort(([, a], [, b]) => sum(b) - sum(a))
      // Of a provider, what it billed and what was estimated come apart.
      .map(([provider, group]) => ({ provider, count: group.length, costUsd: round(sum(group) - estimated(group)), estimatedCostUsd: estimated(group), pricedCount: group.length, unpricedCount: 0 }))
    return {
      summary: {
        totalCostUsd: total, totalEstimatedCostUsd: estimated(list), totalTokens: tokens(list), totalRuns: list.length, pricedRuns: list.length, unpricedRuns: 0,
        failureRate: list.length ? list.filter(row => row.status === 'failed').length / list.length : 0, prevTotalCostUsd: previous, deltaPct: previous ? (total - previous) / previous * 100 : null, avgCostPerRun: list.length ? total / list.length : null,
      },
      bySurface: byCost([...groups(list, row => row.surface)].map(([surface, group]) => ({ surface: surface as Surface, count: group.length, costUsd: sum(group) }))),
      byCategory: categoriesOf(list), byModel: models, byProvider: providers,
      dailyTimeline: daysOf(list, window).map(({ date, own }): DailyEntry => ({
        date, jobsCostUsd: 0, quickCostUsd: 0, exploreCostUsd: 0, aiEditCostUsd: 0, smashCostUsd: 0, loopCostUsd: 0, fileSummaryCostUsd: sum(own.filter(row => row.surface === 'file-summary')),
        missionCostUsd: sum(own.filter(row => row.ledger === 'agent')), totalCostUsd: sum(own),
        byCategory: Object.fromEntries(SPEND_CATEGORIES.map(category => [category, sum(own.filter(row => categoryForSurface(row.surface) === category))])) as Record<SpendCategory, number>,
      })),
      scatter: list.map(row => ({ id: row.id, surface: row.surface, costUsd: row.total_cost_usd ?? 0, numTurns: row.num_turns, durationMs: row.duration_ms, ticketId: row.ticket_id, startedAt: row.started_at })), scatterTotal: list.length, scatterTruncated: false,
      topTickets: [...groups(list.filter(row => row.ticket_id !== null), row => String(row.ticket_id))].map(([id, group]) => ({
        ticketId: Number(id), ticketTitle: group[0]!.ticket_title, totalCostUsd: sum(group), totalRuns: group.length,
        bySurface: Object.fromEntries([...groups(group, row => row.surface)].map(([surface, own]) => [surface, { count: own.length, costUsd: sum(own) }])) as SpendingResponse['topTickets'][number]['bySurface'],
      })).sort((a, b) => b.totalCostUsd - a.totalCostUsd).slice(0, 10),
      trackingStartedAt: rows[rows.length - 1]?.started_at ?? null, rangeFrom: new Date(window.from).toISOString(), rangeTo: new Date(window.to).toISOString(),
      agentMissions: {
        summary: { totalCostUsd: sum(agent), estimatedCostUsd: estimated(agent), prevTotalCostUsd: sum(before.filter(row => row.ledger === 'agent')), turns: agent.length, tokensIn: agent.reduce((all_, row) => all_ + (row.tokens_in ?? 0), 0), tokensOut: agent.reduce((all_, row) => all_ + (row.tokens_out ?? 0), 0) },
        topConversations: byCost([...groups(agent, row => row.conversation_id ?? '')].map(([conversationId, group]) => ({ conversationId, title: group[0]!.ticket_title, costUsd: sum(group), estimatedCostUsd: estimated(group), turns: group.length, lastAt: group[0]!.started_at }))).slice(0, 5),
      },
      ...beside.ofProject(projectId, filters, { from: since, to: window.to }, { from: 2 * since - window.to, to: since }),
    }
  },
  /** GET …/invocations: the rows themselves, the latest or the costliest first. */
  invocations(projectId: string, query: URLSearchParams): InvocationsResponse {
    const list = within(matching(projectId, filtersIn(query)), range(query, '30d')), limit = Number(query.get('limit') ?? 100)
    if (query.get('sortBy') === 'cost') list.sort((a, b) => (b.total_cost_usd ?? 0) - (a.total_cost_usd ?? 0))
    return { rows: list.slice(0, limit), total: Math.min(list.length, limit), truncated: list.length > limit, totalAvailable: list.length }
  },
  /** GET /api/analytics: every project together. */
  everything(query: URLSearchParams): DesktopAnalyticsResponse {
    const window = range(query, '7d'), list = within(rows, window), today = list.filter(row => dayOf(row.started_at) === dayOf(Date.now()))
    return {
      period: { label: query.get('period') ?? '7d', from: dayOf(window.from), to: dayOf(window.to) },
      kpi: { totalCostUsd: sum(list), estimatedCostUsd: estimated(list), includesEstimated: estimated(list) > 0, pricedRuns: list.length, unpricedRuns: 0, costToday: sum(today), estimatedCostToday: estimated(today), pricedTodayRuns: today.length, unpricedTodayRuns: 0 },
      projectBreakdown: [...groups(list, row => row.project_id)].map(([projectId, group]) => ({ projectId, projectName: names.get(projectId) ?? projectId, totalCostUsd: sum(group), estimatedCostUsd: estimated(group), pricedRuns: group.length, unpricedRuns: 0, agentTurns: group.filter(row => row.ledger === 'agent').length })).sort((a, b) => b.totalCostUsd - a.totalCostUsd),
      costTimeline: daysOf(list, window).map(({ date, own }) => ({ date, costUsd: sum(own), estimatedCostUsd: estimated(own) })),
      byCategory: categoriesOf(list).map(({ surfaces: _surfaces, ...category }) => category),
      ...beside.ofApp(idsOf(null), window),
    }
  },
  /** GET …/budget/caps: what is spent against the limits, of a project or of the whole app. */
  limits(projectId: string | null) {
    const list = projectId ? rows.filter(row => row.project_id === projectId) : rows, now = new Date()
    const day = midnightOf(now), week = midnightOf(day, -((day.getDay() + 6) % 7)), month = new Date(now.getFullYear(), now.getMonth(), 1)
    const next = { day: midnightOf(day, 1), week: midnightOf(week, 7), month: new Date(now.getFullYear(), now.getMonth() + 1, 1) }
    const spend = { day: periodSpend(list, day, next.day), week: periodSpend(list, week, next.week), month: periodSpend(list, month, next.month) }
    const average = sum(within(list, { from: now.getTime() - 14 * DAY, to: now.getTime() })) / 14, remaining = Math.round((next.month.getTime() - day.getTime()) / DAY) - 1
    const caps = (scope: 'project' | 'desktop', limits: Limits, against: typeof spend) => (['day', 'week', 'month'] as const).flatMap(period => {
      const budgetUsd = limits[period], spentUsd = against[period].usd
      return budgetUsd ? [{ scope, period, budgetUsd, spentUsd, exhausted: spentUsd >= budgetUsd, resetsAt: next[period].toISOString() }] : []
    })
    const together = projectId ? { day: periodSpend(rows, day, next.day), week: periodSpend(rows, week, next.week), month: periodSpend(rows, month, next.month) } : spend
    const own = projectId ? limitsOf.get(projectId) ?? LIMITS : NONE
    return {
      generatedAt: now.toISOString(), spend,
      projection: { estimate: true, trailingDays: 14, avgDailyUsd: round(average), monthToDateUsd: spend.month.usd, remainingDays: remaining, projectedUsd: round(spend.month.usd + average * remaining) },
      config: projectId ? own : everywhere, ...(projectId ? { appConfig: everywhere } : {}), caps: [...caps('project', own, spend), ...caps('desktop', everywhere, together)],
      ...beside.ofLimits(idsOf(projectId)),
    }
  },
  /** GET …/budget: what went today, of a project or of the whole app, and its limits by the names each route gives them. */
  today(projectId: string | null) {
    const { config, spend } = spendingWorld.limits(projectId), { day, week, month } = keysOf(projectId)
    const runs = within(projectId ? rows.filter(row => row.project_id === projectId) : rows, { from: Date.parse(spend.day.startsAt), to: Date.now() }).length
    return {
      [day]: config.day, [week]: config.week, [month]: config.month,
      costToday: spend.day.usd, pricedRuns: runs, unpricedRuns: 0, budgetUtilizationPct: config.day ? spend.day.usd / config.day * 100 : null,
      ...beside.ofToday(idsOf(projectId), projectId === null),
    }
  },
  /** The person sets a limit, of a project or of the whole app; null takes it away. */
  setLimits(projectId: string | null, body: Record<string, unknown>): void {
    const { config } = spendingWorld.limits(projectId), keys = keysOf(projectId)
    const given = (period: keyof Limits): number | null => { const value = body[keys[period]]; return value === undefined ? config[period] : typeof value === 'number' ? value : null }
    const next: Limits = { day: given('day'), week: given('week'), month: given('month') }
    if (projectId) limitsOf.set(projectId, next); else everywhere = next
  },
  rows: (): readonly InvocationRow[] => rows,
}

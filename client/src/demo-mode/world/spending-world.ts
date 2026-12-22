/**
 * What the demo's agents have spent: a ledger of turns, invented once per scene, and the sums the
 * analytics screens ask for. Every figure on screen comes from the same rows, so a filter, a period
 * or a click on a category adds up the way it does in the app.
 */
import type { ByModelEntry, ByProviderEntry, DailyEntry, InvocationRow, InvocationsResponse, SpendCategory, SpendingResponse, Surface } from '../../features/analytics/types/spending'
import { SPEND_CATEGORIES, categoryForSurface } from '../../features/analytics/types/spending'
import type { DesktopAnalyticsResponse } from '../../types'

const DAY = 86_400_000
/** What the ledger is about: the Specs and missions of each project, by name. */
export interface SpendingSeed {
  projects: Array<{ id: string; name: string; /** Share of the work, 0 to 1. */ weight: number; specs: Array<{ id: number; title: string }>; missions: string[] }>
}

let rows: InvocationRow[] = []
let names = new Map<string, string>()
let config = { day: null as number | null, week: 40 as number | null, month: 140 as number | null }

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
/** The person's own calendar day. */
const dayOf = (at: string | number): string => { const date = new Date(at); return `${date.getFullYear()}-${String(date.getMonth() + 1).padStart(2, '0')}-${String(date.getDate()).padStart(2, '0')}` }

function range(query: URLSearchParams, fallback: string): { from: number; to: number } {
  const period = query.get('period') ?? fallback, to = Date.now()
  if (period === 'custom' && query.get('from') && query.get('to')) return { from: Date.parse(`${query.get('from')}T00:00:00`), to: Date.parse(`${query.get('to')}T23:59:59`) }
  if (period === 'all') return { from: rows.reduce((first, row) => Math.min(first, Date.parse(row.started_at)), to), to }
  const days = period === '7d' ? 7 : period === '90d' ? 90 : 30, start = new Date(to)
  start.setHours(0, 0, 0, 0)
  return { from: start.getTime() - (days - 1) * DAY, to }
}
const within = (list: readonly InvocationRow[], { from, to }: { from: number; to: number }): InvocationRow[] => list.filter(row => { const at = Date.parse(row.started_at); return at >= from && at <= to })

/** The rows a project's analytics screen asks for, before its period. */
function matching(projectId: string, query: URLSearchParams): InvocationRow[] {
  const list = (name: string): string[] => (query.get(name) ?? '').split(',').filter(Boolean)
  const surfaces = list('surface'), categories = list('category'), providers = list('provider'), models = list('model'), status = query.get('status'), least = Number(query.get('minCostUsd') ?? 0), ticket = Number(query.get('ticketId') ?? 0)
  return rows.filter(row => row.project_id === projectId
    && (!surfaces.length || surfaces.includes(row.surface)) && (!categories.length || categories.includes(categoryForSurface(row.surface)))
    && (!providers.length || providers.includes(row.provider ?? '')) && (!models.length || models.includes(row.model ?? ''))
    && (!status || row.status === status) && (row.total_cost_usd ?? 0) >= least && (!ticket || row.ticket_id === ticket))
}

const categoriesOf = (list: readonly InvocationRow[]) => byCost(SPEND_CATEGORIES.map(category => {
  const own = list.filter(row => categoryForSurface(row.surface) === category)
  return {
    category, costUsd: sum(own), estimatedCostUsd: estimated(own), count: own.length, tokens: tokens(own), unpricedCount: 0,
    surfaces: byCost([...groups(own, row => row.surface)].map(([surface, group]) => ({ surface: surface as Surface, costUsd: sum(group), count: group.length, tokens: tokens(group) }))),
  }
}))
function daysOf(list: readonly InvocationRow[], { from, to }: { from: number; to: number }): Array<{ date: string; own: InvocationRow[] }> {
  const days = groups(list, row => dayOf(row.started_at)), found: Array<{ date: string; own: InvocationRow[] }> = []
  for (let at = from; at <= to; at += DAY) found.push({ date: dayOf(at), own: days.get(dayOf(at)) ?? [] })
  return found
}

function periodSpend(list: readonly InvocationRow[], from: Date, resets: Date) {
  const own = within(list, { from: from.getTime(), to: Date.now() })
  return {
    startsAt: from.toISOString(), resetsAt: resets.toISOString(), usd: sum(own), estimatedUsd: estimated(own),
    byProvider: [...groups(own, row => row.provider ?? 'claude')].map(([provider, group]) => ({ provider, usd: sum(group), estimatedUsd: estimated(group), invocations: group.length, turns: group.reduce((total, row) => total + (row.num_turns ?? 0), 0) })),
  }
}

export const spendingWorld = {
  reset(seed: SpendingSeed | undefined, now = Date.now()): void {
    rows = []
    names = new Map(seed?.projects.map(project => [project.id, project.name]))
    config = { day: null, week: 40, month: 140 }
    if (!seed) return
    const random = generator(41)
    let count = 0
    const add = (project: string, surface: Surface, at: number, cost: number, turns: number, ref: Partial<InvocationRow>, engine: { provider: string; model: string }): void => {
      const minutes = Math.max(1, Math.round(turns * (0.4 + random() * 0.5)))
      rows.push({
        id: `demo-turn-${++count}`, project_id: project, surface, surface_ref_id: null, ticket_id: null, conversation_id: null, ticket_title: null,
        status: random() < 0.03 ? 'failed' : 'success', started_at: new Date(at).toISOString(), finished_at: new Date(at + minutes * 60_000).toISOString(), created_at: new Date(at).toISOString(),
        duration_ms: minutes * 60_000, duration_api_ms: minutes * 48_000, session_id: null,
        tokens_in: Math.round(cost * 9_000), tokens_out: Math.round(cost * 14_000), tokens_cache_read: Math.round(cost * 690_000), tokens_cache_create: Math.round(cost * 61_000),
        total_cost_usd: round(cost), total_cost_usd_estimated: engine.provider === 'codex' ? 1 : 0, num_turns: turns, ...engine, ...ref,
      })
    }
    for (let back = 89; back >= 0; back--) {
      const midnight = new Date(now - back * DAY)
      midnight.setHours(0, 0, 0, 0)
      const weekend = midnight.getDay() === 0 || midnight.getDay() === 6
      for (const project of seed.projects) {
        // Work grows over the months, and rests on weekends.
        const pace = project.weight * (weekend ? 0.25 : 1) * (0.55 + 0.5 * (89 - back) / 89)
        for (let turn = 0; turn < 7; turn++) {
          if (random() > pace) continue
          const at = midnight.getTime() + (8 + random() * 11) * 3_600_000
          if (at > now) continue
          const kind = random(), engine = random() < 0.22 ? { provider: 'codex', model: 'gpt-6.2-sol' } : random() < 0.2 ? { provider: 'claude', model: 'claude-opus-5-6' } : { provider: 'claude', model: 'claude-sonnet-5-6' }
          if (kind < 0.42) {
            if (!project.specs.length) continue
            const spec = project.specs[Math.floor(random() * project.specs.length)]!
            add(project.id, 'intent', at, 0.35 + random() * 1.5, 14 + Math.round(random() * 40), { ticket_id: spec.id, ticket_title: spec.title, conversation_id: `demo-turns-${spec.id}`, ledger: 'agent' }, engine)
          } else if (kind < 0.86) {
            if (!project.missions.length) continue
            const index = Math.floor(random() * project.missions.length)
            add(project.id, 'mission', at, 0.08 + random() * 0.5, 3 + Math.round(random() * 12), { ticket_title: project.missions[index]!, conversation_id: `demo-talk-${project.id}-${index}`, ledger: 'agent' }, engine)
          } else add(project.id, 'file-summary', at, 0.01 + random() * 0.05, 1, {}, { provider: 'claude', model: 'claude-haiku-5-5' })
        }
      }
    }
    rows.sort((a, b) => b.started_at.localeCompare(a.started_at))
  },

  /** GET …/spending of a project. */
  spending(projectId: string, query: URLSearchParams): SpendingResponse {
    const window = range(query, '30d'), all = matching(projectId, query), list = within(all, window), before = within(all, { from: window.from - (window.to - window.from), to: window.from - 1 })
    const total = sum(list), previous = sum(before), agent = list.filter(row => row.ledger === 'agent')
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
    }
  },
  /** GET …/invocations: the rows themselves, the latest or the costliest first. */
  invocations(projectId: string, query: URLSearchParams): InvocationsResponse {
    const list = within(matching(projectId, query), range(query, '30d')), limit = Number(query.get('limit') ?? 100)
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
    }
  },
  /** GET …/budget/caps: what is spent against the limits, of a project or of the whole app. */
  limits(projectId: string | null) {
    const list = projectId ? rows.filter(row => row.project_id === projectId) : rows, now = new Date()
    const day = new Date(now.getFullYear(), now.getMonth(), now.getDate()), week = new Date(day.getTime() - ((day.getDay() + 6) % 7) * DAY), month = new Date(now.getFullYear(), now.getMonth(), 1)
    const next = { day: new Date(day.getTime() + DAY), week: new Date(week.getTime() + 7 * DAY), month: new Date(now.getFullYear(), now.getMonth() + 1, 1) }
    const spend = { day: periodSpend(list, day, next.day), week: periodSpend(list, week, next.week), month: periodSpend(list, month, next.month) }
    const average = sum(within(list, { from: now.getTime() - 14 * DAY, to: now.getTime() })) / 14, remaining = Math.round((next.month.getTime() - day.getTime()) / DAY) - 1
    const none = { day: null, week: null, month: null }
    return {
      generatedAt: now.toISOString(), spend,
      projection: { estimate: true, trailingDays: 14, avgDailyUsd: round(average), monthToDateUsd: spend.month.usd, remainingDays: remaining, projectedUsd: round(spend.month.usd + average * remaining) },
      config: projectId ? config : none, ...(projectId ? { appConfig: none } : {}),
      caps: projectId ? (['day', 'week', 'month'] as const).flatMap(period => config[period] ? [{ scope: 'project', period, budgetUsd: config[period], spentUsd: spend[period].usd, exhausted: spend[period].usd >= config[period]!, resetsAt: next[period].toISOString() }] : []) : [],
    }
  },
  /** The person sets a limit of the project; null takes it away. */
  setLimits(body: Record<string, unknown>): void {
    const given = (key: string, now: number | null): number | null => key in body ? (typeof body[key] === 'number' ? body[key] as number : null) : now
    config = { day: given('dailyBudgetUsd', config.day), week: given('weeklyBudgetUsd', config.week), month: given('monthlyBudgetUsd', config.month) }
  },
}

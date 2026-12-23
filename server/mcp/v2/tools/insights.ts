import { z } from 'zod'
import { present } from '../core/text'
import type { ProjectRow } from '../../../desktop-db'
import { periodEnd, periodStart, type CapPeriod } from '../../../modules/execution/domain/spend-caps'
import { apiCall } from '../../tools/types'
import { decodeCursor, encodeCursor } from '../core/cursor'
import { V2ToolError, relay, result, type V2Envelope } from '../core/envelope'
import { hasMessage, type Lang } from '../core/lang'
import { formatRef, parseRef, type Ref } from '../core/refs'
import { defineTool, type V2CallContext } from '../core/registry'
import { neutralize, untrusted } from '../core/untrusted'
import { F, optionsOf } from '../core/views'
import { appSpending, computersSentence, projectSpending, type AllComputers, type ComputerShare } from './all-computers'

/**
 * WP8 `specrails_insights`: spend, analytics, subscription usage, provider
 * quotas, what-if pricing, spend limits and machine resources. Every read
 * goes through the app's own read
 * models (loopback routes); nothing here re-computes money or holds policy.
 *
 * Money stays honest: `usd` is the priced total, `estimatedUsd` the part that
 * came from the rate card (no provider-reported cost), `reportedUsd` the rest;
 * runs with no cost are counted, never priced at zero. Forecasts and
 * projections are always labelled estimates. App-wide reads use the
 * cross-project read models (`/api/analytics`, `/api/budget/caps`, `/api/inbox`,
 * in-memory usage and quota), never one call per project.
 */

type Row = Record<string, unknown>
const rec = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const rows = (value: unknown): Row[] => Array.isArray(value) ? value.map(rec) : []
const num = (value: unknown): number | null => typeof value === 'number' && Number.isFinite(value) ? value : null
const str = (value: unknown): string | null => typeof value === 'string' && value.length > 0 ? value : null
const cents = (value: number): number => Math.round(value * 100) / 100
const money4 = (value: number | null): number | null => value === null ? null : Math.round(value * 10_000) / 10_000

// ── Formatting (localized numbers, the person's clock) ─────────────────────

const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-PT', it: 'it-IT', zh: 'zh-CN', ja: 'ja-JP' }
const localeOf = (ctx: V2CallContext) => LOCALE[ctx.v2.lang] ?? 'en-US'

function usdText(ctx: V2CallContext, value: number | null): string {
  if (value === null) return '?'
  return new Intl.NumberFormat(localeOf(ctx), { style: 'currency', currency: 'USD', minimumFractionDigits: 2, maximumFractionDigits: 2 }).format(value)
}

const pctText = (value: number | null): string => value === null ? '?%' : `${Math.round(value)}%`

/** "23:10" today, "Mon 09:00" within a week, else "Dec 2, 09:00" (the machine's local time). */
export function clockText(lang: Lang, iso: string | null, now = new Date()): string {
  if (!iso) return '?'
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return '?'
  const locale = LOCALE[lang] ?? 'en-US'
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false }
  const sameDay = at.toDateString() === now.toDateString()
  if (sameDay) return new Intl.DateTimeFormat(locale, time).format(at)
  const days = Math.abs(at.getTime() - now.getTime()) / 86_400_000
  if (days < 6.5) return new Intl.DateTimeFormat(locale, { weekday: 'short', ...time }).format(at)
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', ...time }).format(at)
}

export function durationText(ms: number | null): string {
  if (ms === null || !Number.isFinite(ms)) return '?'
  if (ms < 60_000) return `${Math.max(1, Math.round(ms / 1000))} s`
  const minutes = Math.round(ms / 60_000)
  if (minutes < 60) return `${minutes} min`
  const hours = Math.floor(minutes / 60)
  const rest = minutes % 60
  return rest ? `${hours} h ${rest} min` : `${hours} h`
}


/** A localized word with a raw fallback (unknown categories, providers). */
function word(ctx: V2CallContext, key: string, fallback: string): string {
  return hasMessage(key) ? ctx.v2.t(key) : fallback
}

/** `key_one` when count is 1 and the catalog has it (English plurals; WP12 adds the rest). */
function tc(ctx: V2CallContext, key: string, count: number, params: Record<string, string | number | null | undefined>): string {
  return ctx.v2.t(count === 1 && hasMessage(`${key}_one`) ? `${key}_one` : key, params)
}

const PROVIDER_NAMES: Record<string, string> = { claude: 'Claude', codex: 'Codex', gemini: 'Gemini', kimi: 'Kimi', opencode: 'OpenCode' }
const providerName = (id: string) => PROVIDER_NAMES[id] ?? id

// ── Windows (since/until) ──────────────────────────────────────────────────

const KEYWORDS = ['today', 'week', 'month', '7d', '30d', '90d', 'all'] as const
type PeriodName = typeof KEYWORDS[number] | 'custom'

interface Window {
  name: PeriodName
  from: string | null
  to: string | null
  /** Query parameters the spending routes understand. */
  params: Record<string, string>
  /** The cap period whose spend overview matches this window exactly. */
  capPeriod: CapPeriod | null
  /** Whole days covered (what-if, profiles). */
  days: number
}

function isoOf(value: string, label: string, t: V2CallContext['v2']['t']): string {
  const ms = Date.parse(value)
  if (!Number.isFinite(ms)) throw new V2ToolError('invalid_input', `${label}: ${t('insights.error.period')}`)
  return new Date(ms).toISOString()
}

function windowOf(ctx: V2CallContext, args: Record<string, unknown>, fallback: typeof KEYWORDS[number], now = new Date()): Window {
  const since = typeof args.since === 'string' && args.since.trim() ? args.since.trim() : fallback
  const until = typeof args.until === 'string' && args.until.trim() ? isoOf(args.until.trim(), 'until', ctx.v2.t) : null
  const span = (from: Date, to: Date) => Math.max(1, Math.ceil((to.getTime() - from.getTime()) / 86_400_000))
  const custom = (name: PeriodName, from: Date, to: Date, capPeriod: CapPeriod | null): Window => {
    const end = until ?? to.toISOString()
    return { name, from: from.toISOString(), to: end, params: { period: 'custom', from: from.toISOString(), to: end }, capPeriod: until ? null : capPeriod, days: span(from, new Date(end)) }
  }
  if (since === 'today') return custom('today', periodStart('day', now), periodEnd('day', now), 'day')
  if (since === 'week') return custom('week', periodStart('week', now), periodEnd('week', now), 'week')
  if (since === 'month') return custom('month', periodStart('month', now), periodEnd('month', now), 'month')
  if (since === '7d' || since === '30d' || since === '90d') {
    const days = parseInt(since, 10)
    if (until) return custom('custom', new Date(now.getTime() - days * 86_400_000), new Date(until), null)
    return { name: since, from: null, to: null, params: { period: since }, capPeriod: null, days }
  }
  if (since === 'all') return { name: 'all', from: null, to: until, params: until ? { period: 'custom', from: '1970-01-01T00:00:00.000Z', to: until } : { period: 'all' }, capPeriod: null, days: 365 }
  const from = new Date(isoOf(since, 'since', ctx.v2.t))
  return custom('custom', from, until ? new Date(until) : now, null)
}

const periodWord = (ctx: V2CallContext, window: Window) => ctx.v2.t(`insights.period.${window.name}`)
const query = (params: Record<string, unknown>): string => {
  const parts = Object.entries(params).filter(([, value]) => present(value)).map(([key, value]) => `${encodeURIComponent(key)}=${encodeURIComponent(Array.isArray(value) ? value.join(',') : String(value))}`)
  return parts.length ? `?${parts.join('&')}` : ''
}

// ── Scope, projects, refs ──────────────────────────────────────────────────

interface Scope { scope: 'app' | 'project'; project: ProjectRow | null }

function scopeOf(ctx: V2CallContext, args: Record<string, unknown>): Scope {
  if (args.scope === 'app') return { scope: 'app', project: null }
  if (args.scope === 'project' || present(args.project)) return { scope: 'project', project: ctx.v2.project(args) }
  return { scope: 'app', project: null }
}

const projectPath = (project: ProjectRow) => `/projects/${encodeURIComponent(project.id)}`
const projectRef = (project: Pick<ProjectRow, 'slug'>): Ref => formatRef('project', project.slug)
const whereText = (ctx: V2CallContext, project: ProjectRow | null) => project ? ctx.v2.t('insights.where.project', { name: project.name }) : ''

function slugMap(ctx: V2CallContext): Map<string, ProjectRow> {
  return new Map(ctx.v2.projects().map((row) => [row.id, row]))
}

interface Sources { status: Record<string, string>; warnings: string[] }
const sourcesOf = (): Sources => ({ status: {}, warnings: [] })

/** One read model; a failure is recorded (partial answer), never fatal. */
async function attempt(ctx: V2CallContext, sources: Sources, name: string, read: () => Promise<unknown>): Promise<Row | null> {
  try {
    const value = rec(await read())
    sources.status[name] = 'ok'
    return value
  } catch (err) {
    sources.status[name] = err instanceof Error ? err.message.slice(0, 120) : 'failed'
    sources.warnings.push(ctx.v2.t('insights.warning.partial', { source: name }))
    return null
  }
}

// ── Caps ───────────────────────────────────────────────────────────────────

interface CapView { scope: 'project' | 'app'; period: CapPeriod; budgetUsd: number; spentUsd: number; pct: number | null; exhausted: boolean; resetsAt: string | null }

function capsOf(value: unknown): CapView[] {
  return rows(value).flatMap((cap) => {
    const budget = num(cap.budgetUsd)
    const spent = num(cap.spentUsd) ?? 0
    const period = cap.period === 'day' || cap.period === 'week' || cap.period === 'month' ? cap.period : null
    if (budget === null || !period) return []
    return [{
      scope: cap.scope === 'project' ? 'project' as const : 'app' as const, period, budgetUsd: budget, spentUsd: cents(spent),
      pct: budget > 0 ? Math.round((spent / budget) * 1000) / 10 : null, exhausted: cap.exhausted === true, resetsAt: str(cap.resetsAt),
    }]
  })
}

/** The exhausted cap first, else the one closest to its budget. */
function tightest(caps: readonly CapView[]): CapView | null {
  return [...caps].sort((a, b) => Number(b.exhausted) - Number(a.exhausted) || (b.pct ?? 0) - (a.pct ?? 0))[0] ?? null
}

function capSentence(ctx: V2CallContext, cap: CapView): string {
  const params = { scope: ctx.v2.t(`insights.scope.${cap.scope}`), period: ctx.v2.t(`insights.cap.${cap.period}`), budget: usdText(ctx, cap.budgetUsd), pct: pctText(cap.pct), reset: clockText(ctx.v2.lang, cap.resetsAt) }
  const text = ctx.v2.t(cap.exhausted ? 'insights.summary.cap_exhausted' : 'insights.summary.cap', params)
  return cap.exhausted ? text : text.charAt(0).toUpperCase() + text.slice(1)
}

function projectionOf(value: unknown): { projectedUsd: number; monthToDateUsd: number; avgDailyUsd: number; estimate: true } | null {
  const projection = rec(value)
  const projected = num(projection.projectedUsd)
  if (projected === null) return null
  return { projectedUsd: cents(projected), monthToDateUsd: cents(num(projection.monthToDateUsd) ?? 0), avgDailyUsd: cents(num(projection.avgDailyUsd) ?? 0), estimate: true }
}

const join = (...sentences: Array<string | null | undefined | false>) => sentences.filter(Boolean).join(' ')

// ── spend ──────────────────────────────────────────────────────────────────

interface Money { provider?: string; model?: string; usd: number; estimatedUsd: number; reportedUsd: number; runs: number | null }
const money = (total: number, estimated: number, extra: Omit<Money, 'usd' | 'estimatedUsd' | 'reportedUsd'>): Money =>
  ({ ...extra, usd: cents(total), estimatedUsd: cents(estimated), reportedUsd: cents(Math.max(0, total - estimated)) })

/** A spending read model with every computer of the person in it; nothing when it could not be read. */
const ofAll = (read: (body: Row) => AllComputers, body: Row | null): { body: Row | null; byComputer: ComputerShare[] | null } => body ? read(body) : { body, byComputer: null }
const NAMES_OF_COMPUTERS = '/data/byComputer/*/name'

async function spend(ctx: V2CallContext, args: Record<string, unknown>) {
  const window = windowOf(ctx, args, 'today')
  const { scope, project } = scopeOf(ctx, args)
  const detail = ctx.v2.view === 'detail'
  const sources = sourcesOf()
  const tz = String(-new Date().getTimezoneOffset())
  const data: Row = { scope, ...(project ? { project: projectRef(project) } : {}), period: { name: window.name, from: window.from, to: window.to } }
  const refs: Record<string, Ref> = project ? { project: projectRef(project) } : {}
  let total: number | null = null
  let estimated = 0
  let runs = 0
  let unpriced = 0
  let categories: Row[] = []
  let capsData: Row | null
  let byComputer: ComputerShare[] | null

  if (project) {
    const base = projectPath(project)
    // options.provider: one provider's spend (the project's Analytics engine filter).
    const provider = str(optionsOf(args).provider)
    if (provider) data.provider = provider
    const [read, caps] = await Promise.all([
      attempt(ctx, sources, 'spending', () => apiCall(ctx, 'GET', `${base}/spending${query({ ...window.params, tzOffsetMinutes: tz, ...(provider ? { provider } : {}) })}`)),
      attempt(ctx, sources, 'caps', () => apiCall(ctx, 'GET', `${base}/budget/caps`)),
    ])
    capsData = caps
    const all = ofAll(projectSpending, read), spending = all.body
    byComputer = all.byComputer
    const summary = rec(spending?.summary)
    total = num(summary.totalCostUsd)
    estimated = num(summary.totalEstimatedCostUsd) ?? 0
    runs = num(summary.totalRuns) ?? 0
    unpriced = num(summary.unpricedRuns) ?? 0
    categories = rows(spending?.byCategory)
    // byProvider.costUsd is the provider-reported part only; byModel.costUsd is the priced total.
    data.byProvider = rows(spending?.byProvider).map((entry) => money((num(entry.costUsd) ?? 0) + (num(entry.estimatedCostUsd) ?? 0), num(entry.estimatedCostUsd) ?? 0, { provider: String(entry.provider ?? 'claude'), runs: num(entry.count) })).sort((a, b) => b.usd - a.usd)
    const tickets = rows(spending?.topTickets).filter((ticket) => (num(ticket.totalCostUsd) ?? 0) > 0).map((ticket) => {
      const id = num(ticket.ticketId)
      const ref = id !== null ? formatRef('spec', id, project.slug) : null
      return { kind: 'spec', ...(ref ? { ref } : {}), title: str(ticket.ticketTitle) ? neutralize(String(ticket.ticketTitle)) : id === null ? 'Not linked to a spec' : `#${id}`, usd: cents(num(ticket.totalCostUsd)!), runs: num(ticket.totalRuns) }
    })
    const missions = rows(rec(spending?.agentMissions).topConversations).filter((mission) => (num(mission.costUsd) ?? 0) > 0).map((mission) => ({
      kind: 'mission', ...(str(mission.conversationId) ? { ref: formatRef('mission', String(mission.conversationId)) } : {}),
      title: str(mission.title) ? neutralize(String(mission.title)) : 'Untitled mission', usd: cents(num(mission.costUsd)!), runs: num(mission.turns),
    }))
    data.top = [...tickets, ...missions].sort((a, b) => b.usd - a.usd).slice(0, detail ? 20 : 5)
    if (detail) {
      data.byModel = rows(spending?.byModel).map((entry) => money(num(entry.costUsd) ?? 0, num(entry.estimatedCostUsd) ?? 0, { provider: String(entry.provider ?? 'claude'), model: String(entry.model ?? '?'), runs: num(entry.count) })).sort((a, b) => b.usd - a.usd)
      data.bySurface = rows(spending?.bySurface).filter((entry) => (num(entry.count) ?? 0) > 0).map((entry) => ({ surface: entry.surface, usd: cents(num(entry.costUsd) ?? 0), runs: num(entry.count) }))
      data.previous = { usd: money4(num(summary.prevTotalCostUsd)), deltaPct: num(summary.deltaPct) }
      data.tokens = num(summary.totalTokens)
      data.timeline = rows(spending?.dailyTimeline).map((day) => ({ date: day.date, usd: cents(num(day.totalCostUsd) ?? 0) }))
    }
  } else {
    const [read, caps] = await Promise.all([
      attempt(ctx, sources, 'analytics', () => apiCall(ctx, 'GET', `/analytics${query(window.params)}`)),
      attempt(ctx, sources, 'caps', () => apiCall(ctx, 'GET', '/budget/caps')),
    ])
    capsData = caps
    const all = ofAll(appSpending, read), analytics = all.body
    byComputer = all.byComputer
    const kpi = rec(analytics?.kpi)
    total = num(kpi.totalCostUsd)
    estimated = num(kpi.estimatedCostUsd) ?? 0
    unpriced = num(kpi.unpricedRuns) ?? 0
    // Every ledger row of the window (priced or not), the same count a project's spend reports.
    runs = (num(kpi.pricedRuns) ?? 0) + unpriced
    categories = rows(analytics?.byCategory)
    const projects = slugMap(ctx)
    const breakdown = rows(analytics?.projectBreakdown).filter((entry) => (num(entry.totalCostUsd) ?? 0) > 0).map((entry) => {
      const row = typeof entry.projectId === 'string' ? projects.get(entry.projectId) : undefined
      return { kind: entry.kind === 'app' ? 'app' : 'project', ...(row ? { ref: projectRef(row) } : {}), title: String(entry.projectName ?? row?.name ?? entry.projectId ?? '?'),
        usd: cents(num(entry.totalCostUsd)!), estimatedUsd: cents(num(entry.estimatedCostUsd) ?? 0), runs: (num(entry.pricedRuns) ?? 0) + (num(entry.unpricedRuns) ?? 0) }
    }).sort((a, b) => b.usd - a.usd)
    data.top = breakdown.slice(0, detail ? 100 : 5)
    if (breakdown.length > (data.top as unknown[]).length) data.projectsWithSpend = breakdown.length
    if (detail) data.timeline = rows(analytics?.costTimeline).map((day) => ({ date: day.date, usd: cents(num(day.costUsd) ?? 0), estimatedUsd: cents(num(day.estimatedCostUsd) ?? 0) }))
  }

  // Provider split app-wide: the caps read model carries it for the cap periods.
  if (!project && window.capPeriod) {
    const period = rec(rec(capsData?.spend)[window.capPeriod])
    data.byProvider = rows(period.byProvider).map((entry) => money(num(entry.usd) ?? 0, num(entry.estimatedUsd) ?? 0, { provider: String(entry.provider ?? 'claude'), runs: num(entry.invocations) }))
  }
  const caps = capsOf(capsData?.caps)
  const projection = projectionOf(capsData?.projection)
  Object.assign(data, total === null ? { usd: null } : money(total, estimated, { runs }), unpriced ? { unpricedRuns: unpriced } : {})
  data.byCategory = categories.filter((entry) => (num(entry.costUsd) ?? 0) > 0).map((entry) => ({ category: String(entry.category), usd: cents(num(entry.costUsd)!), estimatedUsd: cents(num(entry.estimatedCostUsd) ?? 0) })).sort((a, b) => b.usd - a.usd)
  data.caps = caps
  if (projection) data.projection = projection
  if (byComputer) data.byComputer = byComputer
  // What in this answer is only of this computer, when the rest is of all of them or another one can spend here too.
  const onlyHere = [...(byComputer ? project ? ['top', ...(detail ? ['bySurface'] : [])] : data.byProvider ? ['byProvider'] : [] : []), ...(capsData?.onlyThisComputer === true ? [...(caps.length ? ['caps'] : []), ...(projection ? ['projection'] : [])] : [])]
  if (onlyHere.length) data.onlyThisComputer = onlyHere
  for (const item of (data.top as Array<{ ref?: Ref }>)) if (item.ref) refs[item.ref] = item.ref

  const params = { where: whereText(ctx, project), period: periodWord(ctx, window), runs, usd: usdText(ctx, total), estimated: usdText(ctx, cents(estimated)) }
  const head = total === null ? ctx.v2.t('insights.summary.spend_unavailable', params)
    : tc(ctx, estimated >= 0.005 ? 'insights.summary.spend_estimated' : 'insights.summary.spend', runs, params)
  const cap = tightest(caps)
  const top = (data.byCategory as Array<{ category: string; usd: number }>)[0]
  const tail = cap ? capSentence(ctx, cap)
    : top ? ctx.v2.t('insights.summary.top_category', { category: word(ctx, `insights.category.${top.category}`, top.category), usd: usdText(ctx, top.usd) }) : null
  return result(data, {
    summary: join(head, computersSentence(ctx, byComputer, (usd) => usdText(ctx, usd)), tail, cap && capsData?.onlyThisComputer === true && ctx.v2.t('insights.summary.limits_here'), unpriced && total !== null ? tc(ctx, 'insights.summary.spend_unpriced', unpriced, { count: unpriced }) : null),
    refs, warnings: sources.warnings, untrusted: untrusted('/data/top/*/title', ...(byComputer ? [NAMES_OF_COMPUTERS] : [])),
  })
}

// ── analytics ──────────────────────────────────────────────────────────────

async function analytics(ctx: V2CallContext, args: Record<string, unknown>) {
  const report = typeof args.report === 'string' ? args.report : 'dashboard'
  const { project: scoped, scope } = scopeOf(ctx, args)
  if (report === 'dashboard' && scope === 'app') return appDashboard(ctx, args)
  const project = scoped ?? ctx.v2.project(args)
  switch (report) {
    case 'dashboard': return projectDashboard(ctx, args, project)
    case 'invocations': return invocations(ctx, args, project)
    case 'ticket_summary': return ticketSummary(ctx, args, project)
    default: throw new V2ToolError('invalid_input', `Unknown report "${report}".`)
  }
}

/** App-wide spend dashboard: totals, today, the costliest projects (spend only). */
async function appDashboard(ctx: V2CallContext, args: Record<string, unknown>) {
  const window = windowOf(ctx, args, '30d')
  const { body: data, byComputer } = appSpending(rec(await apiCall(ctx, 'GET', `/analytics${query(window.params)}`)))
  const kpi = rec(data.kpi)
  const projects = slugMap(ctx)
  const detail = ctx.v2.view === 'detail'
  const breakdown = rows(data.projectBreakdown).map((entry) => {
    const row = typeof entry.projectId === 'string' ? projects.get(entry.projectId) : undefined
    const unpriced = num(entry.unpricedRuns) ?? 0
    return {
      ...(row ? { ref: projectRef(row) } : {}), kind: entry.kind === 'app' ? 'app' : 'project', title: String(entry.projectName ?? row?.name ?? '?'),
      usd: cents(num(entry.totalCostUsd) ?? 0), estimatedUsd: cents(num(entry.estimatedCostUsd) ?? 0), ...(unpriced ? { unpricedRuns: unpriced } : {}),
    }
  }).sort((a, b) => b.usd - a.usd)
  const shown = breakdown.slice(0, detail ? 100 : 10)
  const unpriced = num(kpi.unpricedRuns) ?? 0
  const out: Row = {
    report: 'dashboard', scope: 'app', period: { name: window.name, from: window.from, to: window.to },
    ...money(num(kpi.totalCostUsd) ?? 0, num(kpi.estimatedCostUsd) ?? 0, { runs: (num(kpi.pricedRuns) ?? 0) + unpriced }), ...(unpriced ? { unpricedRuns: unpriced } : {}),
    today: { usd: cents(num(kpi.costToday) ?? 0), estimatedUsd: cents(num(kpi.estimatedCostToday) ?? 0) },
    byCategory: rows(data.byCategory).filter((entry) => (num(entry.costUsd) ?? 0) > 0).map((entry) => ({ category: String(entry.category), usd: cents(num(entry.costUsd)!), estimatedUsd: cents(num(entry.estimatedCostUsd) ?? 0) })).sort((a, b) => b.usd - a.usd),
    ...(byComputer ? { byComputer } : {}),
    projects: shown, projectCount: breakdown.length,
    ...(detail ? { timeline: rows(data.costTimeline).map((day) => ({ date: day.date, usd: cents(num(day.costUsd) ?? 0), estimatedUsd: cents(num(day.estimatedCostUsd) ?? 0) })) } : {}),
  }
  const costliest = breakdown.find((entry) => entry.usd > 0)
  return result(out, {
    summary: join(
      ctx.v2.t('insights.summary.dashboard_app', { period: periodWord(ctx, window), usd: usdText(ctx, num(kpi.totalCostUsd)) }),
      computersSentence(ctx, byComputer, (usd) => usdText(ctx, usd)),
      window.name === 'today' ? null : ctx.v2.t('insights.summary.dashboard_today', { usd: usdText(ctx, num(kpi.costToday) ?? 0) }),
      costliest ? ctx.v2.t('insights.summary.costliest_project', { name: costliest.title, usd: usdText(ctx, costliest.usd) }) : null,
    ),
    refs: Object.fromEntries(shown.filter((entry) => entry.ref).map((entry) => [entry.ref!, entry.ref!])), ...(byComputer ? { untrusted: untrusted(NAMES_OF_COMPUTERS) } : {}),
  })
}

/** One project's spend dashboard: total, the previous period, tokens, the categories (spend only). */
async function projectDashboard(ctx: V2CallContext, args: Record<string, unknown>, project: ProjectRow) {
  const window = windowOf(ctx, args, '30d')
  const base = projectPath(project)
  const sources = sourcesOf()
  const tz = String(-new Date().getTimezoneOffset())
  const { body: spending, byComputer } = ofAll(projectSpending, await attempt(ctx, sources, 'spending', () => apiCall(ctx, 'GET', `${base}/spending${query({ ...window.params, tzOffsetMinutes: tz })}`)))
  if (!spending) throw new V2ToolError('provider_unavailable', sources.warnings.join(' '))
  const summary = rec(spending?.summary)
  const out: Row = {
    report: 'dashboard', scope: 'project', project: projectRef(project), period: { name: window.name, from: window.from, to: window.to },
    ...money(num(summary.totalCostUsd) ?? 0, num(summary.totalEstimatedCostUsd) ?? 0, { runs: num(summary.totalRuns) }),
    previousUsd: money4(num(summary.prevTotalCostUsd)), deltaPct: num(summary.deltaPct),
    tokens: num(summary.totalTokens), unpricedRuns: num(summary.unpricedRuns) ?? 0,
    byCategory: rows(spending?.byCategory).filter((entry) => (num(entry.costUsd) ?? 0) > 0).map((entry) => ({ category: String(entry.category), usd: cents(num(entry.costUsd)!), estimatedUsd: cents(num(entry.estimatedCostUsd) ?? 0) })).sort((a, b) => b.usd - a.usd),
    ...(byComputer ? { byComputer } : {}),
  }
  const deltaPct = num(summary.deltaPct)
  return result(out, {
    summary: join(
      ctx.v2.t('insights.summary.dashboard_project', { where: whereText(ctx, project), period: periodWord(ctx, window), usd: usdText(ctx, num(summary.totalCostUsd)), delta: deltaPct === null ? '—' : `${deltaPct >= 0 ? '+' : ''}${Math.round(deltaPct)}%` }),
      computersSentence(ctx, byComputer, (usd) => usdText(ctx, usd)),
    ),
    refs: { project: projectRef(project) }, warnings: sources.warnings, ...(byComputer ? { untrusted: untrusted(NAMES_OF_COMPUTERS) } : {}),
  })
}

const INVOCATION_FILTERS = ['provider', 'model', 'surface', 'status', 'minCostUsd', 'sortBy'] as const

function specIdOf(value: unknown): number | null {
  if (typeof value === 'number' && Number.isInteger(value)) return value
  if (typeof value !== 'string') return null
  const parsed = parseRef(value)
  const raw = parsed ? (parsed.kind === 'spec' ? parsed.id : null) : value.replace(/^#/, '')
  const id = raw !== null ? Number(raw) : NaN
  return Number.isInteger(id) && id >= 0 ? id : null
}

async function invocations(ctx: V2CallContext, args: Record<string, unknown>, project: ProjectRow) {
  const window = windowOf(ctx, args, '30d')
  const options = optionsOf(args)
  const filters: Record<string, unknown> = Object.fromEntries(INVOCATION_FILTERS.map((key) => [key, options[key]]))
  const spec = options.spec !== undefined ? specIdOf(options.spec) : null
  if (options.spec !== undefined && spec === null) throw new V2ToolError('invalid_input', ctx.v2.t('insights.error.spec'))
  const key = `inv:${project.id}:${window.name}:${JSON.stringify(filters)}:${spec ?? ''}`.slice(0, 120)
  const offset = decodeCursor(args.cursor, key)?.offset ?? 0
  const limit = Math.min(typeof args.limit === 'number' && args.limit > 0 ? args.limit : 25, 100)
  const data = rec(await apiCall(ctx, 'GET', `${projectPath(project)}/invocations${query({ ...window.params, ...filters, ...(spec !== null ? { ticketId: spec } : {}), limit, offset })}`))
  const items = rows(data.rows).map((row) => {
    const surface = String(row.surface ?? '?')
    const ticket = num(row.ticket_id)
    return {
      id: row.id, at: row.started_at, surface, provider: row.provider ?? 'claude', model: row.model ?? null, status: row.status,
      usd: money4(num(row.total_cost_usd)), estimated: row.total_cost_usd_estimated === 1, durationMs: num(row.duration_ms), turns: num(row.num_turns),
      tokens: [row.tokens_in, row.tokens_out, row.tokens_cache_read, row.tokens_cache_create].some((value) => num(value) !== null)
        ? (num(row.tokens_in) ?? 0) + (num(row.tokens_out) ?? 0) + (num(row.tokens_cache_read) ?? 0) + (num(row.tokens_cache_create) ?? 0) : null,
      ...(ticket !== null ? { spec: formatRef('spec', ticket, project.slug) } : {}),
      ...(row.ledger === 'agent' && str(row.conversation_id) ? { mission: formatRef('mission', String(row.conversation_id)) } : {}),
      ...(str(row.ticket_title) ? { title: neutralize(String(row.ticket_title)) } : {}),
    }
  })
  const total = num(data.totalAvailable) ?? num(data.total) ?? items.length
  const end = offset + items.length
  const more = end < total && items.length > 0
  const params = { shown: items.length, total, where: whereText(ctx, project), period: periodWord(ctx, window) }
  return result({ report: 'invocations', project: projectRef(project), period: { name: window.name, from: window.from, to: window.to }, items }, {
    summary: items.length ? ctx.v2.t('insights.summary.invocations', params) : ctx.v2.t('insights.summary.invocations_empty', params),
    refs: { project: projectRef(project) },
    page: { cursor: more ? encodeCursor({ offset: end, path: '/items', key }) : null, total, truncated: more },
    untrusted: untrusted('/data/items/*/title'),
  })
}

async function ticketSummary(ctx: V2CallContext, args: Record<string, unknown>, project: ProjectRow) {
  const options = optionsOf(args)
  const id = specIdOf(options.spec ?? args.ref)
  if (id === null) throw new V2ToolError('invalid_input', ctx.v2.t('insights.error.spec'))
  const data = rec(await apiCall(ctx, 'GET', `${projectPath(project)}/tickets/${id}/spending-summary`))
  const usd = num(data.totalCostUsd) ?? 0
  const estimated = num(data.estimatedCostUsd) ?? 0
  const ref = formatRef('spec', id, project.slug)
  const out = {
    report: 'ticket_summary', spec: ref, title: str(data.ticketTitle) ? neutralize(String(data.ticketTitle)) : null, deleted: data.isDeleted === true,
    ...money(usd, estimated, { runs: num(data.totalRuns) }), unpricedRuns: num(data.unpricedRuns) ?? 0, tokens: num(data.totalTokens), turns: num(data.totalTurns),
    activeDurationMs: num(data.activeDurationMs),
    bySurface: Object.entries(rec(data.bySurface)).map(([surface, value]) => ({ surface, runs: num(rec(value).count) ?? 0, usd: cents(num(rec(value).costUsd) ?? 0) })).filter((entry) => entry.runs > 0),
  }
  const params = { id, usd: usdText(ctx, usd), runs: num(data.totalRuns) ?? 0, time: durationText(num(data.activeDurationMs)), estimated: usdText(ctx, cents(estimated)) }
  return result(out, {
    summary: tc(ctx, estimated >= 0.005 ? 'insights.summary.ticket_estimated' : 'insights.summary.ticket', params.runs, params),
    refs: { spec: ref, project: projectRef(project) }, untrusted: untrusted('/data/title'),
  })
}









// ── export ─────────────────────────────────────────────────────────────────

async function exportReport(ctx: V2CallContext, args: Record<string, unknown>) {
  const project = ctx.v2.project(args)
  const window = windowOf(ctx, args, '30d')
  const options = optionsOf(args)
  const format = options.format === 'json' ? 'json' : 'csv'
  const mode = options.mode === 'raw' ? 'raw' : 'summary'
  const filters = Object.fromEntries(INVOCATION_FILTERS.map((key) => [key, options[key]]))
  const body = await apiCall(ctx, 'GET', `${projectPath(project)}/analytics/export${query({ ...window.params, ...filters, format, mode })}`)
  return result({ format, mode, project: projectRef(project), period: { name: window.name, from: window.from, to: window.to }, content: body }, {
    summary: ctx.v2.t('insights.summary.export', { mode, format, where: whereText(ctx, project), period: periodWord(ctx, window) }),
    refs: { project: projectRef(project) }, untrusted: untrusted('/data/content'),
  })
}

// ── usage (subscription meters) ────────────────────────────────────────────

interface UsageWindowView { id: string; label: string; model: string | null; usedPct: number | null; resetsAt: string | null; minutes: number | null }

function windowName(ctx: V2CallContext, window: UsageWindowView): string {
  const base = word(ctx, `insights.window.${window.label}`, window.label)
  return window.model ? `${base} (${window.model})` : base
}

function usageSentence(ctx: V2CallContext, provider: Row): string {
  const id = String(provider.provider)
  const name = providerName(id)
  const plan = str(provider.plan) ? ` (${String(provider.plan).charAt(0).toUpperCase()}${String(provider.plan).slice(1)})` : ''
  const availability = String(provider.availability ?? 'unavailable')
  if (availability !== 'available') return ctx.v2.t(`insights.usage.${hasMessage(`insights.usage.${availability}`) ? availability : 'unavailable'}`, { provider: name })
  const windows = (provider.windows as UsageWindowView[])
  const account = windows.filter((window) => !window.model)
  const model = [...windows.filter((window) => window.model)].sort((a, b) => (b.usedPct ?? 0) - (a.usedPct ?? 0))[0]
  const shown = [...account, ...(model && (model.usedPct ?? 0) > Math.max(0, ...account.map((window) => window.usedPct ?? 0)) ? [model] : [])]
  const parts = shown.filter((window) => window.usedPct !== null).map((window) => ctx.v2.t(window.resetsAt ? 'insights.usage.window' : 'insights.usage.window_noreset', { window: windowName(ctx, window), pct: pctText(window.usedPct), reset: clockText(ctx.v2.lang, window.resetsAt) }))
  const spendRow = rec(provider.spend)
  if (num(spendRow.usedAmount) !== null) parts.push(ctx.v2.t('insights.usage.spend', { provider: name, used: usdText(ctx, num(spendRow.usedAmount)), limit: spendRow.limitStatus === 'unlimited' ? '∞' : usdText(ctx, num(spendRow.limitAmount)) }))
  const stale = provider.freshness === 'stale' && str(provider.observedAt) ? ctx.v2.t('insights.usage.stale', { at: clockText(ctx.v2.lang, String(provider.observedAt)) }) : ''
  if (!parts.length) return ctx.v2.t('insights.usage.no_windows', { provider: name, plan })
  const text = ctx.v2.t('insights.usage.available', { provider: name, plan, windows: parts.join('; ') })
  return stale ? text.replace(/\.$/, `${stale}.`) : text
}

function usageView(snapshot: unknown, providerFilter: string | null): Row[] {
  return rows(rec(snapshot).providers).filter((row) => !providerFilter || row.providerId === providerFilter).map((row) => ({
    provider: row.providerId, availability: row.availability, plan: row.plan ?? null, freshness: row.freshness, observedAt: row.observedAt ?? null,
    refreshing: row.refreshState === 'refreshing',
    windows: rows(row.windows).map((window): UsageWindowView => ({ id: String(window.id), label: String(window.label ?? 'window'), model: str(window.model), usedPct: num(window.usedPercent), resetsAt: str(window.resetsAt), minutes: num(window.durationMinutes) })),
    ...(row.spend ? { spend: { usedUsd: num(rec(row.spend).usedAmount), limitUsd: num(rec(row.spend).limitAmount), limitStatus: rec(row.spend).limitStatus, currency: rec(row.spend).currency, usedPct: num(rec(row.spend).usedPercent), resetsAt: rec(row.spend).resetsAt ?? null } } : {}),
    ...(row.issue ? { issue: row.issue } : {}), ...(row.retryAt ? { retryAt: row.retryAt } : {}),
  }))
}

async function usage(ctx: V2CallContext, args: Record<string, unknown>) {
  const options = optionsOf(args)
  const filter = str(options.provider)
  let snapshot: unknown
  let refreshed = false
  if (options.refresh === true) {
    const answer = rec(await apiCall(ctx, 'POST', '/subscription-usage/refresh', filter ? { providerId: filter } : {}))
    snapshot = answer.snapshot
    refreshed = true
  } else {
    snapshot = await apiCall(ctx, 'GET', '/subscription-usage')
  }
  const providers = usageView(snapshot, filter)
  const sentences = providers.map((provider) => usageSentence(ctx, provider))
  return result({ providers, revision: rec(snapshot).revision ?? null }, {
    summary: join(sentences.length ? sentences.join(' ') : ctx.v2.t('insights.summary.usage_none'), refreshed && providers.some((provider) => provider.refreshing) ? ctx.v2.t('insights.summary.refreshing') : null),
  })
}

// ── quota (provider limit state) ───────────────────────────────────────────

interface HeldItem { project: Ref | null; title: string; detail: string | null; limit: Row; since: string | null }

/** The spend limits the inbox read model says are reached, and what waits behind each. */
async function heldLimits(ctx: V2CallContext, sources: Sources, projectId: string | null): Promise<HeldItem[]> {
  const inbox = await attempt(ctx, sources, 'inbox', () => apiCall(ctx, 'GET', '/inbox'))
  const projects = slugMap(ctx)
  return rows(inbox?.items).filter((item) => item.kind === 'limit' && (!projectId || item.projectId === projectId)).map((item) => {
    const project = typeof item.projectId === 'string' ? projects.get(item.projectId) : undefined
    return { project: project ? projectRef(project) : null, title: neutralize(String(item.title ?? '')), detail: str(item.detail), limit: rec(item.limit), since: str(item.at) }
  })
}

function quotaSentence(ctx: V2CallContext, view: Row): string {
  const name = providerName(String(view.provider))
  const level = String(view.level ?? 'unknown')
  if (level === 'rejected') return view.rejectedUntil ? ctx.v2.t('insights.quota.rejected', { provider: name, reset: clockText(ctx.v2.lang, str(view.rejectedUntil)) }) : ctx.v2.t('insights.quota.rejected_indefinitely', { provider: name })
  return ctx.v2.t(`insights.quota.${hasMessage(`insights.quota.${level}`) ? level : 'unknown'}`, { provider: name, pct: pctText(num(view.usedPct)) })
}

function quotaView(value: unknown): Row[] {
  return rows(rec(value).providers).map((view) => ({
    provider: view.providerId, level: view.level, usedPct: num(view.usedPercent), window: view.windowId ?? null, rejectedUntil: view.rejectedUntil ?? null,
    rejectedIndefinitely: view.rejectedIndefinitely === true, observedAt: view.observedAt ?? null,
    windows: rows(view.windows).map((window) => ({ id: window.id, usedPct: num(window.usedPercent), resetsAt: window.resetsAt ?? null, minutes: num(window.windowMinutes), source: window.source })),
  }))
}

async function quota(ctx: V2CallContext, args: Record<string, unknown>) {
  const filter = str(optionsOf(args).provider)
  const providers = quotaView(await apiCall(ctx, 'GET', '/provider-quota')).filter((view) => !filter || view.provider === filter)
  const detail = ctx.v2.view === 'detail'
  const data = { providers: detail ? providers : providers.map(({ windows: _windows, ...rest }) => rest) }
  return result(data, {
    summary: providers.map((view) => quotaSentence(ctx, view)).join(' ') || ctx.v2.t('insights.summary.usage_none'),
  })
}

// ── what-if pricing ────────────────────────────────────────────────────────

const MODEL_REF = /^[a-z0-9][a-z0-9_-]{0,63}:[^\s:][^\s]{0,190}$/i

export function scenarioOf(value: unknown): { from: string; to: string; days: number | null } | 'list' | null {
  if (value === 'list') return 'list'
  if (typeof value === 'string') {
    const [from, to] = value.split(/\s*(?:->|→|=>)\s*/)
    return from && to && MODEL_REF.test(from) && MODEL_REF.test(to) ? { from, to, days: null } : null
  }
  const scenario = rec(value)
  const from = str(scenario.from)
  const to = str(scenario.to)
  const days = num(scenario.days)
  if (!from && !to) return Object.keys(scenario).length === 0 || scenario.list === true ? 'list' : null
  return from && to && MODEL_REF.test(from) && MODEL_REF.test(to) ? { from, to, days } : null
}

async function whatIf(ctx: V2CallContext, args: Record<string, unknown>) {
  const project = ctx.v2.project(args)
  const scenario = scenarioOf(optionsOf(args).scenario)
  if (!scenario) throw new V2ToolError('invalid_input', ctx.v2.t('insights.error.scenario'))
  const window = windowOf(ctx, args, '30d')
  const days = scenario !== 'list' && scenario.days ? scenario.days : window.days
  const data = rec(await apiCall(ctx, 'GET', `${projectPath(project)}/budget/what-if${query({ days, ...(scenario !== 'list' ? { from: scenario.from, to: scenario.to } : {}) })}`))
  const sources = rows(data.sources).map((source) => ({ model: `${String(source.provider)}:${String(source.model)}`, invocations: num(source.invocations) ?? 0, agentInvocations: num(source.agentInvocations) ?? 0, recordedUsd: money4(num(source.recordedUsd)), priced: source.priced === true }))
    .sort((a, b) => (b.recordedUsd ?? 0) - (a.recordedUsd ?? 0))
  const resultRow = data.result ? rec(data.result) : null
  const used = num(data.days) ?? days
  const out: Row = { project: projectRef(project), days: used, sources: sources.slice(0, ctx.v2.view === 'detail' ? 100 : 10) }
  // Invocations without a model cannot be re-priced: said, never counted as zero.
  const unattributed = rec(data.unattributed)
  const unattributedCount = num(unattributed.invocations) ?? 0
  if (unattributedCount > 0) out.unattributed = { invocations: unattributedCount, agentInvocations: num(unattributed.agentInvocations) ?? 0, recordedUsd: money4(num(unattributed.recordedUsd)) }
  const agentsUnavailable = data.agentLedger === 'unavailable'
  if (agentsUnavailable) out.agentLedger = 'unavailable'
  if (ctx.v2.view === 'detail') out.targets = rows(data.targets).map((target) => `${String(target.provider)}:${String(target.model)}`)
  let summary: string
  if (resultRow) {
    const noPricing = resultRow.noPricing ? rec(resultRow.noPricing) : null
    out.result = {
      from: scenario !== 'list' ? scenario.from : null, to: scenario !== 'list' ? scenario.to : null, invocations: num(resultRow.invocations), agentInvocations: num(resultRow.agentInvocations), repriced: num(resultRow.repriced), skipped: num(resultRow.skipped),
      tokens: resultRow.tokens ?? null, recordedUsd: num(resultRow.recordedUsd), currentUsd: num(resultRow.estimateCurrentUsd), whatIfUsd: num(resultRow.estimateWhatIfUsd), deltaUsd: num(resultRow.deltaUsd),
      noPricing: noPricing ? `${String(noPricing.provider)}:${String(noPricing.model)}` : null, estimate: true,
    }
    const delta = num(resultRow.deltaUsd)
    summary = noPricing ? ctx.v2.t('insights.summary.what_if_no_pricing', { model: `${String(noPricing.provider)}:${String(noPricing.model)}` })
      : !num(resultRow.repriced) ? ctx.v2.t('insights.summary.what_if_none', { from: scenario !== 'list' ? scenario.from : '?', days: used })
        : ctx.v2.t('insights.summary.what_if', {
          count: num(resultRow.repriced) ?? 0, from: scenario !== 'list' ? scenario.from : '?', to: scenario !== 'list' ? scenario.to : '?', days: used,
          current: usdText(ctx, num(resultRow.estimateCurrentUsd)), whatIf: usdText(ctx, num(resultRow.estimateWhatIfUsd)), delta: delta === null ? '?' : `${delta >= 0 ? '+' : '−'}${usdText(ctx, Math.abs(delta))}`,
        })
  } else {
    summary = sources.length
      ? ctx.v2.t('insights.summary.what_if_list', { count: sources.length, days: used, top: sources[0].model, usd: usdText(ctx, sources[0].recordedUsd) })
      : ctx.v2.t('insights.summary.what_if_list_empty', { days: used })
  }
  if (unattributedCount > 0) summary += ctx.v2.t('insights.summary.what_if_unattributed', { count: unattributedCount })
  if (agentsUnavailable) summary += ctx.v2.t('insights.summary.what_if_agents_unavailable')
  return result(out, { summary, refs: { project: projectRef(project) } })
}

// ── spend limits ────────────────────────────────────────────────────────────────

const LIMIT_ALIASES: Record<string, 'day' | 'week' | 'month'> = {
  day: 'day', daily: 'day', dailyBudgetUsd: 'day', desktopDailyBudgetUsd: 'day',
  week: 'week', weekly: 'week', weeklyBudgetUsd: 'week', desktopWeeklyBudgetUsd: 'week',
  month: 'month', monthly: 'month', monthlyBudgetUsd: 'month', desktopMonthlyBudgetUsd: 'month',
}
// specrails_settings(budget) keys (settings owns limit writes; it renames the app ones for /budget).
const LIMIT_FIELDS = { day: 'dailyBudgetUsd', week: 'weeklyBudgetUsd', month: 'monthlyBudgetUsd' } as const

/** `options.limits` → `specrails_settings(set, section budget)` values. Numbers > 0 set, null clears. */
export function budgetPatch(limits: unknown, message: string): Record<string, number | null> {
  const value = rec(limits)
  const entries = Object.entries(value)
  if (!entries.length) throw new V2ToolError('invalid_input', message)
  const body: Record<string, number | null> = {}
  for (const [key, raw] of entries) {
    const limit = LIMIT_ALIASES[key]
    const valid = raw === null || (typeof raw === 'number' && Number.isFinite(raw) && raw > 0 && raw <= 1_000_000)
    if (!limit || !valid) throw new V2ToolError('invalid_input', `${key}: ${message}`)
    body[LIMIT_FIELDS[limit]] = raw === null ? null : Math.round((raw as number) * 100) / 100
  }
  return body
}

async function readBudget(ctx: V2CallContext, scope: Scope) {
  const sources = sourcesOf()
  const project = scope.project
  const tz = String(-new Date().getTimezoneOffset())
  const [budget, caps, held] = await Promise.all([
    attempt(ctx, sources, 'budget', () => apiCall(ctx, 'GET', project ? `${projectPath(project)}/budget${query({ tzOffsetMinutes: tz })}` : '/budget')),
    attempt(ctx, sources, 'caps', () => apiCall(ctx, 'GET', project ? `${projectPath(project)}/budget/caps` : '/budget/caps')),
    heldLimits(ctx, sources, project?.id ?? null),
  ])
  if (!budget && !caps) throw new V2ToolError('provider_unavailable', sources.warnings.join(' '))
  const b = rec(budget)
  const limits = project
    ? { day: num(b.dailyBudgetUsd), week: num(b.weeklyBudgetUsd), month: num(b.monthlyBudgetUsd) }
    : { day: num(b.desktopDailyBudgetUsd), week: num(b.desktopWeeklyBudgetUsd), month: num(b.desktopMonthlyBudgetUsd) }
  const capViews = capsOf(caps?.caps)
  // A project's caps read model also lists the app-wide caps that bind it.
  const appLimits = project && caps?.appConfig ? rec(caps.appConfig) : null
  const data = {
    scope: scope.scope, ...(project ? { project: projectRef(project) } : {}), limits,
    ...(appLimits ? { appLimits: { day: num(appLimits.day), week: num(appLimits.week), month: num(appLimits.month) } } : {}),
    caps: capViews, today: { usd: cents(num(b.costToday) ?? 0), pricedRuns: num(b.pricedRuns), unpricedRuns: num(b.unpricedRuns) },
    held: held.slice(0, ctx.v2.view === 'detail' ? 100 : 10),
    ...(projectionOf(caps?.projection) ? { projection: projectionOf(caps?.projection) } : {}),
    // Another computer can spend in it too, and what it spends counts towards its own limits.
    ...(b.onlyThisComputer === true || caps?.onlyThisComputer === true ? { onlyThisComputer: true } : {}),
  }
  return { data, sources, capViews, limits }
}

function budgetSummary(ctx: V2CallContext, scope: Scope, read: Awaited<ReturnType<typeof readBudget>>): string {
  const cap = tightest(read.capViews)
  const head = cap ? capSentence(ctx, cap)
    : ctx.v2.t('insights.summary.budget_none', { where: whereText(ctx, scope.project), usd: usdText(ctx, read.data.today.usd) })
  return join(head, read.data.onlyThisComputer && ctx.v2.t('insights.summary.limits_here'), ...read.data.held.map((item) => item.detail))
}

function budgetState(ctx: V2CallContext, scope: Scope, read: Awaited<ReturnType<typeof readBudget>>) {
  const exhausted = read.capViews.find((cap) => cap.exhausted)
  if (!exhausted) return undefined
  const args = { scope: exhausted.scope === 'app' ? 'app' : 'project', ...(exhausted.scope === 'project' && scope.project ? { project: projectRef(scope.project) } : {}) }
  return ctx.v2.state({
    status: 'blocked',
    hold: {
      kind: 'limit', code: `cap_${exhausted.period}`, reasonKey: 'insights.hold.cap_exhausted', since: null, resumeAt: exhausted.resetsAt,
      params: { scope: ctx.v2.t(`insights.scope.${exhausted.scope}`), period: ctx.v2.t(`insights.cap.${exhausted.period}`), budget: usdText(ctx, exhausted.budgetUsd), reset: clockText(ctx.v2.lang, exhausted.resetsAt) },
    },
    offers: [{ id: 'limit.raise', labelKey: 'insights.offer.raise_cap', call: { tool: 'specrails_insights', args: { action: 'limits_set', ...args } }, needs: ['options.limits'] }],
    recommended: null,
    versionFacts: read.capViews.map((cap) => [cap.scope, cap.period, cap.budgetUsd, cap.exhausted]),
  })
}

async function budgetGet(ctx: V2CallContext, args: Record<string, unknown>) {
  const scope = scopeOf(ctx, args)
  const read = await readBudget(ctx, scope)
  const refs: Record<string, Ref> = scope.project ? { project: projectRef(scope.project) } : {}
  return result(read.data, {
    summary: budgetSummary(ctx, scope, read), refs, state: budgetState(ctx, scope, read),
    warnings: read.sources.warnings, untrusted: untrusted('/data/held/*/title'),
  })
}

/**
 * Delegates to `specrails_settings(set, section budget)`, the one writer of
 * spend limits: its validation, cap-raise confirmation (costly) and activity apply.
 * `confirm` / `dryRun` pass through, so the settings preview and token reach
 * the agent unchanged and the resent limits_set confirms it.
 */
/**
 * The delegated preview names `specrails_settings(set)` as the call to resend; the
 * person agreed to `limits_set`, so the resend is this same call with the token
 * (it passes the token through to settings).
 */
function resendHere(envelope: V2Envelope, args: Record<string, unknown>): V2Envelope {
  const again = (token: unknown) => typeof token === 'string'
    ? { tool: 'specrails_insights', args: { ...Object.fromEntries(Object.entries(args).filter(([key]) => key !== 'dryRun' && key !== 'confirm')), confirm: token } }
    : undefined
  if (!envelope.ok) {
    const error = envelope.error as unknown as Record<string, unknown>
    return error.resend ? { ...envelope, error: { ...envelope.error, resend: again(error.confirmToken) } } as V2Envelope : envelope
  }
  const data = rec(envelope.data)
  return data.resend ? { ...envelope, data: { ...data, resend: again(data.confirmToken) } } as V2Envelope : envelope
}

async function budgetSet(ctx: V2CallContext, args: Record<string, unknown>) {
  const scope: Scope = args.scope === 'project' ? { scope: 'project', project: ctx.v2.project(args) } : { scope: 'app', project: null }
  const values = budgetPatch(optionsOf(args).limits, ctx.v2.t('insights.error.limits'))
  const delegated = await ctx.v2.dispatch({ tool: 'specrails_settings', args: {
    action: 'set', section: 'budget', values,
    ...(scope.project ? { project: scope.project.id } : {}),
    ...(args.confirm !== undefined ? { confirm: args.confirm } : {}),
    ...(args.dryRun !== undefined ? { dryRun: args.dryRun } : {}),
  } })
  if (!delegated.ok || args.dryRun === true) return relay(resendHere(delegated, args))
  const read = await readBudget(ctx, scope)
  return result(read.data, {
    summary: join(ctx.v2.t('insights.summary.budget_saved', { scope: ctx.v2.t(`insights.scope.${scope.scope}`) }), budgetSummary(ctx, scope, read)),
    refs: scope.project ? { project: projectRef(scope.project) } : {}, state: budgetState(ctx, scope, read),
    warnings: read.sources.warnings, untrusted: untrusted('/data/held/*/title'),
  })
}

// ── resources (CPU, memory) ────────────────────────────────────────────────

function bytesText(bytes: number | null): string {
  if (bytes === null) return '?'
  return bytes >= 1024 ** 3 ? `${(bytes / 1024 ** 3).toFixed(1)} GB` : `${Math.round(bytes / 1024 ** 2)} MB`
}
const totalsOf = (value: unknown) => ({ cpuPercent: num(rec(value).cpuPercent), memoryBytes: num(rec(value).memoryBytes), processCount: num(rec(value).processCount) })

async function resources(ctx: V2CallContext, args: Record<string, unknown>) {
  const options = optionsOf(args)
  const missionArg = str(options.mission)
  const top = ctx.v2.view === 'detail' ? 20 : 5
  if (missionArg) return missionResources(ctx, args, missionArg, top)
  const data = rec(await apiCall(ctx, 'GET', '/resources'))
  const totals = totalsOf(data.totals)
  const projects = slugMap(ctx)
  const categories = rows(data.categories).map((category) => ({
    id: category.id, ...totalsOf(category), itemCount: rows(category.items).length,
    items: rows(category.items).sort((a, b) => (num(b.memoryBytes) ?? 0) - (num(a.memoryBytes) ?? 0)).slice(0, top).map((item) => {
      const project = typeof item.projectId === 'string' ? projects.get(item.projectId) : undefined
      return {
        label: neutralize(String(item.label ?? '')), ...(project ? { project: projectRef(project) } : {}),
        ...(str(item.chatId) ? { mission: formatRef('mission', String(item.chatId)) } : {}), ...(project && typeof item.specId === 'number' ? { spec: formatRef('spec', item.specId, project.slug) } : {}), ...totalsOf(item),
      }
    }),
  })).filter((category) => (category.processCount ?? 0) > 0 || category.itemCount > 0)
  const heaviest = [...categories].sort((a, b) => (b.memoryBytes ?? 0) - (a.memoryBytes ?? 0))[0]
  if (data.supported === false) return result({ supported: false }, { summary: ctx.v2.t('insights.summary.resources_unsupported') })
  return result({ supported: true, measuredAt: data.measuredAt ?? null, totals, categories }, {
    summary: join(
      ctx.v2.t('insights.summary.resources', { cpu: pctText(totals.cpuPercent), memory: bytesText(totals.memoryBytes), processes: totals.processCount ?? '?' }),
      heaviest ? ctx.v2.t('insights.summary.resources_heaviest', { category: String(heaviest.id), memory: bytesText(heaviest.memoryBytes) }) : null,
    ),
    untrusted: untrusted('/data/categories/*/items/*/label'),
  })
}

async function missionResources(ctx: V2CallContext, args: Record<string, unknown>, missionArg: string, top: number) {
  const parsed = parseRef(missionArg)
  const conversationId = parsed?.kind === 'mission' ? parsed.id : missionArg
  let project: ProjectRow | null = present(args.project) ? ctx.v2.project(args) : null
  if (!project) {
    const conversation = rec(rec(await apiCall(ctx, 'GET', `/agent/conversations/${encodeURIComponent(conversationId)}`).catch(() => null)).conversation)
    const pinned = typeof conversation.pinned_project_id === 'string' ? ctx.v2.projects().find((row) => row.id === conversation.pinned_project_id) : undefined
    project = pinned ?? (ctx.sessionState.activeProjectId ? ctx.v2.project(args) : null)
  }
  if (!project) throw new V2ToolError('ambiguous', ctx.v2.t('insights.error.mission_project'))
  const data = rec(await apiCall(ctx, 'GET', `${projectPath(project)}/missions/${encodeURIComponent(conversationId)}/resources`))
  const totals = totalsOf(data.totals)
  const entries = rows(data.entries).sort((a, b) => (num(b.cpuPercent) ?? 0) - (num(a.cpuPercent) ?? 0))
  const ref = formatRef('mission', conversationId)
  if (data.supported === false) return result({ supported: false, mission: ref }, { summary: ctx.v2.t('insights.summary.resources_unsupported'), refs: { mission: ref } })
  return result({
    supported: true, mission: ref, project: projectRef(project), sampledAt: data.sampledAt ?? null, totals,
    entries: entries.slice(0, top).map((entry) => ({ label: neutralize(String(entry.label ?? entry.command ?? '')), pid: entry.pid ?? null, ...totalsOf(entry) })), entryCount: entries.length,
    ...(ctx.v2.view === 'detail' ? { history: rows(data.history).slice(-20) } : {}), worktree: data.worktree ?? null,
  }, {
    summary: ctx.v2.t('insights.summary.mission_resources', { cpu: pctText(totals.cpuPercent), memory: bytesText(totals.memoryBytes), processes: totals.processCount ?? entries.length }),
    refs: { mission: ref, project: projectRef(project) }, untrusted: untrusted('/data/entries/*/label'),
  })
}

// ── The tool ───────────────────────────────────────────────────────────────

/** Spend, analytics, subscription usage, provider quotas, spend limits and machine resources. */
export const insightsTool = defineTool({
  name: 'specrails_insights',
  title: 'Insights',
  description: 'Spend and analytics, subscription usage and provider quotas, what-if pricing, spend limits, machine resources.',
  owner: 'WP8',
  fields: {
    project: F.project,
    scope: z.enum(['app', 'project']),
    report: z.enum(['dashboard', 'invocations', 'ticket_summary']).describe('analytics'),
    since: z.string().describe('today|week|month|7d|30d|90d|all or ISO'),
    until: z.string(),
    view: F.view,
    cursor: F.cursor,
    limit: F.limit,
    lang: F.lang,
    options: F.options,
    confirm: F.confirm,
    dryRun: F.dryRun,
  },
  actions: {
    spend: { tier: 'read', doc: 'Spend by period (default today), app-wide or per project: billed vs estimated, by category/provider, costliest projects/specs/missions, caps, projection. Of all the person\'s computers when others spent too: byComputer says how much each, onlyThisComputer what is not of all. Per project: options.provider narrows to one provider; view detail adds byModel, bySurface, previous, timeline, tokens.', handler: spend },
    analytics: { tier: 'read', doc: 'report: dashboard (default; spend total, today or previous period, categories, costliest projects), invocations (paged; options provider/model/surface/status/minCostUsd/sortBy/spec), ticket_summary (options.spec).', handler: analytics },
    export: { tier: 'read', maxTokens: 10_000, doc: 'Analytics export inline; options.format csv|json, options.mode summary|raw.', handler: exportReport },
    usage: { tier: (args) => (args.options as Record<string, unknown> | undefined)?.refresh === true ? 'write' : 'read', doc: 'Subscription meters per provider (5-hour/weekly windows, resets); options.refresh asks the providers again; options.provider filters.', handler: usage },
    quota: { tier: 'read', doc: 'Provider usage-limit state per provider (level, used %, when a rejection lifts). Specs held by it: specrails_specs(record, op rails).', handler: quota },
    what_if: { tier: 'read', required: ['options.scenario'], doc: 'Re-price recorded usage (the project\'s and its agent turns): options.scenario {from:"claude:opus", to:"claude:sonnet", days?} or "list".', handler: whatIf },
    limits: { tier: 'read', doc: 'Spend limits (day/week/month) with spend, resets and what waits behind a reached one (Specs on rails, chains); scope app or project. While one is reached no Spec is built alone and no chain launches.', handler: budgetGet },
    limits_set: { tier: 'write', required: ['scope', 'options.limits'], doc: 'options.limits {day, week, month}: number > 0 sets, null clears. Runs specrails_settings(set, budget); a raise confirms there.', handler: budgetSet },
    resources: { tier: 'read', doc: 'CPU and memory of everything Specrails launched; options.mission for one mission.', handler: resources },
  },
})

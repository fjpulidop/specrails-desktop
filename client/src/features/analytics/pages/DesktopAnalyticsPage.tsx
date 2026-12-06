import { LoadError } from '../../../components/ui/load-error'
import { useState, useEffect, useCallback } from 'react'
import { BudgetCard } from '../components/BudgetCard'
import { useTranslation } from 'react-i18next'
import { RefreshCw, TrendingUp } from 'lucide-react'
import { ResponsiveContainer, LineChart, Line, XAxis, YAxis, Tooltip, CartesianGrid, BarChart, Bar } from 'recharts'
import { format } from 'date-fns'
import { getDateFnsLocale } from '../../../lib/i18n'
import type { DesktopAnalyticsResponse, AnalyticsPeriod } from '../../../types'
import { PeriodSelector } from '../components/PeriodSelector'
import { useActiveTheme } from '../../settings/context/ThemeContext'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { CostValue } from '../components/CostValue'
import { formatUsd } from '../lib/format'
import { DialogBody, DialogDescription, DialogHeader, DialogTitle } from '../../../components/ui/dialog'
import { Skeleton } from '../../../components/ui/skeleton'
import { useCategoryColors } from '../lib/category-colors'

// Server now splits authoritative (claude, provider-billed) vs estimated
// (codex/gemini rate-card) cost. These fields are populated by
// getDesktopAnalytics (server/modules/accounting/runtime/desktop-analytics.ts); they are absent on legacy
// claude-only rollups, so they are modelled as optional and default to 0.
type EstimatedKpi = DesktopAnalyticsResponse['kpi'] & {
  estimatedCostUsd?: number
  estimatedCostToday?: number
  includesEstimated?: boolean
}
type EstimatedProjectStats = DesktopAnalyticsResponse['projectBreakdown'][number] & {
  estimatedCostUsd?: number
}
type EstimatedTimelinePoint = DesktopAnalyticsResponse['costTimeline'][number] & {
  estimatedCostUsd?: number
}

// ─── KPI Cards ────────────────────────────────────────────────────────────────

function DesktopKpiCards({ kpi }: { kpi: EstimatedKpi }) {
  const { t } = useTranslation('analytics')
  const estimatedTotal = kpi.estimatedCostUsd ?? 0
  const estimatedToday = kpi.estimatedCostToday ?? 0
  const includesEstimated = kpi.includesEstimated ?? estimatedTotal > 0
  // BUG-ANALYTICS-24/28: the grand total + avg are server-corrected to exclude
  // failed/aborted cost; when any part is a codex/gemini rate-card estimate the
  // figure carries a '~' marker so it is never read as a billed fact.
  const totalIsEstimated = estimatedTotal > 0
  const todayIsEstimated = estimatedToday > 0
  const hasCoverage =
    typeof kpi.pricedRuns === 'number' || typeof kpi.unpricedRuns === 'number'
  const unpricedRuns = kpi.unpricedRuns ?? 0
  const pricedRuns = kpi.pricedRuns
    ?? (hasCoverage ? Math.max(0, kpi.totalJobs - unpricedRuns) : kpi.totalJobs)
  const costUnavailable =
    hasCoverage && kpi.totalCostUsd === 0 && unpricedRuns > 0 && pricedRuns === 0
  const costPartiallyUnavailable =
    unpricedRuns > 0 && (pricedRuns > 0 || kpi.totalCostUsd > 0)
  const todayUnpricedRuns = kpi.unpricedTodayRuns ?? 0
  const todayPricedRuns = kpi.pricedTodayRuns
    ?? (hasCoverage ? Math.max(0, kpi.jobsToday - todayUnpricedRuns) : kpi.jobsToday)
  const todayCostUnavailable =
    hasCoverage && kpi.costToday === 0 && todayUnpricedRuns > 0 && todayPricedRuns === 0
  const cards = [
    {
      key: 'totalCost',
      label: t('desktop.totalCost'),
      value: costUnavailable
        ? '—'
        : <CostValue usd={kpi.totalCostUsd} estimated={totalIsEstimated} />,
      sub: todayCostUnavailable
        ? t('desktop.costTodayUnavailable')
        : t('desktop.costToday', { value: `${todayIsEstimated ? '~' : ''}${formatUsd(kpi.costToday)}` }),
      // The KPI is windowed (default 7d): the window is stated once, in the
      // page header next to the title (MED-10), not repeated per card.
      estimated: totalIsEstimated,
    },
    {
      key: 'totalJobs',
      label: t('desktop.totalJobs'),
      value: kpi.totalJobs.toLocaleString(),
      sub: t('desktop.jobsToday', { n: kpi.jobsToday }),
      estimated: false,
    },
    {
      key: 'successRate',
      label: t('desktop.successRate'),
      value: `${(kpi.successRate * 100).toFixed(1)}%`,
      sub: t('desktop.acrossAllProjects'),
      estimated: false,
    },
    {
      key: 'avgCostPerJob',
      label: t('desktop.avgCostPerJob'),
      value: kpi.totalJobs > 0 && unpricedRuns === 0
        ? <CostValue usd={kpi.totalCostUsd / kpi.totalJobs} estimated={totalIsEstimated} />
        : '—',
      sub: unpricedRuns > 0 ? t('desktop.averageUnavailable') : t('desktop.periodAverage'),
      estimated: totalIsEstimated && kpi.totalJobs > 0,
    },
  ]

  return (
    <div className="space-y-2">
      <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
        {cards.map((card) => (
          <div
            key={card.key}
            className="rounded-lg border border-border/40 bg-card/50 p-4"
            data-estimated={card.estimated ? 'true' : undefined}
          >
            <p className="text-xs text-muted-foreground mb-1">{card.label}</p>
            <p className="text-xl font-semibold num">{card.value}</p>
            <p className="text-xs text-muted-foreground mt-1">{card.sub}</p>
          </div>
        ))}
      </div>
      {includesEstimated && (
        <p
          data-testid="kpi-estimated-footnote"
          className="text-xs text-muted-foreground italic"
          title={t('desktop.includesEstimatedTooltip', { amount: formatUsd(estimatedTotal) })}
        >
          {t('desktop.includesEstimated', { amount: formatUsd(estimatedTotal) })}
        </p>
      )}
      {(costUnavailable || costPartiallyUnavailable) && (
        <p
          data-testid="kpi-cost-coverage-note"
          className="text-xs text-muted-foreground italic"
        >
          {costUnavailable
            ? t('desktop.costUnavailable')
            : t('desktop.costPartiallyUnavailable', { count: unpricedRuns })}
        </p>
      )}
    </div>
  )
}

// ─── Cost Timeline ────────────────────────────────────────────────────────────

function DesktopCostTimeline({ data }: { data: EstimatedTimelinePoint[] }) {
  const { t } = useTranslation('analytics')
  const theme = useActiveTheme()
  const hasData = data.length > 0 && data.some((d) => d.costUsd > 0)
  const unpricedCount = data.reduce((sum, d) => sum + (d.unpricedCount ?? 0), 0)
  const costUnavailable = !hasData && unpricedCount > 0
  const costPartiallyUnavailable = hasData && unpricedCount > 0
  const tickStep = Math.max(1, Math.floor(data.length / 7))
  const ticks = data.filter((_, i) => i % tickStep === 0).map((d) => d.date)
  // BUG-ANALYTICS-26: index estimated portion by date so the tooltip can flag
  // days whose cost partly comes from codex/gemini rate-card estimates.
  const estimatedByDate = new Map(data.map((d) => [d.date, d.estimatedCostUsd ?? 0]))
  const anyEstimated = data.some((d) => (d.estimatedCostUsd ?? 0) > 0)

  return (
    <div className="rounded-lg border border-border/40 bg-card/50 p-4">
      {/* Title on its own line; the caveats sit under it as one quiet caption
          (beside it they squeezed the title onto two lines). */}
      <div className="mb-3 min-h-10 space-y-0.5">
        <h3 className="text-strong">{t('desktop.costOverTime')}</h3>
        {(anyEstimated || costPartiallyUnavailable) && (
          <p className="text-caption text-muted-foreground">
            {anyEstimated && (
              <span data-testid="timeline-estimated-note" title={t('desktop.timelineEstimatedTooltip')}>
                {t('desktop.includesEstimatedShort')}
                <span className="sr-only"> ({t('desktop.timelineEstimatedTooltip')})</span>
              </span>
            )}
            {anyEstimated && costPartiallyUnavailable && <span aria-hidden> · </span>}
            {costPartiallyUnavailable && <span>{t('desktop.costPartiallyUnavailable', { count: unpricedCount })}</span>}
          </p>
        )}
      </div>
      {costUnavailable ? (
        <div
          data-testid="desktop-timeline-cost-unavailable"
          className="h-[200px] flex items-center justify-center text-xs text-muted-foreground"
        >
          {t('desktop.costUnavailable')}
        </div>
      ) : !hasData ? (
        <div className="h-[200px] flex items-center justify-center text-xs text-muted-foreground">
          {t('desktop.noCostData')}
        </div>
      ) : (
        <ResponsiveContainer width="100%" height={200}>
          <LineChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
            <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
            <XAxis
              dataKey="date"
              ticks={ticks}
              tickFormatter={(d: string) => { try { return format(new Date(d), 'MMM d', { locale: getDateFnsLocale() }) } catch { return d } }}
              tick={{ fontSize: 12, fill: 'var(--color-muted-foreground)' }}
              axisLine={false}
              tickLine={false}
            />
            <YAxis
              tickFormatter={(v: number) => formatUsd(v)}
              tick={{ fontSize: 12, fill: 'var(--color-muted-foreground)' }}
              axisLine={false}
              tickLine={false}
              width={60}
            />
            <Tooltip
              content={({ active, payload, label }) => {
                if (!active || !payload?.length) return null
                const dayEstimated = (estimatedByDate.get(label as string) ?? 0) > 0
                return (
                  <div className="bg-popover border border-border/30 rounded-lg p-2 text-xs shadow-lg">
                    <p className="text-muted-foreground mb-1">{label}</p>
                    <p className="font-medium"><CostValue usd={payload[0].value as number} estimated={dayEstimated} /></p>
                  </div>
                )
              }}
            />
            <Line
              type="monotone"
              dataKey="costUsd"
              stroke={theme.chart[0]}
              strokeWidth={2}
              dot={false}
              activeDot={{ r: 3, fill: theme.chart[0] }}
            />
          </LineChart>
        </ResponsiveContainer>
      )}
    </div>
  )
}

/** The app-level row (agent turns of no loaded project) has a translated name. */
function rowName(p: EstimatedProjectStats, appLabel: string): string {
  return p.kind === 'app' ? appLabel : p.projectName
}

// ─── Category split ───────────────────────────────────────────────────────────

type CategoryRow = NonNullable<DesktopAnalyticsResponse['byCategory']>[number]

// Estimated part: the category colour, hatched (same convention as the project page).
const HATCH = 'repeating-linear-gradient(135deg, transparent 0 2px, var(--color-card) 2px 4px)'

/**
 * The window's spend in the five categories of the project page (implementation,
 * missions, specs, code, support), across every project plus Home & Blueprint,
 * as one stacked bar and a legend. Hidden when the server sends no split.
 */
function DesktopCategorySplit({ categories, total }: { categories: CategoryRow[]; total: number }) {
  const { t } = useTranslation('analytics')
  const colors = useCategoryColors()
  const active = categories.filter((c) => c.count > 0)
  if (active.length === 0) return null
  const priced = active.filter((c) => c.costUsd > 0)
  return (
    <div className="rounded-lg border border-border/40 bg-card/50 p-4" data-testid="desktop-category-split">
      <h3 className="text-strong mb-3">{t('breakdown.title')}</h3>
      {total > 0 && priced.length > 0 && (
        <div className="flex h-2 w-full overflow-hidden rounded-full bg-border/30 mb-3" aria-hidden>
          {priced.map((c) => {
            const estimatedPct = c.costUsd > 0 ? Math.min(100, (c.estimatedCostUsd / c.costUsd) * 100) : 0
            return (
              <span key={c.category} className="flex h-full" style={{ width: `${(c.costUsd / total) * 100}%` }} data-testid={`desktop-category-bar-${c.category}`}>
                <span className="h-full" style={{ width: `${100 - estimatedPct}%`, background: colors[c.category] }} />
                {estimatedPct > 0 && <span className="h-full" style={{ width: `${estimatedPct}%`, background: colors[c.category], backgroundImage: HATCH }} />}
              </span>
            )
          })}
        </div>
      )}
      <ul className="grid grid-cols-1 sm:grid-cols-2 lg:grid-cols-3 gap-x-4 gap-y-1.5">
        {active.map((c) => {
          const allUnpriced = c.unpricedCount === c.count
          const share = total > 0 && !allUnpriced ? (c.costUsd / total) * 100 : null
          return (
            <li key={c.category} className="flex items-center gap-2 text-xs" data-testid={`desktop-category-${c.category}`} title={t(`categories.${c.category}.why`)}>
              <span aria-hidden className="h-2 w-2 shrink-0 rounded-full" style={{ background: colors[c.category] }} />
              <span className="min-w-0 flex-1 truncate font-medium">{t(`categories.${c.category}.label`)}</span>
              <span className="text-muted-foreground num">{t('breakdown.invocations', { count: c.count })}</span>
              <span className="num text-foreground w-16 text-right">
                {allUnpriced ? t('desktop.costUnavailableShort') : <CostValue usd={c.costUsd} estimated={c.estimatedCostUsd > 0} />}
              </span>
              <span className="w-9 text-right text-muted-foreground num">
                {share === null ? '—' : `${share < 1 && share > 0 ? '<1' : share.toFixed(0)}%`}
              </span>
            </li>
          )
        })}
      </ul>
    </div>
  )
}

// ─── Project Breakdown Table ──────────────────────────────────────────────────

function ProjectBreakdown({ projects }: { projects: EstimatedProjectStats[] }) {
  const { t } = useTranslation('analytics')
  const theme = useActiveTheme()
  if (projects.length === 0) {
    return (
      <div className="rounded-lg border border-border/40 bg-card/50 p-4">
        <h3 className="text-strong mb-3">{t('desktop.projectComparison')}</h3>
        <p className="text-xs text-muted-foreground">{t('desktop.noProjects')}</p>
      </div>
    )
  }

  const maxCost = Math.max(...projects.map((p) => p.totalCostUsd), 0.0001)

  return (
    <div className="rounded-lg border border-border/40 bg-card/50 p-4">
      <h3 className="text-strong mb-4">{t('desktop.projectComparison')}</h3>
      <div className="space-y-3">
        {projects.map((p, idx) => {
          const estimated = p.estimatedCostUsd ?? 0
          const isEstimated = estimated > 0
          const unpricedRuns = p.unpricedRuns ?? 0
          const pricedRuns = p.pricedRuns
            ?? Math.max(0, p.totalJobs - unpricedRuns)
          const costUnavailable = unpricedRuns > 0 && pricedRuns === 0
          const costPartiallyUnavailable = unpricedRuns > 0 && pricedRuns > 0
          const isApp = p.kind === 'app'
          const name = rowName(p, t('desktop.homeAndBlueprint'))
          const turns = p.agentTurns ?? 0
          return (
          <div key={p.projectId} className="space-y-1" data-estimated={isEstimated ? 'true' : undefined} data-testid={isApp ? 'desktop-app-ledger-row' : undefined}>
            <div className="flex items-center justify-between text-xs">
              <span className="font-medium truncate max-w-[160px] flex items-center gap-1" title={isApp ? t('desktop.homeAndBlueprintHint') : name}>
                {name}
                {isApp && <span className="sr-only"> ({t('desktop.homeAndBlueprintHint')})</span>}
              </span>
              <div className="flex items-center gap-4 text-muted-foreground">
                {!isApp && <span>{t('desktop.jobsCount', { count: p.totalJobs })}</span>}
                {!isApp && <span>{t('desktop.successPct', { pct: (p.successRate * 100).toFixed(0) })}</span>}
                {(isApp || turns > 0) && <span>{t('desktop.agentTurns', { count: turns })}</span>}
                <span
                  className="num text-foreground"
                  title={costPartiallyUnavailable ? t('desktop.costPartiallyUnavailable', { count: unpricedRuns }) : undefined}
                >
                  {costUnavailable
                    ? t('desktop.costUnavailableShort')
                    : <CostValue usd={p.totalCostUsd} estimated={isEstimated} />}
                {(costPartiallyUnavailable ? t('desktop.costPartiallyUnavailable', { count: unpricedRuns }) : undefined) ? <span className="sr-only"> ({costPartiallyUnavailable ? t('desktop.costPartiallyUnavailable', { count: unpricedRuns }) : undefined})</span> : null}</span>
              </div>
            </div>
            <div className="h-1.5 rounded-full bg-border/30 overflow-hidden">
              <div
                className="h-full rounded-full transition-all duration-200"
                style={{
                  width: `${(p.totalCostUsd / maxCost) * 100}%`,
                  backgroundColor: theme.chart[idx % theme.chart.length],
                }}
              />
            </div>
          </div>
          )
        })}
      </div>
    </div>
  )
}

// ─── Per-Project Bar Chart ────────────────────────────────────────────────────

function ProjectCostBar({ projects }: { projects: EstimatedProjectStats[] }) {
  const { t } = useTranslation('analytics')
  const theme = useActiveTheme()
  if (projects.length === 0) return null
  const data = projects.map((p) => ({ name: rowName(p, t('desktop.homeAndBlueprint')).slice(0, 12), costUsd: p.totalCostUsd }))
  const hasKnownCost = projects.some((p) => p.totalCostUsd > 0)
  const hasUnavailableCost = projects.some((p) => (p.unpricedRuns ?? 0) > 0)

  return (
    <div className="rounded-lg border border-border/40 bg-card/50 p-4">
      {/* Same header height as the cost-over-time card beside it, so both plots start on one line. */}
      <div className="mb-3 min-h-10"><h3 className="text-strong">{t('desktop.costByProject')}</h3></div>
      {!hasKnownCost && hasUnavailableCost ? (
        <div
          data-testid="desktop-project-cost-unavailable"
          className="h-[180px] flex items-center justify-center text-xs text-muted-foreground"
        >
          {t('desktop.costUnavailable')}
        </div>
      ) : (
      <ResponsiveContainer width="100%" height={180}>
        <BarChart data={data} margin={{ top: 4, right: 8, left: 0, bottom: 0 }}>
          <CartesianGrid strokeDasharray="3 3" stroke="var(--color-border)" />
          <XAxis
            dataKey="name"
            tick={{ fontSize: 12, fill: 'var(--color-muted-foreground)' }}
            axisLine={false}
            tickLine={false}
          />
          <YAxis
            tickFormatter={(v: number) => formatUsd(v)}
            tick={{ fontSize: 12, fill: 'var(--color-muted-foreground)' }}
            axisLine={false}
            tickLine={false}
            width={60}
          />
          <Tooltip
            content={({ active, payload, label }) =>
              active && payload?.length ? (
                <div className="bg-popover border border-border/30 rounded-lg p-2 text-xs shadow-lg">
                  <p className="text-muted-foreground mb-1">{label}</p>
                  <p className="font-medium">{formatUsd(payload[0].value as number)}</p>
                </div>
              ) : null
            }
          />
          <Bar dataKey="costUsd" fill={theme.chart[1]} radius={[3, 3, 0, 0]} />
        </BarChart>
      </ResponsiveContainer>
      )}
    </div>
  )
}

// ─── Main Page ────────────────────────────────────────────────────────────────

export default function DesktopAnalyticsPage({ inDialog = false }: { inDialog?: boolean } = {}) {
  const { t } = useTranslation('analytics')
  const [period, setPeriod] = useState<AnalyticsPeriod>('7d')
  const [from, setFrom] = useState('')
  const [to, setTo] = useState('')
  const [data, setData] = useState<DesktopAnalyticsResponse | null>(null)
  const [loading, setLoading] = useState(true)
  const [error, setError] = useState<string | null>(null)

  // Refresh KPIs when jobs complete via WebSocket
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const handleWsMessage = useCallback((raw: unknown) => {
    const msg = raw as { type?: string }
    // Cross-project page: refetch on any spend-affecting broadcast regardless of
    // projectId (MED-11). 'spending.invalidated' fires from every
    // recordInvocation site; 'rail.job_completed' is the rail job-completion
    // broadcast the server actually emits (the previous 'log'/'job_done' gate
    // matched a message the server never sends, so totals went stale).
    if (msg.type === 'spending.invalidated' || msg.type === 'rail.job_completed') {
      void load(period, from, to)
    }
  }, [period, from, to]) // eslint-disable-line react-hooks/exhaustive-deps

  useEffect(() => {
    registerHandler('desktop-analytics', handleWsMessage)
    return () => unregisterHandler('desktop-analytics')
  }, [handleWsMessage, registerHandler, unregisterHandler])

  async function load(p: AnalyticsPeriod, f?: string, t?: string) {
    setLoading(true)
    setError(null)
    try {
      const params = new URLSearchParams({ period: p })
      if (p === 'custom' && f && t) { params.set('from', f); params.set('to', t) }
      const res = await fetch(`/api/analytics?${params}`)
      if (!res.ok) throw new Error(`HTTP ${res.status}`)
      const json = await res.json() as DesktopAnalyticsResponse
      setData(json)
    } catch (err) {
      setError((err as Error).message)
    } finally {
      setLoading(false)
    }
  }

  useEffect(() => {
    void load(period, from, to)
  }, [period, from, to])

  function handlePeriodChange(p: AnalyticsPeriod, f?: string, t?: string) {
    setPeriod(p)
    if (f !== undefined) setFrom(f)
    if (t !== undefined) setTo(t)
  }

  // The window is stated once, next to the title (MED-10) — the KPI cards
  // no longer repeat it.
  const windowLabel = period === 'custom' ? (data?.period.label ?? t('windowLabels.custom')) : t(`windowLabels.${period}`)

  const headerActions = (
    <>
      <PeriodSelector
        period={period}
        from={from}
        to={to}
        onChange={handlePeriodChange}
      />
      <button
        onClick={() => load(period, from, to)}
        disabled={loading}
        className="flex items-center gap-1.5 h-7 px-2 rounded-md text-xs text-muted-foreground hover:text-foreground hover:bg-accent transition-colors disabled:opacity-50"
        aria-label={t('desktop.refreshAria')}
      >
        <RefreshCw className={`w-3 h-3 ${loading ? 'animate-spin' : ''}`} />
      </button>
    </>
  )

  const body = (
    <>
        {/* Error */}
        {error && (
          <LoadError message={t('desktop.failedToLoad')} onRetry={() => void load(period, from, to)} />
        )}

        {/* Loading skeleton */}
        {loading && !data && (
          <div className="space-y-3">
            <div className="grid grid-cols-2 lg:grid-cols-4 gap-3">
              {Array.from({ length: 4 }).map((_, i) => (
                <Skeleton key={i} className="h-20" />
              ))}
            </div>
            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              {Array.from({ length: 2 }).map((_, i) => (
                <Skeleton key={i} className="h-[220px]" />
              ))}
            </div>
          </div>
        )}

        {/* Content */}
        {data && (
          <div className="space-y-3">
            <DesktopKpiCards kpi={data.kpi} />

            <div className="grid grid-cols-1 md:grid-cols-2 gap-3">
              <DesktopCostTimeline data={data.costTimeline} />
              <ProjectCostBar projects={data.projectBreakdown} />
            </div>

            {data.byCategory && <DesktopCategorySplit categories={data.byCategory} total={data.kpi.totalCostUsd} />}

            <ProjectBreakdown projects={data.projectBreakdown} />
          </div>
        )}
    </>
  )

  // Inside the App-level analytics dialog the visible heading IS the
  // DialogTitle (one string for sighted and screen-reader users), and the
  // period controls sit in the standard header row before the close button.
  if (inDialog) {
    return (
      <>
        <DialogHeader icon={<TrendingUp />} actions={headerActions}>
          <DialogTitle>{t('desktop.title')}</DialogTitle>
          <DialogDescription data-testid="analytics-window-label">{windowLabel}</DialogDescription>
        </DialogHeader>
        <DialogBody className="space-y-4 bg-background">{body}</DialogBody>
      </>
    )
  }

  return (
    <div className="flex flex-col h-full overflow-auto bg-background">
      <div className="p-4 space-y-4">
        <div className="flex items-center justify-between">
          <div className="flex items-center gap-2">
            <TrendingUp className="w-4 h-4 text-muted-foreground" />
            <h1 className="text-headline">{t('desktop.title')}</h1>
            <span data-testid="analytics-window-label" className="text-xs text-muted-foreground">{windowLabel}</span>
          </div>
          <div className="flex items-center gap-3">{headerActions}</div>
        </div>
        {body}
        <BudgetCard projectId={null} />
      </div>
    </div>
  )
}

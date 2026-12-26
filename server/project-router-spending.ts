// Domain routes extracted from project-router.ts (spending).
// Registered on the shared router by createProjectRouter — behaviour-preserving.
import { Request, Response } from 'express'
import { getConfig } from './config'
import { getTicketSpendingSummary } from './modules/accounting/runtime/ai-invocations'
import { SPEND_CATEGORIES, categoryForSurface, type SpendCategory } from './modules/accounting/runtime/spend-categories'
import { getSpending, getInvocations, parseSpendingFilters } from './modules/accounting/runtime/spending'
import { limitsReach, spentElsewhereOn } from './modules/accounting/runtime/spent-elsewhere'
import type { DbInstance } from './db'
import { clampDays, computeWhatIf } from './modules/accounting/runtime/what-if'
import { readSpendOverview } from './modules/execution/runtime/budget-overview'
import { appLedgerRowsSince, pinnedAppLedger, readDesktopCaps, readProjectCaps, writeProjectCap, type ProjectCapKey } from './modules/execution/adapters/budget-storage'
import { getDesktopSetting } from './desktop-db'
import { readStore } from './modules/specs/runtime/ticket-store'
import {
  type ProjectRoutesDeps
} from './project-router-helpers'

/**
 * Parse + clamp a `tzOffsetMinutes` query param (minutes east of UTC, the value
 * `Date.prototype.getTimezoneOffset()` negates). Non-numeric / out-of-range
 * (±14h) values fall back to 0 (UTC), matching parseSpendingFilters.
 */
export function parseTzOffsetMinutes(raw: unknown): number {
  if (typeof raw !== 'string') return 0
  const v = parseInt(raw, 10)
  if (Number.isNaN(v) || Math.abs(v) > 840) return 0
  return v
}

/**
 * UTC ISO instants bounding the user's LOCAL calendar day (MED-6). `now` is the
 * current instant; `tzOffsetMinutes` is minutes east of UTC. Returns
 * `[startIso, endIso)` so a `started_at >= startIso AND started_at < endIso`
 * predicate captures exactly today's rows in the user's wall clock.
 */
export function localDayBoundsUtc(tzOffsetMinutes: number, now: number = Date.now()): { startIso: string; endIso: string } {
  const localNow = now + tzOffsetMinutes * 60_000
  const localDay = new Date(localNow).toISOString().slice(0, 10)
  const startUtcMs = Date.parse(`${localDay}T00:00:00Z`) - tzOffsetMinutes * 60_000
  return {
    startIso: new Date(startUtcMs).toISOString(),
    endIso: new Date(startUtcMs + 86_400_000).toISOString(),
  }
}

export function registerSpendingRoutes(deps: ProjectRoutesDeps): void {
  const { router, registry, ctx, ticketPath } = deps

  // App-level desktop DB holding the agent ledger (mission / Intent turns pinned
  // to this project). Unavailable (tests, early boot) = project ledger only.
  function agentLedger(): DbInstance | undefined {
    try { return registry?.desktopDb ?? undefined } catch { return undefined }
  }

  // Build a YAML-store-backed title resolver for getSpending's 4th arg
  // (BUG-ANALYTICS-18/36). Without it, topTickets keeps ticketTitle:null and the
  // client mislabels every live ticket "Deleted ticket #N". Returns undefined
  // when the store can't be read so the legacy null-title shape is preserved.
  function makeTitleResolver(req: Request): ((id: number) => { title: string | null; deleted: boolean }) | undefined {
    let store: { tickets: Record<string, { title?: string }> }
    try {
      store = readStore(ticketPath(req)) as unknown as { tickets: Record<string, { title?: string }> }
    } catch {
      return undefined // tickets store may not exist yet
    }
    return (id: number) => {
      const t = store.tickets[String(id)]
      return { title: t?.title ?? null, deleted: !t }
    }
  }

  // ─── Spending dashboard ──────────────────────────────────────────────────────
  router.get('/:projectId/spending', (req: Request, res: Response) => {
    const filters = parseSpendingFilters(req.query as Record<string, unknown>)
    if (filters.period === 'custom' && (!filters.from || !filters.to)) {
      res.status(400).json({ error: 'from and to are required for custom period' })
      return
    }
    try {
      // Mission and Intent turns (app-level agent ledger pinned to this project)
      // count as the virtual 'mission' / 'intent' surfaces. An unreadable ledger
      // degrades to the project ledger alone (see readAgentLedgerRows).
      res.json(getSpending(ctx(req).db, ctx(req).project.id, filters, makeTitleResolver(req), agentLedger()))
    } catch (err) {
      console.error('[project-router] spending error:', err)
      res.status(500).json({ error: 'Failed to compute spending' })
    }
  })

  // ─── Raw invocations table ───────────────────────────────────────────────────
  router.get('/:projectId/invocations', (req: Request, res: Response) => {
    const filters = parseSpendingFilters(req.query as Record<string, unknown>)
    // Clamp to [1, 10000] when provided (H-11): a negative/NaN limit becomes
    // SQLite LIMIT -1 (unlimited) and dumps the entire invocations table.
    const rawLimit = req.query.limit ? parseInt(req.query.limit as string, 10) : undefined
    const limit = rawLimit !== undefined && Number.isFinite(rawLimit)
      ? Math.max(1, Math.min(rawLimit, 10_000))
      : undefined
    const offset = req.query.offset ? parseInt(req.query.offset as string, 10) : undefined
    try {
      const result = getInvocations(ctx(req).db, ctx(req).project.id, {
        ...filters,
        ...(limit ? { limit } : {}),
        ...(offset ? { offset } : {}),
      }, agentLedger())
      // Enrich with ticket titles from YAML store.
      try {
        const store = readStore(ticketPath(req))
        for (const r of result.rows) {
          if (r.ticket_id != null) {
            const t = store.tickets[String(r.ticket_id)]
            r.ticket_title = t?.title ?? null
          }
        }
      } catch { /* tickets store may not exist yet */ }
      // BUG-ANALYTICS-19: getInvocations only sets `truncated` on the `cap` path,
      // so the `limit` path the client uses always reports truncated=false even
      // when rows were withheld. Recompute it from totalAvailable so the client
      // can render the "showing N of M" notice on the only path it uses.
      result.truncated = result.truncated || result.totalAvailable > result.rows.length
      res.json(result)
    } catch (err) {
      console.error('[project-router] invocations error:', err)
      res.status(500).json({ error: 'Failed to list invocations' })
    }
  })

  // ─── Per-ticket spending summary (used by TicketDetailModal) ─────────────────
  router.get('/:projectId/tickets/:id/spending-summary', (req: Request, res: Response) => {
    const ticketId = parseInt(req.params.id as string, 10)
    if (Number.isNaN(ticketId)) {
      res.status(400).json({ error: 'Invalid ticket id' }); return
    }
    try {
      const summary = getTicketSpendingSummary(ctx(req).db, ticketId)
      // BUG-ANALYTICS-36: resolve the ticket title from the YAML store so the
      // modal payload carries a human-readable name (getTicketSpendingSummary
      // takes only db+ticketId and can't read the store itself).
      let ticketTitle: string | null = null
      let isDeleted = false
      try {
        const store = readStore(ticketPath(req)) as unknown as { tickets: Record<string, { title?: string }> }
        const t = store.tickets[String(ticketId)]
        ticketTitle = t?.title ?? null
        isDeleted = !t
      } catch { /* tickets store may not exist yet */ }
      res.json({ ...summary, ticketTitle, isDeleted })
    } catch (err) {
      console.error('[project-router] ticket spending summary error:', err)
      res.status(500).json({ error: 'Failed to compute ticket spending' })
    }
  })

  // ─── Spending / analytics export (Summary + Raw, CSV or JSON) ────────────────
  router.get('/:projectId/analytics/export', async (req: Request, res: Response) => {
    const format = (req.query.format as string) || 'json'
    const mode = (req.query.mode as string) || 'summary'
    if (format !== 'json' && format !== 'csv') {
      res.status(400).json({ error: 'Invalid format. Must be json or csv' })
      return
    }
    if (mode !== 'summary' && mode !== 'raw') {
      res.status(400).json({ error: 'Invalid mode. Must be summary or raw' })
      return
    }
    const periodRaw = (req.query.period as string | undefined) ?? '30d'
    const validPeriods = ['7d', '30d', '90d', 'all', 'custom']
    if (!validPeriods.includes(periodRaw)) {
      res.status(400).json({ error: 'Invalid period. Must be one of: 7d, 30d, 90d, all, custom' })
      return
    }
    const filters = parseSpendingFilters(req.query as Record<string, unknown>)
    if (filters.period === 'custom' && (!filters.from || !filters.to)) {
      res.status(400).json({ error: 'from and to are required for custom period' })
      return
    }
    const { project } = ctx(req)
    const projectId = project.id
    const dateStamp = new Date().toISOString().slice(0, 10)
    const periodTag = filters.period ?? '30d'
    const surfaceTag = (filters.surface && filters.surface.length === 1)
      ? `-${filters.surface[0].replace('-spec', '').replace('-', '')}`
      : ''

    try {
      if (mode === 'summary') {
        // BUG-ANALYTICS-36: inject the YAML-store title resolver so the summary
        // CSV "Top tickets" section (and JSON export) carry human-readable names.
        const data = getSpending(ctx(req).db, projectId, filters, makeTitleResolver(req), agentLedger())
        if (format === 'json') {
          res.setHeader('Content-Disposition', `attachment; filename="${project.slug}-analytics-${periodTag}-${dateStamp}.json"`)
          res.json(data)
          return
        }
        // CSV summary: multi-section composite
        const lines: string[] = []
        lines.push('# Totals')
        lines.push('totalCostUsd,totalRuns,prevTotalCostUsd,deltaPct')
        lines.push([
          data.summary.totalCostUsd,
          data.summary.totalRuns,
          data.summary.prevTotalCostUsd,
          data.summary.deltaPct ?? '',
        ].join(','))
        lines.push('')
        lines.push('# Daily timeline')
        // By category, as the page counts them: every surface is in one of them, whatever version recorded it.
        const costColumns = SPEND_CATEGORIES.map((category) => `${category}CostUsd`).join(',')
        lines.push(`date,${costColumns},totalCostUsd`)
        for (const d of data.dailyTimeline) lines.push([d.date, ...SPEND_CATEGORIES.map((category) => d.byCategory[category]), d.totalCostUsd].join(','))
        lines.push('')
        lines.push('# By category')
        lines.push('category,count,costUsd,estimatedCostUsd,tokens')
        for (const c of data.byCategory) lines.push(`${c.category},${c.count},${c.costUsd},${c.estimatedCostUsd},${c.tokens}`)
        lines.push('')
        lines.push('# By surface')
        lines.push('surface,count,costUsd')
        for (const s of data.bySurface) if (s.count) lines.push(`${s.surface},${s.count},${s.costUsd}`)
        lines.push('')
        lines.push('# By model')
        lines.push('model,count,costUsd')
        for (const m of data.byModel) lines.push(`${csvEscape(m.model)},${m.count},${m.costUsd}`)
        // LOW-3: byModel is top-10 AND excludes NULL-model rows (every
        // killed/aborted claude run), so the section silently under-sums the
        // grand total. Append an explicit remainder row for the un-listed tail +
        // NULL-model spend so '# By model' reconciles to '# Totals'.
        const byModelSum = data.byModel.reduce((s, m) => s + m.costUsd, 0)
        const byModelRemainder = data.summary.totalCostUsd - byModelSum
        if (Math.abs(byModelRemainder) > 1e-9) {
          lines.push(`${csvEscape('(other / unmodeled)')},,${byModelRemainder}`)
        }
        // Everything above is of this computer; what the person's other ones spent is told apart, and adds to it.
        if (data.elsewhere?.computers.length) {
          lines.push('', '# Other computers', 'computer,count,costUsd,estimatedCostUsd,tokens')
          for (const computer of data.elsewhere.computers) lines.push(`${csvEscape(computer.here ? '(this computer, earlier)' : computer.name || '(another computer)')},${computer.count},${computer.costUsd},${computer.estimatedCostUsd},${computer.tokens}`)
          lines.push('', '# Other computers by day', 'date,count,costUsd,estimatedCostUsd,tokens')
          for (const day of data.elsewhere.byDay) lines.push(`${day.date},${day.count},${day.costUsd},${day.estimatedCostUsd},${day.tokens}`)
        }
        lines.push('')
        lines.push('# Top tickets')
        // The cost columns sum to totalCostUsd. BUG-ANALYTICS-36: add a ticketTitle column so the export is
        // reconcilable to a human-readable ticket (topTickets is enriched above).
        lines.push(`ticketId,ticketTitle,totalCostUsd,totalRuns,${costColumns}`)
        for (const t of data.topTickets) {
          const costs = Object.fromEntries(SPEND_CATEGORIES.map((category) => [category, 0])) as Record<SpendCategory, number>
          for (const [surface, { costUsd }] of Object.entries(t.bySurface)) costs[categoryForSurface(surface)] += costUsd
          lines.push([
            t.ticketId ?? '(unattributed)',
            csvEscape(t.ticketTitle ?? ''),
            t.totalCostUsd,
            t.totalRuns,
            ...SPEND_CATEGORIES.map((category) => costs[category]),
          ].join(','))
        }
        res.setHeader('Content-Type', 'text/csv')
        res.setHeader('Content-Disposition', `attachment; filename="${project.slug}-analytics-${periodTag}-${dateStamp}.csv"`)
        res.send(lines.join('\n'))
      } else {
        // raw mode: capped invocations
        const result = getInvocations(ctx(req).db, projectId, { ...filters, cap: 10000 }, agentLedger())
        // Enrich titles
        try {
          const store = readStore(ticketPath(req))
          for (const r of result.rows) {
            if (r.ticket_id != null) r.ticket_title = store.tickets[String(r.ticket_id)]?.title ?? null
          }
        } catch { /* no tickets yet */ }
        if (format === 'json') {
          res.setHeader('Content-Disposition', `attachment; filename="${project.slug}-invocations-${periodTag}${surfaceTag}-${dateStamp}.json"`)
          res.json(result)
          return
        }
        // BUG-ANALYTICS-06: include `provider` and `total_cost_usd_estimated` so a
        // codex/gemini estimated row exports distinguishably from a claude
        // authoritative one (JSON export already carries both). The csvEscape map
        // loop below picks them up from the row object automatically.
        const headers = [
          'id','surface','surface_ref_id','ticket_id','ticket_title','conversation_id',
          'provider','model','status','started_at','finished_at','duration_ms','duration_api_ms',
          'tokens_in','tokens_out','tokens_cache_read','tokens_cache_create',
          'total_cost_usd','total_cost_usd_estimated','num_turns','session_id'
        ]
        const lines = [headers.join(',')]
        for (const r of result.rows) {
          lines.push(headers.map((h) => csvEscape((r as unknown as Record<string, unknown>)[h])).join(','))
        }
        if (result.truncated) {
          lines.push(`# truncated_at=${result.rows.length} of ${result.totalAvailable}`)
        }
        res.setHeader('Content-Type', 'text/csv')
        res.setHeader('Content-Disposition', `attachment; filename="${project.slug}-invocations-${periodTag}${surfaceTag}-${dateStamp}.csv"`)
        res.send(lines.join('\n'))
      }
    } catch (err) {
      console.error('[project-router] export error:', err)
      res.status(500).json({ error: 'Failed to export' })
    }
  })

  function csvEscape(v: unknown): string {
    let s = v == null ? '' : String(v)
    // CSV formula injection: a value starting with = + - @ (or tab/CR) is run as
    // a formula by Excel/Sheets. Neutralize by prefixing a single quote.
    if (/^[=+\-@\t\r]/.test(s)) s = `'${s}`
    return s.includes(',') || s.includes('"') || s.includes('\n')
      ? `"${s.replace(/"/g, '""')}"`
      : s
  }

  router.get('/:projectId/config', async (req: Request, res: Response) => {
    const { project, db } = ctx(req)
    try {
      const config = await getConfig(project.path, db, project.name)
      const dailyBudgetRaw = (db.prepare(`SELECT value FROM queue_state WHERE key = 'config.daily_budget_usd'`).get() as { value: string } | undefined)?.value
      const dailyBudgetUsd = dailyBudgetRaw != null ? parseFloat(dailyBudgetRaw) : null
      res.json({ ...config, dailyBudgetUsd })
    } catch (err) {
      console.error('[project-router] config error:', err)
      res.status(500).json({ error: 'Failed to read config' })
    }
  })

  router.post('/:projectId/config', (req: Request, res: Response) => {
    const { active, labelFilter, dailyBudgetUsd } = req.body ?? {}
    const { db } = ctx(req)
    try {
      if (active !== undefined) {
        db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.active_tracker', ?)`).run(active ?? '')
      }
      if (labelFilter !== undefined) {
        db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.label_filter', ?)`).run(labelFilter ?? '')
      }
      if (dailyBudgetUsd !== undefined) {
        if (dailyBudgetUsd === null) {
          db.prepare(`DELETE FROM queue_state WHERE key = 'config.daily_budget_usd'`).run()
        } else if (typeof dailyBudgetUsd === 'number' && dailyBudgetUsd > 0) {
          db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.daily_budget_usd', ?)`).run(String(dailyBudgetUsd))
        }
      }
      res.json({ ok: true })
    } catch (err) {
      console.error('[project-router] config persist error:', err)
      res.status(500).json({ error: 'Failed to persist config' })
    }
  })

  // ─── Budget routes ────────────────────────────────────────────────────────────

  router.get('/:projectId/budget', (req: Request, res: Response) => {
    const { db, project } = ctx(req)
    try {
      const dailyBudgetRaw = (db.prepare(`SELECT value FROM queue_state WHERE key = 'config.daily_budget_usd'`).get() as { value: string } | undefined)?.value
      const dailyBudgetUsd = dailyBudgetRaw != null ? parseFloat(dailyBudgetRaw) : null
      // The person's LOCAL day, over everything the project's limits count: its own ledger
      // and the agent turns pinned to it (missions and the Specs they build), so the meter
      // shows what the daily limit is held against.
      const tzOffsetMinutes = parseTzOffsetMinutes(req.query.tzOffsetMinutes), { startIso, endIso } = localDayBoundsUtc(tzOffsetMinutes)
      const own = db.prepare(`SELECT total_cost_usd FROM ai_invocations WHERE started_at >= ? AND started_at < ?`).all(startIso, endIso) as Array<{ total_cost_usd: number | null }>
      const pinned = appLedgerRowsSince(pinnedAppLedger(agentLedger(), project.id), startIso).filter((row) => row.started_at < endIso)
      const rows = [...own, ...pinned]
      const costToday = rows.reduce((sum, row) => sum + (row.total_cost_usd ?? 0), 0)
      const pricedRuns = rows.filter((row) => row.total_cost_usd != null).length
      const unpricedRuns = rows.length - pricedRuns
      const budgetUtilizationPct = dailyBudgetUsd != null && dailyBudgetUsd > 0 && unpricedRuns === 0
        ? (costToday / dailyBudgetUsd) * 100
        : null
      const caps = readProjectCaps(db)
      res.json({
        dailyBudgetUsd,
        weeklyBudgetUsd: caps.week,
        monthlyBudgetUsd: caps.month,
        costToday,
        pricedRuns,
        unpricedRuns,
        budgetUtilizationPct,
        // Beside it, never in it: the limits are held against what this computer spends.
        ...limitsReach([project.id]),
        ...spentElsewhereOn([project.id], new Date(Date.parse(startIso) + tzOffsetMinutes * 60_000).toISOString().slice(0, 10)),
      })
    } catch (err) {
      console.error('[project-router] budget get error:', err)
      res.status(500).json({ error: 'Failed to read budget' })
    }
  })

  // Limits beyond the daily one (CD5). `null` clears, a number > 0 sets; anything
  // else is a 400 (the historical daily field keeps its silent-ignore).
  const NEW_CAP_FIELDS: Array<[string, ProjectCapKey]> = [['weeklyBudgetUsd', 'week'], ['monthlyBudgetUsd', 'month']]

  router.patch('/:projectId/budget', (req: Request, res: Response) => {
    const { dailyBudgetUsd } = req.body ?? {}
    const { db } = ctx(req)
    for (const [field] of NEW_CAP_FIELDS) {
      const value = (req.body ?? {})[field]
      if (value !== undefined && value !== null && !(typeof value === 'number' && Number.isFinite(value) && value > 0)) {
        res.status(400).json({ error: 'invalid_cap', field }); return
      }
    }
    try {
      if (dailyBudgetUsd !== undefined) {
        if (dailyBudgetUsd === null) {
          db.prepare(`DELETE FROM queue_state WHERE key = 'config.daily_budget_usd'`).run()
        } else if (typeof dailyBudgetUsd === 'number' && dailyBudgetUsd > 0) {
          db.prepare(`INSERT OR REPLACE INTO queue_state (key, value) VALUES ('config.daily_budget_usd', ?)`).run(String(dailyBudgetUsd))
        }
      }
      for (const [field, key] of NEW_CAP_FIELDS) {
        const value = (req.body ?? {})[field]
        if (value !== undefined) writeProjectCap(db, key, value as number | null)
      }
      res.json({ ok: true })
    } catch (err) {
      console.error('[project-router] budget patch error:', err)
      res.status(500).json({ error: 'Failed to update budget' })
    }
  })

  // Budget panel read model: every cap with its spend (project and app-wide, the
  // same read the gate uses), spend per period split by provider, and the
  // month-end projection (an estimate from the trailing burn).
  router.get('/:projectId/budget/caps', (req: Request, res: Response) => {
    const c = ctx(req)
    try {
      const at = new Date()
      res.json({
        // The agent turns pinned to this project count, as in its caps.
        ...readSpendOverview([{ db: c.db, projectId: c.project.id }], at, pinnedAppLedger(registry.desktopDb, c.project.id)),
        config: readProjectCaps(c.db),
        appConfig: readDesktopCaps((key) => getDesktopSetting(registry.desktopDb, key)),
        caps: c.budgetCaps?.(at) ?? [],
        ...limitsReach([c.project.id]),
      })
    } catch (err) {
      console.error('[project-router] budget caps error:', err)
      res.status(500).json({ error: 'budget_caps_unavailable' })
    }
  })

  // What-if pricing: re-price this project's recorded usage of one model as if
  // another model had run it (its own ledger and the agent turns pinned to it). Estimate only; a model without a rate card is
  // reported (`noPricing`), never guessed.
  router.get('/:projectId/budget/what-if', (req: Request, res: Response) => {
    const c = ctx(req)
    const text = (value: unknown): string | null => (typeof value === 'string' && value.length > 0 && value.length <= 200 ? value : null)
    const ref = (spec: string | null): { provider: string; model: string } | null => {
      if (!spec) return null
      const at = spec.indexOf(':')
      return at > 0 && at < spec.length - 1 ? { provider: spec.slice(0, at), model: spec.slice(at + 1) } : null
    }
    const fromSpec = text(req.query.from), toSpec = text(req.query.to)
    const from = ref(fromSpec), to = ref(toSpec)
    if ((fromSpec || toSpec) && (!from || !to)) { res.status(400).json({ error: 'invalid_model_ref' }); return }
    try {
      // The agent turns pinned to this project (missions and their Specs) count, as in its caps.
      res.json(computeWhatIf(c.db, c.project.id, clampDays(req.query.days), from && to ? { from, to } : null, { agentLedgerDb: registry.desktopDb }))
    } catch (err) {
      console.error('[project-router] what-if error:', err)
      res.status(500).json({ error: 'what_if_unavailable' })
    }
  })
}

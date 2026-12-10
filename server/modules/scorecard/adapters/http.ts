import type { Request, Router } from 'express'
import type { DbInstance } from '../../../db'
import { GROUP_DIMENSIONS, type GroupDimension } from '../domain'
import { ReceiptCarrySettingsError, readReceiptCarryState, receiptCarryView, updateReceiptCarrySettings } from '../../loops/runtime/receipt-carry-policy'
import { SCORECARD_MAX_ATTEMPTS, readProjectScorecard, readRunScorecard } from './sqlite'

const PERIOD_DAYS: Readonly<Record<string, number>> = { '7d': 7, '30d': 30, '90d': 90 }
const one = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const instant = (value: string | null): string | null | undefined => value === null ? null : Number.isFinite(Date.parse(value)) ? new Date(Date.parse(value)).toISOString() : undefined

/**
 * Inbound adapter: the loop scorecard of one project.
 *  - `GET /:projectId/analytics/scorecard` — aggregated by `groupBy` (comma list of
 *    loop, provider, project, day, week; default loop,provider). Window as the other analytics
 *    routes: `period` 7d | 30d (default) | 90d | all | custom with `from` / `to`. Filters
 *    `loopId`, `provider`. `runs=1` adds the per-attempt scorecards, `limit` caps the attempts read.
 *  - `GET /:projectId/analytics/scorecard/runs/:runId` — one attempt and its lineage.
 *  - `GET /:projectId/analytics/receipt-carry` — the project's receipt-carry policy: its mode
 *    (off | compare | trusted) and where each loop stands on the way to trust.
 *  - `PUT /:projectId/analytics/receipt-carry` — the person's change: `mode`, `autoPromote`,
 *    `promoteAfter`, `sampleEvery`. Unknown keys and out-of-range values answer 400.
 */
export function registerScorecardHttp(router: Router, dbForRequest: (request: Request) => DbInstance, now: () => number = Date.now): void {
  router.get('/:projectId/analytics/scorecard', (req, res) => {
    const period = one(req.query.period) ?? '30d'
    const from = instant(one(req.query.from)), to = instant(one(req.query.to))
    if (!(period in PERIOD_DAYS) && period !== 'all' && period !== 'custom') { res.status(400).json({ error: 'invalid_period' }); return }
    if (from === undefined || to === undefined) { res.status(400).json({ error: 'invalid_date' }); return }
    if (period === 'custom' && (!from || !to)) { res.status(400).json({ error: 'from and to are required for custom period' }); return }
    const requested = (one(req.query.groupBy) ?? 'loop,provider').split(',').map(item => item.trim()).filter(Boolean)
    if (requested.some(item => item !== 'none' && !(GROUP_DIMENSIONS as readonly string[]).includes(item))) { res.status(400).json({ error: 'invalid_group_by' }); return }
    const limit = one(req.query.limit) === null ? SCORECARD_MAX_ATTEMPTS : Number(one(req.query.limit))
    if (!Number.isInteger(limit) || limit < 1) { res.status(400).json({ error: 'invalid_limit' }); return }
    const nowMs = now()
    const since = period === 'custom' ? from : period === 'all' ? null : new Date(nowMs - PERIOD_DAYS[period] * 86_400_000).toISOString()
    try {
      res.json(readProjectScorecard(dbForRequest(req), {
        since, until: period === 'custom' ? to : null, loopId: one(req.query.loopId), provider: one(req.query.provider),
        groupBy: requested.filter((item): item is GroupDimension => item !== 'none'), includeRuns: ['1', 'true'].includes(one(req.query.runs) ?? ''), limit, nowMs,
      }))
    } catch (error) {
      console.error('[scorecard] query failed:', error)
      res.status(500).json({ error: 'scorecard_unavailable' })
    }
  })

  router.get('/:projectId/analytics/scorecard/runs/:runId', (req, res) => {
    try {
      const scorecard = readRunScorecard(dbForRequest(req), req.params.runId, now())
      if (!scorecard) { res.status(404).json({ error: 'run_not_found' }); return }
      res.json(scorecard)
    } catch (error) {
      console.error('[scorecard] run query failed:', error)
      res.status(500).json({ error: 'scorecard_unavailable' })
    }
  })

  router.get('/:projectId/analytics/receipt-carry', (req, res) => {
    try { res.json({ receiptCarry: receiptCarryView(readReceiptCarryState(dbForRequest(req))) }) }
    catch (error) {
      console.error('[scorecard] receipt-carry read failed:', error)
      res.status(500).json({ error: 'receipt_carry_unavailable' })
    }
  })

  router.put('/:projectId/analytics/receipt-carry', (req, res) => {
    try { res.json({ receiptCarry: receiptCarryView(updateReceiptCarrySettings(dbForRequest(req), req.body, new Date(now()).toISOString())) }) }
    catch (error) {
      if (error instanceof ReceiptCarrySettingsError) { res.status(400).json({ error: error.message }); return }
      console.error('[scorecard] receipt-carry update failed:', error)
      res.status(500).json({ error: 'receipt_carry_unavailable' })
    }
  })
}

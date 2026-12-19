/**
 * Cross-project read model: `/analytics` (spend only).
 */
import type { Router } from 'express'
import type { ProjectRegistry } from './project-registry'
import { getDesktopAnalytics } from './modules/accounting/runtime/desktop-analytics'
import type { AnalyticsOpts, AnalyticsPeriod } from './types'

export function registerAnalyticsRoutes(router: Router, deps: { registry: ProjectRegistry }): void {
  const { registry } = deps
  // GET /api/analytics?period= — cross-project aggregated spend
  router.get('/analytics', (req, res) => {
    const period = (req.query.period as AnalyticsPeriod | undefined) ?? '7d'
    const from = req.query.from as string | undefined
    const to = req.query.to as string | undefined
    const opts: AnalyticsOpts = { period, from, to }
    const result = getDesktopAnalytics(registry, opts)
    res.json(result)
  })
}

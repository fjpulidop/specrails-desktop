/**
 * Demo fetch interceptor.
 *
 * Replaces window.fetch so that all `/api/*` requests return static fixture
 * data instead of hitting a real backend.  Installed once from demo-entry.tsx
 * before the React tree mounts.
 *
 * Runs the app on the Board with a single fake project so the real hooks
 * (tickets, Spec records, rails, chains, spend) produce the full product
 * instead of the empty "No specs yet" state. Both `/api/<thing>` and
 * `/api/projects/<id>/<thing>` variants are matched by the same patterns.
 */

import { demoTickets } from './fixtures/tickets'
import { demoConfig } from './fixtures/config'
import { demoChains, demoRails, demoSpecRules, demoSpecSummaries } from './fixtures/specs'
import { demoDesktopAnalytics, demoInvocations, demoSpending } from './fixtures/spending'
import type { DesktopProject } from '../hooks/useDesktop'

export const DEMO_PROJECT: DesktopProject = {
  id: 'demo-project-001',
  slug: 'my-saas-app',
  name: 'my-saas-app',
  path: '/Users/demo/code/my-saas-app',
  db_path: '/Users/demo/.specrails/projects/my-saas-app/jobs.sqlite',
  provider: 'claude',
  added_at: '2026-04-08T10:00:00Z',
  last_seen_at: '2026-04-17T12:00:00Z',
}

/** A small, plausible Budget panel overview (one provider, a weekly and a monthly cap, a projection). */
const demoPeriod = (usd: number) => ({ startsAt: '2026-10-19T00:00:00.000Z', resetsAt: '2026-10-26T00:00:00.000Z', usd, estimatedUsd: 0, byProvider: [{ provider: 'claude', usd, estimatedUsd: 0, invocations: 12, turns: 140 }] })
const demoBudgetCaps = {
  generatedAt: '2026-10-25T12:00:00.000Z',
  spend: { day: demoPeriod(1.4), week: demoPeriod(9.2), month: demoPeriod(31) },
  projection: { estimate: true, trailingDays: 14, avgDailyUsd: 1.2, monthToDateUsd: 31, remainingDays: 6, projectedUsd: 38.2 },
  config: { day: null, week: 20, month: 60 },
  appConfig: { day: null, week: null, month: null },
  caps: [
    { scope: 'project', period: 'week', budgetUsd: 20, spentUsd: 9.2, exhausted: false, resetsAt: '2026-10-26T00:00:00.000Z' },
    { scope: 'project', period: 'month', budgetUsd: 60, spentUsd: 31, exhausted: false, resetsAt: '2026-11-01T00:00:00.000Z' },
  ],
}

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Matches both legacy `/api/<thing>` and Super-mode `/api/projects/<id>/<thing>` shapes. */
const projectScoped = (suffix: string) =>
  new RegExp(`\\/api\\/(?:projects\\/[^/]+\\/)?${suffix}`)

const routes: Array<[RegExp, () => Response]> = [
  // ── Desktop-level endpoints ───────────────────────────────────────────────
  [/\/api\/token$/, () => json({ token: 'demo-token' })],
  [/\/api\/analytics(\?|$)/, () => json(demoDesktopAnalytics)],
  [
    /\/api\/projects\/?$/,
    () => json({ projects: [DEMO_PROJECT] }),
  ],
  [/\/api\/cli-status/, () => json({ provider: 'claude', version: '1.0.0' })],
  [/\/api\/settings/, () => json({})],

  // ── Per-project endpoints (also match the legacy un-scoped variants) ──
  [projectScoped('tickets(\\/|\\?|$)'), () => json({ tickets: demoTickets })],
  [projectScoped('spec-records(\\?|$)'), () => json({ records: demoSpecSummaries })],
  [projectScoped('spec-rails(\\?|$)'), () => json({ rails: demoRails, capacity: 2 })],
  [projectScoped('spec-chains(\\?|$)'), () => json({ chains: demoChains })],
  [projectScoped('spec-rules(\\?|$)'), () => json({ rules: demoSpecRules, changed: [], defaults: demoSpecRules })],
  [projectScoped('spending(\\?|$)'), () => json(demoSpending)],
  [projectScoped('invocations(\\?|$)'), () => json(demoInvocations)],
  [projectScoped('config$'), () => json(demoConfig)],
  [projectScoped('budget\\/caps'), () => json(demoBudgetCaps)],
  [projectScoped('budget(\\?|$)'), () => json({ dailyBudgetUsd: null, weeklyBudgetUsd: 20, monthlyBudgetUsd: 60, costToday: 1.4, pricedRuns: 9, unpricedRuns: 0, budgetUtilizationPct: null })],
  [/\/api\/agent\/conversations(\?|$)/, () => json({ conversations: [] })],

  // Catch-all for any other /api call
  [/\/api\//, () => json({})],
]

export function installDemoFetchInterceptor(): void {
  const origFetch = window.fetch.bind(window)

  window.fetch = function demoFetch(
    input: RequestInfo | URL,
    init?: RequestInit,
  ): Promise<Response> {
    const url =
      typeof input === 'string'
        ? input
        : input instanceof URL
          ? input.href
          : (input as Request).url

    if (url.includes('/api/')) {
      for (const [pattern, handler] of routes) {
        if (pattern.test(url)) {
          return Promise.resolve(handler())
        }
      }
    }

    return origFetch(input, init)
  }
}

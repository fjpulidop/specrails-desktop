/**
 * Demo fetch interceptor.
 *
 * Replaces window.fetch so that no `/api/*` request leaves the page. With a scene
 * on (`world/`), the calls it knows are answered by its in-memory server, changes
 * included; the rest get static fixtures. Installed once from demo-entry.tsx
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
import { PROVIDER_MODELS } from '../features/providers/lib/provider-models'
import { reasoningEffortsForProvider } from '../features/providers/lib/provider-capabilities'
import { getActiveLanguage } from '../lib/i18n'
import { demoServer } from './world/demo-server'
import { DEMO_PROJECT, DEMO_REPOSITORY } from './world/project'
import { demoSubscriptionUsage } from './world/subscriptions'

export { DEMO_PROJECT }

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

const demoGit = {
  repositoryId: DEMO_REPOSITORY.id, git: true, branch: 'main', detached: false, dirty: false, branches: ['main'],
  lastCommit: { hash: '4f2c9e1', subject: 'feat: filter customers by plan', at: new Date(Date.now() - 3 * 3_600_000).toISOString() },
  worktrees: [{ path: DEMO_REPOSITORY.path, branch: 'main', head: '4f2c9e1', isMain: true }],
}
/** What the app looks for on a computer before a project is added: all of it is there. */
const demoPrerequisites = {
  ok: true, platform: 'darwin', missingRequired: [],
  prerequisites: [['node', 'Node.js', 'tool', '24.11.0'], ['npm', 'npm', 'tool', '11.6.1'], ['git', 'Git', 'tool', '2.51.0'], ['gh', 'GitHub CLI', 'tool', '2.83.0'], ['claude', 'Claude Code', 'provider', '2.1.0'], ['codex', 'Codex', 'provider', '0.80.0']]
    .map(([key, label, kind, version]) => ({ key, label, kind, command: key, version, required: kind === 'tool' && key !== 'gh', installed: true, executable: true, meetsMinimum: true, installUrl: '', installHint: '', ...(key === 'gh' ? { authenticated: true } : {}) })),
}
const demoPlanReminder = { planNudge: true, planStaleMinutes: 10 }

/** The app's own catalog: the first model of a provider is its default. */
const demoModels = (provider: string) => {
  const models = (PROVIDER_MODELS[provider] ?? []).map((model, index) => ({ ...model, ...(index === 0 ? { default: true } : {}) }))
  return { provider, model: models[0]?.value ?? null, models, customModelAliases: true, supportsImageInput: true, efforts: ['low', 'medium', 'high', 'xhigh'] }
}

/** What each connected agent offers (GET /api/provider-models). */
const demoCatalog = () => ({
  providers: [['claude', 'Claude Code'], ['codex', 'Codex']].map(([id, displayName]) => {
    const { models, model } = demoModels(id!)
    return { id, displayName, models, defaultModel: model ?? '', supportsEffort: true, customModelAliases: true, effortsByModel: Object.fromEntries(models.map(({ value }) => [value, reasoningEffortsForProvider(id!, value)])) }
  }),
})

function json(body: unknown, status = 200): Response {
  return new Response(JSON.stringify(body), {
    status,
    headers: { 'Content-Type': 'application/json' },
  })
}

/** Matches both legacy `/api/<thing>` and Super-mode `/api/projects/<id>/<thing>` shapes. */
const projectScoped = (suffix: string) =>
  new RegExp(`\\/api\\/(?:projects\\/[^/]+\\/)?${suffix}`)

const routes: Array<[RegExp, (url: string) => Response]> = [
  // ── Desktop-level endpoints ───────────────────────────────────────────────
  [/\/api\/token$/, () => json({ token: 'demo-token' })],
  [/\/api\/analytics(\?|$)/, () => json(demoDesktopAnalytics)],
  [
    /\/api\/projects\/?$/,
    () => json({ projects: [DEMO_PROJECT] }),
  ],
  [/\/api\/cli-status/, () => json({ provider: 'claude', version: '1.0.0' })],
  [/\/api\/settings/, () => json({})],
  [/\/api\/theme$/, () => json({ theme: document.documentElement.dataset.theme ?? 'graphite' })],
  [/\/api\/language$/, () => json({ language: getActiveLanguage() })],
  [/\/api\/setup-prerequisites(\?|$)/, () => json(demoPrerequisites)],
  [/\/api\/available-providers$/, () => json({ claude: true, codex: true })],
  [/\/api\/provider-models$/, () => json(demoCatalog())],
  [/\/api\/provider-quota$/, () => json({ providers: [] })],
  [/\/api\/continuity\/resume-offers$/, () => json({ offers: [] })],
  [/\/api\/continuity\/active-work$/, () => json({ missions: 0, total: 0 })],
  [/\/api\/agent\/models(\?|$)/, url => json(demoModels(new URL(url, window.location.origin).searchParams.get('provider') ?? 'claude'))],
  [/\/api\/agent\/conversations\/[^/]+\/plan-reminder$/, () => json({ planReminder: { settings: demoPlanReminder, overrides: {}, defaults: demoPlanReminder } })],
  [/\/api\/subscription-usage(\/refresh)?$/, url => { const snapshot = demoSubscriptionUsage(); return json(url.endsWith('/refresh') ? { snapshot, scheduled: false } : snapshot) }],
  [/\/api\/mcp-admin\/status$/, () => json({ enabled: true, running: true })],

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

  [projectScoped('background-processes(\\?|$)'), () => json({ processes: [] })],
  [projectScoped('terminals(\\?|$)'), () => json({ sessions: [] })],
  [projectScoped('(?:repositories\\/[^/]+\\/)?git$'), () => json(demoGit)],

  // Catch-all for any other /api call
  [/\/api\//, () => json({})],
]

function fixture(url: string): Response {
  return (routes.find(([pattern]) => pattern.test(url)) ?? routes[routes.length - 1]!)[1](url)
}

async function answerInScene(method: string, url: string, body: BodyInit | null | undefined): Promise<Response> {
  let given: Record<string, unknown> = {}
  if (typeof body === 'string') { try { given = JSON.parse(body) as Record<string, unknown> } catch { /* not JSON: nothing the scene reads */ } }
  const answer = await demoServer.answer(method, url, given)
  if (answer) return json(answer.body, answer.status)
  if (!routes.slice(0, -1).some(([pattern]) => pattern.test(url))) console.debug(`[demo] no answer for ${method} ${url}`)
  return fixture(url)
}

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
      const method = (init?.method ?? (input instanceof Request ? input.method : 'GET')).toUpperCase()
      // A scene answers first; what it does not know falls to the fixtures below.
      if (demoServer.scene) return answerInScene(method, url, init?.body)
      return Promise.resolve(fixture(url))
    }

    return origFetch(input, init)
  }
}

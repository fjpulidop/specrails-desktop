/**
 * Demo fetch interceptor.
 *
 * Replaces window.fetch so that no `/api/*` request leaves the page. The scene's in-memory server
 * (`world/`) answers what it knows, changes included; what every scene has alike is here. Installed
 * once from demo-entry.tsx before the React tree mounts. Both `/api/<thing>` and
 * `/api/projects/<id>/<thing>` are matched by the same patterns.
 */

import { PROVIDER_MODELS } from '../features/providers/lib/provider-models'
import { reasoningEffortsForProvider } from '../features/providers/lib/provider-capabilities'
import { getActiveLanguage } from '../lib/i18n'
import { AGENTS } from './world/computer-world'
import { demoServer } from './world/demo-server'
import { notInTheDemo } from './world/not-in-the-demo'
import { demoConfig } from './world/project-config'
import { DemoFile } from './world/spending-export'
import { demoSubscriptionUsage } from './world/subscriptions'

/** What the app looks for on a computer before a project is added: all of it is there. */
const demoPrerequisites = {
  ok: true, platform: 'darwin', missingRequired: [],
  prerequisites: [['node', 'Node.js', 'tool', '24.11.0'], ['npm', 'npm', 'tool', '11.6.1'], ['git', 'Git', 'tool', '2.51.0'], ['gh', 'GitHub CLI', 'tool', '2.83.0'], ...AGENTS.map(({ id, displayName, version }) => [id, displayName, 'provider', version] as const)]
    .map(([key, label, kind, version]) => ({ key, label, kind, command: key, version, required: kind === 'tool' && key !== 'gh', installed: true, executable: true, meetsMinimum: true, installUrl: '', installHint: '', ...(key === 'gh' ? { authenticated: true } : {}) })),
}

/** The app's own catalog: the first model of a provider is its default. */
const demoModels = (provider: string) => {
  const models = (PROVIDER_MODELS[provider] ?? []).map((model, index) => ({ ...model, ...(index === 0 ? { default: true } : {}) }))
  return { provider, model: models[0]?.value ?? null, models, customModelAliases: true, supportsImageInput: true, efforts: ['low', 'medium', 'high', 'xhigh'] }
}

/** What each connected agent offers (GET /api/provider-models). */
const demoCatalog = () => ({
  providers: AGENTS.map(({ id, displayName }) => {
    const { models, model } = demoModels(id)
    return { id, displayName, models, defaultModel: model ?? '', supportsEffort: true, customModelAliases: true, effortsByModel: Object.fromEntries(models.map(({ value }) => [value, reasoningEffortsForProvider(id, value)])) }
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
  [/\/api\/cli-status/, () => json({ provider: 'claude', version: '1.0.0' })],
  [/\/api\/theme$/, () => json({ theme: document.documentElement.dataset.theme ?? 'graphite' })],
  [/\/api\/language$/, () => json({ language: getActiveLanguage() })],
  [/\/api\/setup-prerequisites(\?|$)/, () => json(demoPrerequisites)],
  [/\/api\/available-providers$/, () => json({ claude: true, codex: true })],
  [/\/api\/provider-models$/, () => json(demoCatalog())],
  [/\/api\/provider-quota$/, () => json({ providers: [] })],
  [/\/api\/continuity\/resume-offers$/, () => json({ offers: [] })],
  [/\/api\/continuity\/active-work$/, () => json({ missions: 0, total: 0 })],
  [/\/api\/agent\/models(\?|$)/, url => json(demoModels(new URL(url, window.location.origin).searchParams.get('provider') ?? 'claude'))],
  [/\/api\/subscription-usage(\/refresh)?$/, url => { const snapshot = demoSubscriptionUsage(); return json(url.endsWith('/refresh') ? { snapshot, scheduled: false } : snapshot) }],

  // ── Per-project endpoints (also match the legacy un-scoped variants) ──
  [projectScoped('config$'), () => json(demoConfig)],
  [projectScoped('background-processes(\\?|$)'), () => json({ processes: [] })],
]

/** What nothing here answers is refused with its reason, which the app shows: an empty answer would break the screen that reads it. */
function refuse(method: string, url: string): Response {
  console.debug(`[demo] no answer for ${method} ${url}`)
  return json({ error: notInTheDemo() }, 501)
}

async function answerInScene(method: string, url: string, body: BodyInit | null | undefined): Promise<Response> {
  let given: Record<string, unknown> = {}
  if (typeof body === 'string') { try { given = JSON.parse(body) as Record<string, unknown> } catch { /* not JSON: nothing the scene reads */ } }
  const answer = await demoServer.answer(method, url, given)
  if (answer?.body instanceof DemoFile) return new Response(answer.body.text, { headers: { 'Content-Type': answer.body.type, 'Content-Disposition': `attachment; filename="${answer.body.name}"` } })
  if (answer) return json(answer.body, answer.status)
  return routes.find(([pattern]) => pattern.test(url))?.[1](url) ?? refuse(method, url)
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
      return answerInScene(method, url, init?.body)
    }

    return origFetch(input, init)
  }
}

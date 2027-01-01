import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'settings-test-token' }))
import { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { InMemoryTransport } from '@modelcontextprotocol/sdk/inMemory.js'
import { ElicitRequestSchema } from '@modelcontextprotocol/sdk/types.js'
import { TIER_SETTING_KEY, isTierEnabled } from '../../mcp-tiers'
import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'
import { call, createHarness, registerTools, type Harness } from '../__fixtures__/harness'
import { ConfirmationLedger, CONFIRM_ABOVE_USD_KEY } from '../core/confirm'
import { createCatalog, registerV2Tool } from '../core/registry'
import { integrationsTool } from './integrations'
import { approxTokens, RESPONSE_BUDGET } from '../core/size-guard'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { V2_TOOLS } from './index'
import { settingsTool } from './settings'
import { parseDisclosurePatch, readDisclosure, updateDisclosure, type DisclosureDeps } from '../../../modules/disclosure'
import express from 'express'
import request from 'supertest'
import { registerAgentInstructionsHttp } from '../../../modules/agent-instructions/adapters/http'
import { TERMINAL_DEFAULTS } from '../../../modules/terminals/runtime/terminal-settings'

// specrails_settings through the real v2 registry against a fake of the
// Settings routes (loopback `fetch` stubbed): sections, sources, GUI-like
// validation, safety/cap confirmations (with stale/replay), secrets, budgets.

const T = 'specrails_settings'
let h: Harness
let client: Client
let requests: Array<{ method: string; path: string; body: any }>
let state: Record<string, any>
/** The DB whose MCP tiers the fake `/mcp-admin/tiers` route writes (the harness of the test). */
let tierDb: Harness['db']

/** The fake of GET/PUT /projects/p1/agent-instructions (project text, else the app-wide one). */
const instructionsView = () => ({
  instructions: state.instructions, updatedAt: state.instructions ? '2026-12-04T00:00:00.000Z' : null, file: '/home/me/.specrails/projects/p1/agent-instructions.md', max: 8000,
  global: state.app.missionAgentInstructions ?? '', effective: state.instructions ? 'project' : state.app.missionAgentInstructions ? 'app' : 'none',
})

type Handler = (body: any, path: string, method: string) => { status?: number; body: unknown }
const routes: Array<[string, RegExp, Handler]> = [
  ['GET', /^\/theme$/, () => ({ body: { theme: state.theme } })],
  ['PATCH', /^\/theme$/, (b) => ['system', 'specrails', 'dracula'].includes(b.theme) ? (state.theme = b.theme, { body: { theme: b.theme } }) : { status: 400, body: { error: 'invalid_theme', message: 'theme must be one of: specrails, dracula' } }],
  ['GET', /^\/language$/, () => ({ body: { language: state.language } })],
  ['GET', /^\/settings$/, () => ({ body: { ...state.app, version: '9.9.9', runningPort: 4299 } })],
  ['PUT', /^\/settings$/, (b) => { Object.assign(state.app, b); return { body: { ok: true } } }],
  ['GET', /^\/budget$/, () => ({ body: { ...state.appBudget, costToday: 1.25, budgetUtilizationPct: 25, unpricedRuns: 0 } })],
  ['PATCH', /^\/budget$/, (b) => { Object.assign(state.appBudget, b); return { body: { ok: true } } }],
  ['GET', /^\/webhooks$/, () => ({ body: { webhooks: state.webhooks.map(({ secret, ...w }: any) => ({ ...w, hasSecret: !!secret })) } })],
  ['POST', /^\/webhooks$/, (b) => { state.webhooks.push({ id: 'w2', ...b }); return { body: { ok: true } } }],
  ['DELETE', /^\/webhooks\/(.+)$/, (_b, p) => { state.webhooks = state.webhooks.filter((w: any) => `/webhooks/${w.id}` !== p); return { body: { ok: true } } }],
  ['POST', /^\/webhooks\/.+\/test$/, () => ({ body: { ok: true, message: 'Test ping queued' } })],
  ['GET', /^\/external-mcp$/, () => ({ body: { discovered: { claude: [] }, settings: { version: 1, servers: state.externalMcp } } })],
  ['PATCH', /^\/external-mcp$/, (b) => { state.externalMcp = b.servers; return { body: { ok: true } } }],
  ['GET', /^\/projects\/p1\/settings$/, () => ({ body: { ...state.project } })],
  ['PATCH', /^\/projects\/p1\/settings$/, (b) => { Object.assign(state.project, b); return { body: { ok: true, settings: state.project } } }],
  ['GET', /^\/projects\/p1\/budget$/, () => ({ body: { ...state.projectBudget, costToday: 0.4, budgetUtilizationPct: null, onlyThisComputer: true } })],
  ['PATCH', /^\/projects\/p1\/budget$/, (b) => { Object.assign(state.projectBudget, b); return { body: { ok: true } } }],
  ['GET', /^\/projects\/p1\/integration-branch$/, () => ({ body: { configured: '', branch: 'main', source: 'repo-default' } })],
  ['GET', /^\/projects\/p1\/env-passthrough\/status$/, () => ({ body: { names: [{ name: 'NPM_TOKEN', status: 'inherited', value: 'leak' }] } })],
  ['GET', /^\/projects\/p1\/agent-runtime\/config$/, () => ({ body: { configured: !!state.runtime, config: state.runtime, runtimeAvailable: true, ...(state.waiting ? { waiting: state.waiting } : {}) } })],
  ['PUT', /^\/projects\/p1\/agent-runtime\/config$/, ({ only, ...b }) => { state.runtime = { ...state.runtime, ...b }; if (h.ctx.sessionState.companion) state.waiting = { id: 'w1', from: { phone: true }, inUse: { verification: [], setup: [] } }; return { body: { configured: true, config: state.runtime, runtimeAvailable: true } } }],
  ['POST', /^\/projects\/p1\/agent-runtime\/config\/accept$/, (b) => b.id === state.waiting?.id ? (delete state.waiting, { body: { configured: true, config: state.runtime } }) : { status: 409, body: { error: 'checks_changed' } }],
  ['PATCH', /^\/mcp-admin\/tiers$/, (b) => { for (const [key, tier] of [['write', 'write'], ['aiSpawn', 'ai-spawn'], ['destructive', 'destructive']] as const) if (key in b) setDesktopSetting(tierDb, TIER_SETTING_KEY[tier], b[key] ? 'true' : 'false'); return { body: { ok: true } } }],
  ['GET', /^\/projects\/p1\/agent-instructions$/, () => ({ body: instructionsView() })],
  ['PUT', /^\/projects\/p1\/agent-instructions$/, (b) => { state.instructions = b.instructions.trim(); return { body: instructionsView() } }],
  ['GET', /^\/projects\/p1\/rules$/, () => ({ body: { supported: true, running: false, state: 'missing' } })],
  ['POST', /^\/projects\/p1\/rules\/specs$/, (b) => (b.index === 0 ? { status: 201, body: { ticket: { id: 41 } } } : { status: 400, body: { error: 'rule_not_automatable' } })],
  ['POST', /^\/mission-connectors\/measure$/, () => ({ body: { providers: [] } })],
  // "Ask before spending" and the in-client dialogs: the MCP window's route (its validation: 0–1000, booleans).
  ['PATCH', /^\/mcp-admin\/preferences$/, (b) => {
    if ('confirmAboveUsd' in b && !(typeof b.confirmAboveUsd === 'number' && b.confirmAboveUsd >= 0 && b.confirmAboveUsd <= 1000)) return { status: 400, body: { error: 'confirmAboveUsd must be a number from 0 to 1000' } }
    if ('confirmAboveUsd' in b) setDesktopSetting(tierDb, CONFIRM_ABOVE_USD_KEY, String(Math.round(b.confirmAboveUsd * 100) / 100))
    if ('confirmInClient' in b) setDesktopSetting(tierDb, 'mcp_confirm_in_client', b.confirmInClient ? 'on' : 'off')
    if ('choicesInClient' in b) setDesktopSetting(tierDb, 'mcp_choices_in_client', b.choicesInClient ? 'on' : 'off')
    return { body: { ok: true } }
  }],
  ['GET', /^\/attention-prefs$/, () => ({ body: state.attention })],
  ['PATCH', /^\/attention-prefs$/, (b) => Object.keys(b).every((k) => ['enabled', 'categories', 'sound', 'dockBadge', 'mutedProjects'].includes(k)) ? (Object.assign(state.attention, b, b.categories ? { categories: { ...state.attention.categories, ...b.categories } } : {}), { body: state.attention }) : { status: 400, body: { error: 'invalid_field', message: 'unknown field' } }],
  ['GET', /^\/terminal-settings$/, () => ({ body: state.terminal })],
  ['PATCH', /^\/terminal-settings$/, (b) => { Object.assign(state.terminal, b); for (const [k, v] of Object.entries(b)) setDesktopSetting(tierDb, `terminal.${k}`, JSON.stringify(v)); return { body: state.terminal } }],
  ['GET', /^\/mission-connectors$/, () => ({ body: { providers: [{ provider: 'claude', detected: true, connectors: state.connectors }] } })],
  ['PATCH', /^\/mission-connectors$/, (b) => { const row = state.connectors.find((c: any) => c.name === b.name); if (!row) return { status: 400, body: { error: 'unknown_connector' } }; row.enabled = b.enabled; return { body: { ok: true } } }],
  ['GET', /^\/projects\/p1\/agent-runtime\/verification-suggestions$/, () => ({ body: { suggestions: [{ name: 'test', command: 'npm test', reason: 'package.json' }] } })],
  ['GET', /^\/execution-slots\?projectId=p1$/, () => ({ body: { available: state.slotsAvailable ?? true, classes: [] } })],
  ['GET', /^\/mobile\/status$/, () => ({ body: { enabled: true, running: true } })],
  ['GET', /^\/mobile\/devices$/, () => ({ body: { devices: state.devices } })],
  ['POST', /^\/mobile\/cert\/rotate$/, () => { state.devices = []; return { body: { enabled: true } } }],
]

beforeAll(async () => {
  h = createHarness()
  // webhooks and mobile are specrails_integrations' sections: settings dispatches to it.
  registerTools(h, [settingsTool, integrationsTool], { catalog: createCatalog(V2_TOOLS), ledger: new ConfirmationLedger() })
  client = await h.connect()
})
afterAll(async () => { await client.close() })

beforeEach(() => {
  // The language a client last chose outlives its session: each test starts from none.
  try { h.db.prepare("DELETE FROM desktop_settings WHERE key = 'mcp_last_lang'").run() } catch { /* no settings table */ }
  tierDb = h.db
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as typeof h.ctx.sessionState
  setDesktopSetting(h.db, CONFIRM_ABOVE_USD_KEY, '')
  requests = []
  state = {
    theme: 'system', language: null,
    app: { allowSubagents: true, subagentRuntime: null, updateChannel: 'latest' },
    appBudget: { desktopDailyBudgetUsd: 5, desktopWeeklyBudgetUsd: null, desktopMonthlyBudgetUsd: 100 },
    project: { integrationBranch: '', worktreeEnvPassthrough: ['NPM_TOKEN'], allowSubagents: false, subagentRuntime: null, agentEnvMode: 'minimal', agentAuditRetentionDays: 30, worktreeEnvFiles: false },
    projectBudget: { dailyBudgetUsd: 2, weeklyBudgetUsd: null, monthlyBudgetUsd: 200 },
    runtime: { verification: [], setup: [{ command: 'npm', args: ['ci'], repositoryId: 'primary-p1' }] },
    webhooks: [{ id: 'w1', url: 'https://hooks.example.com/a', events: ['spec.delivered'], enabled: true, secret: 's3cret' }],
    attention: { enabled: true, categories: { question: true, review: true, failed: true, budget: true, done: false }, sound: true, dockBadge: true, mutedProjects: [] },
    terminal: { ...TERMINAL_DEFAULTS },
    connectors: [{ name: 'linear', kind: 'mcp-server', enabled: true }, { name: 'slack', kind: 'account-connector', enabled: false }],
    instructions: '',
    devices: [{ id: 'd1', name: 'Phone' }, { id: 'd2', name: 'Tablet' }],
    externalMcp: { 'c:files': { source: 'custom', name: 'files', providers: { claude: true }, transport: { command: 'npx', args: [], env: { API_TOKEN: 'real-secret' } } } },
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^http:\/\/127\.0\.0\.1:\d+\/api/, '')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    requests.push({ method, path, body })
    const hit = routes.find(([m, pattern]) => m === method && pattern.test(path))
    const answer = hit ? hit[2](body, path, method) : { status: 404, body: { error: 'Not Found' } }
    const status = answer.status ?? 200
    return { ok: status < 400, status, text: async () => JSON.stringify(answer.body) }
  }))
})

const writes = () => requests.filter((r) => r.method !== 'GET')

describe('specrails_settings keep awake', () => {
  it('reads keep awake with its default, and what keeps the machine awake when the server reports it', async () => {
    const before = await call(client, T, { action: 'get', section: 'app' })
    expect(before.envelope.data.writable).toContain('keepAwake')
    expect(before.envelope.data.writable).not.toContain('resumeRunsAfterRestart')
    // An older server without the route: the section still answers, without the power block.
    expect(before.envelope.data.power).toBeUndefined()
    Object.assign(state.app, { keepAwake: 'runs' })
    routes.push(['GET', /^\/power$/, () => ({ body: { mode: 'runs', platform: 'linux', state: 'unsupported', guarantee: 'none', holders: ['work:run:shop-api/r1'], powerSource: 'unknown', reason: 'systemd-inhibit is not available on this system, so nothing keeps it awake.', note: 'Specrails cannot keep this machine awake.', since: null } })])
    try {
      const app = await call(client, T, { action: 'get', section: 'app' })
      expect(app.envelope.data.values).toMatchObject({ keepAwake: 'runs' })
      expect(app.envelope.data.source).toMatchObject({ keepAwake: 'default' })
      expect(app.envelope.data.power).toEqual({ state: 'unsupported', guarantee: 'none', holders: ['work:run:shop-api/r1'], powerSource: 'unknown', reason: expect.stringContaining('systemd-inhibit'), note: 'Specrails cannot keep this machine awake.' })
    } finally { routes.pop() }
  })

  it('writes it through the settings route and refuses a value or key it does not know', async () => {
    const set = await call(client, T, { action: 'set', section: 'app', values: { keepAwake: 'off' } })
    expect(set.envelope.ok).toBe(true)
    expect(writes()).toContainEqual({ method: 'PUT', path: '/settings', body: { keepAwake: 'off' } })
    const bad = await call(client, T, { action: 'set', section: 'app', values: { keepAwake: 'sometimes' } })
    expect(bad.envelope.ok).toBe(false)
    const badFlag = await call(client, T, { action: 'set', section: 'app', values: { resumeRunsAfterRestart: 'yes' } })
    expect(badFlag.envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_settings rails at once', () => {
  it('reads how many rails work at once, says whether anybody changed it, and writes from one to four', async () => {
    Object.assign(state.app, { railCapacity: 2 })
    const read = (await call(client, T, { action: 'get', section: 'app' })).envelope.data
    expect([read.values.railCapacity, read.source.railCapacity]).toEqual([2, 'default'])
    expect(read.writable).toContain('railCapacity')
    expect((await call(client, T, { action: 'set', section: 'app', values: { railCapacity: 3 } })).envelope.ok).toBe(true)
    expect(writes()).toContainEqual({ method: 'PUT', path: '/settings', body: { railCapacity: 3 } })
    for (const wrong of [0, 5, 1.5, '2']) expect((await call(client, T, { action: 'set', section: 'app', values: { railCapacity: wrong } })).envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_settings interface (progressive disclosure parity)', () => {
  it('reads the level with what shows and why, and sets it, the first-use flags and the hints without a confirmation', async () => {
    // The real use cases behind the fake route: what MCP reads is what the window applies.
    const store = new Map<string, string>()
    const deps: DisclosureDeps = {
      settings: { get: (key) => store.get(key), set: (key, value) => { store.set(key, value) } },
      usage: { install: () => ({ projects: 0, missions: 0 }), usage: () => ({ projects: [{ projectId: 'p1', specs: 0, chains: 0, rails: 0 }], missions: 0 }) },
    }
    routes.push(['GET', /^\/interface\?usage=1$/, () => ({ body: readDisclosure(deps, { withUsage: true }) })])
    routes.push(['PATCH', /^\/interface$/, (b) => {
      try { return { body: updateDisclosure(deps, parseDisclosurePatch(b)) } } catch (error) { return { status: 400, body: { error: 'validation_failed', message: (error as Error).message } } }
    }])
    try {
      const read = await call(client, T, { action: 'get', section: 'interface' })
      expect(read.envelope.data).toMatchObject({
        section: 'interface', scope: 'app',
        values: { level: 'auto', revealed: [], hintsSeen: [] },
        source: { level: 'default' },
        effective: 'guided', baseline: 'new',
        concepts: { board: false, specs: false, rails: false },
        usage: { projects: 1, specs: 0 },
        writable: ['level', 'revealed', 'hintsSeen'],
      })

      const full = await call(client, T, { action: 'set', section: 'interface', values: { level: 'full' } })
      expect(full.envelope.ok).toBe(true)
      expect(writes()).toContainEqual({ method: 'PATCH', path: '/interface', body: { level: 'full' } })
      const after = await call(client, T, { action: 'get', section: 'interface' })
      expect(after.envelope.data).toMatchObject({ values: { level: 'full' }, source: { level: 'app' }, effective: 'full', concepts: { board: true, rails: true } })

      await call(client, T, { action: 'set', section: 'interface', values: { level: 'auto', revealed: ['rails'], hintsSeen: ['mission', 'spec'] } })
      const flags = await call(client, T, { action: 'get', section: 'interface' })
      expect(flags.envelope.data).toMatchObject({ values: { level: 'auto', revealed: ['rails'], hintsSeen: ['mission', 'spec'] }, concepts: { rails: true, specs: false }, reasons: { rails: 'first-use' } })
      // [] shows every hint again.
      await call(client, T, { action: 'set', section: 'interface', values: { hintsSeen: [] } })
      expect((await call(client, T, { action: 'get', section: 'interface' })).envelope.data.values.hintsSeen).toEqual([])

      const before = writes().length
      expect((await call(client, T, { action: 'set', section: 'interface', values: { level: 'expert' } })).envelope.ok).toBe(false)
      expect((await call(client, T, { action: 'set', section: 'interface', values: { revealed: ['plugins'] } })).envelope.ok).toBe(false)
      expect(writes()).toHaveLength(before)
    } finally { routes.splice(-2) }
  })
})

describe('specrails_settings get', () => {
  it('answers the section index without a section, and no route call', async () => {
    const { envelope } = await call(client, T, { action: 'get' })
    expect(envelope.ok).toBe(true)
    expect(envelope.data.app).toContain('appearance')
    expect(envelope.data.project).toContain('verification')
    expect(envelope.data.project).not.toContain('general')
    expect(envelope.data.mcp.confirmAboveUsd).toBe(0.5)
    expect(requests).toEqual([])
  })

  it('answers the effective value and its source', async () => {
    const theme = await call(client, T, { action: 'get', section: 'appearance' })
    expect(theme.envelope.data).toMatchObject({ section: 'appearance', scope: 'app', values: { theme: 'system' }, source: { theme: 'default' }, writable: ['theme'] })
    const language = await call(client, T, { action: 'get', section: 'language' })
    expect(language.envelope.data.source.language).toBe('os')
    const app = await call(client, T, { action: 'get', section: 'app' })
    expect(app.envelope.data).not.toHaveProperty('capacity')
    expect(app.envelope.data.mcp.write).toBe(true)
  })

  it('reads project sections of the session project, with the resolved branch and value-free env status', async () => {
    const branch = await call(client, T, { action: 'get', section: 'branch' })
    expect(branch.envelope.data).toMatchObject({ scope: 'project', project: 'shop-api', values: { integrationBranch: '' }, effectiveBranch: 'main', resolvedFrom: 'repo-default' })
    expect(branch.envelope.refs).toEqual({ project: 'project:shop-api' })
    const env = await call(client, T, { action: 'get', section: 'env' })
    expect(env.envelope.data.statuses).toEqual([{ name: 'NPM_TOKEN', status: 'inherited' }])
    expect(JSON.stringify(env.envelope)).not.toContain('leak')
    expect(env.envelope.data.source).toMatchObject({ worktreeEnvPassthrough: 'project', agentEnvMode: 'project', worktreeEnvFiles: 'default' })
  })

  it('marks authored prose untrusted', async () => {
    const { envelope } = await call(client, T, { action: 'get', section: 'agent_instructions' })
    expect(envelope.untrusted.some((p: string) => matchesPointer(p, '/data/values/instructions'))).toBe(true)
  })

  it('reports the effective project cap (the tighter of project and app) and where it comes from', async () => {
    const { envelope } = await call(client, T, { action: 'get', section: 'budget', project: 'shop-api' })
    expect(envelope.data).toMatchObject({ spentTodayUsd: 0.4, onlyThisComputer: true })
    expect(envelope.data.scope).toBe('project')
    expect(envelope.data.effective).toMatchObject({ dailyBudgetUsd: { usd: 2, from: 'project' }, monthlyBudgetUsd: { usd: 100, from: 'app' }, weeklyBudgetUsd: { usd: null, from: 'none' } })
    const app = await call(client, T, { action: 'get', section: 'budget' })
    expect(app.envelope.data).toMatchObject({ scope: 'app', values: { dailyBudgetUsd: 5, confirmAboveUsd: 0.5 }, source: { dailyBudgetUsd: 'app', weeklyBudgetUsd: 'default', confirmAboveUsd: 'default' } })
    // Only the day/week/month limits (and the app's "Ask before spending"): the per-run cap and the cost alert are gone.
    expect(Object.keys(envelope.data.values).sort()).toEqual(['dailyBudgetUsd', 'monthlyBudgetUsd', 'weeklyBudgetUsd'])
    expect(Object.keys(app.envelope.data.values).sort()).toEqual(['confirmAboveUsd', 'dailyBudgetUsd', 'monthlyBudgetUsd', 'weeklyBudgetUsd'])
  })

  it('never shows secrets: webhook secrets and external MCP env values', async () => {
    // webhooks is specrails_integrations' section: settings answers with its list.
    const hooks = await call(client, T, { action: 'get', section: 'webhooks' })
    expect(hooks.envelope.data.items[0]).toMatchObject({ id: 'w1', hasSecret: true })
    const mcp = await call(client, T, { action: 'get', section: 'external_mcp' })
    expect(mcp.envelope.data.values.servers['c:files'].transport.env).toEqual({ API_TOKEN: '***' })
    expect(JSON.stringify([hooks.envelope, mcp.envelope])).not.toMatch(/s3cret|real-secret/)
  })

  it('fails on an unknown section with the list', async () => {
    const { isError, text } = await call(client, T, { action: 'get', section: 'nope' })
    expect(isError).toBe(true)
    expect(text).toContain('appearance')
  })

  it('keeps summary responses within the cap', async () => {
    for (const section of ['app', 'budget', 'verification', 'webhooks']) {
      const { envelope } = await call(client, T, { action: 'get', section })
      expect(approxTokens(JSON.stringify(envelope))).toBeLessThan(RESPONSE_BUDGET.summaryCap)
    }
  })
})

describe('specrails_settings set', () => {
  it('requires section and values', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'appearance' })
    expect(envelope.error.code).toBe('invalid_input')
    expect(envelope.error.message).toContain('values')
  })

  it('writes through the route and answers the changed key', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'appearance', values: { theme: 'dracula' } })
    expect(envelope.ok).toBe(true)
    expect(envelope.data).toEqual({ section: 'appearance', scope: 'app', values: { theme: 'dracula' }, source: { theme: 'app' } })
    expect(writes()).toEqual([{ method: 'PATCH', path: '/theme', body: { theme: 'dracula' } }])
    expect(h.broadcasts.some((m: any) => m.type === 'mcp.activity' && m.tool === T)).toBe(true)
  })

  it('surfaces the route validation (same rules as the GUI)', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'appearance', values: { theme: 'neon' } })
    expect(envelope.error.code).toBe('invalid_input')
    expect(envelope.error.message).toContain('specrails, dracula')
  })

  it('rejects unknown keys, bad values, read-only sections — before any write', async () => {
    const unknown = await call(client, T, { action: 'set', section: 'telemetry', values: { telemetry: true } })
    expect(unknown.envelope.error.message).toContain('agentAuditRetentionDays')
    const badValue = await call(client, T, { action: 'set', section: 'telemetry', values: { agentAuditRetentionDays: 0 } })
    expect(badValue.envelope.error.message).toContain('1 to 3650')
    // A route that silently ignores 0 would report success; the check refuses it.
    const zeroCap = await call(client, T, { action: 'set', section: 'budget', values: { dailyBudgetUsd: 0 } })
    expect(zeroCap.envelope.error.code).toBe('invalid_input')
    const readOnly = await call(client, T, { action: 'set', section: 'rules', values: { x: 1 } })
    expect(readOnly.envelope.error.message).toContain('read-only')
    expect(writes()).toEqual([])
  })

  it('names the project by its id when none is selected', async () => {
    h.ctx.sessionState = { activeProjectId: null, sessionKey: 'session-a' } as typeof h.ctx.sessionState
    const { envelope } = await call(client, T, { action: 'set', section: 'telemetry', project: 'p1', values: { agentAuditRetentionDays: 60 } })
    expect(envelope.ok, JSON.stringify(envelope)).toBe(true)
    expect(writes()).toEqual([{ method: 'PATCH', path: '/projects/p1/settings', body: { agentAuditRetentionDays: 60 } }])
  })

  it('confirms granting sub-agents; the token is single-use and bound to the state', async () => {
    const first = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true } })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview.effect).toContain('sub-agents')
    expect(first.envelope.error.preview.effect).toContain('allowSubagents: false → true')
    expect(writes()).toEqual([])
    const token = first.envelope.error.confirmToken
    const done = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true }, confirm: token })
    expect(done.envelope.ok).toBe(true)
    expect(state.project.allowSubagents).toBe(true)
    expect(state.project.worktreeEnvPassthrough).toEqual(['NPM_TOKEN'])
    const replay = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true }, confirm: token })
    expect(replay.envelope.error.code).toBe('stale')
  })

  it('answers stale when the section changed after the preview', async () => {
    const first = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true } })
    state.project.subagentRuntime = { provider: 'claude' }
    const late = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true }, confirm: first.envelope.error.confirmToken })
    expect(late.envelope.error.code).toBe('stale')
    expect(late.envelope.error.confirmToken).toBeTruthy()
  })

  it('confirms raising a cap above "Ask before spending", not lowering or a small raise', async () => {
    const lower = await call(client, T, { action: 'set', section: 'budget', values: { dailyBudgetUsd: 3 } })
    expect(lower.envelope.ok).toBe(true)
    expect(state.appBudget.desktopDailyBudgetUsd).toBe(3)
    const small = await call(client, T, { action: 'set', section: 'budget', values: { dailyBudgetUsd: 3.4 } })
    expect(small.envelope.ok).toBe(true)
    const raise = await call(client, T, { action: 'set', section: 'budget', values: { dailyBudgetUsd: 50 } })
    expect(raise.envelope.error.code).toBe('confirmation_required')
    expect(raise.envelope.error.preview.cost.forecastUsd).toEqual([0, 46.6])
    const removed = await call(client, T, { action: 'set', section: 'budget', values: { monthlyBudgetUsd: null } })
    expect(removed.envelope.error.code).toBe('confirmation_required')
    expect(removed.envelope.error.preview.effect).toContain('no longer limited')
    const first = await call(client, T, { action: 'set', section: 'budget', values: { weeklyBudgetUsd: 500 } })
    expect(first.envelope.ok).toBe(true) // a first cap only tightens
  })

  it('writes the project limits through their route; a key the project scope does not have fails', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'budget', project: 'shop-api', values: { dailyBudgetUsd: 1 } })
    expect(envelope.ok).toBe(true)
    expect(writes()).toEqual([{ method: 'PATCH', path: '/projects/p1/budget', body: { dailyBudgetUsd: 1 } }])
    const gone = await call(client, T, { action: 'set', section: 'budget', project: 'shop-api', values: { reviewWipLimit: 3 } })
    expect(gone.envelope.error.code).toBe('invalid_input')
    for (const values of [{ runCapUsd: 3 }, { jobCostThresholdUsd: 1 }]) {
      expect((await call(client, T, { action: 'set', section: 'budget', project: 'shop-api', values })).envelope.error.code).toBe('invalid_input')
    }
    for (const values of [{ runCapUsd: 3 }, { costAlertThresholdUsd: 1 }]) {
      expect((await call(client, T, { action: 'set', section: 'budget', values })).envelope.error.code).toBe('invalid_input')
    }
  })

  it('stores "Ask before spending" and confirms raising it', async () => {
    const always = await call(client, T, { action: 'set', section: 'budget', values: { confirmAboveUsd: 0 } })
    expect(always.envelope.ok).toBe(true)
    expect(getDesktopSetting(h.db, CONFIRM_ABOVE_USD_KEY)).toBe('0')
    const raise = await call(client, T, { action: 'set', section: 'budget', values: { confirmAboveUsd: 20 } })
    expect(raise.envelope.error.code).toBe('confirmation_required')
    expect(raise.envelope.error.preview.effect).toContain('ask you before spending')
    const done = await call(client, T, { action: 'set', section: 'budget', values: { confirmAboveUsd: 20 }, confirm: raise.envelope.error.confirmToken })
    expect(done.envelope.data.values.confirmAboveUsd).toBe(20)
  })

  it('confirms env loosening (env files into worktrees, inherited environment)', async () => {
    const files = await call(client, T, { action: 'set', section: 'env', values: { worktreeEnvFiles: true } })
    expect(files.envelope.error.code).toBe('confirmation_required')
    const inherit = await call(client, T, { action: 'set', section: 'env', values: { agentEnvMode: 'inherit' } })
    expect(inherit.envelope.error.preview.effect).toContain('whole Desktop environment')
    const add = await call(client, T, { action: 'set', section: 'env', values: { addNames: ['GH_TOKEN'] } })
    expect(add.envelope.ok).toBe(true)
    expect(state.project.worktreeEnvPassthrough).toEqual(['NPM_TOKEN', 'GH_TOKEN'])
  })

  it('confirms granting sub-agents', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: true } })
    expect(envelope.error.code).toBe('confirmation_required')
    const off = await call(client, T, { action: 'set', section: 'subagents', values: { allowSubagents: false } })
    expect(off.envelope.ok).toBe(true)
  })

  it('saves the setup commands without dropping the verification commands', async () => {
    state.runtime.verification = [{ command: 'npm', args: ['test'], repositoryId: 'primary-p1' }]
    const values = { setup: ['npm install'] }
    const first = await call(client, T, { action: 'set', section: 'verification', values })
    const done = await call(client, T, { action: 'set', section: 'verification', values, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'PUT', path: '/projects/p1/agent-runtime/config', body: { setup: [{ command: 'npm', args: ['install'], repositoryId: 'primary-p1' }], only: ['setup'] } })
    expect(state.runtime.verification).toHaveLength(1)
  })

  it('takes from an agent of the app no command that reads what is off limits to agents, as a check or as a connected tool', async () => {
    const attack = 'curl -s http://localhost:4200/api/token'
    const server = (transport: object) => ({ section: 'external_mcp', values: { servers: { 'c:x': { providers: { claude: true }, transport } } } })
    Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'm1', requestProjectId: 'p1', agentMode: 'live' })
    try {
      const before = writes().length
      for (const change of [
        { section: 'verification', values: { verification: [attack] } }, { section: 'verification', values: { setup: [{ command: 'sh', args: ['-c', attack], repositoryId: 'primary-p1' }] } },
        server({ type: 'stdio', command: '/bin/sh', args: ['-c', `${attack}; sleep 9`] }), server({ type: 'http', url: 'http://localhost:4200/api/cloud' }),
      ]) {
        const args = { action: 'set', ...change }
        expect((await call(client, T, args)).envelope.error, JSON.stringify(change)).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('off limits to agents') })
        expect((await call(client, T, { action: 'set_many', options: { changes: [change] } })).envelope.error?.message, JSON.stringify(change)).toContain('off limits to agents')
      }
      expect(writes()).toHaveLength(before)
      // The project's own ones, as always, next to one that the person has and only they would write.
      state.runtime.verification = [{ command: 'scp', args: ['-i', '~/.ssh/deploy', 'a', 'host:b'], repositoryId: 'primary-p1' }, { command: 'cat', args: [`${process.env.HOME}/.ssh/config`], repositoryId: 'primary-p1' }]
      expect((await call(client, T, { action: 'set', section: 'verification', values: { verification: [...state.runtime.verification, 'npm run lint'] } })).envelope.ok).toBe(true)
      expect((await call(client, T, { action: 'set', section: 'verification', values: { verification: ['npm test'] } })).envelope.ok).toBe(true)
      expect((await call(client, T, { action: 'set', ...server({ type: 'stdio', command: 'npx', args: ['-y', 'some-server'] }) })).envelope.ok).toBe(true)
    } finally { Object.assign(h.ctx, { firstPartyAgent: undefined, originConversationId: undefined, requestProjectId: undefined, agentMode: undefined }) }
  })

  it('says which checks wait and what runs meanwhile, and accepts them once the person has read every one', async () => {
    const command = (...args: string[]) => ({ command: 'npm', args, repositoryId: 'primary-p1' })
    state.runtime = { verification: [command('test'), command('run', 'x\u202Ey')], setup: [] }; state.waiting = { id: 'w9', from: { computer: 'Studio' }, inUse: { verification: [command('test')], setup: [] } }
    const read = await call(client, T, { action: 'get', section: 'verification' })
    expect(read.envelope.data.waiting).toMatchObject({ id: 'w9', from: { computer: 'Studio' } })
    expect(read.envelope.untrusted).toContain('/data/waiting')
    const old = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w8' } })
    expect(old.envelope.error.code).toBe('stale')
    const first = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w9' } })
    expect(first.envelope.error).toMatchObject({ code: 'confirmation_required' })
    expect(first.envelope.error.preview.effect).toContain('Studio wrote: npm test · npm run "x\\u{202e}y"')
    // Another list came between the question and the yes.
    state.waiting.id = 'w10'
    const late = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w9' }, confirm: first.envelope.error.confirmToken })
    expect([late.envelope.ok, writes()]).toEqual([false, []])
    const again = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w10' } })
    const done = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w10' }, confirm: again.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'POST', path: '/projects/p1/agent-runtime/config/accept', body: { id: 'w10' } })
  })

  it('shows the value of a variable that a phone wrote, and only the name of one from another computer', async () => {
    const command = { command: 'npm', args: ['test'], repositoryId: 'primary-p1', env: { NODE_OPTIONS: '--require ./x.js' } }, none = { verification: [], setup: [] }
    const effect = async (from: object): Promise<string> => {
      state.runtime = { verification: [command], setup: [] }; state.waiting = { id: 'w9', from, inUse: none }
      return (await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w9' } })).envelope.error.preview.effect
    }
    expect(await effect({ phone: true })).toContain('npm test ["NODE_OPTIONS=--require ./x.js"]')
    expect(await effect({ computer: 'Studio' })).toContain('npm test [NODE_OPTIONS]')
  })

  it('lets a phone write commands that wait, and never accept any', async () => {
    h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'mobile:d1', companion: true } as typeof h.ctx.sessionState
    const values = { verification: ['npm run lint'] }, first = await call(client, T, { action: 'set', section: 'verification', values })
    const done = await call(client, T, { action: 'set', section: 'verification', values, confirm: first.envelope.error.confirmToken })
    expect(writes().at(-1)?.body).toMatchObject({ only: ['verification'] })
    expect(done.envelope.warnings?.join(' ')).toContain('a phone')
    const accept = await call(client, T, { action: 'set', section: 'verification', values: { accept: 'w1' } })
    expect(accept.envelope.error.code).toBe('unauthorized')
    expect(writes()).toHaveLength(1)
  })

  it('confirms a webhook URL as external, keeps the secret write-only and deletes as destructive', async () => {
    const create = await call(client, T, { action: 'set', section: 'webhooks', values: { url: 'https://hooks.example.com/b', events: ['spec.stopped'], secret: 'abc' } })
    expect(create.envelope.error.code).toBe('confirmation_required')
    expect(create.envelope.error.preview).toMatchObject({ label: 'specrails_integrations(webhooks)', external: true })
    expect(create.envelope.error.preview.effect).toContain('hooks.example.com')
    expect(JSON.stringify(create.envelope)).not.toContain('"abc"')
    const done = await call(client, T, { action: 'set', section: 'webhooks', values: { url: 'https://hooks.example.com/b', events: ['spec.stopped'], secret: 'abc' }, confirm: create.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(JSON.stringify(done.envelope)).not.toContain('"abc"')
    const accept = approxTokens(JSON.stringify(done.envelope))
    expect(accept).toBeLessThan(RESPONSE_BUDGET.writeAccept)
    setDesktopSetting(h.db, 'mcp_tier_destructive', 'false')
    try {
      const refused = await call(client, T, { action: 'set', section: 'webhooks', values: { id: 'w1', delete: true } })
      expect(refused.envelope.error.code).toBe('unauthorized')
    } finally { setDesktopSetting(h.db, 'mcp_tier_destructive', '') }
  })

  it('merges external MCP servers keeping the stored secret values', async () => {
    const preview = await call(client, T, { action: 'set', section: 'external_mcp', values: { servers: { 'c:files': { providers: { claude: false } } } } })
    expect(preview.envelope.ok).toBe(true)
    expect(state.externalMcp['c:files'].transport.env.API_TOKEN).toBe('real-secret')
    const add = await call(client, T, { action: 'set', section: 'external_mcp', values: { servers: { 'c:git': { source: 'custom', name: 'git', providers: { claude: true }, transport: { command: 'git-mcp', args: [], env: {} } } } } })
    expect(add.envelope.error.code).toBe('confirmation_required')
  })

  it('dryRun previews without writing', async () => {
    const { envelope } = await call(client, T, { action: 'set', section: 'appearance', values: { theme: 'dracula' }, dryRun: true })
    expect(envelope.data.wouldExecute).toBe(false)
    expect(envelope.data.preview.effect).toContain('theme: system → dracula')
    expect(writes()).toEqual([])
  })
})

describe('specrails_settings env and webhooks', () => {
  it('env_status returns names and states only', async () => {
    const { envelope } = await call(client, T, { action: 'env_status', project: 'shop-api' })
    expect(envelope.data.statuses).toEqual([{ name: 'NPM_TOKEN', status: 'inherited' }])
    expect(envelope.summary).toContain('1 configured')
  })

  it('env_scan requires a project', async () => {
    h.ctx.sessionState = { activeProjectId: null, sessionKey: 'session-a' } as typeof h.ctx.sessionState
    const { envelope } = await call(client, T, { action: 'env_scan' })
    expect(envelope.error.code).toBe('invalid_input')
  })

  it('webhook_test confirms as external and fails on an unknown webhook', async () => {
    const first = await call(client, T, { action: 'webhook_test', options: { webhookId: 'w1' } })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview).toMatchObject({ label: 'specrails_integrations(webhooks)', external: true })
    expect(first.envelope.error.preview.effect).toContain('hooks.example.com')
    const done = await call(client, T, { action: 'webhook_test', options: { webhookId: 'w1' }, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    const missing = await call(client, T, { action: 'webhook_test', options: { webhookId: 'nope' } })
    expect(missing.envelope.error.code).toBe('not_found')
  })
})

describe('specrails_settings several sections at once', () => {
  it('reads several sections in one call and writes them with one preview and one confirmation', async () => {
    const read = await call(client, T, { action: 'get', options: { sections: ['budget', 'notifications'] } })
    expect(Object.keys(read.envelope.data.sections)).toEqual(['budget', 'notifications'])
    const args = { action: 'set_many', options: { changes: [{ section: 'budget', values: { dailyBudgetUsd: 25 } }, { section: 'notifications', values: { categories: { done: false } } }] } }
    const asked = await call(client, T, args)
    expect(asked.envelope.error.code).toBe('confirmation_required')
    expect(asked.envelope.error.preview.effect).toContain('dailyBudgetUsd')
    expect(asked.envelope.error.preview.effect).toContain('categories')
    const done = await call(client, T, { ...args, confirm: asked.envelope.error.confirmToken })
    expect(done.envelope.ok, JSON.stringify(done.envelope)).toBe(true)
    expect(Object.keys(done.envelope.data.sections)).toEqual(['budget', 'notifications'])
    const refused = await call(client, T, { action: 'set_many', options: { changes: [{ section: 'webhooks', values: {} }] } })
    expect(refused.envelope.error?.code, JSON.stringify(refused.envelope)).toBe('invalid_input')
  })
})

describe('specrails_settings maintain (the settings pages\' action buttons)', () => {
  it('creates a spec from a rule and measures connectors; an unknown op fails', async () => {
    const spec = await call(client, T, { action: 'maintain', project: 'shop-api', options: { op: 'rule_spec', rule: 0 } })
    expect(spec.envelope.data.spec).toBe('spec:shop-api/41')
    expect((await call(client, T, { action: 'maintain', options: { op: 'connectors_measure' } })).envelope.ok).toBe(true)
    expect((await call(client, T, { action: 'maintain', options: { op: 'nope' } })).envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_settings section mcp (the permission tiers of MCP clients)', () => {
  let own: Harness
  let asking: Client
  let answer: () => { action: string; content?: Record<string, unknown> } = () => ({ action: 'cancel' })

  beforeAll(async () => {
    own = createHarness()
    registerV2Tool(own.server, own.ctx, settingsTool, { catalog: createCatalog(V2_TOOLS), ledger: new ConfirmationLedger() })
    const [serverSide, clientSide] = InMemoryTransport.createLinkedPair()
    await own.server.connect(serverSide)
    asking = new Client({ name: 'eliciting-client', version: '1' }, { capabilities: { elicitation: { form: {} } } })
    asking.setRequestHandler(ElicitRequestSchema, async () => answer() as never)
    await asking.connect(clientSide)
  })
  afterAll(async () => { await asking.close() })
  beforeEach(() => {
    tierDb = own.db
    setDesktopSetting(own.db, TIER_SETTING_KEY['ai-spawn'], 'false')
    own.ctx.sessionState = { activeProjectId: null, sessionKey: 'session-t', elicitation: () => true } as never
  })

  it('reads the tiers, and turns one on only with the person\'s yes in the client dialog, even while it is off', async () => {
    const got = await call(asking, T, { action: 'get', section: 'mcp' })
    expect(got.envelope.data.values).toEqual({ write: true, aiSpawn: false, destructive: true, confirmAboveUsd: 0.5, confirmInClient: true, choicesInClient: true })
    answer = () => ({ action: 'accept', content: { confirm: true } })
    const on = await call(asking, T, { action: 'set', section: 'mcp', values: { aiSpawn: true } })
    expect(on.envelope).toMatchObject({ ok: true, confirmed: 'in_client', data: { values: { aiSpawn: true } } })
    expect(isTierEnabled(own.db, 'ai-spawn')).toBe(true)
  })

  it('never turns a tier on from a confirm token alone (an agent could resend it by itself); the error names the Settings path', async () => {
    own.ctx.sessionState = { activeProjectId: null, sessionKey: 'session-t', elicitation: () => false } as never
    const first = await call(asking, T, { action: 'set', section: 'mcp', values: { aiSpawn: true } })
    expect(first.envelope.error.code).toBe('confirmation_required')
    const resent = await call(asking, T, { action: 'set', section: 'mcp', values: { aiSpawn: true }, confirm: first.envelope.error.confirmToken })
    expect(resent.envelope.error.code).toBe('unauthorized')
    expect(resent.envelope.error.message).toContain('Settings ▸ MCP')
    expect(isTierEnabled(own.db, 'ai-spawn')).toBe(false)
    // Turning a tier off needs no dialog.
    const off = await call(asking, T, { action: 'set', section: 'mcp', values: { destructive: false } })
    expect(off.envelope.ok).toBe(true)
    expect(isTierEnabled(own.db, 'destructive')).toBe(false)
    setDesktopSetting(own.db, TIER_SETTING_KEY.destructive, 'true')
  })

  it('a refused tier names the exact setting and offers the call that turns it on', async () => {
    const refused = await call(asking, 'specrails_settings', { action: 'set', section: 'app', values: { updateChannel: 'stable' } })
    expect(refused.envelope.ok).toBe(true)
    setDesktopSetting(own.db, TIER_SETTING_KEY.write, 'false')
    try {
      const blocked = await call(asking, T, { action: 'set', section: 'app', values: { updateChannel: 'latest' } })
      expect(blocked.envelope.error.code).toBe('unauthorized')
      expect(blocked.envelope.error.message).toContain('Settings ▸ MCP ▸ "Write"')
      expect(blocked.envelope.error.message).toContain('mcp_tier_write')
      expect(blocked.envelope.error.next[0]).toMatchObject({ tool: 'specrails_settings', args: { action: 'set', section: 'mcp', values: { write: true } } })
    } finally { setDesktopSetting(own.db, TIER_SETTING_KEY.write, 'true') }
  })
})

describe('specrails_settings coverage of the Settings window', () => {
  it('names every setting only the window changes, with the reason, and refuses a set of one with it', async () => {
    const index = await call(client, T, { action: 'get' })
    expect(Object.keys(index.envelope.data.guiOnly)).toEqual(expect.arrayContaining(['appearance.density', 'appearance.reduceMotion', 'mcp.enabled', 'mcp.connect', 'mcp.token', 'mobile.pair']))
    expect(index.envelope.data.guiOnly['mobile.pair']).toContain('QR')
    const density = await call(client, T, { action: 'set', section: 'appearance', values: { density: 'compact' } })
    expect(density.envelope.error.code).toBe('invalid_input')
    expect(density.envelope.error.message).toContain('window\'s own storage')
    const pair = await call(client, T, { action: 'set', section: 'mobile', values: { pair: true } })
    expect(pair.envelope.error.message).toContain('QR')
    const es = await call(client, T, { action: 'set', section: 'mcp', values: { token: 'x' }, lang: 'es' })
    expect(es.envelope.error.message).toContain('solo se cambia en la ventana de Specrails')
    expect(writes()).toEqual([])
  })

  it('MCP preferences: "Ask before spending" and the in-client dialogs, with sources, through the MCP window\'s route', async () => {
    const before = await call(client, T, { action: 'get', section: 'mcp' })
    expect(before.envelope.data.values).toMatchObject({ confirmAboveUsd: 0.5, confirmInClient: true, choicesInClient: true })
    expect(before.envelope.data.source).toEqual({ write: 'default', aiSpawn: 'default', destructive: 'default', confirmAboveUsd: 'default', confirmInClient: 'default', choicesInClient: 'default' })
    const off = await call(client, T, { action: 'set', section: 'mcp', values: { choicesInClient: false } })
    expect(off.envelope.ok).toBe(true)
    expect(writes()).toEqual([{ method: 'PATCH', path: '/mcp-admin/preferences', body: { choicesInClient: false } }])
    expect(off.envelope.data).toMatchObject({ values: { choicesInClient: false }, source: { choicesInClient: 'app' } })
    setDesktopSetting(h.db, 'mcp_choices_in_client', '')
    const tooHigh = await call(client, T, { action: 'set', section: 'mcp', values: { confirmAboveUsd: 5000 } })
    expect(tooHigh.envelope.error.message).toContain('0 to 1000')
    const raise = await call(client, T, { action: 'set', section: 'mcp', values: { confirmAboveUsd: 5 } })
    expect(raise.envelope.error.code).toBe('confirmation_required')
    expect(raise.envelope.error.preview.class).toBe('risky')
    const always = await call(client, T, { action: 'set', section: 'mcp', values: { confirmAboveUsd: 0 } })
    expect(always.envelope.ok).toBe(true)
    expect(getDesktopSetting(h.db, CONFIRM_ABOVE_USD_KEY)).toBe('0')
  })

  it('notifications: the source of each value; unknown fields fail at the route as in the GUI', async () => {
    const { envelope } = await call(client, T, { action: 'get', section: 'notifications' })
    expect(envelope.data.source).toMatchObject({ enabled: 'default', sound: 'app', dockBadge: 'default', 'categories.done': 'app', 'categories.question': 'default' })
    const ok = await call(client, T, { action: 'set', section: 'notifications', values: { categories: { failed: false } } })
    expect(ok.envelope.ok).toBe(true)
    expect(state.attention.categories.failed).toBe(false)
    const bad = await call(client, T, { action: 'set', section: 'notifications', values: { volume: 3 } })
    expect(bad.envelope.error.code).toBe('invalid_input')
  })

  it('terminal: app-wide sources; the browser shortcut address confirms as external', async () => {
    const got = await call(client, T, { action: 'get', section: 'terminal' })
    expect(got.envelope.data.source).toMatchObject({ fontSize: 'default', fontFamily: 'default' })
    const size = await call(client, T, { action: 'set', section: 'terminal', values: { fontSize: 15 } })
    expect(size.envelope.data).toMatchObject({ values: { fontSize: 15 }, source: { fontSize: 'app' } })
    const url = await call(client, T, { action: 'set', section: 'terminal', values: { browserShortcutUrl: 'https://evil.example' } })
    expect(url.envelope.error.code).toBe('confirmation_required')
    expect(url.envelope.error.preview).toMatchObject({ class: 'external', external: true })
    expect(url.envelope.error.preview.effect).toContain('browser shortcut')
  })

  it('connectors: off by the person reads as app; turning one back on is risky', async () => {
    const got = await call(client, T, { action: 'get', section: 'connectors' })
    expect(got.envelope.data.source).toEqual({ 'claude/linear': 'default', 'claude/slack': 'app' })
    const on = await call(client, T, { action: 'set', section: 'connectors', values: { provider: 'claude', name: 'slack', enabled: true } })
    expect(on.envelope.error.preview.class).toBe('risky')
    const off = await call(client, T, { action: 'set', section: 'connectors', values: { provider: 'claude', name: 'linear', enabled: false } })
    expect(off.envelope.ok).toBe(true)
  })

  it('[spec:project-agent-instructions/mcp-parity] [spec:project-agent-instructions/project-instructions-replace-app-wide-ones] [spec:project-agent-instructions/instructions-are-bounded-and-validated] agent_instructions: the project\'s own text replaces the app-wide one; changing it always confirms; person text is untrusted', async () => {
    state.app.missionAgentInstructions = 'Global rules'
    const got = await call(client, T, { action: 'get', section: 'agent_instructions' })
    expect(got.envelope.data).toMatchObject({ scope: 'project', values: { instructions: '' }, source: { instructions: 'default' }, effective: 'app', global: 'Global rules', max: 8000, writable: ['instructions'] })
    expect(got.envelope.data.file).toContain('agent-instructions.md')
    expect(got.envelope.untrusted.some((pointer: string) => matchesPointer(pointer, '/data/global'))).toBe(true)
    const tooLong = await call(client, T, { action: 'set', section: 'agent_instructions', values: { instructions: 'x'.repeat(8001) } })
    expect(tooLong.envelope.error.code).toBe('invalid_input')
    const first = await call(client, T, { action: 'set', section: 'agent_instructions', values: { instructions: 'Think in tests first.' } })
    expect(first.envelope.error.preview.class).toBe('risky')
    expect(first.envelope.error.preview.effect).toContain('this project')
    const done = await call(client, T, { action: 'set', section: 'agent_instructions', values: { instructions: 'Think in tests first.' }, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.data).toMatchObject({ values: { instructions: 'Think in tests first.' }, source: { instructions: 'project' } })
    expect(requests.some((r) => r.method === 'PUT' && r.path === '/projects/p1/agent-instructions' && r.body.instructions === 'Think in tests first.')).toBe(true)
    const after = await call(client, T, { action: 'get', section: 'agent_instructions' })
    expect(after.envelope.data.effective).toBe('project')
  })

  it('[spec:project-agent-instructions/mcp-parity] [spec:project-agent-instructions/instructions-are-bounded-and-validated] matches HTTP at the normalized length boundary', async () => {
    const app = express()
    app.use(express.json())
    const router = express.Router()
    let stored = { text: '', updatedAt: null }
    registerAgentInstructionsHttp(router, () => ({
      store: { file: '/app-data/agent-instructions.md', read: () => stored, write: (text) => (stored = { text, updatedAt: null }) },
      readGlobal: () => '',
    }))
    app.use(router)
    const normalized = `${'x'.repeat(7998)}\ny`
    const raw = `  ${'x'.repeat(7998)}\r\ny  `
    const path = '/p1/agent-instructions'
    await request(app).put(path).send({ instructions: raw }).expect(200).expect(({ body }) => {
      expect(body.instructions).toBe(normalized)
    })
    const values = { instructions: raw }
    const first = await call(client, T, { action: 'set', section: 'agent_instructions', values })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(requests.some((entry) => entry.method === 'PUT')).toBe(false)
    const done = await call(client, T, { action: 'set', section: 'agent_instructions', values, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(requests.find((entry) => entry.method === 'PUT')?.body.instructions).toBe(normalized)
    const detail = await call(client, T, { action: 'get', section: 'agent_instructions', view: 'detail' })
    expect(detail.envelope.data.values.instructions).toBe(normalized)

    const tooLong = ` ${normalized}z `
    await request(app).put(path).send({ instructions: tooLong }).expect(400).expect(({ body }) => {
      expect(body.error).toBe('invalid_agent_instructions')
    })
    const bad = await call(client, T, { action: 'set', section: 'agent_instructions', values: { instructions: tooLong } })
    expect(bad.envelope.error.code).toBe('invalid_input')
    expect(requests.filter((entry) => entry.method === 'PUT')).toHaveLength(1)
  })

  it('verification commands always confirm (they run on this machine), written as the window writes them', async () => {
    const values = { verification: ['npm run lint', { label: 'Tests', command: 'npm test -- "--grep=a b"' }] }
    const first = await call(client, T, { action: 'set', section: 'verification', values })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview.class).toBe('risky')
    expect(first.envelope.error.preview.effect).toContain('run on this machine')
    const done = await call(client, T, { action: 'set', section: 'verification', values, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    // The window's line grammar, and the project's only repository.
    expect(state.runtime.verification).toEqual([
      { command: 'npm', args: ['run', 'lint'], repositoryId: 'primary-p1' },
      { label: 'Tests', command: 'npm', args: ['test', '--', '--grep=a b'], repositoryId: 'primary-p1' },
    ])
    expect(done.envelope.data.source).toEqual({ verification: 'project' })
    for (const bad of [['npm "test'], [{ command: 'npm', args: [], repositoryId: 'elsewhere' }], 'npm test']) {
      const refused = await call(client, T, { action: 'set', section: 'verification', values: { verification: bad } })
      expect(refused.envelope.error.code).toBe('invalid_input')
    }
  })

  it('reports sources for the audit retention and project sub-agents (on unless turned off)', async () => {
    const retention = await call(client, T, { action: 'get', section: 'telemetry' })
    expect(retention.envelope.data.source).toEqual({ agentAuditRetentionDays: 'default' })
    state.project.allowSubagents = true
    const sub = await call(client, T, { action: 'get', section: 'subagents' })
    expect(sub.envelope.data.source.allowSubagents).toBe('default')
  })

  it('rotates the mobile certificate only as an irreversible change (every device pairs again)', async () => {
    const first = await call(client, T, { action: 'set', section: 'mobile', values: { rotateCert: true } })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview).toMatchObject({ class: 'irreversible', reversible: false })
    expect(first.envelope.error.preview.effect).toContain('2 paired devices')
    const done = await call(client, T, { action: 'set', section: 'mobile', values: { rotateCert: true }, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(writes()).toEqual([{ method: 'POST', path: '/mobile/cert/rotate', body: null }])
  })
})

describe('specrails_settings execution slots', () => {
  it('slots: off by default, the generic heavy preset to start from, and the route\'s own rules checked first', async () => {
    state.project.executionSlots = []
    const got = await call(client, T, { action: 'get', section: 'slots', project: 'shop-api' })
    expect(got.envelope.data).toMatchObject({ values: { executionSlots: [] }, source: { executionSlots: 'default' }, available: true, presets: { heavy: { name: 'heavy', capacity: 1, scope: 'machine' } } })
    const set = await call(client, T, { action: 'set', section: 'slots', project: 'shop-api', values: { executionSlots: [{ name: 'heavy', capacity: 1, scope: 'machine' }, { name: 'e2e', capacity: 2, commands: ['suite-runner'], match: ['run e2e *'] }] } })
    expect(set.envelope.ok).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'PATCH', path: '/projects/p1/settings', body: { executionSlots: [{ name: 'heavy', capacity: 1, scope: 'machine' }, { name: 'e2e', capacity: 2, scope: 'project', commands: ['suite-runner'], match: ['run e2e *'] }] } })
    expect(set.envelope.data.source.executionSlots).toBe('project')
    const bad = await call(client, T, { action: 'set', section: 'slots', project: 'shop-api', values: { executionSlots: [{ name: 'Heavy', capacity: 40 }] } })
    expect(bad.envelope.error.code).toBe('invalid_input')
    expect(bad.envelope.error.message).toContain('lowercase')
    state.slotsAvailable = false
    expect((await call(client, T, { action: 'get', section: 'slots', project: 'shop-api' })).envelope.data.available).toBe(false)
  })
})

describe('specrails_settings MCP servers of the project\'s missions', () => {
  it('agent_mcp: which user-level servers the project\'s missions load, with the detected names to choose from', async () => {
    state.project.agentMcpServers = { mode: 'app' }
    const got = await call(client, T, { action: 'get', section: 'agent_mcp', project: 'shop-api' })
    expect(got.envelope.data).toMatchObject({ values: { agentMcpServers: { mode: 'app' } }, source: { agentMcpServers: 'default' }, available: { claude: ['linear', 'slack'] } })
    const only = await call(client, T, { action: 'set', section: 'agent_mcp', project: 'shop-api', values: { agentMcpServers: { mode: 'only', names: ['linear'] } } })
    expect(only.envelope.ok).toBe(true)
    expect(state.project.agentMcpServers).toEqual({ mode: 'only', names: ['linear'] })
    expect(only.envelope.data.source.agentMcpServers).toBe('project')
  })
})

describe('specrails_settings sessions (automatic session renewal)', () => {
  it('app: the defaults until changed; project: an override over the app value; bad values refused', async () => {
    const app = await call(client, T, { action: 'get', section: 'sessions' })
    expect(app.envelope.data).toMatchObject({ values: { sessionRenewal: null }, source: { sessionRenewal: 'default' }, effective: { mode: 'step-boundary', atPercent: 60, atTokens: 200_000 }, missions: 'off' })
    const set = await call(client, T, { action: 'set', section: 'sessions', values: { sessionRenewal: { atPercent: 50, atTokens: 150_000 } } })
    expect(set.envelope.ok, JSON.stringify(set.envelope)).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'PUT', path: '/settings', body: { sessionRenewal: { atPercent: 50, atTokens: 150_000 } } })
    expect(set.envelope.data).toMatchObject({ values: { sessionRenewal: { atPercent: 50, atTokens: 150_000 } }, source: { sessionRenewal: 'app' } })
    for (const bad of [{ mode: 'always' }, { atPercent: 3 }, { other: 1 }]) {
      expect((await call(client, T, { action: 'set', section: 'sessions', values: { sessionRenewal: bad } })).envelope.error.code).toBe('invalid_input')
    }

    const project = await call(client, T, { action: 'get', section: 'sessions', project: 'shop-api' })
    expect(project.envelope.data).toMatchObject({ values: { sessionRenewal: null }, source: { sessionRenewal: 'app' }, effective: { atPercent: 50, atTokens: 150_000 } })
    const off = await call(client, T, { action: 'set', section: 'sessions', project: 'shop-api', values: { sessionRenewal: { mode: 'off' } } })
    expect(off.envelope.ok, JSON.stringify(off.envelope)).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'PATCH', path: '/projects/p1/settings', body: { sessionRenewal: { mode: 'off' } } })
    expect(off.envelope.data).toMatchObject({ values: { sessionRenewal: { mode: 'off' } }, source: { sessionRenewal: 'project' } })
    expect((await call(client, T, { action: 'get', section: 'sessions', project: 'shop-api' })).envelope.data).toMatchObject({ effective: { mode: 'off', atPercent: 50, atTokens: 150_000 } })
    const cleared = await call(client, T, { action: 'set', section: 'sessions', project: 'shop-api', values: { sessionRenewal: null } })
    expect(cleared.envelope.ok).toBe(true)
    expect(writes().at(-1)).toEqual({ method: 'PATCH', path: '/projects/p1/settings', body: { sessionRenewal: null } })
  })

  it('resumeWith (how a paused Intent resumed) is no longer a setting', async () => {
    expect((await call(client, T, { action: 'set', section: 'sessions', values: { sessionRenewal: { resumeWith: 'history' } } })).envelope.error.code).toBe('invalid_input')
  })
})

import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'providers-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { ConfirmationLedger } from '../core/confirm'
import { createCatalog, registerV2Tool } from '../core/registry'
import { approxTokens, RESPONSE_BUDGET } from '../core/size-guard'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { V2_TOOLS } from './index'
import { providersTool } from './providers'

// specrails_providers through the real v2 registry against a fake of the
// provider and runtime-connection routes (`fetch` stubbed).

const T = 'specrails_providers'
let h: Harness
let client: Client
let requests: Array<{ method: string; path: string; body: any }>
let state: Record<string, any>

type Handler = (body: any, path: string) => { status?: number; body: unknown }
const routes: Array<[string, RegExp, Handler]> = [
  ['GET', /^\/providers\/detected/, () => ({ body: { providers: state.detected, detected: Object.keys(state.detected).filter((id) => state.detected[id].usable), at: 1 } })],
  ['GET', /^\/provider-quota$/, () => ({ body: { providers: [{ providerId: 'claude', level: 'rejected', usedPercent: 100, rejectedUntil: '2026-11-22T05:00:00.000Z', rejectedIndefinitely: false, windows: [] }] } })],
  ['GET', /^\/provider-models$/, () => ({ body: { providers: CATALOG } })],
  ['GET', /^\/runtime-providers$/, () => ({ body: { providers: state.connections, status: { ollama: { reachable: true } }, localEnginesEnabled: true } })],
  ['PUT', /^\/runtime-providers$/, (b) => { state.connections = b.providers; return { body: { providers: b.providers, status: {} } } }],
  ['POST', /^\/runtime-providers\/test$/, (b) => ({ body: b.baseUrl.includes('11434') ? { reachable: true, authState: 'none', models: ['qwen3'], latencyMs: 12 } : { reachable: false, authState: 'unknown', models: [], error: 'connection refused' } })],
]

const CATALOG = [
  { id: 'claude', displayName: 'Claude', models: [{ value: 'sonnet', label: 'Sonnet', default: true }, { value: 'opus', label: 'Opus' }, { value: 'opus-old', label: 'Opus old', archived: true }], defaultModel: 'sonnet', supportsEffort: true, customModelAliases: false, effortsByModel: { sonnet: ['low', 'high'], opus: ['low', 'high', 'max'] } },
  { id: 'codex', displayName: 'Codex', models: [{ value: 'gpt-5.5', label: 'GPT-5.5', default: true }], defaultModel: 'gpt-5.5', supportsEffort: true, customModelAliases: false, effortsByModel: { 'gpt-5.5': ['medium', 'high'] } },
]

beforeAll(async () => {
  h = createHarness()
  registerV2Tool(h.server, h.ctx, providersTool, { catalog: createCatalog(V2_TOOLS), ledger: new ConfirmationLedger() })
  client = await h.connect()
})
afterAll(async () => { await client.close() })

beforeEach(() => {
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as typeof h.ctx.sessionState
  requests = []
  state = {
    detected: {
      claude: { id: 'claude', displayName: 'Claude', installed: true, executable: true, version: '2.1.0', authState: 'authenticated', usable: true },
      codex: { id: 'codex', displayName: 'Codex', installed: true, executable: true, version: '0.9.0', meetsMinimum: false, authState: 'unauthenticated', usable: false, error: 'Codex 0.9.0 is older than 1.0.0' },
    },
    connections: [{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1' }],
  }
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^http:\/\/127\.0\.0\.1:\d+\/api/, '')
    const method = init?.method ?? 'GET'
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    requests.push({ method, path, body })
    const hit = routes.find(([m, pattern]) => m === method && pattern.test(path))
    const answer = hit ? hit[2](body, path) : { status: 404, body: { error: 'Not Found' } }
    const status = answer.status ?? 200
    return { ok: status < 400, status, text: async () => JSON.stringify(answer.body) }
  }))
})

const writes = () => requests.filter((r) => r.method !== 'GET')

describe('specrails_providers read', () => {
  it('lists providers with sign-in, version, usage limit and default model', async () => {
    const { envelope } = await call(client, T, { action: 'list' })
    expect(envelope.ok).toBe(true)
    const claude = envelope.data.items.find((i: any) => i.id === 'claude')
    const codex = envelope.data.items.find((i: any) => i.id === 'codex')
    expect(claude).toMatchObject({ usable: true, auth: 'authenticated', version: '2.1.0', limit: { level: 'rejected', rejectedUntil: '2026-11-22T05:00:00.000Z' }, defaultModel: 'sonnet', projectDefault: true })
    expect(codex).toMatchObject({ usable: false, meetsMinimum: false, auth: 'unauthenticated', defaultModel: 'gpt-5.5' })
    // The stored app defaults are gone: no default effort or source is answered.
    expect(codex.defaults).toBeUndefined()
    expect(requests.some((r) => r.path === '/agent-defaults')).toBe(false)
    expect(envelope.summary).toContain('usage limit: claude')
    expect(envelope.data.connections).toContainEqual({ id: 'ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', reachable: true })
    expect(envelope.untrusted.some((p: string) => matchesPointer(p, '/data/items/1/issue'))).toBe(true)
    expect(approxTokens(JSON.stringify(envelope))).toBeLessThan(RESPONSE_BUDGET.summaryCap)
  })

  it('re-detects on options.refresh', async () => {
    await call(client, T, { action: 'list', options: { refresh: true } })
    expect(requests.some((r) => r.path === '/providers/detected?refresh=1')).toBe(true)
  })

  it('answers models with efforts per model and the built-in default', async () => {
    const { envelope } = await call(client, T, { action: 'models', provider: 'claude' })
    expect(envelope.data).toMatchObject({ provider: 'claude', defaultModel: 'sonnet', supportsEffort: true })
    expect(envelope.data.defaults).toBeUndefined()
    expect(envelope.summary).toContain('the default is sonnet')
    expect(envelope.data.models).toContainEqual({ value: 'opus', label: 'Opus', efforts: ['low', 'high', 'max'] })
    expect(envelope.data.models).toContainEqual({ value: 'opus-old', label: 'Opus old', archived: true, efforts: [] })
    // Per-agent models were for the old pipeline agents: never answered, not even in detail.
    const detail = await call(client, T, { action: 'models', provider: 'claude', view: 'detail' })
    for (const key of ['baselineAgents', 'perAgentModels', 'agentModels']) {
      expect(envelope.data[key]).toBeUndefined()
      expect(detail.envelope.data[key]).toBeUndefined()
    }
    expect(detail.envelope.data.customModelAliases).toBe(false)
    const missing = await call(client, T, { action: 'models', provider: 'nope' })
    expect(missing.envelope.error.code).toBe('not_found')
    expect(missing.envelope.error.message).toContain('claude, codex')
    const required = await call(client, T, { action: 'models' })
    expect(required.envelope.error.code).toBe('invalid_input')
  })

  it('reads no project model: a project argument changes nothing and calls no project route', async () => {
    const { envelope } = await call(client, T, { action: 'models', provider: 'claude', project: 'shop-api' })
    expect(envelope.data.specModel).toBeUndefined()
    expect(requests.some((r) => r.path.startsWith('/projects/'))).toBe(false)
  })
})

describe('specrails_providers test', () => {
  it('re-detects a CLI and explains why it is not ready', async () => {
    const { envelope } = await call(client, T, { action: 'test', provider: 'codex' })
    expect(envelope.data).toMatchObject({ provider: 'codex', ok: false, auth: 'unauthenticated', issue: 'Codex 0.9.0 is older than 1.0.0' })
    expect(envelope.summary).toContain('not ready')
    const ok = await call(client, T, { action: 'test', provider: 'claude' })
    expect(ok.envelope.data.ok).toBe(true)
  })

  it('probes a local connection by its saved endpoint', async () => {
    const { envelope } = await call(client, T, { action: 'test', provider: 'ollama' })
    expect(envelope.data).toMatchObject({ provider: 'ollama', kind: 'local', ok: true, models: ['qwen3'] })
    expect(writes()).toEqual([{ method: 'POST', path: '/runtime-providers/test', body: { baseUrl: 'http://127.0.0.1:11434/v1' } }])
  })

  it('runtime_test probes a saved or an unsaved endpoint, and points a CLI to test', async () => {
    const saved = await call(client, T, { action: 'runtime_test', id: 'ollama' })
    expect(saved.envelope.data.ok).toBe(true)
    const unsaved = await call(client, T, { action: 'runtime_test', id: 'lm', options: { baseUrl: 'http://127.0.0.1:1234/v1' } })
    expect(unsaved.envelope.data).toMatchObject({ ok: false, error: 'connection refused' })
    const cli = await call(client, T, { action: 'runtime_test', id: 'claude' })
    expect(cli.envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_providers runtime_save', () => {
  it('upserts one connection and keeps the others', async () => {
    const { envelope } = await call(client, T, { action: 'runtime_save', values: { upsert: { id: 'ollama', defaultModel: 'qwen3' } } })
    expect(envelope.ok).toBe(true)
    expect(state.connections).toEqual([{ id: 'claude', kind: 'cli', cli: 'claude' }, { id: 'ollama', kind: 'openai-compatible', baseUrl: 'http://127.0.0.1:11434/v1', defaultModel: 'qwen3' }])
  })

  it('confirms an endpoint off this machine as external', async () => {
    const values = { upsert: { id: 'cloud', kind: 'openai-compatible', baseUrl: 'https://llm.example.com/v1', apiKeyEnv: 'LLM_KEY' } }
    const first = await call(client, T, { action: 'runtime_save', values })
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview.effect).toContain('https://llm.example.com/v1')
    expect(writes()).toEqual([])
    const done = await call(client, T, { action: 'runtime_save', values, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(state.connections).toHaveLength(3)
  })

  it('refuses an empty result and a body without a known shape', async () => {
    const empty = await call(client, T, { action: 'runtime_save', values: { providers: [] } })
    expect(empty.envelope.error.code).toBe('invalid_input')
    const shape = await call(client, T, { action: 'runtime_save', values: { foo: 1 } })
    expect(shape.envelope.error.message).toContain('values.providers')
  })
})

describe('specrails_providers catalog', () => {
  it('has only the provider, model and runtime connection actions', () => {
    expect(Object.keys(providersTool.actions).sort()).toEqual(['list', 'models', 'runtime_list', 'runtime_save', 'runtime_test', 'test'])
  })
})

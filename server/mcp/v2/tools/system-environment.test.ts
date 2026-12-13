import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'system-environment-test-token' }))
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { call, createHarness, registerTools, type Harness } from '../__fixtures__/harness'
import { settingsTool } from './settings'
import { v2Catalog } from '../index'
import { systemTool } from './system'

// specrails_system(environment): the person's own Claude Code / Codex setup and
// what Specrails sessions honour of it; specrails_settings section
// user_environment: the one switch. Both through the routes the app uses.

const scope = (counts: Partial<Record<'mcpServers' | 'skills' | 'commands' | 'agents' | 'plugins', string[]>>, hooks: string[] = []) => ({
  instructions: true,
  ...Object.fromEntries(['mcpServers', 'skills', 'commands', 'agents', 'plugins'].map((kind) => {
    const names = counts[kind as keyof typeof counts] ?? []
    return [kind, { count: names.length, names }]
  })),
  hooks: { count: hooks.length, events: hooks },
})

const VIEW = (carry: boolean) => ({
  detectedAt: '2026-12-12T10:00:00.000Z',
  carry,
  providers: [
    {
      provider: 'claude', displayName: 'Claude Code', format: 'claude-code', detected: true, home: '~/.claude', sessions: carry ? 'carried' : 'off',
      user: scope({ mcpServers: ['docs', 'tracker'], skills: ['alpha'], agents: ['reviewer'], plugins: ['helper@market'] }, ['PreToolUse', 'Stop']),
      project: null, defaults: { model: 'opus' },
      conflicts: [...(carry ? [] : [{ code: 'carry_off', yours: null }]), { code: 'model', yours: 'opus' }],
    },
    {
      provider: 'codex', displayName: 'Codex CLI', format: 'codex', detected: true, home: '~/.codex', sessions: 'native',
      user: scope({ mcpServers: ['search'], skills: ['one', 'two'] }, ['SessionStart']),
      project: null, defaults: {}, conflicts: [],
    },
    {
      provider: 'other', displayName: 'Other', format: 'codex', detected: false, home: '~/.other', sessions: 'native',
      user: scope({}), project: null, defaults: {}, conflicts: [],
    },
  ],
})

let carry = true
const seen: Array<{ method: string; path: string; query: Record<string, unknown>; body: unknown }> = []
let server: Server
let port = 0
let h: Harness
let client: Client

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use((req, res) => {
    seen.push({ method: req.method, path: req.path, query: req.query as Record<string, unknown>, body: req.body })
    if (req.path !== '/api/user-environment') { res.status(404).json({ error: 'not stubbed' }); return }
    if (req.method === 'PATCH') {
      if (typeof req.body?.carry !== 'boolean') { res.status(400).json({ error: 'carry must be true or false' }); return }
      carry = req.body.carry
    }
    res.json(VIEW(carry))
  })
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  port = (server.address() as AddressInfo).port
})

afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())) })

beforeEach(async () => {
  carry = true
  seen.length = 0
  h = createHarness()
  h.ctx.desktopPort = port
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as never
  registerTools(h, [systemTool, settingsTool], { catalog: v2Catalog() })
  client = await h.connect()
})

describe('specrails_system(environment)', () => {
  it('lists each provider\'s setup with what sessions honour (snapshot), names untrusted', async () => {
    const { envelope } = await call(client, 'specrails_system', { action: 'environment' })
    expect(envelope.summary).toBe('Claude Code: 2 MCP server(s), 1 skill(s), 2 hook(s) (carried). Codex CLI: 1 MCP server(s), 2 skill(s), 1 hook(s) (native).')
    expect(envelope.data).toMatchSnapshot()
    expect(JSON.stringify(envelope)).toContain('/data/items/*/user')
    expect(seen.at(-1)).toMatchObject({ method: 'GET', path: '/api/user-environment', query: {} })
  })

  it('narrows to a project\'s own scope', async () => {
    await call(client, 'specrails_system', { action: 'environment', project: 'shop-api' })
    expect(seen.at(-1)!.query).toEqual({ projectId: 'p1' })
  })

  it('answers in the reply language', async () => {
    const { envelope } = await call(client, 'specrails_system', { action: 'environment', lang: 'es' })
    expect(envelope.summary).toContain('servidor(es) MCP')
  })
})

describe('specrails_settings user_environment', () => {
  it('reads and writes the one switch (default on)', async () => {
    const got = await call(client, 'specrails_settings', { action: 'get', section: 'user_environment' })
    expect(got.envelope.data).toMatchObject({ values: { carry: true }, source: { carry: 'default' }, sessions: { claude: 'carried', codex: 'native' } })
    const off = await call(client, 'specrails_settings', { action: 'set', section: 'user_environment', values: { carry: false } })
    expect(off.envelope.ok).toBe(true)
    expect(off.envelope.data).toMatchObject({ values: { carry: false }, source: { carry: 'app' } })
    expect(seen.find((entry) => entry.method === 'PATCH')!.body).toEqual({ carry: false })
    expect((await call(client, 'specrails_settings', { action: 'set', section: 'user_environment', values: { carry: 'no' } })).envelope.error.code).toBe('invalid_input')
    expect((await call(client, 'specrails_settings', { action: 'set', section: 'user_environment', values: { hooks: [] } })).envelope.error.code).toBe('invalid_input')
  })
})

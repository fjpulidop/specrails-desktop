import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'system-slots-test-token' }))
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { call, createHarness, registerTools, type Harness } from '../__fixtures__/harness'
import { settingsTool } from './settings'
import { v2Catalog } from '../index'
import { systemTool } from './system'

// specrails_system(slots): the execution slots of every project (list) and the
// confirmed release (stale | force), through the routes the app uses.

type Reply = { status?: number; body: unknown } | ((req: express.Request) => { status?: number; body: unknown })
const routes = new Map<string, Reply>()
const seen: Array<{ method: string; path: string; query: Record<string, unknown>; body: unknown }> = []
let server: Server
let port = 0
let h: Harness
let client: Client

const route = (key: string, reply: Reply) => routes.set(key, reply)
const calls = (prefix: string) => seen.filter((entry) => `${entry.method} ${entry.path}`.startsWith(prefix))
const sys = (args: Record<string, unknown>) => call(client, 'specrails_system', args)

const SNAPSHOT = {
  available: true,
  classes: [
    {
      key: 'machine/heavy', scope: 'machine', name: 'heavy', capacity: 1, declared: true, projects: ['p1'],
      holders: [{ slot: 0, state: 'held', pid: 4242, host: 'h', since: '2026-12-12T10:00:00.000Z', label: 'Shop · run 12' }],
      queue: [{ position: 1, state: 'waiting', pid: 5151, since: '2026-12-12T10:01:00.000Z', label: 'Shop · missions: suite-runner all' }],
    },
    { key: 'shop-api/e2e', scope: 'shop-api', name: 'e2e', capacity: 2, declared: true, projects: ['p1'], holders: [], queue: [] },
  ],
}

beforeAll(async () => {
  const app = express()
  app.use(express.json())
  app.use((req, res) => {
    seen.push({ method: req.method, path: req.path, query: req.query as Record<string, unknown>, body: req.body })
    const reply = routes.get(`${req.method} ${req.path}`)
    if (!reply) { res.status(404).json({ error: 'not stubbed', path: req.path }); return }
    const value = typeof reply === 'function' ? reply(req) : reply
    res.status(value.status ?? 200).json(value.body)
  })
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  port = (server.address() as AddressInfo).port
})

afterAll(async () => { await new Promise<void>((resolve) => server.close(() => resolve())) })

beforeEach(async () => {
  routes.clear()
  seen.length = 0
  h = createHarness()
  h.ctx.desktopPort = port
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as never
  registerTools(h, [systemTool, settingsTool], { catalog: v2Catalog() })
  client = await h.connect()
})

describe('specrails_system(slots)', () => {
  it('lists every class with its holders and queue (snapshot)', async () => {
    route('GET /api/execution-slots', { body: SNAPSHOT })
    const { envelope } = await sys({ action: 'slots' })
    expect(envelope.summary).toBe('2 execution slot class(es): 1 held, 1 waiting.')
    expect(envelope.data).toMatchSnapshot()
    // Labels are written by other processes: untrusted.
    expect(JSON.stringify(envelope)).toContain('/data/items/*/holders/*/label')
  })

  it('narrows to one project and says when the Core has no slots', async () => {
    route('GET /api/execution-slots', (req) => ({ body: req.query.projectId === 'p1' ? SNAPSHOT : { available: false, classes: [] } }))
    await sys({ action: 'slots', project: 'shop-api' })
    expect(calls('GET /api/execution-slots')[0]!.query).toEqual({ projectId: 'p1' })
    route('GET /api/execution-slots', { body: { available: false, classes: [] } })
    const off = await sys({ action: 'slots' })
    expect(off.envelope.summary).toBe('Execution slots are off: the installed Core does not support them.')
    expect(off.envelope.data).toEqual({ available: false, items: [] })
  })

  it('frees a held slot only after the person confirms what it does', async () => {
    route('POST /api/execution-slots/release', (req) => req.body.preview === true
      ? { body: { preview: { mode: 'force', holder: { class: 'machine/heavy', slot: 0, pid: 4242, label: 'Shop · run 12', since: 's' } } } }
      : { body: { ok: true, result: { mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242, label: 'Shop · run 12', released: true } } })
    const args = { action: 'slots', op: 'release', options: { mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242 } }
    const first = await sys(args)
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview).toMatchObject({ class: 'irreversible' })
    expect(first.envelope.error.preview.effect).toContain('slot 0 of machine/heavy, held by pid 4242')
    expect(calls('POST /api/execution-slots/release').map((entry) => entry.body)).toEqual([{ mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242, preview: true }])
    const done = await sys({ ...args, confirm: first.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(done.envelope.summary).toBe('Freed slot 0 of machine/heavy.')
    expect(calls('POST /api/execution-slots/release').at(-1)!.body).toEqual({ mode: 'force', class: 'machine/heavy', slot: 0, pid: 4242, confirmed: true })
  })

  it('cleans up what dead processes left, confirmed too', async () => {
    route('POST /api/execution-slots/release', (req) => req.body.preview === true
      ? { body: { preview: { mode: 'stale', stale: [{ class: 'machine/heavy', kind: 'holder', slot: 1, pid: 9, label: null }] } } }
      : { body: { ok: true, result: { mode: 'stale', removed: [{ class: 'machine/heavy', kind: 'holder', slot: 1, pid: 9 }] } } })
    const first = await sys({ action: 'slots', op: 'release' })
    expect(first.envelope.error.preview.effect).toContain('Removes 1 slot holder(s) and waiter(s) whose process is gone.')
    const done = await sys({ action: 'slots', op: 'release', confirm: first.envelope.error.confirmToken })
    expect(done.envelope.summary).toBe('Removed 1 stale slot entries.')
    expect(calls('POST /api/execution-slots/release').at(-1)!.body).toEqual({ mode: 'stale', confirmed: true })
  })

  it('refuses an unknown op with the list', async () => {
    expect((await sys({ action: 'slots', op: 'grab' })).envelope.error.code).toBe('invalid_input')
  })
})

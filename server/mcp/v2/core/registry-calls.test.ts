import { afterAll, beforeAll, beforeEach, describe, expect, it } from 'vitest'
import { z } from 'zod'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CallToolResultSchema } from '@modelcontextprotocol/sdk/types.js'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { V2_TOOLS } from '../tools'
import { bindingArgs, ConfirmationLedger } from './confirm'
import { decodeCursor, pageOf } from './cursor'
import { result } from './envelope'
import { createCatalog, defineTool, registerV2Tool, type RegisterOptions, type V2Callback } from './registry'
import { F, WRITE_FIELDS } from './views'

// Registry follow-ups of the WP1–WP5 integration: argument names, control
// options outside the binding, absolute guard cursors, dispatch and progress.

const seen: Array<Record<string, unknown>> = []
const counter = { executed: 0 }

const target = defineTool({
  name: 'specrails_target',
  title: 'Target',
  description: 'Dispatch target.',
  owner: 'test',
  fields: { ...WRITE_FIELDS, query: z.string() },
  actions: {
    echo: { tier: 'read', required: ['ref'], handler: (_ctx, args) => { seen.push(args); return { ref: args.ref, project: args.project ?? null, query: args.query ?? null } } },
    risky: {
      tier: 'destructive', confirm: 'irreversible', required: ['ref'],
      preview: () => ({ version: 'v1aaaa', refs: ['spec:shop-api/1'] }),
      handler: () => { counter.executed++; return { done: true } },
    },
    paged: {
      tier: 'read',
      handler: () => result({ items: Array.from({ length: 400 }, (_, i) => ({ id: 50 + i, text: `item number ${50 + i} with some words` })) }, { pageBase: { offset: 50, key: 'k1' } }),
    },
    slow: {
      tier: 'read',
      handler: async (ctx) => { ctx.v2.progress(1, 3, 'waiting'); ctx.v2.progress(2, 3); return 'ok' },
    },
    long: {
      tier: 'read',
      handler: async () => { await new Promise((resolve) => setTimeout(resolve, 3_800)); return 'done' },
    },
  },
})

const relay = defineTool({
  name: 'specrails_relay',
  title: 'Relay',
  description: 'Dispatches an offer.',
  owner: 'test',
  fields: { ...WRITE_FIELDS, call: F.object() },
  actions: {
    run: { tier: 'read', handler: async (ctx, args) => ctx.v2.dispatch(args.call as { tool: string; args: Record<string, unknown> }) },
  },
})

let harness: Harness
let client: Client

beforeAll(async () => {
  harness = createHarness()
  const catalog = createCatalog([...V2_TOOLS, target, relay])
  const callbacks = new Map<string, V2Callback>()
  const dispatch: RegisterOptions['dispatch'] = (c, extra) => callbacks.get(c.tool)!(c.args, extra)
  const ledger = new ConfirmationLedger()
  callbacks.set(target.name, registerV2Tool(harness.server, harness.ctx, target, { catalog, ledger, dispatch }))
  callbacks.set(relay.name, registerV2Tool(harness.server, harness.ctx, relay, { catalog, ledger, dispatch }))
  client = await harness.connect()
})
afterAll(async () => { await client.close() })
beforeEach(() => {
  harness.ctx.sessionState = { activeProjectId: null, sessionKey: 'session-a' } as never
  seen.length = 0
  counter.executed = 0
})

describe('argument names', () => {
  it('takes only the catalog\'s own names: a v1 name (jobId, id, q, projectId) is not read as ref, query or project', async () => {
    const res = await call(client, 'specrails_target', { action: 'echo', jobId: 'abc', q: 'flaky', projectId: 'p1' })
    expect(res.isError).toBe(true)
    expect(res.envelope.error.code).toBe('invalid_input')
    expect(seen).toEqual([])
    const named = await call(client, 'specrails_target', { action: 'echo', ref: 'abc', query: 'flaky', project: 'p1' })
    expect(named.envelope.data).toEqual({ ref: 'abc', project: 'p1', query: 'flaky' })
  })

  it('binds a confirmation to the arguments as sent', async () => {
    const first = await call(client, 'specrails_target', { action: 'risky', ref: 'r1' })
    expect(first.envelope.error).toMatchObject({ code: 'confirmation_required' })
    const ok = await call(client, 'specrails_target', { action: 'risky', ref: 'r1', confirm: first.envelope.error.confirmToken })
    expect(ok.envelope.ok).toBe(true)
    expect(counter.executed).toBe(1)
  })
})

describe('control options', () => {
  it('leaves options.waitMs out of the binding', async () => {
    expect(bindingArgs({ action: 'x', options: { waitMs: 5000 } })).toEqual({ action: 'x' })
    expect(bindingArgs({ action: 'x', options: { waitMs: 5000, mode: 'full' } })).toEqual({ action: 'x', options: { mode: 'full' } })
    const first = await call(client, 'specrails_target', { action: 'risky', ref: 'r1', options: { waitMs: 1000 } })
    const ok = await call(client, 'specrails_target', { action: 'risky', ref: 'r1', options: { waitMs: 20000 }, confirm: first.envelope.error.confirmToken })
    expect(ok.envelope.ok).toBe(true)
  })
})

describe('size guard on paged lists', () => {
  it('resumes at an absolute offset with the query key', async () => {
    const res = await call(client, 'specrails_target', { action: 'paged' })
    const kept = res.envelope.data.items.length
    expect(res.envelope.page.truncated).toBe(true)
    expect(decodeCursor(res.envelope.page.cursor, 'k1')).toMatchObject({ offset: 50 + kept, path: '/items', key: 'k1' })
    expect(() => decodeCursor(res.envelope.page.cursor, 'other')).toThrow(/another query/)
  })

  it('pageOf hands its offset and key over as the page base', () => {
    const page = pageOf(Array.from({ length: 60 }, (_, i) => i), { cursor: pageOf(Array.from({ length: 60 }, (_, i) => i), { key: 'q' }).page.cursor, key: 'q' })
    expect(page.base).toEqual({ offset: 25, key: 'q' })
  })
})

describe('ctx.v2.dispatch', () => {
  it('runs the target through its own callback, confirmation protocol included', async () => {
    const echoed = await call(client, 'specrails_relay', { action: 'run', call: { tool: 'specrails_target', args: { action: 'echo', ref: 'r9' } } })
    expect(echoed.envelope.data).toMatchObject({ v: 2, ok: true, data: { ref: 'r9' } })
    const held = await call(client, 'specrails_relay', { action: 'run', call: { tool: 'specrails_target', args: { action: 'risky', ref: 'r9' } } })
    expect(held.envelope.data).toMatchObject({ ok: false, error: { code: 'confirmation_required' } })
    expect(counter.executed).toBe(0)
  })
})

describe('ctx.v2.progress', () => {
  it('beats on its own while a call runs longer than a moment', async () => {
    const updates: Array<{ progress: number; message?: string }> = []
    await client.callTool({ name: 'specrails_target', arguments: { action: 'long' } }, CallToolResultSchema, { onprogress: (p) => { updates.push(p) } })
    expect(updates.length).toBeGreaterThanOrEqual(2)
    expect(updates[0].message).toContain('specrails_target(long)')
    expect(updates[1].progress).toBeGreaterThan(updates[0].progress)
  }, 10_000)

  it('sends notifications/progress for the request progressToken', async () => {
    const updates: Array<{ progress: number; total?: number; message?: string }> = []
    await client.callTool({ name: 'specrails_target', arguments: { action: 'slow' } }, CallToolResultSchema, { onprogress: (p) => { updates.push(p) } })
    expect(updates).toEqual([{ progress: 1, total: 3, message: 'waiting' }, { progress: 2, total: 3 }])
  })

  it('is a no-op without a token', async () => {
    expect((await call(client, 'specrails_target', { action: 'slow' })).envelope.ok).toBe(true)
  })
})

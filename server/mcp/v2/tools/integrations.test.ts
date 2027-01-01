import { afterAll, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'integrations-v2-test-token' }))
// The app's own tests run through specrails_background's handler; whether the agent builds its own Spec is the background tool's rule.

import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { registerV2Tool } from '../core/registry'
import { approxTokens } from '../core/size-guard'
import { clockText } from '../core/lang'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { v2Catalog } from '../index'
import { integrationsTool } from './integrations'
import { connectFormClient } from './__fixtures__/form-client'
import { WEBHOOK_EVENTS } from '../../../desktop-db'

// The tool → loopback HTTP → a stub of the app routes (code,
// git, webhooks, the phone gateway). No real GitHub or webhook endpoint is touched.

type Reply = { status?: number; body: unknown } | ((req: express.Request) => { status?: number; body: unknown })
const routes = new Map<string, Reply>()
const seen: Array<{ method: string; path: string; query: Record<string, unknown>; body: unknown }> = []
let server: Server
let port = 0
let h: Harness
let client: Client

const route = (key: string, reply: Reply) => routes.set(key, reply)
const calls = (prefix: string) => seen.filter((entry) => `${entry.method} ${entry.path}`.startsWith(prefix))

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
  registerV2Tool(h.server, h.ctx, integrationsTool, { catalog: v2Catalog() })
  client = await h.connect()
})

const tool = (args: Record<string, unknown>) => call(client, 'specrails_integrations', args)
const P = '/api/projects/p1'

describe('code explorer', () => {
  it('reads a bounded file page with the content marked untrusted', async () => {
    route(`GET ${P}/code/file`, (req) => ({ body: { path: req.query.path, content: 'line\n', startLine: 1, startColumn: 1, endLine: 200, totalLines: 900, nextLine: 201, nextColumn: 1, fileHash: 'f'.repeat(64) } }))
    const { envelope } = await tool({ action: 'code_read', path: 'src/a.ts' })
    expect(envelope.summary).toContain('src/a.ts lines 1–200 of 900')
    expect(envelope.data).toMatchObject({ nextLine: 201, nextColumn: 1, startColumn: 1, fileHash: 'f'.repeat(64) })
    expect(envelope.untrusted).toContain('/data/content')
    expect(calls(`GET ${P}/code/file`)[0].query).toMatchObject({ path: 'src/a.ts', startLine: '1', endLine: '200' })
  })

  it('resumes a split line and refuses a changed file by its hash', async () => {
    route(`GET ${P}/code/file`, (req) => ({ body: { path: req.query.path, content: 'rest of a long line', startLine: 7, startColumn: 4001, endLine: 7, totalLines: 9, fileHash: 'a'.repeat(64) } }))
    const { envelope } = await tool({ action: 'code_read', path: 'src/a.ts', options: { startLine: 7, startColumn: 4001, expectedHash: 'a'.repeat(64) } })
    expect(envelope.data).toMatchObject({ startLine: 7, startColumn: 4001, fileHash: 'a'.repeat(64) })
    expect(calls(`GET ${P}/code/file`)[0].query).toMatchObject({ startLine: '7', startColumn: '4001', expectedHash: 'a'.repeat(64) })
  })

  it('says in the first line when a search did not look at everything, and why', async () => {
    const lines = [{ path: 'src/cart.ts', lineNumber: 4, column: 7, snippet: 'const total = 0', snippetTruncated: false, fileHash: 'a'.repeat(64) }]
    const search = async (body: Record<string, unknown>, query = 'total', lang = 'en') => {
      route(`GET ${P}/code/search`, { body })
      return (await tool({ action: 'code_search', query, lang })).envelope
    }
    const notSearched = 'Names that begin with a dot (.github, .env…), lock files and build folders are not searched.'
    const whole = await search({ matches: lines, total: 1, files: 1, truncated: false, truncationReasons: [] })
    expect(whole.summary).toBe('1 lines match "total".')
    expect(whole.data).toEqual({ items: [{ path: 'src/cart.ts', lineNumber: 4, snippet: 'const total = 0' }], truncated: false, total: 1, files: 1 })
    expect(whole.untrusted).toContain('/data/items/*/snippet')
    expect((await search({ matches: lines, total: 212, files: 41, truncated: true, truncationReasons: ['match-limit'] })).summary).toBe('The first 1 of 212 lines that match "total", in 41 files. Narrow path or query to see the rest.')
    expect((await search({ matches: [], total: null, files: 0, truncated: true, truncationReasons: ['file-limit'] })).summary).toMatch(/^The search was cut \(there is more to read than fits in one search\): 0 lines match "total" so far/)
    expect((await search({ matches: [], total: null, files: 0, truncated: true, truncationReasons: ['time-limit'] }, 'total', 'es')).summary).toMatch(/^La búsqueda se ha cortado \(tardaba demasiado\)/)
    expect((await search({ matches: [], total: 0, files: 0, truncated: false, truncationReasons: [] })).summary).toBe(`No line matches "total". ${notSearched}`)
    expect((await search({ matches: [], total: 0, files: 0, truncated: false, truncationReasons: [] }, 'total.*cart')).summary).toBe(`No line matches "total.*cart". ${notSearched} The text is looked for as it is written; with options.regex: true, as a regular expression.`)
    const pattern = async (body: Record<string, unknown>) => {
      route(`GET ${P}/code/search`, { body })
      return (await tool({ action: 'code_search', query: 'total.*cart', options: { regex: true } })).envelope.summary
    }
    expect(await pattern({ matches: lines, total: 1, files: 1, regex: true, truncated: false, truncationReasons: [] })).toBe('1 lines match "total.*cart".')
    expect(calls(`GET ${P}/code/search`).at(-1)!.query).toMatchObject({ q: 'total.*cart', regex: 'true' })
    expect(await pattern({ matches: [], total: 0, files: 0, regex: true, truncated: false, truncationReasons: [] })).toBe(`No line matches "total.*cart". ${notSearched}`)
    expect(await pattern({ matches: [], total: 0, files: 0, truncated: false, truncationReasons: [] })).toBe(`Where it could not be taken as a regular expression, it was looked for as it is written. No line matches "total.*cart". ${notSearched}`)
    expect((await search({ matches: lines, total: 1, files: 1, anyOf: ['total', 'sum'], truncated: false, truncationReasons: [] }, 'total|sum')).summary).toBe('No line has "total|sum" as it is written, so each part was looked for on its own. 1 lines match "total, sum".')
  })

  it('turns a missing file into a find hint', async () => {
    route(`GET ${P}/code/file`, { status: 404, body: { error: 'file not found' } })
    const { envelope } = await tool({ action: 'code_read', path: 'deep/Thing.tsx' })
    expect(envelope.error.code).toBe('not_found')
    expect(envelope.error.next[0].args).toEqual({ action: 'code_find', query: 'Thing.tsx' })
  })

  it('looks at what a build starts from when it is asked to, says which commit that is, and takes no other', async () => {
    const at = { ref: 'origin/main', sha: 'b'.repeat(40) }
    route(`GET ${P}/code/file`, (req) => ({ body: { path: req.query.path, at, content: 'line\n', startLine: 1, endLine: 1, totalLines: 1, fileHash: 'a'.repeat(64) } }))
    route(`GET ${P}/code/search`, { body: { at, matches: [], total: 0, files: 0, truncated: false, truncationReasons: [] } })
    route(`GET ${P}/code/find`, { body: { at, matches: [], truncated: false } })
    const options = { at: 'build' }
    for (const [name, args] of [['file', { action: 'code_read', path: 'src/a.ts' }], ['search', { action: 'code_search', query: 'total' }], ['find', { action: 'code_find', query: 'a.ts' }]] as const) {
      expect((await tool({ ...args, options })).envelope.data.at).toEqual(at)
      expect(calls(`GET ${P}/code/${name}`).at(-1)!.query.at).toBe('build')
      await tool(args)
      expect(calls(`GET ${P}/code/${name}`).at(-1)!.query).not.toHaveProperty('at')
      const { envelope } = await tool({ ...args, options: { at: 'main' } })
      expect(envelope.error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('options.at can only be "build"') })
    }
    route(`GET ${P}/code/file`, { status: 404, body: { error: 'file not found' } })
    const { envelope } = await tool({ action: 'code_read', path: 'deep/Thing.tsx', options })
    expect(envelope.error.message).toContain('in what a build starts from')
    expect(envelope.error.next[0].args).toEqual({ action: 'code_find', query: 'Thing.tsx', options })
  })

  describe('of a project with several repositories', () => {
    const [web, api] = ['web', 'API'].map((name, index) => ({ id: `r${index + 1}`, name, path: `/r/${name}` }))
    const holding = (...repositories: unknown[]) => { (h.ctx.registry.getContext('p1')!.project as unknown as Record<string, unknown>).repositories = repositories }
    const line = { path: 'src/cart.ts', lineNumber: 4, column: 7, snippet: 'const total = 0', snippetTruncated: false, repositoryId: 'r2', repositoryName: 'API' }

    it('takes one by its name, its id or its ref, and does not say it again in what it answers', async () => {
      holding(web, api)
      route(`GET ${P}/repositories/r2/code/file`, (req) => ({ body: { path: req.query.path, content: 'line\n', startLine: 1, endLine: 1, totalLines: 1, fileHash: 'a'.repeat(64), repositoryId: 'r2' } }))
      route(`GET ${P}/repositories/r2/code/search`, { body: { matches: [line], total: 1, files: 1, truncated: false, truncationReasons: [] } })
      route(`GET ${P}/repositories/r2/code/find`, { body: { matches: [{ path: 'src/cart.ts', sizeBytes: 12, match: 'exact', repositoryId: 'r2' }], truncated: false } })
      route(`GET ${P}/repositories/r2/code/tree`, { body: { entries: [{ path: 'src/cart.ts', kind: 'file', repositoryId: 'r2' }], nextCursor: null, dir: 'src', total: 1 } })
      for (const repository of ['api', 'r2', 'repository:shop-api/r2']) expect((await tool({ action: 'code_read', repository, path: 'src/cart.ts' })).envelope.data).toMatchObject({ content: 'line\n' })
      const answers = await Promise.all([tool({ action: 'code_read', repository: 'API', path: 'src/cart.ts' }), tool({ action: 'code_search', repository: 'API', query: 'total' }), tool({ action: 'code_find', repository: 'API', query: 'cart.ts' }), tool({ action: 'code_tree', repository: 'API', path: 'src' })])
      expect(answers.map(({ envelope }) => [envelope.ok, JSON.stringify(envelope).includes('repositoryId')])).toEqual(Array.from({ length: 4 }, () => [true, false]))
      expect(answers[1]!.envelope.data.items).toEqual([{ path: 'src/cart.ts', lineNumber: 4, snippet: 'const total = 0' }])
    })

    it('says of a line of all of them which one it is of, by its name while no other has it', async () => {
      route(`GET ${P}/code/discover`, { body: { matches: [line], total: 1, files: 1, truncated: false, truncationReasons: [] } })
      const found = async () => (await tool({ action: 'code_search', query: 'total' })).envelope.data.items[0]
      holding(web, api)
      expect(await found()).toEqual({ repositoryName: 'API', path: 'src/cart.ts', lineNumber: 4, snippet: 'const total = 0' })
      holding({ ...web, name: 'api' }, api)
      expect(await found()).toMatchObject({ repositoryId: 'r2', repositoryName: 'API' })
      const { envelope } = await tool({ action: 'code_read', repository: 'api', path: 'src/cart.ts' })
      expect(envelope.error).toMatchObject({ code: 'ambiguous', choices: [{ ref: 'repository:shop-api/r1' }, { ref: 'repository:shop-api/r2' }] })
      expect((await tool({ action: 'code_read', repository: 'shop', path: 'src/cart.ts' })).envelope.error).toMatchObject({ code: 'invalid_input', message: 'Unknown repository "shop".' })
    })
  })

  it('lists one folder, of the project or of what a build starts from', async () => {
    const at = { ref: 'origin/main', sha: 'b'.repeat(40) }
    route(`GET ${P}/code/tree`, (req) => ({ body: { entries: [{ path: 'src/a.ts', kind: 'file' }], nextCursor: null, ...(req.query.dir ? { dir: req.query.dir, total: 1 } : {}), ...(req.query.at ? { at } : {}) } }))
    expect((await tool({ action: 'code_tree', path: 'src', options: { at: 'build' } })).envelope.data).toEqual({ items: [{ path: 'src/a.ts', kind: 'file' }], at, dir: 'src', total: 1 })
    expect(calls(`GET ${P}/code/tree`).at(-1)!.query).toMatchObject({ dir: 'src', filter: 'all', at: 'build' })
    expect((await tool({ action: 'code_tree', options: { dir: '' } })).envelope.data).toMatchObject({ dir: '.' })
    await tool({ action: 'code_tree' })
    expect(calls(`GET ${P}/code/tree`).at(-1)!.query).toEqual({ limit: '100' })
    expect((await tool({ action: 'code_tree', options: { at: 'main' } })).envelope.error.message).toContain('options.at can only be "build"')
  })

  it('confirms a summary regeneration (cost unknown)', async () => {
    route(`GET ${P}/code/summary`, { body: { summary: 'does x' } })
    expect((await tool({ action: 'code_summary', path: 'a.ts' })).envelope.ok).toBe(true)
    const regen = await tool({ action: 'code_summary', path: 'a.ts', options: { regenerate: true } })
    expect(regen.envelope.error.code).toBe('confirmation_required')
  })

  it('requires a jobId for diffs', async () => {
    expect((await tool({ action: 'code_diff', path: 'a.ts' })).envelope.error.code).toBe('invalid_input')
  })
})

describe('git and GitHub', () => {
  it('answers GitHub connectivity from gh repo + gh auth', async () => {
    route(`GET ${P}/git/diagnostic`, (req) => ({ body: req.query.action === 'gh_repo' ? { ok: true, stdout: 'name:\tacme/shop\n' } : { ok: false, exitCode: 1, stderr: 'not logged in' } }))
    const { envelope } = await tool({ action: 'git_gh' })
    expect(envelope.data.connected).toBe(false)
    expect(envelope.summary).toContain('acme/shop')
    expect(envelope.summary).toContain('not authenticated')
  })

  it('runs only the fixed diagnostics', async () => {
    route(`GET ${P}/git/diagnostic`, { body: { ok: true, stdout: '## main' } })
    expect((await tool({ action: 'git_status' })).envelope.untrusted).toContain('/data/stdout')
    expect((await tool({ action: 'git_info', options: { op: 'push' } })).envelope.error.code).toBe('invalid_input')
  })

  it('switches branches and creates the initial commit through the window\'s routes', async () => {
    route(`POST ${P}/git/checkout`, { body: { branch: 'develop', repositoryId: 'primary' } })
    route(`POST ${P}/git/initial-commit`, { status: 201, body: { sha: 'abcdef0123456789', repositoryId: 'primary' } })
    expect((await tool({ action: 'git_checkout' })).envelope.error.code).toBe('invalid_input')
    const switched = await tool({ action: 'git_checkout', options: { branch: 'develop' } })
    expect(switched.envelope.summary).toContain('develop')
    expect(calls(`POST ${P}/git/checkout`)[0].body).toEqual({ branch: 'develop' })
    const first = await tool({ action: 'git_initial_commit' })
    expect(first.envelope.summary).toContain('abcdef01')
    // In the one that is named, in a project with several.
    route(`POST ${P}/repositories/primary-p1/git/initial-commit`, { status: 201, body: { sha: 'fedcba9876543210', repositoryId: 'primary' } })
    expect((await tool({ action: 'git_initial_commit', repository: 'primary-p1' })).envelope.summary).toContain('fedcba98')
  })
})

describe('webhooks and mobile', () => {
  it('lists, creates, and confirms delete and test', async () => {
    route('GET /api/webhooks', { body: { webhooks: [{ id: 'w1', url: 'https://hooks.example.com/x', events: ['spec.delivered'], enabled: true }] } })
    route('POST /api/webhooks', { status: 201, body: { webhook: { id: 'w2' } } })
    route('POST /api/webhooks/w1/test', { body: { ok: true } })
    route('DELETE /api/webhooks/w1', { body: { ok: true } })
    expect((await tool({ action: 'webhooks' })).envelope.summary).toBe('1 webhooks.')
    // It offers exactly the server's events (a Spec's moves) and refuses any other before writing.
    expect((await tool({ action: 'webhooks' })).envelope.data.events).toEqual([...WEBHOOK_EVENTS])
    for (const events of [['job.completed'], ['daily_budget_exceeded'], [], 'spec.started']) {
      const refused = await tool({ action: 'webhooks', values: { url: 'https://h.example.com', events }, options: { op: 'create' } })
      expect(refused.envelope.error.code).toBe('invalid_input')
      expect(refused.envelope.error.message).toContain('spec.delivered')
    }
    expect((await tool({ action: 'webhooks', id: 'w1', values: { events: ['job.failed'] }, options: { op: 'update' } })).envelope.error.code).toBe('invalid_input')
    expect(calls('POST /api/webhooks').length + calls('PATCH /api/webhooks').length).toBe(0)
    // A new URL receives the app's events: external, always confirmed.
    const create = await tool({ action: 'webhooks', values: { url: 'https://h.example.com', events: ['spec.delivered'], secret: 's' }, options: { op: 'create' } })
    expect(create.envelope.error).toMatchObject({ code: 'confirmation_required', preview: { external: true } })
    expect((await tool({ action: 'webhooks', values: { url: 'https://h.example.com', events: ['spec.delivered'], secret: 's' }, options: { op: 'create' }, confirm: create.envelope.error.confirmToken })).envelope.ok).toBe(true)
    const test = await tool({ action: 'webhooks', id: 'w1', options: { op: 'test' } })
    expect(test.envelope.error.preview.external).toBe(true)
    await tool({ action: 'webhooks', id: 'w1', options: { op: 'test' }, confirm: test.envelope.error.confirmToken })
    expect(calls('POST /api/webhooks/w1/test')).toHaveLength(1)
    const del = await tool({ action: 'webhooks', id: 'w1', options: { op: 'delete' } })
    expect(del.envelope.error.preview.reversible).toBe(false)
  })

  it('reads the mobile gateway status', async () => {
    route('GET /api/mobile/status', { body: { enabled: true, port: 4433 } })
    route('GET /api/mobile/devices', { body: { devices: [{ id: 'd', name: 'Phone' }] } })
    const { envelope } = await tool({ action: 'mobile' })
    expect(envelope.summary).toBe('Mobile gateway enabled; 1 paired devices.')
  })

  it('enables after a risky confirmation, disables at once and revokes a device as irreversible', async () => {
    route('GET /api/mobile/status', { body: { enabled: false } })
    route('GET /api/mobile/devices', { body: { devices: [{ id: 'd', name: 'Phone', lastSeenAt: '2026-12-20 08:15:30' }] } })
    route('POST /api/mobile/enable', { body: { ok: true } })
    route('POST /api/mobile/disable', { body: { ok: true } })
    route('DELETE /api/mobile/devices/d', { body: { ok: true } })
    const enable = await tool({ action: 'mobile', options: { op: 'enable' } })
    expect(enable.envelope.error).toMatchObject({ code: 'confirmation_required', preview: { class: 'risky', reversible: true } })
    expect(enable.envelope.error.preview.effect).toMatch(/local network.*It can be undone/)
    expect(calls('POST /api/mobile/enable')).toHaveLength(0)
    await tool({ action: 'mobile', options: { op: 'enable' }, confirm: enable.envelope.error.confirmToken })
    expect(calls('POST /api/mobile/enable')).toHaveLength(1)
    expect((await tool({ action: 'mobile', options: { op: 'disable' } })).envelope.ok).toBe(true)
    const revoke = await tool({ action: 'mobile', id: 'd', options: { op: 'revoke' } })
    expect(revoke.envelope.error.preview).toMatchObject({ class: 'irreversible', reversible: false })
    expect(revoke.envelope.error.preview.effect).toContain(`«Phone» (last seen ${clockText('en', '2026-12-20T08:15:00.000Z')})`)
  })

  describe('connecting a phone', () => {
    const asking = (name = 'iPhone', check = '4821') => route('GET /api/mobile/pair-code', { body: { status: 'confirm', code: null, expiresAt: null, device: { name, platform: 'ios', check } } })
    const approved = () => calls('POST /api/mobile/pair-code/approve').length
    beforeEach(() => {
      route('GET /api/mobile/status', { body: { enabled: true } })
      route('GET /api/mobile/devices', { body: { devices: [] } })
      route('GET /api/mobile/pair-code', { body: { status: 'waiting', code: 'K7M29QXA', expiresAt: '2026-12-13T16:00:00.000Z', device: null } })
      route('POST /api/mobile/pair-code/start', { body: { status: 'waiting', code: 'K7M29QXA' } })
      route('POST /api/mobile/pair-code/approve', { body: { status: 'paired' } })
      route('POST /api/mobile/pair-code/cancel', { body: { status: 'denied' } })
    })

    it('shows a short code, then lets in the phone that typed it on the person\'s own yes to its name and number', async () => {
      const form = await connectFormClient(h)
      try {
        const pair = async (args: Record<string, unknown>) => (await call(form.client, 'specrails_integrations', { action: 'mobile', ...args })).envelope
        // Showing a code changes nothing yet: no confirmation.
        expect((await pair({ options: { op: 'pair' } })).data.pairing).toMatchObject({ status: 'waiting', code: 'K7M29QXA' })
        expect(calls('POST /api/mobile/pair-code/start')).toHaveLength(1)
        // Nobody to confirm yet.
        expect((await pair({ options: { op: 'pair_approve' } })).error.code).toBe('conflict')
        asking()
        expect((await pair({})).data.pairing.device).toEqual({ name: 'iPhone', platform: 'ios', check: '4821' })
        form.replies = ['no']
        expect((await pair({ options: { op: 'pair_approve' } })).error).toMatchObject({ code: 'unauthorized', reason: 'declined' })
        expect(form.asked.at(-1)).toMatch(/iPhone.*check number 4821/)
        expect(approved()).toBe(0)
        form.replies = ['yes']
        expect((await pair({ options: { op: 'pair_approve' } })).ok).toBe(true)
        expect(approved()).toBe(1)
        // Declining needs no confirmation.
        expect((await pair({ options: { op: 'pair_cancel' } })).ok).toBe(true)
        expect(calls('POST /api/mobile/pair-code/cancel')).toHaveLength(1)
      } finally { await form.client.close() }
    })

    it('gives no token that would stand for that yes, and says where the person can do it', async () => {
      asking()
      for (const extra of [{}, { dryRun: true }, { confirm: 'x' }]) {
        const { envelope } = await tool({ action: 'mobile', options: { op: 'pair_approve' }, ...extra })
        expect(JSON.stringify(envelope)).not.toContain('confirmToken')
        expect(JSON.stringify(envelope)).toContain('Settings > Mobile')
      }
      expect(approved()).toBe(0)
    })

    it('does not go on with the yes to one phone when another one asks meanwhile', async () => {
      asking()
      const form = await connectFormClient(h)
      try {
        form.replies = ['yes']; form.meanwhile = () => asking('Someone else', '0007')
        const { envelope } = await call(form.client, 'specrails_integrations', { action: 'mobile', options: { op: 'pair_approve' } })
        expect(envelope.error.code).toBe('stale')
        expect(approved()).toBe(0)
      } finally { await form.client.close() }
    })

    it('is never done by an agent of the app: whoever writes to it may be on a lost phone', async () => {
      try {
        for (const agentMode of ['live', 'alone'] as const) {
          Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'conv-1', agentMode, requestProjectId: 'p1' })
          asking()
          for (const op of ['pair', 'pair_approve']) for (const extra of [{}, { dryRun: true }]) {
            const { envelope } = await tool({ action: 'mobile', options: { op }, ...extra })
            expect(envelope.error, `${agentMode} ${op}`).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('Settings > Mobile') })
          }
          // Reading how it is, and turning down who asks, let nobody in; the code on the person's screen is not for the agent.
          route('GET /api/mobile/pair-code', { body: { status: 'waiting', code: 'K7M29QXA', expiresAt: '2026-12-13T16:00:00.000Z', device: null } })
          const read = (await tool({ action: 'mobile' })).envelope
          expect(read.data.pairing).toMatchObject({ status: 'waiting', code: null })
          expect(JSON.stringify(read)).not.toContain('K7M29QXA')
          expect((await tool({ action: 'mobile', options: { op: 'pair_cancel' } })).envelope.ok).toBe(true)
        }
        expect([calls('POST /api/mobile/pair-code/start').length, approved()]).toEqual([0, 0])
      } finally {
        Object.assign(h.ctx, { firstPartyAgent: undefined, originConversationId: undefined, agentMode: undefined, requestProjectId: undefined })
      }
    })
  })
})

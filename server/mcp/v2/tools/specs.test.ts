import { afterAll, afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async original => ({ ...await original<typeof import('../../../auth')>(), loadOrGenerateToken: () => 'specs-v2-test-token' }))

import fs from 'fs'
import os from 'os'
import path from 'path'
import type { AddressInfo } from 'net'
import type { Server } from 'http'
import express from 'express'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createSpecHistory } from '../../../modules/specs/runtime/spec-history'
import { bindSpecHistory } from '../../../modules/specs/runtime/spec-history-binding'
import { resolveTicketStoragePath } from '../../../modules/specs/runtime/ticket-store'
import { createProjectRouter } from '../../../project-router'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb } from '../../../desktop-db'
import type { ProjectContext, ProjectRegistry } from '../../../project-registry'
import { call, createHarness, type Harness } from '../__fixtures__/harness'
import { registerV2Tool } from '../core/registry'
import { approxTokens } from '../core/size-guard'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { v2Catalog } from '../index'
import { criteriaOf, projectSpecState, sourceName, specsTool } from './specs'

// End to end: the MCP tool → loopback HTTP → the real project router (ticket,
// trash, attachment, search, record and bulk routes) on a temp project.

let server: Server
let port = 0
let tmpDir: string
let projectDb: DbInstance
let broadcast: ReturnType<typeof vi.fn>
let h: Harness
let client: Client

function makeContext(): ProjectContext {
  return {
    project: { id: 'p1', slug: 'shop-api', name: 'Shop API', path: tmpDir, db_path: ':memory:', added_at: '', last_seen_at: '' },
    db: projectDb,
    queueManager: { getJobs: vi.fn(() => []), phasesForCommand: vi.fn(() => []) } as any,
    chatManager: { isActive: vi.fn(() => false), forgetSpecDraft: vi.fn(), forgetExploreLifecycle: vi.fn() } as any,
    setupManager: {} as any,
    proposalManager: {} as any,
    specLauncherManager: {} as any,
    ticketWatcher: { notifyDesktopWrite: vi.fn(), start: vi.fn(), close: vi.fn() } as any,
    broadcast: (msg: unknown) => broadcast(msg),
  } as unknown as ProjectContext
}

beforeAll(async () => {
  tmpDir = fs.mkdtempSync(path.join(os.tmpdir(), 'specs-v2-'))
  projectDb = initDb(':memory:')
  const context = makeContext()
  const registry = {
    desktopDb: initDesktopDb(':memory:'),
    getContext: (id: string) => (id === 'p1' ? context : undefined),
    getContextByPath: () => undefined,
    listContexts: () => [context],
    touchProject: () => {},
    getProjectRow: () => context.project,
    listFailedProjects: () => [],
  } as unknown as ProjectRegistry
  const app = express()
  app.use(express.json())
  app.use('/api/projects', createProjectRouter(registry))
  await new Promise<void>((resolve) => { server = app.listen(0, '127.0.0.1', () => resolve()) })
  port = (server.address() as AddressInfo).port
})

afterAll(async () => {
  await new Promise<void>((resolve) => server.close(() => resolve()))
  fs.rmSync(tmpDir, { recursive: true, force: true })
})

beforeEach(async () => {
  for (const name of fs.readdirSync(tmpDir)) fs.rmSync(path.join(tmpDir, name), { recursive: true, force: true })
  broadcast = vi.fn()
  h = createHarness()
  h.ctx.desktopPort = port
  h.ctx.sessionState = { activeProjectId: 'p1', sessionKey: 'session-a' } as never
  registerV2Tool(h.server, h.ctx, specsTool, { catalog: v2Catalog() })
  client = await h.connect()
})

afterEach(() => { vi.restoreAllMocks() })

const specs = (args: Record<string, unknown>) => call(client, 'specrails_specs', args)

async function seed(count: number, fields: (i: number) => Record<string, unknown> = () => ({})): Promise<number[]> {
  const ids: number[] = []
  for (let i = 0; i < count; i++) {
    const res = await fetch(`http://127.0.0.1:${port}/api/projects/p1/tickets`, {
      method: 'POST', headers: { 'content-type': 'application/json' },
      body: JSON.stringify({ title: `Spec ${i}`, description: `Body ${i}`, status: 'todo', priority: 'medium', ...fields(i) }),
    })
    ids.push(((await res.json()) as { ticket: { id: number } }).ticket.id)
  }
  return ids
}

const ref = (id: number) => `spec:shop-api/${id}`
const tokens = (envelope: unknown) => approxTokens(JSON.stringify(envelope))

describe('specrails_specs list and search', () => {
  it('pages with an absolute cursor and no overlap', async () => {
    await seed(23)
    const seen: string[] = []
    let cursor: string | undefined
    let pages = 0
    do {
      const { envelope } = await specs({ action: 'list', limit: 10, ...(cursor ? { cursor } : {}) })
      expect(envelope.ok).toBe(true)
      seen.push(...envelope.data.items.map((item: { ref: string }) => item.ref))
      expect(envelope.page.total).toBe(23)
      cursor = envelope.page.cursor ?? undefined
      pages += 1
    } while (cursor)
    expect(pages).toBe(3)
    expect(new Set(seen).size).toBe(23)
  })

  it('refuses a cursor minted for another query', async () => {
    await seed(3)
    const first = await specs({ action: 'list', limit: 1 })
    const other = await specs({ action: 'list', limit: 1, filter: { priority: 'high' }, cursor: first.envelope.page.cursor })
    expect(other.envelope.error.code).toBe('invalid_input')
  })

  it('names where a Spec came from in words, never the stored hub', async () => {
    await seed(1)
    const listed = await specs({ action: 'list' })
    expect(listed.envelope.data.items[0].source).toBe('app')
    expect(sourceName({ source: 'hub', origin_conversation_id: 'conv-1' })).toBe('mission')
    expect(sourceName({ source: 'mcp' })).toBe('mcp')
  })

  it('filters by status, priority and label', async () => {
    const ids = await seed(6, (i) => ({ priority: i < 2 ? 'high' : 'low', status: i === 5 ? 'done' : 'todo', labels: i % 2 ? ['M2', 'api'] : ['M1'] }))
    const high = await specs({ action: 'list', filter: { priority: 'high' } })
    expect(high.envelope.data.items).toHaveLength(2)
    const labelled = await specs({ action: 'list', filter: { label: 'api' } })
    expect(labelled.envelope.data.items.map((i: { ref: string }) => i.ref).sort()).toEqual([ids[1], ids[3], ids[5]].map(ref).sort())
    const active = await specs({ action: 'list', filter: { status: ['active'] } })
    expect(active.envelope.data.items).toHaveLength(5)
    expect(active.envelope.summary).toMatch(/5 Specs/)
    const bad = await specs({ action: 'list', filter: { status: 'nope' } })
    expect(bad.envelope.error.code).toBe('invalid_input')
    expect(bad.envelope.error.next).toBeUndefined()
    // Deleted specs alone: the list answers with the trash itself; mixed with live statuses it says where they are.
    const trashed = await specs({ action: 'list', filter: { status: ['trashed'] } })
    expect(trashed.envelope).toEqual(expect.objectContaining({ ok: true, data: expect.objectContaining({ items: expect.any(Array) }) }))
    expect(trashed.envelope).toEqual((await specs({ action: 'trash' })).envelope)
    const mixed = await specs({ action: 'list', filter: { status: ['todo', 'trashed'] } })
    expect(mixed.envelope.error.message).toMatch(/specrails_specs\(trash\)/)
    expect(mixed.envelope.error.next).toEqual([expect.objectContaining({ tool: 'specrails_specs', args: { action: 'trash' } })])
  })

  it('keeps a 100-spec page under the summary cap with an absolute cursor', async () => {
    await seed(100, (i) => ({ title: `A long spec title number ${i} that describes a fairly involved change`, labels: ['backend', 'M3', 'api'] }))
    const { envelope } = await specs({ action: 'list', limit: 100 })
    expect(tokens(envelope)).toBeLessThan(1_500)
    const shown = envelope.data.items.length
    expect(shown).toBeLessThan(100)
    expect(envelope.page.truncated).toBe(true)
    const next = await specs({ action: 'list', limit: 100, cursor: envelope.page.cursor })
    expect(next.envelope.data.items[0].ref).not.toBe(envelope.data.items[0].ref)
    const all = new Set([...envelope.data.items, ...next.envelope.data.items].map((i: { ref: string }) => i.ref))
    expect(all.size).toBe(shown + next.envelope.data.items.length)
  })

  it('searches ranked and marks titles untrusted', async () => {
    await seed(3, (i) => ({ title: i === 1 ? 'Checkout uses Stripe' : `Other ${i}` }))
    const { envelope } = await specs({ action: 'search', query: 'stripe' })
    expect(envelope.data.items).toHaveLength(1)
    expect(envelope.untrusted.some((p: string) => matchesPointer(p, '/data/items/0/title'))).toBe(true)
    const missing = await specs({ action: 'search' })
    expect(missing.envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_specs get', () => {
  it('returns the card with its Spec summary, decision state and offers', async () => {
    const [id] = await seed(1, () => ({ description: 'Intro\n\n## Acceptance Criteria\n- one\n- two\n\n## Notes\nx' }))
    const { envelope } = await specs({ action: 'get', ref: ref(id) })
    expect(envelope.ok).toBe(true)
    expect(envelope.data).toMatchObject({ ref: ref(id), status: 'todo', criteria: 2 })
    // A card with no record yet reads as an Intent: a fresh reader checks it before it is saved.
    expect(envelope.data.spec).toMatchObject({ state: 'intent', persisted: false })
    expect(envelope.state.status).toBe('waiting')
    const ids = envelope.state.offers.map((offer: { id: string }) => offer.id)
    expect(ids).toContain('check')
    expect(ids).toContain('open')
    for (const offer of envelope.state.offers) expect(offer.call.tool).toBe('specrails_specs')
    expect(envelope.state.offers.find((o: { id: string }) => o.id === 'check').call.args).toEqual({ action: 'record', ref: ref(id), options: { op: 'check' } })
    expect(envelope.untrusted.some((p: string) => matchesPointer(p, '/data/excerpt'))).toBe(true)
    expect(tokens(envelope)).toBeLessThan(1_500)
  })

  it('detail adds the body and the requested sections', async () => {
    const [id] = await seed(1, () => ({ description: 'Body\n\n## Acceptance Criteria\n- one' }))
    const { envelope } = await specs({ action: 'get', ref: ref(id), view: 'detail', fields: ['criteria', 'attachments'] })
    expect(envelope.data.body).toBe('Body\n\n## Acceptance Criteria\n- one')
    expect(envelope.data.criteria).toEqual(['one'])
    expect(envelope.data.attachments).toEqual([])
    expect(tokens(envelope)).toBeLessThan(10_000)
  })

  it('fails clearly for a missing spec and a bad ref', async () => {
    expect((await specs({ action: 'get', ref: ref(999) })).envelope.error.code).toBe('not_found')
    expect((await specs({ action: 'get', ref: 'spec:shop-api/abc' })).envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_specs create and update', () => {
  it('reads a spec by its title (a named ref): one match is the spec, several a choice, none a hint to list', async () => {
    await specs({ action: 'create', title: 'Add the discount badge', body: 'Badge' })
    await specs({ action: 'create', title: 'Fix the login timeout', body: 'Timeout' })
    await specs({ action: 'create', title: 'Fix the login copy', body: 'Copy' })
    const byName = await specs({ action: 'get', ref: 'spec:shop-api/Add the discount badge' })
    expect(byName.envelope.data.title).toBe('Add the discount badge')
    const bare = await specs({ action: 'get', ref: 'add the DISCOUNT badge' })
    expect(bare.envelope.data.title).toBe('Add the discount badge')
    const several = await specs({ action: 'get', ref: 'Fix the login' })
    expect(several.envelope.error.code).toBe('ambiguous')
    expect(JSON.stringify(several.envelope.error)).toContain('Fix the login copy')
    const none = await specs({ action: 'get', ref: 'Nothing like this' })
    expect(none.envelope.error.code).toBe('not_found')
  })

  it('creates a card from text, read as an Intent until it is saved', async () => {
    const created = await specs({ action: 'create', title: 'Raw', body: 'Exactly this', options: { labels: ['api'], priority: 'high' } })
    expect(created.envelope.ok).toBe(true)
    expect(created.envelope.refs.spec).toMatch(/^spec:shop-api\//)
    expect(created.envelope.data).toMatchObject({ title: 'Raw', priority: 'high', labels: ['api'] })
    expect(created.envelope.state.offers.map((o: { id: string }) => o.id)).toContain('check')
    const titled = await specs({ action: 'create', body: 'Dark mode\nsome notes' })
    expect(titled.envelope.data).toMatchObject({ title: 'Dark mode' })
    const missing = await specs({ action: 'create' })
    expect(missing.envelope.error.code).toBe('invalid_input')
  })

  it('updates fields and labels, and returns an undo call', async () => {
    const [id] = await seed(1, () => ({ labels: ['M1', 'ui'] }))
    const { envelope } = await specs({ action: 'update', ref: ref(id), patch: { title: 'Renamed', status: 'done', addLabels: ['api'] } })
    expect(envelope.ok).toBe(true)
    expect(envelope.data).toMatchObject({ title: 'Renamed', status: 'done', labels: ['M1', 'ui', 'api'] })
    const undo = envelope.data.undo
    expect(undo.args.patch).toMatchObject({ title: 'Spec 0', status: 'todo', labels: ['M1', 'ui'] })
    const back = await specs(undo.args)
    expect(back.envelope.data).toMatchObject({ title: 'Spec 0', status: 'todo', labels: ['M1', 'ui'] })
    const bad = await specs({ action: 'update', ref: ref(id), patch: { colour: 'red' } })
    expect(bad.envelope.error.code).toBe('invalid_input')
    // Rails and milestones are gone: a Spec is built through record.
    for (const patch of [{ rail: 1 }, { milestone: 2 }]) expect((await specs({ action: 'update', ref: ref(id), patch })).envelope.error.code).toBe('invalid_input')
    expect((await specs({ action: 'update', ref: ref(id), patch: {} })).envelope.error.code).toBe('invalid_input')
  })
})

describe('the history of a Spec, over the app\'s own routes', () => {
  let unbind: () => void
  beforeEach(() => {
    const ticketStorePath = () => resolveTicketStoragePath(tmpDir)
    unbind = bindSpecHistory(ticketStorePath, createSpecHistory({ db: projectDb, projectHome: path.join(tmpDir, 'home'), ticketStorePath }))
  })
  afterEach(() => unbind())
  const record = (id: number, options: Record<string, unknown>, more: Record<string, unknown> = {}) => specs({ action: 'record', ref: ref(id), options, ...more })
  const agreed = async (id: number, options: Record<string, unknown>) => {
    const { envelope } = await record(id, options)
    expect(envelope.error?.code, JSON.stringify(envelope)).toBe('confirmation_required')
    return (await record(id, options, { confirm: envelope.error.confirmToken })).envelope
  }

  it('says that a change came through MCP, brings a version back and forgets one', async () => {
    const [id] = await seed(1)
    await specs({ action: 'update', ref: ref(id), patch: { title: 'Renamed' } })
    const { changes } = (await record(id, { op: 'history' })).envelope.data
    expect(changes).toMatchObject([{ op: 'edited', actor: 'person', via: 'mcp', changed: ['title'], current: true }, { op: 'created', actor: 'person', via: 'app', kept: true }])
    const before = changes[1].id as string
    expect((await record(id, { op: 'history', version: before })).envelope.data).toMatchObject({ version: { title: 'Spec 0' }, now: { title: 'Renamed' }, bringBack: { changes: ['title'] } })
    expect(await agreed(id, { op: 'bring_back', version: before })).toMatchObject({ ok: true, data: { ref: ref(id), changes: ['title'] } })
    expect((await specs({ action: 'get', ref: ref(id) })).envelope.data.title).toBe('Spec 0')
    expect((await record(id, { op: 'history' })).envelope.data.changes[0]).toMatchObject({ op: 'brought_back', actor: 'person', via: 'mcp' })
    // There is nothing to go back to in how it is now.
    expect((await record(id, { op: 'bring_back', version: before })).envelope.error.code).toBe('conflict')
    expect(await agreed(id, { op: 'forget_version', version: changes[0].id })).toMatchObject({ ok: true, data: { forgotten: true } })
    expect((await record(id, { op: 'bring_back', version: changes[0].id })).envelope.error.code).toBe('not_found')
    expect(await agreed(id, { op: 'clear_history' })).toMatchObject({ ok: true, data: { cleared: true } })
    expect((await record(id, { op: 'history' })).envelope.data.changes).toMatchObject([{ op: 'cleared' }])
  })
})

describe('specrails_specs bulk_update', () => {
  it('edits a selection, reports skips and undoes per spec', async () => {
    const ids = await seed(3, (i) => ({ priority: i === 0 ? 'high' : 'low' }))
    const { envelope } = await specs({ action: 'bulk_update', refs: [...ids.map(ref), ref(999)], patch: { priority: 'high', addLabels: ['q4'] } })
    expect(envelope.ok).toBe(true)
    expect(envelope.data.changed).toEqual(ids.map(ref))
    expect(envelope.data.skipped).toEqual([{ ref: ref(999), reason: 'not_found' }])
    const undo = await specs(envelope.data.undo.args)
    expect(undo.envelope.data.changed).toHaveLength(3)
    const first = await specs({ action: 'get', ref: ref(ids[0]) })
    expect(first.envelope.data).toMatchObject({ priority: 'high' })
    expect(first.envelope.data.labels).toBeUndefined()
    const second = await specs({ action: 'get', ref: ref(ids[1]) })
    expect(second.envelope.data.priority).toBe('low')
  })

  it('trashes and restores a selection without confirmation (reversible)', async () => {
    const ids = await seed(2)
    const trashed = await specs({ action: 'bulk_update', refs: ids.map(ref), patch: { trash: true } })
    expect(trashed.envelope.data.changed).toEqual(ids.map(ref))
    const list = await specs({ action: 'trash' })
    expect(list.envelope.data.items).toHaveLength(2)
    const restored = await specs(trashed.envelope.data.undo.args)
    expect(restored.envelope.data.changed).toHaveLength(2)
    expect((await specs({ action: 'list' })).envelope.data.items).toHaveLength(2)
  })

  it('merge needs a confirmation bound to the specs, goes stale when they change, then merges', async () => {
    const ids = await seed(3)
    const args = { action: 'bulk_update', refs: [ref(ids[1]), ref(ids[2])], patch: { mergeInto: ref(ids[0]) } }
    const first = await specs(args)
    expect(first.envelope.error.code).toBe('confirmation_required')
    expect(first.envelope.error.preview.effect).toMatch(/Folds 2 Specs/)
    await new Promise((resolve) => setTimeout(resolve, 5))
    await specs({ action: 'update', ref: ref(ids[2]), patch: { title: 'Changed meanwhile' } })
    const stale = await specs({ ...args, confirm: first.envelope.error.confirmToken })
    expect(stale.envelope.error.code).toBe('stale')
    const done = await specs({ ...args, confirm: stale.envelope.error.confirmToken })
    expect(done.envelope.ok).toBe(true)
    expect(done.envelope.data.merged).toEqual([ref(ids[1]), ref(ids[2])])
    const target = await specs({ action: 'get', ref: ref(ids[0]), view: 'detail' })
    expect(target.envelope.data.body).toMatch(/## Merged from #\d+: Changed meanwhile/)
    expect((await specs({ action: 'list' })).envelope.data.items).toHaveLength(1)
  })

  it('reorders by refs order and refuses mixed operations', async () => {
    const ids = await seed(3)
    const { envelope } = await specs({ action: 'bulk_update', refs: [ids[2], ids[0], ids[1]].map(ref), patch: { reorder: true } })
    expect(envelope.data.order).toEqual([ids[2], ids[0], ids[1]].map(ref))
    const listed = await specs({ action: 'list', view: 'detail', options: { sort: 'id' } })
    expect(listed.envelope.data.items.map((i: { order: number }) => i.order)).toEqual([2, 3, 1])
    const dry = await specs({ action: 'bulk_update', refs: ids.map(ref), patch: { status: 'done' }, dryRun: true })
    expect(dry.envelope.data).toMatchObject({ wouldExecute: false, preview: { effect: expect.stringMatching(/3 Specs/) } })
    expect(dry.envelope.data.confirmToken).toBeUndefined()
    const mixed = await specs({ action: 'bulk_update', refs: ids.map(ref), patch: { trash: true, status: 'done' } })
    expect(mixed.envelope.error.code).toBe('invalid_input')
    const perSpec = await specs({ action: 'bulk_update', refs: ids.map(ref), patch: { title: 'x' } })
    expect(perSpec.envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_specs trash, purge, attachments', () => {
  it('delete → restore round trip, purge is always confirmed and stale-checked', async () => {
    const [id, other] = await seed(2)
    const deleted = await specs({ action: 'delete', ref: ref(id) })
    expect(deleted.envelope.data.undo).toEqual({ tool: 'specrails_specs', args: { action: 'restore', ref: ref(id) } })
    expect((await specs({ action: 'restore', ref: ref(id) })).envelope.ok).toBe(true)
    await specs({ action: 'bulk_update', refs: [ref(id), ref(other)], patch: { trash: true } })
    const notTrashed = await specs({ action: 'purge', refs: [ref(id), ref(777)] })
    expect(notTrashed.envelope.error.code).toBe('not_found')
    const ask = await specs({ action: 'purge', refs: [ref(id), ref(other)] })
    expect(ask.envelope.error.code).toBe('confirmation_required')
    expect(ask.envelope.error.preview).toMatchObject({ class: 'irreversible', reversible: false })
    // Restoring and trashing again changes deletedAt: the token no longer matches.
    await specs({ action: 'restore', ref: ref(id) })
    await new Promise((resolve) => setTimeout(resolve, 5))
    await specs({ action: 'delete', ref: ref(id) })
    const stale = await specs({ action: 'purge', refs: [ref(id), ref(other)], confirm: ask.envelope.error.confirmToken })
    expect(stale.envelope.error.code).toBe('stale')
    const done = await specs({ action: 'purge', refs: [ref(id), ref(other)], confirm: stale.envelope.error.confirmToken })
    expect(done.envelope.data.purged).toEqual([ref(id), ref(other)])
    expect((await specs({ action: 'trash' })).envelope.data.items).toHaveLength(0)
  })

  it('copies nothing that is off limits to agents out of its place for one of them', async () => {
    const [id] = await seed(1)
    const link = path.join(tmpDir, 'plain'), home = path.join(tmpDir, 'home')
    fs.mkdirSync(path.join(home, '.ssh'), { recursive: true })
    fs.writeFileSync(path.join(home, '.ssh', 'id_rsa'), 'KEY')
    fs.symlinkSync(path.join(home, '.ssh'), link, 'junction')
    for (const name of ['HOME', 'USERPROFILE']) vi.stubEnv(name, home)
    Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'm1', requestProjectId: 'p1', agentMode: 'live' })
    try {
      for (const file of ['~/.ssh/id_rsa', '~/.specrails/../.ssh/id_rsa', path.join(link, 'id_rsa')]) {
        expect((await specs({ action: 'attach', ref: ref(id), options: { file } })).envelope.error, file).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('off limits to agents') })
      }
      const file = path.join(tmpDir, 'own.txt')
      fs.writeFileSync(file, 'Mine')
      expect((await specs({ action: 'attach', ref: ref(id), options: { file } })).envelope.ok).toBe(true)
    } finally { vi.unstubAllEnvs(); Object.assign(h.ctx, { firstPartyAgent: undefined, originConversationId: undefined, requestProjectId: undefined, agentMode: undefined }) }
  })

  it('attaches a local file and detaches it with confirmation', async () => {
    const [id] = await seed(1)
    const file = path.join(tmpDir, 'notes.txt')
    fs.writeFileSync(file, 'Notes')
    const attached = await specs({ action: 'attach', ref: ref(id), options: { file } })
    expect(attached.envelope.ok).toBe(true)
    expect(attached.envelope.data).toMatchObject({ name: 'notes.txt' })
    const detail = await specs({ action: 'get', ref: ref(id), fields: ['attachments'] })
    expect(detail.envelope.data.attachments[0].ref).toBe(attached.envelope.data.ref)
    const inline = await specs({ action: 'attach', ref: ref(id), options: { file: 'b.txt', base64: Buffer.from('hi').toString('base64') } })
    expect(inline.envelope.ok).toBe(true)
    const ask = await specs({ action: 'detach', ref: attached.envelope.data.ref })
    expect(ask.envelope.error.code).toBe('confirmation_required')
    const done = await specs({ action: 'detach', ref: attached.envelope.data.ref, confirm: ask.envelope.error.confirmToken })
    expect(done.envelope.data.deleted).toBe(true)
    expect((await specs({ action: 'attach', ref: ref(id) })).envelope.error.code).toBe('invalid_input')
  })
})

describe('spec domain projections', () => {
  const row = { id: 'p1', slug: 'shop-api', name: 'Shop API' } as never
  const ticket = (fields: Record<string, unknown> = {}) => ({ id: 7, title: 't', description: '', status: 'todo', priority: 'medium', labels: [], updated_at: 'u1', metadata: {}, ...fields })
  const spec = (summary: Record<string, unknown>, persisted = true) => ({ summary: { id: 7, ...summary }, persisted })
  const offers = (summary: Record<string, unknown>) => projectSpecState(row, ticket(), spec(summary)).offers.map((o) => o.id)

  it('offers what each state of the Spec allows, validated against the catalog', () => {
    expect(offers({ state: 'intent', missing: ['outcome'] })).toEqual(['check', 'auto_check', 'open'])
    expect(offers({ state: 'intent', missing: [], autoCheck: { state: 'running' } })).toEqual(['stop_auto_check', 'open'])
    expect(projectSpecState(row, ticket(), spec({ state: 'intent', missing: ['outcome'] })).recommended).toBe('check')
    expect(offers({ state: 'saved' })).toEqual(['build.alone', 'schedule.tonight', 'discard', 'open'])
    // While its building is being started, there is nothing to start again.
    expect(offers({ state: 'saved', starting: 'live' })).toEqual(['open'])
    expect(projectSpecState(row, ticket(), spec({ state: 'saved', starting: 'live' })).status).toBe('running')
    expect(offers({ state: 'building' })).toEqual(['state', 'open'])
    expect(offers({ state: 'stopped', stop: { rule: 'budget', reason: 'Out of time.', at: '2026-12-19T10:00:00Z' } })).toEqual(['build.alone', 'schedule.tonight', 'build.live', 'limit.raise', 'discard', 'open'])
    expect(offers({ state: 'delivered' })).toEqual(['close', 'open'])
    // What only the person can give comes first, and says which of them it needs to know.
    expect(offers({ state: 'delivered', toFillIn: 1 })).toEqual(['filled_in', 'close', 'open'])
    expect(projectSpecState(row, ticket(), spec({ state: 'delivered', toFillIn: 1 })).offers[0]).toMatchObject({ call: { args: { ref: 'spec:shop-api/7', options: { op: 'filled_in' } } }, needs: ['options.decision'] })
    expect(offers({ state: 'discarded' })).toEqual(['restore', 'open'])
    expect(offers({ state: 'closed' })).toEqual(['open'])
    const stopped = projectSpecState(row, ticket(), spec({ state: 'stopped', stop: { rule: 'noProgress', reason: 'No progress.', at: '2026-12-19T10:00:00Z' } }))
    expect(stopped.status).toBe('needs_you')
    expect(stopped.hold).toMatchObject({ kind: 'stopped', code: 'noProgress' })
    // No record could be read: the board's status, and the Spec to open.
    const unread = projectSpecState(row, ticket({ status: 'in_progress' }), null)
    expect(unread.status).toBe('running')
    expect(unread.offers.map((o) => o.id)).toEqual(['open'])
    for (const state of ['intent', 'saved', 'building', 'stopped', 'delivered', 'closed', 'discarded']) {
      const input = projectSpecState(row, ticket(), spec({ state, missing: [], toFillIn: 1, stop: { rule: 'budget', reason: 'r', at: 'a' } }))
      for (const offer of input.offers) expect(v2Catalog().policyFor(offer.call.tool, String(offer.call.args.action), offer.call.args), `${state}:${offer.id}`).not.toBeNull()
    }
  })

  it('says why the rail of one that is built alone is at rest, and offers to try again now', () => {
    const at = (standing: string, wait?: object, state = 'building') => projectSpecState(row, ticket(), spec({ state, standing, wait })), wait = { since: '2026-12-22T01:00:00Z', next: new Date(Date.now() + 900_000).toISOString() }
    expect(at('paused-quota', wait)).toMatchObject({ status: 'blocked', hold: { kind: 'quota', resumeAt: wait.next }, offers: [{ id: 'retry' }, { id: 'state' }, { id: 'open' }], recommended: 'state' })
    expect(at('paused-signin', { since: wait.since })).toMatchObject({ status: 'needs_you', hold: { kind: 'signin' }, recommended: 'retry' })
    // A limit resets or is raised, and a place gets free: trying again changes nothing.
    expect([at('paused-limit'), at('queued')].map(({ offers }) => offers.map(({ id }) => id))).toEqual([['state', 'open'], ['state', 'open']])
    expect([at('queued'), at('working')].map(({ status, hold }) => [status, hold?.kind])).toEqual([['queued', 'capacity'], ['running', undefined]])
    // Delivered it is, whatever its checks do, and it can wait too for whoever puts them right.
    expect([at('watching-ci', undefined, 'delivered').status, at('paused-signin', { since: wait.since }, 'delivered').status]).toEqual(['delivered', 'needs_you'])
    expect(at('paused-signin', { since: wait.since }, 'delivered').offers.map(({ id }) => id)).toEqual(['retry', 'close', 'open'])
  })

  it('offers the yes of the person to an Intent as its card stands, and what only they can answer before it', () => {
    const intent = (stage: string) => projectSpecState(row, ticket(), spec({ state: 'intent', missing: [], intent: { stage, version: `v-${stage}` } })), ids = (stage: string) => intent(stage).offers.map(({ id }) => id)
    expect([ids('ready'), intent('ready').recommended]).toEqual([['agree.live', 'agree.alone', 'agree.save', 'auto_check', 'open'], 'agree.live'])
    expect(intent('ready').offers[1]!.call.args).toEqual({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'agree', then: 'alone' } })
    for (const stage of ['unread', 'failed']) expect([ids(stage), intent(stage).recommended]).toEqual([['agree.live', 'agree.alone', 'agree.save', 'check', 'auto_check', 'open'], 'agree.live'])
    expect([ids('asks'), intent('asks').recommended]).toEqual([['answer', 'auto_check', 'open'], 'answer'])
    expect(ids('incomplete')).toEqual(['check', 'auto_check', 'open'])
    // And what comes after it, while there is somebody to write it and nobody does yet.
    const more = (rest: object, over: object = {}) => projectSpecState(row, ticket(), spec({ state: 'intent', missing: [], intent: { stage: 'ready', version: 'v' }, rest, ...over })).offers
    for (const state of ['offered', 'failed']) expect(more({ state }).find(({ id }) => id === 'define_later')!.call.args).toEqual({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'define_later' } })
    for (const offers of [more({ state: 'writing' }), more({ state: 'offered' }, { autoCheck: { state: 'running' } })]) expect(offers.map(({ id }) => id)).not.toContain('define_later')
    // What was offered of the one they saw does not hold for another one.
    expect(JSON.stringify(intent('ready').versionFacts)).not.toBe(JSON.stringify(intent('asks').versionFacts))
    expect(offers({ state: 'building', undoable: true })).toEqual(['state', 'undo', 'open'])
    for (const { call } of intent('unread').offers) expect(v2Catalog().policyFor(call.tool, String(call.args.action), call.args)).not.toBeNull()
  })

  it('changes the version with the card and the Spec', () => {
    const a = projectSpecState(row, ticket(), spec({ state: 'intent' }))
    const b = projectSpecState(row, ticket({ updated_at: 'u2' }), spec({ state: 'intent' }))
    const c = projectSpecState(row, ticket(), spec({ state: 'saved' }))
    expect(JSON.stringify(a.versionFacts)).not.toBe(JSON.stringify(b.versionFacts))
    expect(JSON.stringify(a.versionFacts)).not.toBe(JSON.stringify(c.versionFacts))
  })

  it('parses criteria', () => {
    expect(criteriaOf('x\n## Acceptance Criteria\n- [ ] a\n* b\n1. c\n## Next\n- d')).toEqual(['a', 'b', 'c'])
  })
})

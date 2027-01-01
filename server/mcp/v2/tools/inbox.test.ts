import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'v2-wp2-inbox-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { registerV2Surface, v2Catalog } from '../index'
import { approxTokens } from '../core/size-guard'
import { buildDecisionState } from '../core/decision-state'
import { clockText, translator } from '../core/lang'
import { wordsNow } from '../core/schedule'
import { readInboxDismissals } from '../../../mobile/mobile-inbox'
import type { InboxItem } from '../../../modules/inbox'
import { projectHomeDir } from '../../../install-config-path'
import { acceptCriteria, amend, applyReaderPass, applyReview, registerProof, saveSpec, startBuilding, stopBuilding, type SpecMode } from '../../../modules/specs/domain/spec-record'
import { changeSpec, specHash } from '../../../modules/specs/runtime/spec-records'
import { writeSpecChain } from '../../../modules/specs/runtime/spec-record-store'
import { storeVerification } from '../../../modules/harness/runtime/spec-workspace'
import { readRailState, resetRailState, writeRailState } from '../../../modules/harness/runtime/rail-supervisor'
import { presentIntent } from '../../../modules/harness/runtime/intent-service'
import { closeReading } from '../../../modules/specs/domain/intent-card'
import type { BuildEnv } from '../../../modules/harness/runtime/build-service'
import { compareUrgency, inboxStateInput, leanItem, snoozeUntil, subjectRefOf } from './inbox'
import { manyProjects, startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'
import type { DbInstance } from '../../../db'
import { allAccepted } from '../../../modules/accepted-commands/__fixtures__/all-accepted'
import { PERSON } from '../../../modules/specs/domain/spec-history'
import { getAdapter } from '../../../providers'

// specrails_inbox over the REAL inbox route, project databases and Spec records
// (fake desktop, a temporary Specrails home), so every item, hold and offer comes
// from the app's own projection and the harness's own rules.

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

let h: Harness
let desktop: FakeDesktop
let client: Client
let blog: DbInstance
let home: string

/** The folder of a project, with its board in it, where the app reads it: a Spec whose card is not on it waits for nobody. */
const repoOf = (slug: string): string => path.join(home, 'repos', slug)
function envOf(slug: string): BuildEnv {
  const projectHome = projectHomeDir(slug)
  fs.mkdirSync(path.join(repoOf(slug), '.specrails'), { recursive: true })
  return { projectHome, ticketStorePath: path.join(repoOf(slug), '.specrails', 'local-tickets.json'), projectChecks: () => ({ checks: [], setup: [] }), commands: allAccepted,
    verification: { verify: vi.fn(), baseline: vi.fn(), identify: vi.fn(async () => 'content') } } as unknown as BuildEnv
}
function spec(env: BuildEnv, conversationId: string, mode: SpecMode | null = 'alone', title = `Spec of ${conversationId}`): number {
  const id = presentIntent(PERSON, env, { conversationId }, { title, problem: 'P', outcome: 'O', criteria: [{ text: 'It lists the orders.' }, { text: 'It looks tidy.', kind: 'judgement' }] }, 'person').record.id
  changeSpec(PERSON, env, id, (record, at) => { const saved = saveSpec(applyReaderPass(acceptCriteria(record, undefined, at), [], text => text, at), at); return mode ? startBuilding(saved, mode, at, conversationId) : saved })
  return id
}
function stopped(env: BuildEnv, conversationId: string, title?: string): number {
  const id = spec(env, conversationId, 'alone', title)
  changeSpec(PERSON, env, id, (record, at) => stopBuilding(record, { rule: 'budget', reason: 'The 240 minutes of work set for this Spec are used up.' }, at))
  return id
}
/** A Spec built alone whose rail waits, and asks the person for all that wait for the same. */
function asking(env: BuildEnv, conversationId: string, asks: { why: 'signin' | 'engine'; of: string; said: string }): number {
  const id = spec(env, conversationId)
  resetRailState(env, id)
  writeRailState(env, id, { ...readRailState(env, id)!, asks: { ...asks, since: ago(HOUR) } })
  return id
}
function amendment(env: BuildEnv, conversationId: string): { id: number; amendmentId: string } {
  const id = spec(env, conversationId, 'live')
  const asked = changeSpec(PERSON, env, id, (record, at) => { const out = amend(record, { change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.', reason: 'Unpaid orders are drafts.', by: 'agent' }, 'live', at); return { record: out.record, value: out.amendment.id } })
  return { id, amendmentId: asked.value! }
}
function deliveryWaiting(env: BuildEnv, conversationId: string): number {
  const id = spec(env, conversationId, 'live')
  changeSpec(PERSON, env, id, (record, at) => applyReview(registerProof(registerProof(record, { criterionId: 'C1', kind: 'test', command: { repositoryId: 'main', command: 'npm', args: ['test'] } }, at), { criterionId: 'C2', kind: 'note', note: 'Look at it.' }, at),
    { kind: 'full', candidateHash: 'hash-1', summary: 'Reviewed.', findings: [] }, at).record)
  storeVerification(env.projectHome, id, { standing: { candidateHash: 'hash-1', deliverable: true, status: 'passed' } as never })
  return id
}
/** An Intent of a mission that is there, read, and with what it still asks. */
function intent(env: BuildEnv, conversationId: string, openQuestions: Array<{ question: string; options?: Array<{ text: string }> }> = []): number {
  h.db.prepare("INSERT INTO agent_conversations (id, title, model, provider) VALUES (?, ?, 'sonnet', 'claude')").run(conversationId, conversationId)
  const { record: { id } } = presentIntent(PERSON, env, { conversationId }, { title: 'Export the customers', problem: 'P', outcome: 'O', criteria: [{ text: 'There is an Export button.' }], openQuestions }, 'person')
  changeSpec(PERSON, env, id, (record, at) => closeReading(applyReaderPass(record, [], specHash, at), specHash, at))
  return id
}

let shop: BuildEnv, blogEnv: BuildEnv
let ids: { stopped: number; amendment: number; amendmentId: string; delivery: number }

function seedMixed() {
  const stoppedId = stopped(shop, 'conv-stop')
  const asked = amendment(shop, 'conv-amend')
  const delivery = deliveryWaiting(blogEnv, 'conv-deliver')
  // An app-wide limit: the first project speaks for it, so it is listed once.
  desktop.caps = [{ scope: 'desktop', period: 'week', budgetUsd: 20, spentUsd: 21, exhausted: true, resetsAt: '2026-12-21T00:00:00.000Z' }] as never
  ids = { stopped: stoppedId, amendment: asked.id, amendmentId: asked.amendmentId, delivery }
}

beforeEach(async () => {
  home = fs.mkdtempSync(path.join(os.tmpdir(), 'v2-inbox-'))
  vi.stubEnv('SPECRAILS_REGISTRY_HOME', home)
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: repoOf('shop-api') }, { id: 'p2', slug: 'blog', name: 'Blog', path: repoOf('blog') }] })
  desktop = await startDesktop(h)
  blog = desktop.dbs.get('p2')!
  shop = envOf('shop-api')
  blogEnv = envOf('blog')
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
})
afterEach(async () => {
  await client.close(); await desktop.close()
  vi.unstubAllEnvs()
  fs.rmSync(home, { recursive: true, force: true })
})

const inbox = (args: Record<string, unknown>) => call(client, 'specrails_inbox', args)
const itemRef = (projectId: string, kind: string, id: string | number) => `inbox:${projectId}:${kind}:${id}`

describe('specrails_inbox(list)', () => {
  it('lists every kind, most urgent first, lean, with the domain offers and the recommended one', async () => {
    seedMixed()
    const { envelope, isError } = await inbox({ action: 'list' })
    expect(isError).toBe(false)
    expect(envelope.data.total).toBe(4)
    expect(envelope.data.items.map((item: { kind: string }) => item.kind)).toEqual(['amendment', 'delivery', 'stopped', 'limit'])
    expect(envelope.data.byKind).toEqual({ amendment: 1, delivery: 1, stopped: 1, limit: 1 })
    const [asked, delivery, stop] = envelope.data.items
    expect(asked).toMatchObject({ ref: itemRef('p1', 'amendment', `${ids.amendment}:${ids.amendmentId}`), project: 'shop-api', subject: `spec:shop-api/${ids.amendment}`, detail: 'Unpaid orders are drafts.' })
    expect(asked.choices.map((choice: { id: string }) => choice.id)).toEqual(['amendment.accept', 'amendment.reject'])
    expect(delivery).toMatchObject({ project: 'blog', subject: `spec:blog/${ids.delivery}`, status: 'ready_for_review' })
    expect(delivery.choices[0]).toMatchObject({ id: 'deliver', recommended: true })
    expect(stop).toMatchObject({ rule: 'budget', detail: 'The 240 minutes of work set for this Spec are used up.', subject: `spec:shop-api/${ids.stopped}` })
    expect(stop.why).toBeUndefined()
    expect(stop.choices.map((choice: { id: string }) => choice.id)).toContain('limit.raise')
    expect(envelope.summary).toMatch(/^4 things need the person/)
    // Nothing of the old world: no runs, loops, reviews or questions.
    expect(JSON.stringify(envelope.data)).not.toMatch(/"kind":"(question|review|failed|blocked|budget)"|run:|open-run/)
  })

  it('detail carries each item\'s full DecisionState and what it is about', async () => {
    seedMixed()
    const { envelope } = await inbox({ action: 'list', view: 'detail', filter: { kind: ['amendment', 'limit'] } })
    const [asked, limit] = envelope.data.items
    expect(asked).toMatchObject({ projectId: 'p1', projectName: 'Shop API', mission: 'mission:conv-amend', amendment: { id: ids.amendmentId, change: 'changed', criterionId: 'C1', text: 'It lists the paid orders.' }, state: { status: 'needs_you' } })
    expect(limit).toMatchObject({ projectId: 'p1', limit: { scope: 'desktop', period: 'week', limitUsd: 20, spentUsd: 21 }, state: { status: 'blocked' } })
    expect(limit.state.hold.reason).toBe(`The app-wide weekly spend limit is reached: 21.00 of 20.00 USD; it resets ${clockText('en', '2026-12-21T00:00:00.000Z')}.`)
  })

  it('says in their language what to put right when the agent of a Spec could not work', async () => {
    seedMixed()
    changeSpec(PERSON, shop, ids.stopped, (record, at) => startBuilding(record, 'alone', at, 'conv-stop'))
    changeSpec(PERSON, shop, ids.stopped, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'Its agent has no session.', code: 'signin' }, at))
    const { envelope } = await inbox({ action: 'list', filter: { kind: 'stopped' }, lang: 'es' })
    expect(envelope.data.items[0].why).toMatch(/^Su agente no podía trabajar: tu proveedor de IA te pide que inicies sesión\./)
  })

  it('reads several projects at once, and filters by project and kind', async () => {
    seedMixed()
    expect((await inbox({ action: 'list', filter: { project: ['shop-api', 'blog'] } })).envelope.data.total).toBe(4)
    expect((await inbox({ action: 'list', filter: { project: 'blog' } })).envelope.data.items.map((item: { kind: string }) => item.kind)).toEqual(['delivery'])
    expect((await inbox({ action: 'list', filter: { kind: 'stopped' } })).envelope.data.total).toBe(1)
  })

  it('lists a chain Specrails held with its reason, and opens it by its chain ref', async () => {
    const a = spec(shop, 'conv-a', null), b = spec(shop, 'conv-b', null)
    writeSpecChain(shop.projectHome, { id: 'K1', name: 'Checkout', specs: [a, b], state: 'held', heldReason: 'The machine has no room for another build.', createdAt: ago(HOUR), updatedAt: ago(HOUR / 2) } as never)
    const listed = (await inbox({ action: 'list' })).envelope.data.items
    expect(listed).toEqual([expect.objectContaining({ kind: 'chain', subject: 'chain:shop-api/K1', why: expect.stringContaining('The machine has no room for another build.') })])
    expect(listed[0].choices.map((choice: { id: string }) => choice.id)).toEqual(['chain.launch', 'chain.dissolve'])
    const { envelope } = await inbox({ action: 'open', ref: 'chain:shop-api/K1' })
    expect(envelope).toMatchObject({ ok: true, data: { chain: { id: 'K1', standing: 'held' } }, refs: { subject: 'chain:shop-api/K1' } })
  })

  it('asks the person to sign in to an engine by its name and with what to type for it, never with what it answered', async () => {
    const id = asking(shop, 'conv-out', { why: 'signin', of: 'claude', said: 'API Error: 401 {"type":"authentication_error"}' })
    const { envelope } = await inbox({ action: 'list' }), [item] = envelope.data.items
    expect(item).toMatchObject({ ref: itemRef('p1', 'engine', 'claude'), kind: 'engine', status: 'needs_you', title: 'Claude Code', subject: `spec:shop-api/${id}`, choices: [{ id: 'engine.retry', recommended: true }] })
    expect(item.why).toContain('claude auth login')
    expect(JSON.stringify(envelope)).not.toContain('authentication_error')
    expect(envelope.summary).toContain('Sign-in needed · Claude Code')
    expect((await inbox({ action: 'list', filter: { kind: 'engine' } })).envelope.data.total).toBe(1)
    // What it answered is in the detail, as what others said.
    const opened = (await inbox({ action: 'open', ref: item.ref })).envelope
    expect(opened).toMatchObject({ data: { engine: { of: 'claude', why: 'signin', command: 'claude auth login' }, detail: 'API Error: 401 {"type":"authentication_error"}' }, state: { hold: { kind: 'signin' }, offers: [{ id: 'engine.retry' }, { id: 'open' }] } })
    expect(opened.untrusted).toContain('/data/detail')
    expect(opened.summary).toMatch(/Sign-in needed.+Claude Code/)
  })

  it('says of git, and of an engine that fails, what was said: there is nothing better to say', async () => {
    asking(shop, 'conv-key', { why: 'signin', of: 'git', said: 'gpg failed to sign the data' })
    asking(blogEnv, 'conv-broken', { why: 'engine', of: 'codex', said: 'spawn codex ENOENT' })
    const { items } = (await inbox({ action: 'list' })).envelope.data
    expect(Object.fromEntries(items.map((item: { title: string; why: string }) => [item.title, item.why]))).toEqual({ Git: 'gpg failed to sign the data', [getAdapter('codex').displayName]: 'spawn codex ENOENT' })
    expect((await inbox({ action: 'list', lang: 'es', filter: { project: 'shop-api' } })).envelope.summary).toContain('Git te necesita')
  })

  it('says so when nothing waits', async () => {
    const { envelope } = await inbox({ action: 'list' })
    expect(envelope.data).toMatchObject({ items: [], total: 0 })
    expect(envelope.summary).toBe('Nothing needs the person right now.')
  })

  it('pages with a cursor and stays small at many items', async () => {
    for (let i = 0; i < 30; i++) stopped(shop, `conv-${i}`, `Spec number ${i}`)
    const first = await inbox({ action: 'list' })
    expect(first.envelope.data.total).toBe(30)
    // At most the default page, fewer when the size guard trims it; the cursor goes on from there.
    expect(first.envelope.data.items.length).toBeGreaterThan(0)
    expect(first.envelope.data.items.length).toBeLessThanOrEqual(8)
    const next = await inbox({ action: 'list', cursor: first.envelope.page.cursor })
    const refs = [...first.envelope.data.items, ...next.envelope.data.items].map((item: { ref: string }) => item.ref)
    expect(new Set(refs).size).toBe(refs.length)
    expect(next.envelope.data.items.length).toBeGreaterThan(0)
    expect(approxTokens(first.text)).toBeLessThanOrEqual(1500)
  })
})

describe('specrails_inbox(open)', () => {
  it('opens one item with its state and refs; a spec ref finds its most urgent item', async () => {
    seedMixed()
    const { envelope } = await inbox({ action: 'open', ref: itemRef('p1', 'stopped', ids.stopped) })
    expect(envelope).toMatchObject({ ok: true, data: { kind: 'stopped', stop: { rule: 'budget' } }, state: { status: 'needs_you' }, refs: { subject: `spec:shop-api/${ids.stopped}`, mission: 'mission:conv-stop' } })
    expect(envelope.untrusted).toEqual(expect.arrayContaining(['/data/stop/reason']))
    const bySpec = await inbox({ action: 'open', ref: `spec:shop-api/${ids.amendment}` })
    expect(bySpec.envelope.data.kind).toBe('amendment')
  })

  it('answers not_found with the current items as choices', async () => {
    seedMixed()
    const { envelope } = await inbox({ action: 'open', ref: 'inbox:p1:stopped:999' })
    expect(envelope.error.code).toBe('not_found')
    expect(envelope.error.choices.length).toBe(4)
  })

  it('needs ref', async () => {
    expect((await inbox({ action: 'open' })).envelope.error.code).toBe('invalid_input')
  })
})

describe('specrails_inbox(snooze / done)', () => {
  it('done hides an item until its version changes; undo brings it back; includeDismissed shows it', async () => {
    seedMixed()
    const ref = itemRef('p1', 'stopped', ids.stopped)
    expect((await inbox({ action: 'done', ref })).envelope.summary).toMatch(/Marked done/)
    expect((await inbox({ action: 'list' })).envelope.data).toMatchObject({ total: 3, dismissed: 1 })
    const all = await inbox({ action: 'list', options: { includeDismissed: true } })
    expect(all.envelope.data.items.find((item: { ref: string }) => item.ref === ref).dismissed.kind).toBe('done')
    // A new stop re-arms it.
    changeSpec(PERSON, shop, ids.stopped, (record, at) => startBuilding(record, 'alone', at, 'conv-stop'))
    changeSpec(PERSON, shop, ids.stopped, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, new Date(Date.parse(at) + 1000).toISOString()))
    expect((await inbox({ action: 'list' })).envelope.data.total).toBe(4)
    await inbox({ action: 'done', ref })
    expect((await inbox({ action: 'done', ref, options: { undo: true } })).envelope.data.restored).toBe(true)
    expect((await inbox({ action: 'list' })).envelope.data.total).toBe(4)
  })

  it('done refuses a state the person did not see (options.version), a snooze does not care', async () => {
    seedMixed()
    const ref = itemRef('p1', 'stopped', ids.stopped)
    const seen = (await inbox({ action: 'open', ref })).envelope.state.version
    changeSpec(PERSON, shop, ids.stopped, (record, at) => startBuilding(record, 'alone', at, 'conv-stop'))
    changeSpec(PERSON, shop, ids.stopped, (record, at) => stopBuilding(record, { rule: 'noProgress', reason: 'The same failure three times.' }, new Date(Date.parse(at) + 1000).toISOString()))
    expect((await inbox({ action: 'done', ref, options: { version: seen } })).envelope.error.code).toBe('stale')
    expect(readInboxDismissals(h.db)).toEqual({})
    const current = (await inbox({ action: 'open', ref })).envelope.state.version
    expect((await inbox({ action: 'done', ref, options: { version: current } })).envelope.ok).toBe(true)
    expect((await inbox({ action: 'snooze', ref: itemRef('p1', 'amendment', `${ids.amendment}:${ids.amendmentId}`), until: '1h', options: { version: 'older' } })).envelope.ok).toBe(true)
  })

  it('snoozes until a time (relative forms too) and refuses a past one', async () => {
    seedMixed()
    const ref = itemRef('p1', 'amendment', `${ids.amendment}:${ids.amendmentId}`)
    const { envelope } = await inbox({ action: 'snooze', ref, until: '3h' })
    expect(envelope.data.dismissed.kind).toBe('snooze')
    expect(Object.keys(readInboxDismissals(h.db))).toEqual([`p1:amendment:${ids.amendment}:${ids.amendmentId}`])
    expect((await inbox({ action: 'list' })).envelope.data.items[0].kind).toBe('delivery')
    expect((await inbox({ action: 'snooze', ref, until: '2001-01-01T00:00:00Z' })).envelope.error.code).toBe('invalid_input')
    expect((await inbox({ action: 'snooze', ref })).envelope.error.code).toBe('invalid_input')
  })

  it('parses snooze times', () => {
    const now = new Date('2026-11-21T10:00:00.000Z')
    expect(snoozeUntil('1h', now)).toBe('2026-11-21T11:00:00.000Z')
    expect(snoozeUntil('30m', now)).toBe('2026-11-21T10:30:00.000Z')
    expect(snoozeUntil('2026-11-22T00:00:00Z', now)).toBe('2026-11-22T00:00:00.000Z')
    expect(snoozeUntil('2026-11-20T00:00:00Z', now)).toBeNull()
    expect(snoozeUntil('later', now)).toBeNull()
    expect(snoozeUntil('tomorrow', now)).toBe(new Date(2026, 10, 22, 9).toISOString())
  })
})

describe('specrails_inbox(act)', () => {

  it('an Intent waits for the person\'s yes, given from here as from its own card', async () => {
    const id = intent(shop, 'conv-define'), ref = itemRef('p1', 'intent', id)
    const [listed] = (await inbox({ action: 'list' })).envelope.data.items
    expect(listed).toMatchObject({ ref, kind: 'intent', status: 'needs_you', subject: `spec:shop-api/${id}`, why: 'It is ready and waits for your yes.' })
    expect(listed.choices.map((choice: { id: string }) => choice.id)).toEqual(['agree.live', 'agree.alone', 'agree.save', 'auto_check'])
    expect(listed.choices[0]).toMatchObject({ recommended: true })
    const foreseen = { version: 'v1', specs: [{ id, title: 'Export the customers', criteria: [{ text: 'There is an Export button.' }] }], took: [], careful: [], setAside: [] }
    desktop.on('GET', new RegExp(`/projects/p1/tickets/${id}/record/agree`), foreseen)
    const asked = await inbox({ action: 'act', ref, offerId: 'agree.save' })
    expect(asked.envelope.error).toMatchObject({ code: 'confirmation_required', preview: { effect: expect.stringContaining('There is an Export button.') } })
    desktop.on('POST', `/projects/p1/tickets/${id}/record/agree`, { record: { id, title: 'Export the customers', state: 'saved' }, summary: { id, title: 'Export the customers', state: 'saved' }, version: 'v1', then: 'save' })
    expect((await inbox({ action: 'act', ref, offerId: 'agree.save', confirm: asked.envelope.error.confirmToken })).envelope.ok).toBe(true)
    expect(desktop.calls.find((sent) => sent.method === 'POST')?.body).toMatchObject({ then: 'save', seen: 'v1' })
  })

  it('an Intent that asks is answered from here, the question it asked and no other', async () => {
    const id = intent(shop, 'conv-define', [{ question: 'Who may export?', options: [{ text: 'Everybody' }, { text: 'The owner' }] }]), ref = itemRef('p1', 'intent', id)
    const { envelope: { data, state } } = await inbox({ action: 'open', ref })
    expect(data).toMatchObject({ detail: 'Who may export?', intent: { stage: 'asks', asks: 1, first: { asked: 'Who may export?', options: ['Everybody', 'The owner'] } } })
    expect(state).toMatchObject({ hold: { kind: 'question' }, recommended: 'answer' })
    expect(state.offers.map((offer: { id: string }) => offer.id)).toEqual(['answer', 'auto_check', 'open'])
    desktop.on('PUT', `/projects/p1/tickets/${id}/record/intent/item`, { record: { id, state: 'intent' }, summary: { id, state: 'intent', intent: { stage: 'unread', version: 'v2' } } })
    expect((await inbox({ action: 'act', ref, offerId: 'answer', options: { answer: 'The owner' } })).envelope.ok).toBe(true)
    expect(desktop.calls.find((sent) => sent.method === 'PUT')?.body).toEqual({ question: 0, asked: 'Who may export?', answer: 'The owner' })
    expect((await inbox({ action: 'act', ref })).envelope.data.question).toBe('Export the customers — Who may export?')
  })

  it('tries an engine again from here, for all that wait for it, and whoever waits for the Spec is told that it asks and what to run', async () => {
    const id = asking(shop, 'conv-out', { why: 'signin', of: 'claude', said: '401' }), ref = `spec:shop-api/${id}`
    // Nothing had been told of this Spec since the app was opened: how it stands is read where it is kept.
    const waited = await call(client, 'specrails_wait', { action: 'until', refs: [ref] })
    expect(waited.envelope.data).toMatchObject({ timedOut: false, fired: [{ ref, status: 'needs_you', needs: 'blocked', reason: 'Waiting for you to sign in.', next: { tool: 'specrails_specs', args: { action: 'record', ref, options: { op: 'retry' } } } }] })
    desktop.on('POST', `/projects/p1/tickets/${id}/build/retry`, { retrying: 'claude' })
    const acted = await inbox({ action: 'act', ref: itemRef('p1', 'engine', 'claude'), offerId: 'engine.retry' })
    expect(acted.envelope).toMatchObject({ ok: true, data: { retrying: 'claude' }, summary: 'Retrying…' })
    expect(desktop.calls.at(-1)).toMatchObject({ method: 'POST', path: `/projects/p1/tickets/${id}/build/retry` })
  })

  it('refuses an unknown offer and a stale version', async () => {
    seedMixed()
    const ref = itemRef('p1', 'stopped', ids.stopped)
    const unknown = await inbox({ action: 'act', ref, offerId: 'merge' })
    expect(unknown.envelope.error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('build.alone') })
    const stale = await inbox({ action: 'act', ref, offerId: 'discard', options: { version: '0000000000000000' } })
    expect(stale.envelope.error.code).toBe('stale')
    expect(stale.envelope.error.state.offers.length).toBeGreaterThan(0)
  })

  it('needs a ref; without an offerId the item is a menu of its one-click offers', async () => {
    expect((await inbox({ action: 'act', offerId: 'x' })).envelope.error.code).toBe('invalid_input')
    seedMixed()
    const { envelope } = await inbox({ action: 'act', ref: itemRef('p2', 'delivery', ids.delivery) })
    expect(envelope.ok).toBe(true)
    expect(envelope.data.choices[0]).toMatchObject({ id: 'deliver', recommended: true })
  })
})

describe('inbox projection against the domain', () => {
  const t = translator('en')
  const env = { translate: t, policyFor: v2Catalog().policyFor, confirmAboveUsd: 0.5 }
  const item = (over: Partial<InboxItem>): InboxItem => ({ id: 'p1:stopped:7', projectId: 'p1', projectName: 'Shop', kind: 'stopped', title: 'Spec', detail: null, at: '2026-11-21T10:00:00.000Z', version: 'v', action: 'open-spec', subjectId: '7', specId: 7, conversationId: 'conv-1', ...over })

  it('what waits of the schedule says what to do with it, in the language of the person, and what it recommends', () => {
    const START = '2026-12-25T22:30:00.000Z', END = '2026-12-26T06:00:00.000Z', list = { groupId: 'g1', startsAt: START, endsAt: END, count: 2 }
    const waits = (schedule: object, kind: 'missing' | 'left' = 'missing') => item({ id: `p1:${kind}:g1`, kind, action: 'open-schedule', subjectId: 'g1', schedule: { ...list, ...schedule } as never })
    const state = (entry: InboxItem, lang: 'en' | 'es' = 'en') => buildDecisionState(inboxStateInput(entry, 'shop', translator(lang), null, () => wordsNow(translator(lang), lang)), { ...env, translate: translator(lang) })
    const missing = waits({ why: 'missing', lack: { code: 'signin', detail: 'Claude', person: true, since: START } })
    const over = waits({ why: 'over', halfway: 1 }, 'left'), spend = waits({ why: 'spend', usd: 20 }), same = waits({ why: 'sameCause' })
    expect([missing, over, spend, same].map(entry => state(entry).offers.map(({ id }) => id))).toEqual([['check', 'see'], ['tonight_all', 'now', 'see'], ['raise', 'see'], ['see', 'go_on']])
    expect([missing, over, same].map(entry => state(entry).recommended)).toEqual([undefined, 'tonight_all', 'see'])
    expect(state(spend).hold?.reason).toContain('$20'); expect(state(missing, 'es').hold?.reason).toContain('Claude')
    for (const entry of [missing, over, spend, same]) expect(state(entry).offers.every(({ call }) => call.args.ref === 'schedule:g1')).toBe(true)
  })

  it('every kind projects to offers the catalog knows (buildDecisionState never throws)', () => {
    const items: InboxItem[] = [
      item({ stop: { rule: 'budget', reason: 'Used up.' } }),
      item({ id: 'p1:amendment:7:A1', kind: 'amendment', amendment: { id: 'A1', change: 'changed', criterionId: 'C1', text: 'X', reason: 'Y' } }),
      item({ id: 'p1:delivery:7', kind: 'delivery', delivery: { waits: 'word' } }),
      item({ id: 'p1:delivery:8', kind: 'delivery', specId: 8, subjectId: '8', delivery: { waits: 'findings', findings: ['R1'] } }),
      item({ id: 'p1:chain:K1', kind: 'chain', action: 'open-chain', subjectId: 'K1', chain: { id: 'K1', name: 'Checkout', standing: 'held', heldReason: 'No room.', current: 7, done: 0, total: 2 } }),
      item({ id: 'p1:chain:K2', kind: 'chain', action: 'open-chain', subjectId: 'K2', chain: { id: 'K2', name: 'Checkout', standing: 'stopped', current: 7, done: 0, total: 2 } }),
      item({ id: 'p1:limit:desktop-day', kind: 'limit', action: 'raise-limit', subjectId: 'desktop:day', specId: undefined, limit: { scope: 'desktop', period: 'day', limitUsd: 5, spentUsd: 5.5, resetsAt: '2026-11-22T00:00:00.000Z' } }),
      item({ id: 'p1:stopped:12', specId: 12, subjectId: '12', stop: { rule: 'person', reason: 'Stopped by hand.' } }),
      item({ id: 'p1:intent:K3', kind: 'intent', action: 'open-chain', subjectId: 'K3', intent: { stage: 'asks', asks: 2, first: { question: 0, asked: 'Who may export?' } } }),
      item({ id: 'p1:intent:K4', kind: 'intent', action: 'open-chain', subjectId: 'K4', intent: { stage: 'ready', asks: 0 } }),
      item({ id: 'p1:intent:7', kind: 'intent', intent: { stage: 'failed', asks: 0 } }),
      item({ id: 'p1:mission:k:network-wait:0', kind: 'mission', action: 'open-mission', subjectId: 'k:network-wait:0', specId: undefined, card: { id: 'k:network-wait:0', kind: 'network-wait', provider: 'claude' } }),
      item({ id: 'p1:start:7', kind: 'start', start: { mode: 'live', reason: 'git worktree add failed' } }),
      item({ id: 'p1:start:K5', kind: 'start', action: 'open-chain', subjectId: 'K5', start: { mode: 'alone', reason: 'Specrails closed before it started.', code: 'closed-before-start' } }),
      item({ id: 'p1:start:K6', kind: 'start', action: 'open-chain', subjectId: 'K6', start: { mode: 'live', reason: 'git worktree add failed' } }),
      item({ id: 'p1:intent:K7', kind: 'intent', action: 'open-chain', subjectId: 'K7', intent: { stage: 'asks', asks: 1, first: { question: 0, asked: 'Who may import?' }, starts: 'ready' } }),
      item({ id: 'p1:intent:9', kind: 'intent', intent: { stage: 'ready', asks: 0, lapsed: { then: 'live', why: 'marks', at: '2026-11-21T10:00:00.000Z', details: ['M1: For whom is it?'] } } }),
      item({ id: 'p1:intent:K8', kind: 'intent', action: 'open-chain', subjectId: 'K8', intent: { stage: 'asks', asks: 1, first: { question: 0, asked: 'Who may import?' }, lapsed: { then: 'alone', why: 'asks', at: '2026-11-21T10:00:00.000Z' } } }),
      item({ id: 'p1:intent:10', kind: 'intent', intent: { stage: 'ready', asks: 0, lapsed: { then: 'live', why: 'refused', reason: 'It is no Git repository.', code: 'no-repository', at: '2026-11-21T10:00:00.000Z' } } }),
      item({ id: 'p1:finished:K9', kind: 'finished', action: 'open-chain', subjectId: 'K9', chain: { id: 'K9', name: 'Checkout', standing: 'done', done: 2, total: 2 } }),
      item({ id: 'p1:engine:claude', kind: 'engine', action: 'retry-engine', subjectId: 'claude', title: 'Claude Code', detail: '401', engine: { of: 'claude', why: 'signin', command: 'claude auth login' } }),
    ]
    for (const entry of items) expect(() => buildDecisionState(inboxStateInput(entry, 'shop', t), env)).not.toThrow()
    const state = (index: number, lang = 'en') => buildDecisionState(inboxStateInput(items[index]!, 'shop', translator(lang)), { ...env, translate: translator(lang) })
    expect(state(0).offers.map((offer) => offer.id)).toEqual(['build.alone', 'build.live', 'limit.raise', 'discard', 'open'])
    // A stop the supervisor wrote reads in the person's language, not as its English reason.
    expect(state(0, 'es').hold?.reason).toBe('Se agotó el tiempo o el gasto fijado para esta Spec. Su trabajo sigue donde estaba.')
    expect(state(2).recommended).toBe('deliver')
    expect(state(3).offers.map((offer) => offer.id)).toEqual(['deliver.with_findings', 'open'])
    expect(state(6).hold?.reason).toBe(`The app-wide daily spend limit is reached: 5.50 of 5.00 USD; it resets ${clockText('en', '2026-11-22T00:00:00.000Z')}.`)
    // Scope and period words come translated, never as raw English inside another language.
    expect(state(6, 'es').hold?.reason).toBe(`Se alcanzó el límite de gasto diario de toda la app: 5.50 de 5.00 USD; se reinicia ${clockText('es', '2026-11-22T00:00:00.000Z')}.`)
    expect(state(6).offers.map((offer) => [offer.id, offer.call.args.scope, offer.needs])).toEqual([['limit.view', 'app', undefined], ['limit.raise', 'app', ['options.limits']]])
    // A plan is answered where it asks, and agreed to as a whole; one that could not be read may be read again.
    expect(state(8)).toMatchObject({ recommended: 'answer', hold: { reason: '2 questions only you can answer hold it back.' }, offers: [{ id: 'answer', call: { args: { ref: 'spec:shop/7' } } }, { id: 'auto_check' }, { id: 'open' }] })
    expect(state(9)).toMatchObject({ recommended: 'agree.live', hold: { reason: 'The plan is ready and waits for your yes.' }, offers: [{ id: 'agree.live', call: { args: { options: { op: 'agree_chain', then: 'live', chain: 'K4' } } } }, { id: 'agree.alone' }, { id: 'agree.save' }, { id: 'auto_check' }, { id: 'open' }] })
    expect(state(10).offers.map((offer) => offer.id)).toEqual(['agree.live', 'agree.alone', 'agree.save', 'check', 'auto_check', 'open'])
    expect(state(11)).toMatchObject({ recommended: 'network.resume', hold: { reason: 'Claude could not be reached and the wait ended; continue when the network is back.' } })
    expect(leanItem(items[11]!, 'shop', state(11, 'es'))).toMatchObject({ why: 'No se pudo conectar con Claude y la espera terminó; continúa cuando vuelva la red.' })
    // What could not start is started again as they had asked for it; a plan, launched.
    expect(state(12)).toMatchObject({ recommended: 'build.live', hold: { reason: 'It is saved, but it could not start: git worktree add failed' }, offers: [{ id: 'build.live' }, { id: 'build.alone' }, { id: 'discard' }, { id: 'open' }] })
    expect(state(13, 'es')).toMatchObject({ hold: { reason: 'Está guardada, pero Specrails se cerró antes de que empezara.' }, offers: [{ id: 'chain.launch', call: { args: { options: { op: 'launch_chain', chain: 'K5' } } } }, { id: 'open' }] })
    expect(state(14)).toMatchObject({ offers: [{ id: 'build.live', call: { args: { ref: 'spec:shop/7', options: { op: 'start', mode: 'live' } } } }, { id: 'chain.launch' }, { id: 'open' }] })
    // The one it starts with asks nothing: with them there, it can begin.
    expect(state(15).offers.map((offer) => offer.id)).toEqual(['answer', 'agree.live', 'auto_check', 'open'])
    // A yes that waited and did not go ahead says why, and is there to be given again.
    expect(state(16, 'es')).toMatchObject({ recommended: 'agree.live', hold: { kind: 'intent', code: 'lapsed', reason: 'Tu sí no ha seguido adelante: Auto Check aún cambiaría algo. Dilo otra vez para seguir tal como está.' } })
    expect(state(17)).toMatchObject({ recommended: 'answer', hold: { kind: 'question', code: 'lapsed', reason: 'Your yes did not go ahead: it has a question only you can answer.' } })
    expect(state(18).hold?.reason).toBe('To build it, this project needs a Git repository. It can be saved all the same.')
    // A plan that ended says so, and that what it delivered is not merged: merging it is confirmed first.
    expect(state(19, 'es')).toMatchObject({ status: 'delivered', appState: 'done', recommended: 'merge_state', hold: { kind: 'merge', reason: 'El plan está terminado, 2 de 2. Lo que ha entregado aún no está fusionado.' } })
    expect(state(19).offers.map((offer) => [offer.id, offer.tier, offer.irreversible ?? false, offer.call.args.options])).toEqual([['merge_state', 'read', false, { op: 'merge_state', chain: 'K9' }], ['merge', 'destructive', true, { op: 'merge', chain: 'K9' }]])
    expect(state(20, 'es')).toMatchObject({ recommended: 'engine.retry', hold: { kind: 'signin', reason: expect.stringContaining('claude auth login') }, offers: [{ id: 'engine.retry', label: 'Reintentar', tier: 'ai-spawn', call: { args: { ref: 'spec:shop/7', options: { op: 'retry' } } } }, { id: 'open' }] })
  })

  it('opening an item leads to its Spec, its chain or its mission', () => {
    expect(subjectRefOf(item({}), 'shop')).toBe('spec:shop/7')
    expect(subjectRefOf(item({ action: 'open-chain', subjectId: 'K1' }), 'shop')).toBe('chain:shop/K1')
    expect(subjectRefOf(item({ action: 'open-mission' }), 'shop')).toBe('mission:conv-1')
    expect(subjectRefOf(item({ action: 'retry-engine', subjectId: 'claude' }), 'shop')).toBe('spec:shop/7')
  })

  it('orders by urgency, then newest', () => {
    const list = [item({ id: 'a', kind: 'stopped', at: '2026-11-21T12:00:00Z' }), item({ id: 'b', kind: 'amendment', at: '2026-11-20T12:00:00Z' }), item({ id: 'c', kind: 'stopped', at: '2026-11-21T13:00:00Z' })]
    expect(list.sort(compareUrgency).map((entry) => entry.id)).toEqual(['b', 'c', 'a'])
  })
})

describe('specrails_inbox at 100 projects', () => {
  it('lists across 100 projects within the latency and size limit', async () => {
    await client.close(); await desktop.close()
    h = createHarness({ projects: manyProjects(100).map(project => ({ ...project, path: repoOf(project.slug) })) })
    desktop = await startDesktop(h)
    for (const [index] of [...desktop.dbs.keys()].entries()) {
      const env = envOf(`proj-${index + 1}`)
      stopped(env, `conv-${index}`)
      amendment(env, `conv-a-${index}`)
    }
    registerV2Surface(h.server, h.ctx, { inApp: false })
    client = await h.connect()
    await inbox({ action: 'list' })
    const started = performance.now()
    const { envelope, text } = await inbox({ action: 'list' })
    const elapsed = performance.now() - started
    expect(envelope.data.total).toBe(200)
    expect(approxTokens(text)).toBeLessThanOrEqual(1500)
    console.info(`[wp2 perf] inbox(list) 100 projects / 200 items: ${elapsed.toFixed(0)} ms, ~${approxTokens(text)} tokens`)
    expect(elapsed).toBeLessThan(1500)
  })
})

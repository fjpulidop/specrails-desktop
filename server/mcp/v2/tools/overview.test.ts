import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'v2-overview-test-token' }))
import { at, world } from '../../../modules/schedule/__fixtures__/world'
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import type { InboxItem } from '../../../modules/inbox'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { registerV2Surface } from '../index'
import { approxTokens } from '../core/size-guard'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { dismissInboxItem } from '../../../mobile/mobile-inbox'

// specrails_overview through the real v2 surface; the app's routes are stubbed at
// `fetch` with the shapes they answer (the inbox read model, `/spec-rails`,
// `/spec-chains`, the cards grouped by status): one call answers "what is going on".

const HOUR = 3_600_000
const ago = (ms: number) => new Date(Date.now() - ms).toISOString()

let h: Harness
let client: Client
let requests: Array<{ method: string; path: string; body: Record<string, any> | null }>
type Route = (body: Record<string, any> | null, path: string) => { status?: number; body: unknown }
let routes: Array<[RegExp, Route]>
const route = (pattern: RegExp, fn: Route | unknown) => { routes.unshift([pattern, typeof fn === 'function' ? fn as Route : () => ({ body: fn })]) }

const stoppedItem = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'p1:stopped:7', projectId: 'p1', projectName: 'Shop API', kind: 'stopped', title: 'Export orders', detail: 'No progress for three turns.', at: ago(HOUR), version: 'stopped:noProgress:x',
  action: 'open-spec', subjectId: '7', conversationId: 'c-7', specId: 7, stop: { rule: 'noProgress', reason: 'No progress for three turns.' }, ...over,
})
const limitItem = (over: Partial<InboxItem> = {}): InboxItem => ({
  id: 'p2:limit:project-day', projectId: 'p2', projectName: 'Blog', kind: 'limit', title: 'Daily limit of the project reached', detail: '1 Spec on rails waits for it.', at: ago(2 * HOUR), version: 'limit:day',
  action: 'raise-limit', subjectId: 'project-day', conversationId: null, limit: { scope: 'project', period: 'day', limitUsd: 20, spentUsd: 21, resetsAt: ago(-3 * HOUR) }, ...over,
})
const rails = { rails: [
  { id: 4, title: 'Add login', standing: 'working', criteria: { proven: 1, total: 3 }, workedMs: 12 * 60_000, spentUsd: 0.4, limit: { minutes: 60, spendUsd: 5 }, conversationId: 'c-4' },
  { id: 5, title: 'Import', standing: 'delivered', criteria: { proven: 2, total: 2 }, prUrl: 'https://example.test/pr/5' },
  { id: 6, title: 'Search', standing: 'stopped', criteria: { proven: 0, total: 2 }, stop: { rule: 'budget', reason: 'Out of time.' } },
], capacity: 2 }

function seed() {
  route(/^\/inbox$/, { items: [stoppedItem(), limitItem()], projects: [], generatedAt: '' })
  route(/^\/projects\/p1\/spec-rails$/, rails)
  route(/^\/agent\/active-turns$/, { turns: [{ conversationId: 'c-1', startedAt: ago(1000) }] })
  route(/^\/budget$/, { costToday: 1.5 })
  route(/^\/provider-quota$/, { providers: [
    { providerId: 'claude', level: 'warning', usedPercent: 82.4, windowId: '5h', rejectedUntil: null, rejectedIndefinitely: false, windows: [], observedAt: null },
    { providerId: 'codex', level: 'ok', usedPercent: 10, windowId: null, rejectedUntil: null, rejectedIndefinitely: false, windows: [], observedAt: null },
  ] })
}

async function boot(projects?: Array<{ id: string; slug: string; name: string; path: string }>) {
  h = createHarness({ projects: projects ?? [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }, { id: 'p2', slug: 'blog', name: 'Blog', path: '/tmp/v2-blog' }] })
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
}

beforeEach(async () => {
  requests = []
  routes = []
  // Empty answers by default: a project with nothing in it.
  route(/^\/inbox$/, { items: [], projects: [], generatedAt: '' })
  route(/^\/provider-quota$/, { providers: [] })
  route(/^\/agent\/active-turns$/, { turns: [] })
  route(/^\/budget$/, { costToday: 0 })
  route(/^\/projects\/[^/]+\/spec-rails$/, { rails: [], capacity: 2 })
  route(/^\/projects\/[^/]+\/spec-chains$/, { chains: [] })
  vi.stubGlobal('fetch', vi.fn(async (url: string, init?: RequestInit) => {
    const path = String(url).replace(/^http:\/\/127\.0\.0\.1:\d+\/api/, '')
    const body = typeof init?.body === 'string' ? JSON.parse(init.body) : null
    requests.push({ method: init?.method ?? 'GET', path, body })
    const hit = routes.find(([pattern]) => pattern.test(path))
    const answer = hit ? hit[1](body, path) : { status: 404, body: { error: 'Not Found' } }
    const status = answer.status ?? 200
    return { ok: status < 400, status, text: async () => typeof answer.body === 'string' ? answer.body : JSON.stringify(answer.body) }
  }))
  await boot()
})
afterEach(async () => { await client.close(); vi.unstubAllGlobals() })

const overview = (args: Record<string, unknown>) => call(client, 'specrails_overview', args)

describe('specrails_overview(app)', () => {
  it('answers mood, counts, what needs the person with offers, what is built and delivered, spend, quota and next calls', async () => {
    seed()
    const { envelope, text, isError } = await overview({ action: 'app' })
    expect(isError).toBe(false)
    const data = envelope.data
    expect(data.mood).toBe('needs_you')
    expect(data.counts).toEqual({ needsYou: 2, building: 1, delivered: 1, projects: 2, missionsRunning: 1 })
    expect(data.needsYou.map((item: { kind: string }) => item.kind).sort()).toEqual(['limit', 'stopped'])
    const stopped = data.needsYou.find((item: { kind: string }) => item.kind === 'stopped')
    expect(stopped).toMatchObject({ ref: 'inbox:p1:stopped:7', project: 'shop-api', rule: 'noProgress', subject: 'spec:shop-api/7' })
    expect(stopped.choices.map((choice: { id: string }) => choice.id)).toContain('build.alone')
    expect(data.building).toEqual([{ ref: 'spec:shop-api/4', title: 'Add login', standing: 'working', status: 'running', proven: '1/3' }])
    expect(data.delivered).toEqual([expect.objectContaining({ ref: 'spec:shop-api/5', standing: 'delivered', status: 'delivered' })])
    expect(data.spend).toEqual({ todayUsd: 1.5, limitsReached: [expect.objectContaining({ item: 'inbox:p2:limit:project-day', scope: 'project', project: 'blog', period: 'day', limitUsd: 20, spentUsd: 21 })] })
    expect(data.quota).toEqual([{ provider: 'claude', level: 'warning', usedPercent: 82 }])
    expect(data.missions).toEqual(['mission:c-1'])
    expect(data.next[0].call).toMatchObject({ tool: 'specrails_inbox', args: { action: 'act' } })
    expect(envelope.summary).toMatch(/^1 being built, 2 waiting for you, 1 delivered; 1\.50 USD spent today\. Most urgent: “.+” in .+\.$/)
    expect(envelope.untrusted.some((pattern: string) => matchesPointer(pattern, '/data/needsYou/0/title'))).toBe(true)
    expect(envelope.untrusted.some((pattern: string) => matchesPointer(pattern, '/data/building/0/title'))).toBe(true)
    expect(approxTokens(text)).toBeLessThanOrEqual(1500)
  })

  it('its next call is an offer of the item it names', async () => {
    seed()
    const { envelope } = await overview({ action: 'app' })
    const next = envelope.data.next[0].call.args
    const item = envelope.data.needsYou.find((candidate: { ref: string }) => candidate.ref === next.ref)
    expect(item).toBeDefined()
    expect(item.choices.map((choice: { id: string }) => choice.id)).toContain(next.offerId)
  })

  it('says what was spent today on all the computers, and how much of it here', async () => {
    route(/^\/budget$/, { costToday: 1.5, elsewhereToday: { costUsd: 4.25, estimatedCostUsd: 0, count: 2, unpricedCount: 0, tokens: 0 } })
    const { envelope } = await call(client, 'specrails_overview', { action: 'app' })
    expect(envelope.data.spend).toEqual({ todayUsd: 5.75, todayHereUsd: 1.5 })
    expect(envelope.summary).toContain('5.75 USD spent today')
  })

  it('what this same computer spent before the project was added again is spent here', async () => {
    const spent = (costUsd: number, count: number) => ({ costUsd, estimatedCostUsd: 0, count, unpricedCount: 0, tokens: 0 })
    const spend = async (elsewhereToday: object) => { route(/^\/budget$/, { costToday: 1.5, elsewhereToday }); return (await call(client, 'specrails_overview', { action: 'app' })).envelope.data.spend }
    expect(await spend({ ...spent(4.25, 2), hereBefore: spent(3, 1) })).toEqual({ todayUsd: 5.75, todayHereUsd: 4.5 })
    // Nobody else spent anything: there is nothing to tell apart.
    expect(await spend({ ...spent(3, 1), hereBefore: spent(3, 1) })).toEqual({ todayUsd: 4.5 })
  })

  it('is idle when nothing happens, and points at the projects', async () => {
    const { envelope } = await overview({ action: 'app', lang: 'en' })
    expect(envelope.data).toMatchObject({ mood: 'idle', needsYou: [], building: [], delivered: [], next: [{ call: { tool: 'specrails_projects', args: { action: 'list' } } }] })
    expect(envelope.summary).toBe('All quiet: nothing running and nothing waiting for you; 0.00 USD spent today.')
  })

  it('points at waiting for what is being built when nothing waits for the person', async () => {
    route(/^\/projects\/p1\/spec-rails$/, rails)
    const { envelope } = await overview({ action: 'app' })
    expect(envelope.data.mood).toBe('working')
    expect(envelope.data.next).toEqual([expect.objectContaining({ call: { tool: 'specrails_wait', args: { action: 'until', refs: ['spec:shop-api/4'], for: 'settled' } } })])
  })

  it('counts as being built what is at rest, says for what, and says what an engine asks by its name', async () => {
    const wait = { since: ago(HOUR), next: ago(-HOUR), said: 'API Error: 529 Overloaded' }
    route(/^\/projects\/p1\/spec-rails$/, { rails: [
      { id: 4, title: 'Add login', standing: 'paused-provider', wait, criteria: { proven: 1, total: 3 } }, { id: 5, title: 'Import', standing: 'paused-signin', wait: { since: wait.since, said: 'authentication_error' }, criteria: { proven: 0, total: 1 } },
    ], capacity: 2 })
    const signIn: InboxItem = { ...stoppedItem(), id: 'p1:engine:claude', kind: 'engine', title: 'claude', detail: 'authentication_error', version: 'engine:signin:x', action: 'retry-engine', subjectId: 'claude', specId: 5, engine: { of: 'claude', why: 'signin', command: 'claude auth login' } }
    delete signIn.stop
    route(/^\/inbox$/, { items: [signIn], projects: [], generatedAt: '' })
    const { envelope } = await overview({ action: 'app', lang: 'en' })
    expect(envelope.data.counts).toMatchObject({ needsYou: 1, building: 2 })
    expect(envelope.data.building).toEqual([
      { ref: 'spec:shop-api/4', title: 'Add login', standing: 'paused-provider', status: 'blocked', hold: { kind: 'provider', since: wait.since, resumeAt: wait.next, reason: "Waiting for the provider's service to work again." }, proven: '1/3' },
      { ref: 'spec:shop-api/5', title: 'Import', standing: 'paused-signin', status: 'needs_you', hold: { kind: 'signin', since: wait.since, reason: 'Waiting for you to sign in.' }, proven: '0/1' },
    ])
    expect(envelope.data.needsYou).toEqual([expect.objectContaining({ kind: 'engine', title: 'Claude Code', why: expect.stringContaining('claude auth login') })])
    expect(envelope.data.next[0]).toMatchObject({ label: expect.stringContaining('Sign-in needed · Claude Code'), call: { tool: 'specrails_inbox', args: { action: 'act', ref: 'inbox:p1:engine:claude', offerId: 'engine.retry' } } })
    expect(envelope.summary).toContain('Sign-in needed · Claude Code')
    // What was said is in the detail, as what others said.
    expect(JSON.stringify(envelope)).not.toMatch(/Overloaded|authentication_error/)
    const detail = (await overview({ action: 'app', view: 'detail' })).envelope
    expect(detail.data.building[0].said).toBe(wait.said)
    expect(detail.untrusted.some((pattern: string) => matchesPointer(pattern, '/data/building/0/said'))).toBe(true)
  })

  it('says what starts by itself next, how last night went, and what of it waits for the person, with what to do about it', async () => {
    const w = world({ now: at('18:00') })
    w.projects.add('p1')
    for (const id of [41, 47, 52]) w.has(id, { projectId: 'p1', title: `Title ${id}`, minutes: 120 })
    await w.schedule.act({ do: 'add', items: [41, 47, 52].map(spec => ({ projectId: 'p1', what: { spec } })), by: 'app', startsAt: at('23:30'), endsAt: at('1:00'), timeZone: 'Europe/Madrid', spendUsd: null })
    route(/^\/schedule$/, () => ({ body: w.schedule.view() }))
    const before = (await overview({ action: 'app' })).envelope
    expect(before.data.schedule).toMatchObject({ next: { when: 'Tonight, 11:30 PM', counts: { ready: 3 } } })
    await w.until(at('7:10'))
    const waiting = w.schedule.forPerson(), [first] = waiting.waiting, { projectId, title, specId, at: since, ...schedule } = first!
    route(/^\/inbox$/, { items: [{ id: `p1:left:${schedule.groupId}`, projectId, projectName: 'Shop API', kind: 'left', title, detail: null, at: since, version: 'v', action: 'open-schedule', subjectId: schedule.groupId, conversationId: null, specId, schedule }], projects: [], generatedAt: '' })
    const after = (await overview({ action: 'app' })).envelope
    expect(after.data.schedule.lastNight).toMatchObject({ lists: [`schedule:${schedule.groupId}`], counts: { missed: 1 } })
    expect(after.summary).toContain('Last night')
    const listed = (await call(client, 'specrails_inbox', { action: 'list' })).envelope, [item] = listed.data.items
    expect(item).toMatchObject({ kind: 'left', status: 'needs_you', subject: `schedule:${schedule.groupId}`, choices: [{ id: 'tonight_all' }, { id: 'now' }] })
  })

  it('leaves out what the person snoozed or marked done server-side', async () => {
    seed()
    expect((await call(client, 'specrails_inbox', { action: 'done', ref: 'inbox:p1:stopped:7' })).envelope.ok).toBe(true)
    dismissInboxItem(h.db, { itemId: 'p2:limit:project-day', version: 'an-older-version' })
    const { envelope } = await overview({ action: 'app' })
    expect(envelope.data.needsYou.map((item: { ref: string }) => item.ref)).toEqual(['inbox:p2:limit:project-day'])
  })

  it('says which source was unavailable instead of failing', async () => {
    seed()
    route(/^\/provider-quota$/, () => ({ status: 500, body: { error: 'boom' } }))
    route(/^\/agent\/active-turns$/, () => ({ status: 404, body: { error: 'Not Found' } }))
    route(/^\/projects\/p2\/spec-rails$/, () => ({ status: 500, body: { error: 'boom' } }))
    const { envelope } = await overview({ action: 'app' })
    expect(envelope.ok).toBe(true)
    expect(envelope.warnings).toEqual(['partial: provider-quota unavailable (HTTP 500)', 'partial: rails of blog unavailable (HTTP 500)'])
  })

  it('detail adds time and spend against each limit', async () => {
    seed()
    const { envelope, text } = await overview({ action: 'app', view: 'detail' })
    expect(envelope.data.building[0]).toMatchObject({ workedMin: 12, spentUsd: 0.4, limit: { minutes: 60, spendUsd: 5 }, mission: 'mission:c-4' })
    expect(envelope.data.delivered[0]).toMatchObject({ prUrl: 'https://example.test/pr/5' })
    expect(approxTokens(text)).toBeLessThanOrEqual(6000)
    expect((await overview({ action: 'app', view: 'detail', fields: ['bogus'] })).isError).toBe(true)
  })

  it('has no live board any more', async () => {
    expect((await overview({ action: 'live' })).isError).toBe(true)
  })
})

describe('specrails_overview(project)', () => {
  beforeEach(() => {
    route(/^\/projects\/p1\/tickets\?groupBy=status/, { groups: [{ status: 'todo', count: 3, tickets: [{ id: 4, title: 'Add login', priority: 'high' }] }, { status: 'in_progress', count: 1, tickets: [] }], total: 4, matched: 4 })
    route(/^\/projects\/p1\/spec-rails$/, rails)
    route(/^\/projects\/p1\/spec-chains$/, { chains: [
      { id: 'K1', name: 'Checkout', standing: 'held', heldReason: 'The checks of #4 failed.', done: 1, total: 3, current: 4, members: [{ id: 3, title: 'Cart', state: 'delivered' }, { id: 4, title: 'Add login', state: 'building' }, { id: 8, title: 'Pay', state: 'saved' }] },
      { id: 'K2', name: 'Old', standing: 'done', done: 2, total: 2, members: [] },
    ] })
  })

  it('answers cards by status, its rails and its chains', async () => {
    const { envelope } = await overview({ action: 'project', project: 'shop' })
    expect(envelope.data).toMatchObject({
      project: 'project:shop-api',
      specs: { total: 4, columns: { todo: 3, in_progress: 1 } },
      rails: [
        { ref: 'spec:shop-api/4', standing: 'working', status: 'running', proven: '1/3' },
        { ref: 'spec:shop-api/5', standing: 'delivered', status: 'delivered' },
        { ref: 'spec:shop-api/6', standing: 'stopped', status: 'needs_you', stopped: { rule: 'budget', reason: expect.stringMatching(/^The time or the spend set for this Spec is used up/) } },
      ],
      capacity: 2,
      chains: [{ ref: 'chain:shop-api/K1', name: 'Checkout', standing: 'held', status: 'needs_you', progress: '1/3', current: 'spec:shop-api/4', heldReason: 'Specrails held the chain: The checks of #4 failed.' }],
    })
    expect(envelope.untrusted).toEqual(expect.arrayContaining(['/data/rails/*/title', '/data/chains/*/name', '/data/chains/*/heldReason']))
    expect(envelope.summary).toBe('Shop API: 4 Specs (saved 3, being built 1); 3 on rails, 1 at work, 1 stopped; 1 chains.')
  })

  it('says what its rails are at rest for, and that a chain waits for what the Spec it is on waits for', async () => {
    const wait = { since: ago(HOUR), next: ago(-HOUR), said: 'ENOTFOUND' }, hold = { kind: 'network', since: wait.since, resumeAt: wait.next, reason: 'Waiting for the connection to come back.' }
    route(/^\/projects\/p1\/spec-rails$/, { rails: [{ id: 4, title: 'Add login', standing: 'paused-network', wait, criteria: { proven: 1, total: 3 } }], capacity: 2 })
    route(/^\/projects\/p1\/spec-chains$/, { chains: [{ id: 'K1', name: 'Checkout', standing: 'working', done: 1, total: 2, current: 4, members: [{ id: 3, title: 'Cart', state: 'delivered' }, { id: 4, title: 'Add login', state: 'building', standing: 'paused-network', wait }] }] })
    for (const action of ['project', 'context']) {
      const { data } = (await overview({ action, project: 'shop', lang: 'en' })).envelope
      expect(data.rails, action).toEqual([expect.objectContaining({ standing: 'paused-network', status: 'blocked', hold })])
      expect(data.chains, action).toEqual([expect.objectContaining({ ref: 'chain:shop-api/K1', standing: 'working', status: 'blocked', hold })])
    }
    // It is being built all the same: it goes on by itself.
    expect((await overview({ action: 'project', project: 'shop', lang: 'en' })).envelope.summary).toContain('1 on rails, 1 at work;')
  })

  it('words the spec columns of the summary in the call\'s language', async () => {
    const { envelope } = await overview({ action: 'project', project: 'shop', lang: 'es' })
    expect(envelope.summary).toMatch(/\(guardada 3, en construcción 1\)/)
    expect(envelope.summary).not.toMatch(/saved|being built/)
    // And why one stopped, or a plan is held, as the app says it.
    expect(envelope.data.rails[2].stopped).toEqual({ rule: 'budget', reason: expect.stringMatching(/^Se agotó el tiempo/) })
    expect(envelope.data.chains[0].heldReason).toBe('Specrails retuvo la cadena: The checks of #4 failed.')
  })

  it('detail adds the newest specs per column and each chain\'s Specs', async () => {
    const { envelope } = await overview({ action: 'project', project: 'p1', view: 'detail', fields: ['columns'] })
    expect(envelope.data.top).toEqual({ todo: [{ ref: 'spec:shop-api/4', title: 'Add login', priority: 'high' }] })
    expect(envelope.data.chains[0].specs).toEqual([
      { ref: 'spec:shop-api/3', title: 'Cart', state: 'delivered' }, { ref: 'spec:shop-api/4', title: 'Add login', state: 'building' }, { ref: 'spec:shop-api/8', title: 'Pay', state: 'saved' },
    ])
  })

  it('marks itself partial when a source fails', async () => {
    route(/^\/projects\/p1\/spec-chains$/, () => ({ status: 500, body: { error: 'boom' } }))
    const { envelope } = await overview({ action: 'project', project: 'shop' })
    expect(envelope.ok).toBe(true)
    expect(envelope.data.chains).toEqual([])
    expect(envelope.warnings).toEqual([expect.stringMatching(/^partial: chains unavailable/)])
  })

  it('uses the session default project, and asks when there is none', async () => {
    expect((await overview({ action: 'project' })).envelope.error).toMatchObject({ code: 'ambiguous', choices: expect.any(Array) })
    await call(client, 'specrails_projects', { action: 'select', project: 'shop-api' })
    expect((await overview({ action: 'project' })).envelope.data.project).toBe('project:shop-api')
  })
})

describe('specrails_overview(context)', () => {
  it('summarizes the briefing: cards, rails, chains and git', async () => {
    route(/^\/projects\/p1\/tickets\?limit=/, { tickets: [{ id: 4, title: 'Add login', status: 'todo' }], total: 1, statusCounts: { todo: 1 }, nextCursor: null })
    route(/^\/projects\/p1\/tickets\?groupBy=status/, { groups: [], total: 1 })
    route(/^\/projects\/p1\/spec-rails$/, { rails: [rails.rails[0]], capacity: 2 })
    route(/^\/projects\/p1\/git$/, { git: true, branch: 'main', dirty: true, worktrees: [] })
    const { envelope } = await overview({ action: 'context', project: 'shop-api' })
    expect(envelope.data).toMatchObject({
      project: 'project:shop-api',
      backlog: { total: 1, statusCounts: { todo: 1 }, recent: [{ ref: 'spec:shop-api/4', title: 'Add login', status: 'todo' }] },
      rails: [{ ref: 'spec:shop-api/4', standing: 'working' }], chains: [], git: { branch: 'main', dirty: true, worktrees: 0 },
    })
    expect(envelope.data.unavailable).toBeUndefined()
    expect(envelope.summary).toBe('Shop API briefing: 1 Specs, 1 on rails, branch main (uncommitted changes).')
    route(/^\/projects\/p1\/git$/, () => ({ status: 500, body: { error: 'boom' } }))
    expect((await overview({ action: 'context', project: 'shop-api' })).envelope.data.unavailable).toEqual(['git'])
  })
})

describe('specrails_overview at 100 projects', () => {
  it('answers app within the latency and size budgets', async () => {
    await client.close()
    await boot(Array.from({ length: 100 }, (_, i) => ({ id: `p${i + 1}`, slug: `proj-${i + 1}`, name: `Project ${i + 1}`, path: `/tmp/v2-proj-${i + 1}` })))
    route(/^\/inbox$/, { items: Array.from({ length: 200 }, (_, i) => i % 2
      ? stoppedItem({ id: `p${(i % 100) + 1}:stopped:${i}`, projectId: `p${(i % 100) + 1}`, projectName: `Project ${(i % 100) + 1}`, subjectId: String(i), specId: i, title: `A fairly long title of the Spec number ${i} that stopped` })
      : limitItem({ id: `p${(i % 100) + 1}:limit:l${i}`, projectId: `p${(i % 100) + 1}`, projectName: `Project ${(i % 100) + 1}` })), projects: [], generatedAt: '' })
    route(/^\/projects\/[^/]+\/spec-rails$/, rails)
    await overview({ action: 'app' })
    const timings: number[] = []
    let last = { text: '', envelope: {} as Record<string, any> }
    for (let i = 0; i < 5; i++) {
      const started = performance.now()
      last = await overview({ action: 'app' })
      timings.push(performance.now() - started)
    }
    const p95 = [...timings].sort((a, b) => a - b)[timings.length - 1]
    expect(last.envelope.data.counts).toMatchObject({ needsYou: 200, projects: 100 })
    // The glance reads the rails of the most recently used projects only.
    expect(last.envelope.data.counts.building).toBe(12)
    expect(approxTokens(last.text)).toBeLessThanOrEqual(1500)
    expect(p95).toBeLessThan(1500)
  }, 60_000)
})

describe('the session language', () => {
  it('says once, in an external session\'s first reply, which language it answers in and how to change it', async () => {
    h.ctx.sessionState = { activeProjectId: null, sessionKey: 'lang-a', external: true } as typeof h.ctx.sessionState
    const first = await overview({ action: 'app' })
    expect(first.envelope.langHint).toContain('pass lang')
    expect((await overview({ action: 'app' })).envelope.langHint).toBeUndefined()
    // A session that named its language gets no hint.
    h.ctx.sessionState = { activeProjectId: null, sessionKey: 'lang-b', external: true } as typeof h.ctx.sessionState
    expect((await overview({ action: 'app', lang: 'es' })).envelope.langHint).toBeUndefined()
  })
})

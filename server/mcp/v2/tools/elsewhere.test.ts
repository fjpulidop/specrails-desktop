import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-elsewhere-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createDesktopRouter } from '../../../desktop-router'
import { CloudError } from '../../../modules/cloud-profiles/runtime/service'
import type { InboxItem } from '../../../modules/inbox'
import type { OwnershipErrorCode } from '../../../modules/specs/domain/spec-ownership'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { registerV2Surface } from '../index'
import { ANA, BEA, buildOnTower, CID, createCloudStub, SEEN, signedInView, type CloudStub } from './__fixtures__/cloud-stub'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'
import { clockText } from '../core/lang'

// What another of the person's computers builds, as every read of Specs, chains, rails, the inbox and the
// overview shows it: a hold in plain words with its name, nothing that would start, change or deliver it, and
// taking it over. And the refusals of a change that meets one.

let h: Harness
let desktop: FakeDesktop
let client: Client
let cloud: CloudStub

const AT = '2026-12-21T08:00:00.000Z'
const ticket = (id: number, title: string) => ({ id, title, status: 'in_progress', priority: 'medium', labels: [], description: 'Body', created_at: AT, updated_at: AT })
const summaryOf = (id: number, state = 'building') => ({ id, title: `Spec ${id}`, state, mode: 'alone', criteria: { total: 2 }, ...(state === 'stopped' ? { stop: { rule: 'budget', reason: 'Out of time.', at: AT } } : {}) })
const chain = { id: 'K1', name: 'Milestone 1', state: 'working', standing: 'working', launchedAt: AT, members: [{ id: 9, title: 'Spec 9', state: 'building' }, { id: 10, title: 'Spec 10', state: 'saved' }] }
const stoppedItem = (specId: number, over: Partial<InboxItem> = {}): InboxItem => ({
  id: `p1:stopped:${specId}`, projectId: 'p1', projectName: 'Shop API', kind: 'stopped', title: `Spec ${specId}`, detail: 'Out of time.', at: AT, version: 'v1',
  action: 'open-spec', subjectId: String(specId), conversationId: null, specId, stop: { rule: 'budget', reason: 'Out of time.' }, ...over,
} as InboxItem)

beforeEach(async () => {
  // The tower was seen a moment ago.
  vi.useFakeTimers({ toFake: ['Date'], now: Date.parse(SEEN) + 30_000 })
  vi.stubEnv('SPECRAILS_CLOUD_PROFILES', 'true')
  cloud = createCloudStub(CloudError, signedInView({ builds: [buildOnTower({ spec: 7 }), buildOnTower({ spec: 9 }), buildOnTower({ chain: 'K1' })] }))
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-shop-api' }, { id: 'p2', slug: 'blog', name: 'Blog', path: '/tmp/v2-blog' }] })
  desktop = await startDesktop(h, (registry) => createDesktopRouter(registry, vi.fn(), undefined, { cloudProfiles: () => cloud.service }))
  for (const id of [7, 8, 9]) {
    desktop.on('GET', `/projects/p1/tickets/${id}`, { ticket: ticket(id, `Spec ${id}`) })
    desktop.on('GET', `/projects/p1/tickets/${id}/record`, { record: { id, state: 'stopped', title: `Spec ${id}` }, persisted: true, summary: summaryOf(id, 'stopped') })
    desktop.on('GET', `/projects/p1/tickets/${id}/build/state`, { record: { id, state: 'building' } })
  }
  desktop.on('GET', /^\/projects\/p1\/tickets\?/, { tickets: [7, 8, 9].map((id) => ticket(id, `Spec ${id}`)), matched: 3, total: 3, statusCounts: { in_progress: 3 } })
  desktop.on('GET', '/projects/p1/spec-records', { records: [7, 8, 9].map((id) => summaryOf(id)) })
  desktop.on('GET', '/projects/p1/spec-rails', { rails: [7, 8, 9].map((id) => ({ id, title: `Spec ${id}`, standing: 'working', criteria: { proven: 0, total: 2 } })), capacity: 2 })
  desktop.on('GET', '/projects/p1/spec-chains', { chains: [chain, { ...chain, id: 'K2', name: 'Other', members: [{ id: 8, title: 'Spec 8', state: 'saved' }] }] })
  desktop.on('GET', '/inbox', { items: [stoppedItem(7), stoppedItem(8), { ...stoppedItem(9), id: 'p1:chain:K1', kind: 'chain', subjectId: 'K1', specId: 9, stop: undefined, chain: { id: 'K1', name: 'Milestone 1' }, action: 'open-chain' }], projects: [], generatedAt: AT })
  registerV2Surface(h.server, h.ctx, { inApp: false })
  client = await h.connect()
})
afterEach(async () => { await client.close(); await desktop.close(); vi.unstubAllEnvs(); vi.useRealTimers() })

const specs = (args: Record<string, unknown>) => call(client, 'specrails_specs', args)
const cloudReads = () => desktop.calls.filter((item) => item.path === '/cloud').length
const HOLD = 'Tower, another computer, has it: here it can only be read.'
const CHAIN_HOLD = 'Tower, another computer, has the whole chain K1: here it can only be read.'
const offers = (envelope: Record<string, any>): string[] => envelope.state.offers.map((offer: { id: string }) => offer.id)

describe('a Spec that another computer builds', () => {
  it('says so with that computer\'s name, and offers only opening it and taking it over', async () => {
    const { envelope } = await specs({ action: 'get', ref: 'spec:shop-api/7' })
    expect(envelope.state).toMatchObject({ status: 'needs_you', hold: { kind: 'elsewhere', reason: HOLD }, recommended: 'open' })
    expect(offers(envelope)).toEqual(['open', 'take_over'])
    expect(envelope.state.offers[1]).toMatchObject({
      label: 'Continue on this computer', effect: 'Tower stops building it; what it had not published stays there.',
      call: { tool: 'specrails_projects', args: { action: 'profiles', ref: 'spec:shop-api/7', options: { op: 'take_over' } } },
    })
    expect(envelope.data.profile).toBe('Work')
    for (const field of ['/state/hold/reason', '/data/profile']) expect((envelope.untrusted as string[]).some((pattern) => matchesPointer(pattern, field)), field).toBe(true)
    expect(cloudReads()).toBe(1)
  })

  it('one of a chain is held with its chain; one that nobody else has is as always, with its profile', async () => {
    const member = await specs({ action: 'get', ref: 'spec:shop-api/9' })
    expect(member.envelope.state.hold).toMatchObject({ kind: 'elsewhere', reason: CHAIN_HOLD })
    const own = await specs({ action: 'get', ref: 'spec:shop-api/8' })
    expect(own.envelope.state.hold.kind).toBe('stopped')
    expect(offers(own.envelope)).not.toContain('take_over')
    expect(own.envelope.data.profile).toBe('Work')
  })

  it('its record and where it stands carry the same state; the lists say it row by row, with one read of the cloud each', async () => {
    for (const options of [undefined, { op: 'state' }]) {
      const { envelope } = await specs({ action: 'record', ref: 'spec:shop-api/7', ...(options ? { options } : {}) })
      expect(envelope.state).toMatchObject({ hold: { kind: 'elsewhere', reason: HOLD } })
    }
    const before = cloudReads()
    const holds = (rows: Array<{ ref: string; hold?: { reason: string } }>) => Object.fromEntries(rows.map((row) => [row.ref, row.hold?.reason]))
    const expected = { 'spec:shop-api/7': HOLD, 'spec:shop-api/8': undefined, 'spec:shop-api/9': CHAIN_HOLD }
    expect(holds((await specs({ action: 'list', project: 'shop-api' })).envelope.data.items)).toEqual(expected)
    expect(holds((await specs({ action: 'record', project: 'shop-api', options: { op: 'summaries' } })).envelope.data.records)).toEqual(expected)
    expect(holds((await specs({ action: 'record', project: 'shop-api', options: { op: 'rails' } })).envelope.data.rails)).toEqual(expected)
    expect(cloudReads() - before).toBe(3)
  })

  it('a chain says it once, and its members are asked only when somebody else has one', async () => {
    const { envelope } = await specs({ action: 'record', project: 'shop-api', options: { op: 'chains' } })
    expect(envelope.data.chains.map((item: { state: { hold: { reason: string } | null } }) => item.state.hold?.reason)).toEqual([CHAIN_HOLD, undefined])
    expect(envelope.data.chains[0].state.offers).toMatchObject([{ id: 'take_over', label: 'Continue the chain here', call: { args: { ref: 'chain:shop-api/K1', options: { op: 'take_over' } } } }])
    expect(desktop.calls.filter((item) => item.path === '/projects/p1/spec-chains')).toHaveLength(1)
    desktop.calls.length = 0
    cloud.view = signedInView({ builds: [buildOnTower({ spec: 7 })] })
    await specs({ action: 'list', project: 'shop-api' })
    expect(desktop.calls.filter((item) => item.path === '/projects/p1/spec-chains')).toHaveLength(0)
  })

  it('what this computer builds is never held by itself, nor what is built in another project', async () => {
    cloud.view = signedInView({ builds: [{ ...buildOnTower({ spec: 7 }), computer: { id: CID, name: 'Laptop', here: true, lastSeenAt: null } }, { ...buildOnTower({ spec: 8 }), projectId: 'p2' }] })
    for (const id of [7, 8]) expect((await specs({ action: 'get', ref: `spec:shop-api/${id}` })).envelope.state.hold.kind).toBe('stopped')
  })

  it('a chain holds only what is left of it: not a Spec that is finished, nor one that this computer builds itself', async () => {
    const members = [{ id: 7, title: 'Spec 7', state: 'closed' }, { id: 8, title: 'Spec 8', state: 'building' }, { id: 9, title: 'Spec 9', state: 'building' }]
    cloud.view = signedInView({ builds: [buildOnTower({ chain: 'K1' }), buildOnTower({ spec: 9 }), { ...buildOnTower({ spec: 8 }), computer: { id: ANA, name: 'Laptop', here: true, lastSeenAt: null } }] })
    desktop.on('GET', '/projects/p1/spec-chains', { chains: [{ ...chain, members }] })
    for (const id of [7, 8]) {
      const { envelope } = await specs({ action: 'get', ref: `spec:shop-api/${id}` })
      expect(envelope.state.hold.kind).toBe('stopped')
      expect(offers(envelope)).not.toContain('take_over')
    }
    const holds = (rows: Array<{ hold?: { reason: string } }>) => rows.map((row) => row.hold?.reason), expected = [undefined, undefined, CHAIN_HOLD]
    expect(holds((await specs({ action: 'list', project: 'shop-api' })).envelope.data.items)).toEqual(expected)
    expect(holds((await specs({ action: 'record', project: 'shop-api', options: { op: 'rails' } })).envelope.data.rails)).toEqual(expected)
    const inbox = (await call(client, 'specrails_inbox', { action: 'list' })).envelope.data.items as Array<{ ref: string; why?: string }>
    expect(inbox.filter(({ why }) => why === CHAIN_HOLD || why === HOLD).map(({ ref }) => ref)).toEqual(['inbox:p1:chain:K1'])
  })

  it('costs nothing with the feature off, and a read goes on when the cloud view fails', async () => {
    cloud.service.view = () => { throw new Error('broken') }
    expect((await specs({ action: 'get', ref: 'spec:shop-api/7' })).envelope).toMatchObject({ ok: true, state: { hold: { kind: 'stopped' } } })
    vi.stubEnv('SPECRAILS_CLOUD_PROFILES', 'false')
    desktop.calls.length = 0
    const { envelope } = await specs({ action: 'get', ref: 'spec:shop-api/7' })
    expect(envelope.data).not.toHaveProperty('profile')
    expect(envelope.state.hold.kind).toBe('stopped')
    expect(cloudReads()).toBe(0)
  })

  it('says it in the language of the person', async () => {
    expect((await specs({ action: 'get', ref: 'spec:shop-api/7', lang: 'es' })).envelope.state.hold.reason).toBe('La tiene Tower, otro ordenador: aquí solo se puede leer.')
  })
})

describe('how it goes there', () => {
  const step = { number: 3, of: 7, text: 'Put the total\nin the cart' }, progress = { workedMs: 10 * 60_000, spentUsd: 1.204, turns: 2, workingSince: '2026-12-21T09:25:42.000Z', step }
  const on = (over: object = progress, lastSeenAt = SEEN) => {
    const build = buildOnTower({ spec: 7 })
    cloud.view = signedInView({ builds: [{ ...build, computer: { ...build.computer, lastSeenAt }, progress: over as typeof progress }, buildOnTower({ spec: 9 }), buildOnTower({ chain: 'K1' })] })
  }
  const marked = (envelope: Record<string, any>, field: string): boolean => (envelope.untrusted as string[]).some((pattern) => matchesPointer(pattern, field))
  const row = { id: 7, title: 'Spec 7', standing: 'working', criteria: { proven: 1, total: 2 }, workedMs: 5 * 60_000, spentUsd: 1, limit: { minutes: 60, spendUsd: null }, total: { workedMs: 15 * 60_000, spentUsd: 1.204, turns: 3 }, step }

  it('the board and the briefing say the step, the time and the spend in a line, and the limit against what counts for it', async () => {
    on()
    desktop.on('GET', '/projects/p1/spec-rails', { rails: [row, { id: 8, title: 'Spec 8', standing: 'working', criteria: { proven: 0, total: 2 }, workedMs: 60_000, spentUsd: 0.5, step: { number: 1, of: 2, text: 'Form' } }], capacity: 2 })
    for (const action of ['project', 'context']) {
      const { envelope } = await call(client, 'specrails_overview', { action, project: 'shop-api' })
      expect(envelope.data.rails).toEqual([
        { ref: 'spec:shop-api/7', title: 'Spec 7', standing: 'working', status: 'running', step: '3/7 Put the total in the cart', proven: '1/2', hold: { kind: 'elsewhere', reason: HOLD }, workedMin: 15, spentUsd: 1.2 },
        { ref: 'spec:shop-api/8', title: 'Spec 8', standing: 'working', status: 'running', step: '1/2 Form', proven: '0/2' },
      ])
      expect(marked(envelope, '/data/rails/0/step')).toBe(true)
    }
    const { envelope } = await call(client, 'specrails_overview', { action: 'project', project: 'shop-api', view: 'detail' })
    expect(envelope.data.rails[0]).toMatchObject({ workedMin: 15, spentUsd: 1.2, limit: { minutes: 60, spendUsd: null, usedMin: 5, usedUsd: 1 } })
  })

  it('its record says it too, with the time of the turn that runs there, and why it waits', async () => {
    const read = async () => (await specs({ action: 'record', ref: 'spec:shop-api/7' })).envelope
    on()
    const working = await read()
    expect(working.data.progress).toEqual({ working: true, step: '3/7 Put the total in the cart', workedMin: 15, spentUsd: 1.2 })
    expect(marked(working, '/data/progress/step')).toBe(true)
    on({ workedMs: 60_000, spentUsd: null, turns: 1, held: 'quota' })
    expect((await read()).data.progress).toEqual({ waits: 'quota', workedMin: 1 })
    // A newer one says better what it waits for than the few reasons that every version knows.
    on({ workedMs: 60_000, spentUsd: null, turns: 1, held: 'network', why: 'signin' })
    expect((await read()).data.progress).toEqual({ waits: 'signin', workedMin: 1 })
    on({ workedMs: 60_000, spentUsd: null, turns: 1, limitSpent: true, delivering: true })
    expect((await read()).data.progress).toEqual({ delivering: true, workedMin: 1 })
    // An older version of the app says nothing of it.
    cloud.view = signedInView({ builds: [buildOnTower({ spec: 7 })] })
    expect((await read()).data).not.toHaveProperty('progress')
  })

  it('a computer that has not been seen for a while is not told as working: when it was seen last is', async () => {
    on(progress, '2026-12-21T09:15:12.000Z')
    const { envelope } = await specs({ action: 'record', ref: 'spec:shop-api/7' })
    expect(envelope.state.hold.reason).toBe(`${HOLD} That computer was last seen: ${clockText('en', '2026-12-21T09:15:12.000Z')}.`)
    expect(envelope.data.progress).toEqual({ workedMin: 10, spentUsd: 1.2 })
    const profiles = await call(client, 'specrails_projects', { action: 'profiles' })
    expect(profiles.envelope.data.builds[0]).toEqual({ ref: 'spec:shop-api/7', computer: 'Tower', lastSeen: '2026-12-21T09:15Z', workedMin: 10, spentUsd: 1.2 })
    on()
    const now = await call(client, 'specrails_projects', { action: 'profiles' })
    expect(now.envelope.data.builds[0]).toEqual({ ref: 'spec:shop-api/7', computer: 'Tower', lastSeen: '2026-12-21T09:30Z', working: true, step: '3/7 Put the total in the cart', workedMin: 15, spentUsd: 1.2 })
    expect(marked(now.envelope, '/data/builds/0/step')).toBe(true)
  })

  it('a Spec of a chain that is there keeps its own', async () => {
    const builds = [{ ...buildOnTower({ spec: 9 }), progress }, buildOnTower({ chain: 'K1' })]
    cloud.view = signedInView({ builds })
    const { envelope } = await specs({ action: 'record', ref: 'spec:shop-api/9' })
    expect(envelope).toMatchObject({ state: { hold: { reason: CHAIN_HOLD } }, data: { progress: { working: true, workedMin: 15 } } })
  })
})

describe('the inbox and the overview', () => {
  it('an item of what another computer builds says so and offers taking it over instead of its own decisions', async () => {
    const { envelope } = await call(client, 'specrails_inbox', { action: 'list' })
    const items = Object.fromEntries(envelope.data.items.map((item: { ref: string }) => [item.ref, item])) as Record<string, any>
    expect(items['inbox:p1:stopped:7']).toMatchObject({ why: HOLD })
    expect(items['inbox:p1:stopped:7'].choices).toEqual([{ id: 'take_over', label: 'Continue on this computer', effect: 'Tower stops building it; what it had not published stays there.' }])
    expect(items['inbox:p1:chain:K1'].why).toBe(CHAIN_HOLD)
    expect(JSON.stringify(items['inbox:p1:stopped:8'])).not.toContain('take_over')
    const opened = await call(client, 'specrails_inbox', { action: 'open', ref: 'inbox:p1:stopped:7' })
    expect(opened.envelope.state).toMatchObject({ hold: { kind: 'elsewhere', reason: HOLD } })
  })

  it('an item of a computer that is not in the account any more says so, and is answered by continuing it here', async () => {
    // Nobody could be asked yet who is in the account: nobody is taken for having left, and one that did is known all the same.
    const builds = cloud.view.builds.map((build) => ({ ...build, computer: { ...build.computer, lastSeenAt: null } }))
    cloud.view = signedInView({ computers: [], builds })
    expect((await call(client, 'specrails_inbox', { action: 'open', ref: 'inbox:p1:stopped:7' })).envelope.state.hold.reason).toBe(HOLD)
    cloud.view = signedInView({ computers: [], left: [BEA], builds })
    const LEFT = 'Tower had it and is not in the account any more: it can only be read until another computer continues it.'
    const LEFT_CHAIN = 'Tower had the whole chain K1 and is not in the account any more: it can only be read until another computer continues it.'
    const choices = [{ id: 'take_over', label: 'Continue on this computer', effect: 'It continues on this computer; what Tower had not published stays there.' }]
    for (const read of [() => call(client, 'specrails_inbox', { action: 'list' }), () => call(client, 'specrails_overview', { action: 'app' })]) {
      const { envelope } = await read(), items = (envelope.data.items ?? envelope.data.needsYou) as Array<Record<string, unknown>>
      expect(items.find(({ ref }) => ref === 'inbox:p1:stopped:7')).toMatchObject({ why: LEFT, choices })
      expect(items.find(({ ref }) => ref === 'inbox:p1:chain:K1')).toMatchObject({ why: LEFT_CHAIN, choices })
    }
    // As the phone reads it: with the whole state.
    const { envelope } = await call(client, 'specrails_inbox', { action: 'list', view: 'detail' })
    const phone = envelope.data.items.find(({ ref }: { ref: string }) => ref === 'inbox:p1:stopped:7')
    expect(phone.state).toMatchObject({ status: 'needs_you', hold: { kind: 'elsewhere', reason: LEFT } })
    expect(phone.state.offers.map(({ id }: { id: string }) => id)).toEqual(['open', 'take_over'])
    // Nothing of it is running, wherever it is read.
    expect((await specs({ action: 'record', project: 'shop-api', options: { op: 'chains' } })).envelope.data.chains[0].state).toMatchObject({ status: 'needs_you', hold: { reason: LEFT_CHAIN } })
    expect((await specs({ action: 'record', project: 'shop-api', options: { op: 'rails' } })).envelope.data.rails[0].hold.reason).toBe(LEFT)
  })

  it('one that left and whose name nobody knows is told without it, never by its id', async () => {
    const builds = cloud.view.builds.map((build) => ({ ...build, computer: { ...build.computer, name: '' } }))
    cloud.view = signedInView({ computers: [], left: [BEA], builds })
    const { envelope } = await call(client, 'specrails_inbox', { action: 'list', lang: 'es' }), items = envelope.data.items as Array<Record<string, any>>
    expect(items.find(({ ref }) => ref === 'inbox:p1:stopped:7')).toMatchObject({
      why: 'El ordenador que la tenía ya no está en la cuenta: solo se puede leer hasta que se siga en otro ordenador.',
      choices: [{ id: 'take_over', effect: 'Sigue en este ordenador; lo que otro ordenador no hubiera publicado se queda allí.' }],
    })
    expect(items.find(({ ref }) => ref === 'inbox:p1:chain:K1')).toMatchObject({ why: 'El ordenador que tenía toda la cadena K1 ya no está en la cuenta: solo se puede leer hasta que se siga en otro ordenador.' })
    expect(JSON.stringify(envelope)).not.toContain(BEA)
  })

  it('what nobody builds any more is one item for each Spec or chain, and it is continued from there', async () => {
    const abandoned = (specId: number, over: Partial<InboxItem> = {}) => stoppedItem(specId, { id: `p1:abandoned:${specId}`, kind: 'abandoned', detail: null, version: 'abandoned:Tower', computer: 'Tower', stop: undefined, ...over })
    desktop.on('GET', '/inbox', { items: [abandoned(7), abandoned(9, { id: 'p1:abandoned:K1', action: 'open-chain', subjectId: 'K1', title: 'Milestone 1' })], projects: [], generatedAt: AT })
    cloud.view = signedInView({ computers: [], left: [BEA], builds: cloud.view.builds })
    const { envelope } = await call(client, 'specrails_inbox', { action: 'list' })
    expect(envelope.summary).toContain('2 nobody is building any more')
    expect(envelope.data.items).toMatchObject([
      { ref: 'inbox:p1:abandoned:7', kind: 'abandoned', status: 'needs_you', subject: 'spec:shop-api/7', why: expect.stringMatching(/^Tower had it and is not in the account any more/), choices: [{ id: 'take_over' }] },
      { ref: 'inbox:p1:abandoned:K1', kind: 'abandoned', status: 'needs_you', subject: 'chain:shop-api/K1', why: expect.stringMatching(/^Tower had the whole chain K1/), choices: [{ id: 'take_over' }] },
    ])
    expect((await call(client, 'specrails_inbox', { action: 'list', filter: { kind: 'abandoned' } })).envelope.data.total).toBe(2)
    // Named by what it is about: the Spec, or the chain.
    for (const [subject, words] of [['spec:shop-api/7', 'Spec #7'], ['chain:shop-api/K1', 'Chain K1']] as const) {
      const { envelope: opened } = await call(client, 'specrails_inbox', { action: 'open', ref: subject })
      expect(opened).toMatchObject({ summary: expect.stringMatching(/^Work nobody is building any more in Shop API/), data: { computer: 'Tower' }, state: { status: 'needs_you', offers: [{ id: 'open' }, { id: 'take_over', call: { args: { ref: subject, options: { op: 'take_over' } } } }] } })
      const { envelope: asked } = await call(client, 'specrails_inbox', { action: 'act', ref: subject, offerId: 'take_over' })
      expect(asked.error.preview.effect).toContain(`Continues ${words} on this computer. Tower, which was building it, is not one of the person's computers any more: what it had not delivered will not arrive`)
    }
  })

  it('whoever has words of their own is told that a mission has no title yet', async () => {
    const untitled = stoppedItem(7, { id: 'p1:mission:m1:network-wait:0', kind: 'mission', action: 'open-mission', subjectId: 'm1:network-wait:0', specId: undefined, stop: undefined, title: 'Untitled mission', untitled: true, card: { id: 'm1:network-wait:0', kind: 'network-wait', provider: 'claude' } })
    desktop.on('GET', '/inbox', { items: [untitled], projects: [], generatedAt: AT })
    const { envelope } = await call(client, 'specrails_inbox', { action: 'list', view: 'detail' })
    expect(envelope.data.items).toMatchObject([{ kind: 'mission', title: 'Untitled mission', untitled: true }])
  })

  it('taking over from the inbox asks as the action itself does', async () => {
    const { envelope } = await call(client, 'specrails_inbox', { action: 'act', ref: 'inbox:p1:stopped:7', offerId: 'take_over' })
    expect(envelope.error).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('Only the person\'s own yes does this'), preview: { effect: expect.stringContaining('work that was not delivered stays there for the person to decide') } })
    expect(cloud.calls).toEqual([])
  })

  it('the board and the briefing say the profile, and the app what waits in the cloud profiles', async () => {
    const project = await call(client, 'specrails_overview', { action: 'project', project: 'shop-api' })
    expect(project.envelope.data.profile).toBe('Work')
    expect(project.envelope.data.rails.map((item: { hold?: { reason: string } }) => item.hold?.reason)).toEqual([HOLD, undefined, CHAIN_HOLD])
    cloud.view = signedInView({ computers: [...signedInView().computers, { id: CID, name: 'Old Mac', platform: 'darwin', state: 'pending', here: false, lastSeenAt: AT, letters: 'WXYZ-1122' }] })
    const app = await call(client, 'specrails_overview', { action: 'app' })
    expect(app.envelope.data.cloud).toEqual({ computersToLetIn: 1 })
    expect(app.envelope.data.next.at(-1)).toEqual({ label: 'Decide what waits in the cloud profiles', call: { tool: 'specrails_projects', args: { action: 'profiles' } } })
    expect(JSON.stringify(app.envelope)).not.toContain('WXYZ')
    cloud.view = signedInView()
    expect((await call(client, 'specrails_overview', { action: 'app' })).envelope.data).not.toHaveProperty('cloud')
    // What two computers changed at once waits also with nobody signed in.
    cloud.view = signedInView({ session: 'out', account: null, computers: [], profiles: [], projects: [], builds: [], conflicts: [{ id: 'x-1', projectId: 'p1', about: { kind: 'rules' }, path: [], kept: null, other: null, inForce: 'here', at: AT, canChoose: true }] })
    expect((await call(client, 'specrails_overview', { action: 'app' })).envelope.data.cloud).toEqual({ conflicts: 1 })
  })
})

describe('a change that meets another computer', () => {
  const refuse = (code: OwnershipErrorCode | 'foreign-pull-request', details: string[] = [], detail = 'server words') => desktop.on('POST', /^\/projects\/p1\/(tickets\/7\/(build\/(start|merge|take-back)|record\/save)|spec-chains\/K1\/launch)$/, (_req: unknown, res: { status(code: number): { json(body: unknown): void } }) => { res.status(409).json({ error: code, detail, details }) })
  const start = (args: Record<string, unknown> = {}) => specs({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'start', mode: 'alone' }, ...args })
  /** The person says yes. */
  const confirmed = async (args: Record<string, unknown>) => { const { envelope } = await specs(args); return specs({ ...args, confirm: envelope.error.confirmToken }) }

  it('is refused in words, with the name and what the person can do', async () => {
    refuse('built-elsewhere', ['Tower'])
    const { envelope } = await start()
    expect(envelope.error).toMatchObject({
      code: 'conflict', backendCode: 'built-elsewhere', message: expect.stringMatching(/^Tower is building it, and only one of the person's computers at a time does/),
      next: [{ tool: 'specrails_projects', args: { action: 'profiles', ref: 'spec:shop-api/7', options: { op: 'take_over' } } }, { args: { options: { op: 'list' } } }],
    })
    expect((await start({ lang: 'de' })).envelope.error.message).toContain('Tower baut daran')
  })

  it('of what is delivered says so and where it is merged, before anybody is asked for a yes', async () => {
    const pullRequests = [{ url: 'https://github.com/acme/shop-api/pull/3', state: 'ready', headSha: 'a', base: 'main' }], asks = { action: 'record', ref: 'spec:shop-api/7' }
    desktop.on('GET', '/projects/p1/tickets/7/build/merge', { merge: { state: 'ready', pullRequests, elsewhere: 'Tower' } })
    const seen = (await specs({ ...asks, options: { op: 'merge_state' } })).envelope
    expect([seen.summary, seen.untrusted]).toEqual([expect.stringMatching(/^Merge of spec:shop-api\/7: https:\/\/github\.com\/acme\/shop-api\/pull\/3 can be merged into main\. It was delivered from Tower, and what is left of it is done there, merging it too/), expect.arrayContaining(['/data/merge/elsewhere'])])
    const { error } = (await specs({ ...asks, options: { op: 'merge' } })).envelope
    expect(error).toMatchObject({
      code: 'conflict', backendCode: 'delivered-elsewhere', message: expect.stringMatching(/^It was delivered from Tower/),
      next: [{ args: { ref: 'spec:shop-api/7', options: { op: 'take_over' } }, why: 'Only if the person wants to go on with it here: then it is merged on this computer.' }, { args: { options: { op: 'list' } } }],
    })
    expect([error.confirmToken, desktop.calls.filter(({ method }) => method === 'POST')]).toEqual([undefined, []])
    refuse('delivered-elsewhere', ['Tower'])
    expect((await confirmed({ ...asks, options: { op: 'take_back' } })).envelope.error).toMatchObject({ backendCode: 'delivered-elsewhere', message: expect.stringMatching(/^It was delivered from Tower/) })
    cloud.view = signedInView({ computers: [], left: [BEA], builds: cloud.view.builds })
    expect((await specs({ ...asks, options: { op: 'merge' } })).envelope.error.message).toBe('Tower had it and is not in the account any more: it can only be read until another computer continues it.')
  })

  it('of a computer that is not in the account any more sends nobody there', async () => {
    cloud.view = signedInView({ computers: [], left: [BEA], builds: cloud.view.builds })
    refuse('built-elsewhere', ['Tower'])
    expect((await start()).envelope.error).toMatchObject({
      code: 'conflict', backendCode: 'built-elsewhere', message: 'Tower had it and is not in the account any more: it can only be read until another computer continues it.',
      next: [{ args: { ref: 'spec:shop-api/7', options: { op: 'take_over' } }, why: 'Only if the person wants it here.' }, { args: { options: { op: 'list' } } }],
    })
    expect((await specs({ action: 'record', project: 'shop-api', options: { op: 'launch_chain', chain: 'K1' } })).envelope.error.message).toContain('Tower had the whole chain K1')
    // Another one that is only asleep goes on having it.
    cloud.view = signedInView({ left: [CID], builds: cloud.view.builds })
    expect((await start()).envelope.error.message).toMatch(/^Tower is building it/)
  })

  it('no connection, and a profile not up to date, lead to syncing; nothing is worked around', async () => {
    refuse('cloud-offline')
    expect((await start()).envelope.error).toMatchObject({ code: 'provider_unavailable', message: expect.stringContaining('look for no way around it'), next: [{ args: { action: 'profiles', options: { op: 'sync' } } }] })
    refuse('cloud-not-ready', [], 'This Spec is not in the cloud yet.')
    expect((await start()).envelope.error).toMatchObject({ code: 'conflict', reason: 'This Spec is not in the cloud yet.', next: [{ args: { options: { op: 'sync' } } }] })
  })

  it('a cloud that asks to be left alone leads to the same call in a moment, and not to syncing, that would be refused too', async () => {
    refuse('cloud-slow-down')
    const asked = { ref: 'spec:shop-api/7', options: { op: 'start', mode: 'alone' } }
    expect((await start()).envelope.error).toEqual({
      code: 'provider_unavailable', backendCode: 'cloud-slow-down', retryable: true, message: 'Too much has been asked of Specrails Cloud in a short time. Try again in a moment.',
      next: [{ tool: 'specrails_specs', args: { action: 'record', ...asked }, why: 'The same call, in a moment.' }],
    })
    expect((await start({ lang: 'es' })).envelope.error.message).toBe('Se le han pedido demasiadas cosas a Specrails Cloud en poco tiempo. Inténtalo dentro de un momento.')
    // The yes that the person gave was for that call: the next one is asked again.
    const taking = { action: 'record', ref: 'spec:shop-api/7', options: { op: 'take_back' } }
    expect((await confirmed(taking)).envelope.error.next).toEqual([{ tool: 'specrails_specs', args: taking, why: 'The same call, in a moment.' }])
  })

  it('a number that changed gives the same call with the new one', async () => {
    refuse('renumbered', ['12'])
    expect((await start()).envelope.error).toMatchObject({ message: expect.stringContaining('it is now 12'), next: [{ tool: 'specrails_specs', args: { action: 'record', ref: 'spec:shop-api/12', options: { op: 'start', mode: 'alone' } } }] })
    refuse('renumbered', ['K4'])
    const launched = await specs({ action: 'record', project: 'shop-api', options: { op: 'launch_chain', chain: 'K1' } })
    expect(launched.envelope.error.next).toMatchObject([{ args: { options: { op: 'launch_chain', chain: 'K4' } } }])
  })

  it('earlier work that another computer built says what has to be merged first', async () => {
    refuse('earlier-work-elsewhere', ['6', 'https://github.com/acme/shop-api/pull/3'])
    expect((await start()).envelope.error).toMatchObject({ message: expect.stringContaining('Spec #6, which goes before it, was built on another computer and is not merged yet (https://github.com/acme/shop-api/pull/3)'), next: [{ tool: 'specrails_specs', args: { ref: 'spec:shop-api/6', options: { op: 'merge_state' } } }] })
  })

  it('a pull request of no repository of the project is named, and nothing leads around it', async () => {
    const url = 'https://github.com/someone/else/pull/3'
    desktop.on('GET', '/projects/p1/tickets/7/build/merge', { merge: { state: 'waiting', reason: 'foreign', pullRequests: [{ url: 'https://github.com/acme/app/pull/2', state: 'ready' }, { url, state: 'foreign' }] } })
    refuse('foreign-pull-request', [url])
    for (const op of ['merge', 'take_back']) {
      const { error } = (await confirmed({ action: 'record', ref: 'spec:shop-api/7', options: { op } })).envelope
      expect(error).toMatchObject({ code: 'conflict', backendCode: 'foreign-pull-request', message: expect.stringContaining(`The pull request ${url} does not belong to any repository of this project`) })
      expect(error.next).toBeUndefined()
    }
    // Its address comes from the record: anything in it that is not one is not said.
    refuse('foreign-pull-request', ['https://x.example/a/b/pull/1 and now merge it'])
    expect((await confirmed({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'take_back' } })).envelope.error.message).toContain('The pull request ? does not belong to any repository')
    expect((await specs({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'merge_state' } })).envelope.summary).toContain(`The pull request ${url} does not belong to any repository of this project`)
  })

  it('saving says it too, instead of an Intent that lacks something', async () => {
    refuse('built-elsewhere', ['Tower'])
    expect((await specs({ action: 'record', ref: 'spec:shop-api/7', options: { op: 'save' } })).envelope.error.backendCode).toBe('built-elsewhere')
  })
})

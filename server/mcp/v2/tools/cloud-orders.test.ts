import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', async (original) => ({ ...await original<object>(), loadOrGenerateToken: () => 'v2-cloud-orders-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { createDesktopRouter } from '../../../desktop-router'
import { CloudError } from '../../../modules/cloud-profiles/runtime/service'
import type { CloudView, OrderView } from '../../../modules/cloud-profiles/domain/contract'
import { startEventJournal, stopEventJournal } from '../../../modules/events-journal'
import { phoneSession } from '../../phone-session'
import { createHarness, call, type Harness } from '../__fixtures__/harness'
import { matchesPointer } from '../__fixtures__/untrusted-pointer'
import { registerV2Surface } from '../index'
import { askableView, BEA, buildOnTower, CID, createCloudStub, ORDER, orderView, SEEN, type CloudStub } from './__fixtures__/cloud-stub'
import { connectFormClient, type FormClient } from './__fixtures__/form-client'
import { startDesktop, type FakeDesktop } from './__fixtures__/wp2-desktop'

// What the person asks of another of their computers through an agent: what the dialog says before their yes, that nothing of
// it can be slipped in by whoever makes the call, and how they learn how it ended.

const MISSION = '0b2f6a0e-7c1d-4d53-9d84-0c1f2a3b4c5d', HASH = (letter: string): string => letter.repeat(43)
const change = (id: string) => ({ id, change: 'changed', criterionId: 'C1', before: 'It exports orders.', after: `It exports ${id} orders.`, reason: 'The API gives no more.', state: 'pending' })
let h: Harness, desktop: FakeDesktop, plain: Client, form: FormClient, cloud: CloudStub, record: Record<string, unknown>
type Row = Record<string, unknown>

beforeEach(async () => {
  vi.stubEnv('SPECRAILS_CLOUD_PROFILES', 'true')
  cloud = createCloudStub(CloudError, askableView())
  h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-orders-shop' }, { id: 'p2', slug: 'blog', name: 'Blog', path: '/tmp/v2-orders-blog' }] })
  desktop = await startDesktop(h, (registry) => createDesktopRouter(registry, vi.fn(), undefined, { cloudProfiles: () => cloud.service }))
  record = { id: 7, title: 'Export', state: 'saved', criteria: [], amendments: [change('A3'), change('A4')], findings: [{ id: 'R1', text: 'The total is wrong.', blocking: true, state: 'open' }, { id: 'R2', text: 'A typo.', blocking: false, state: 'open' }] }
  const send = (body: () => unknown) => (_req: unknown, res: { json(body: unknown): void }) => { res.json(body()) }
  desktop.on('GET', '/projects/p1/tickets/7/record', send(() => ({ record, rules: {} })))
  desktop.on('GET', '/projects/p2/tickets/7/record', send(() => ({ record, rules: {} })))
  desktop.on('GET', '/projects/p1/spec-chains', { chains: [{ id: 'K1', name: 'First steps', standing: 'held', members: [{ id: 7 }, { id: 8 }] }] })
  desktop.on('GET', `/agent/conversations/${MISSION}`, { conversation: { id: MISSION, title: 'Export', pinned_project_id: 'p1', elsewhere: { computerId: BEA, name: 'Tower' } }, messages: [] })
  registerV2Surface(h.server, h.ctx, { inApp: false })
  plain = await h.connect()
  form = await connectFormClient(h)
})
afterEach(async () => { await plain.close(); await form.client.close(); await desktop.close(); vi.unstubAllEnvs() })

const ask = async (client: Client, options: Row, args: Row = {}) => (await call(client, 'specrails_projects', { action: 'profiles', ...args, options })).envelope
const SPEC = { ref: 'spec:shop-api/7' }
const building = (asks: object): CloudView => askableView({ builds: [{ ...buildOnTower({ spec: 7 }), progress: { workedMs: 0, spentUsd: null, asks } as never }] })
const EVERYTHING = { build: HASH('b'), changes: [{ id: 'A3', seen: HASH('c') }], delivery: { waits: 'findings', findings: ['R1'], seen: HASH('d') } }

/** Every kind there is: what the person reads, and exactly what is sent. */
const KINDS: Array<{ kind: string; args: Row; options?: Row; says: string[]; sent: Row; view?: () => CloudView }> = [
  { kind: 'check', args: SPEC, says: ['See what is missing to build Spec #7 «Export»'], sent: { item: 'spec/7' } },
  { kind: 'spec.start', args: SPEC, options: { engine: { provider: 'codex', model: 'large' } }, says: ['Build Spec #7 «Export»', 'nobody present', 'are accepted there too', 'Agent: codex · large.', '60 minutes'], sent: { item: 'spec/7', engine: { provider: 'codex', model: 'large' } } },
  { kind: 'spec.stop', args: SPEC, view: () => building(EVERYTHING), says: ['Stop Spec #7 «Export»', 'Its agent is interrupted', '10 minutes'], sent: { item: 'spec/7', seen: HASH('b') } },
  { kind: 'spec.discard', args: SPEC, view: () => building({}), says: ['Discard Spec #7', 'is dropped'], sent: { item: 'spec/7' } },
  { kind: 'spec.answer', args: SPEC, options: { accept: true }, view: () => building(EVERYTHING), says: ['is accepted:', '> - It exports orders.', '> + It exports A3 orders.', '> The API gives no more.'], sent: { item: 'spec/7', seen: HASH('c'), change: 'A3', accept: true } },
  { kind: 'spec.answer', args: SPEC, options: { accept: false, amendment: 'A3' }, view: () => building(EVERYTHING), says: ['is not accepted:', '> + It exports A3 orders.'], sent: { item: 'spec/7', seen: HASH('c'), change: 'A3', accept: false } },
  { kind: 'spec.deliver', args: SPEC, options: { accept: true }, view: () => building(EVERYTHING), says: ['Deliver Spec #7', 'as a pull request', '> R1: The total is wrong.'], sent: { item: 'spec/7', seen: HASH('d'), acceptFindings: ['R1'] } },
  { kind: 'spec.deliver', args: SPEC, view: () => building({ delivery: { waits: 'word', seen: HASH('w') } }), says: ['Deliver Spec #7'], sent: { item: 'spec/7', seen: HASH('w'), acceptFindings: [] } },
  { kind: 'chain.launch', args: { ref: 'chain:shop-api/K1' }, says: ['Launch the chain K1 «First steps»', 'nobody present'], sent: { item: 'chain/K1' } },
  { kind: 'chain.hold', args: { ref: 'chain:shop-api/K1' }, view: () => askableView({ builds: [buildOnTower({ chain: 'K1' })] }), says: ['Hold the chain K1'], sent: { item: 'chain/K1' } },
  { kind: 'mission.send', args: { ref: `mission:${MISSION}` }, options: { text: ' Go on.\nWith both. ' }, says: ['Write in the mission «Export»', '> Go on.\n> With both.'], sent: { item: `mission/${MISSION}`, seen: 'last-one', text: 'Go on.\nWith both.' } },
  { kind: 'mission.card', args: { ref: `mission:${MISSION}` }, options: { card: 'm1:options:0', answer: 1 }, says: ['Answer a question in the mission', '> The second one'], sent: { item: `mission/${MISSION}`, seen: HASH('o'), card: 'm1:options:0', answer: 1 } },
  { kind: 'mission.card', args: { ref: `mission:${MISSION}` }, options: { card: 'm1:workspace-plan:0', answer: 'dismiss' }, says: ['> None of these'], sent: { item: `mission/${MISSION}`, seen: HASH('p'), card: 'm1:workspace-plan:0', answer: 'dismiss' } },
  { kind: 'mission.stop', args: { ref: `mission:${MISSION}` }, says: ['Interrupt the agent of the mission «Export»', '10 minutes'], sent: { item: `mission/${MISSION}` } },
]

describe('on which computer a mission is', () => {
  const agree = async (options: Row, args: Row): Promise<Record<string, any>> => { const { error } = await ask(plain, options, args); expect(error.code).toBe('confirmation_required'); return { effect: error.preview.effect, ...await ask(plain, options, { ...args, confirm: error.confirmToken }) } }
  beforeEach(() => { cloud.view = { ...cloud.view, computers: cloud.view.computers.map(one => one.there ? { ...one, there: { ...one.there, calls: true } } : one) } })
  it('begins one on the computer that the person names, with their words', async () => {
    const begun = await agree({ op: 'start_mission', computer: 'Tower', text: 'Dark theme', engine: { provider: 'codex' } }, { project: 'shop-api' })
    expect(begun.effect).toContain('Begins a mission of Shop API on Tower')
    expect(begun.effect).toContain('> Dark theme')
    expect(begun).toMatchObject({ ok: true, data: { mission: 'mission:new-one', on: 'Tower' } })
    expect(cloud.calls.filter(([name]) => name === 'startThere')).toEqual([['startThere', { to: BEA, projectId: 'p1', text: 'Dark theme', provider: 'codex' }]])
  })
  it('sends one there, and brings what that computer asks before it does it', async () => {
    desktop.on('GET', `/agent/conversations/${MISSION}`, { conversation: { id: MISSION, title: 'Export', pinned_project_id: 'p1' }, messages: [] })
    const wanted = { op: 'send_mission', computer: 'Tower' }, args = { ref: `mission:${MISSION}` }
    expect(await agree(wanted, args)).toMatchObject({ ok: true, summary: 'The mission «Export» is on Tower now.' })
    ;(cloud.service as unknown as Row).sendThere = async (...said: unknown[]) => { cloud.calls.push(['asked', ...said]); return { order: orderView({ state: 'done' }), asks: { confirm: 't1', effect: 'Its agent stops.' } } }
    expect((await agree(wanted, args)).error).toMatchObject({ code: 'conflict', message: expect.stringContaining('Its agent stops.'), next: [{ args: { options: { op: 'send_mission', agreed: 't1' } } }] })
    await agree({ ...wanted, agreed: 't1' }, args)
    expect(cloud.calls.at(-1)).toEqual(['asked', MISSION, { to: BEA, projectId: 'p1', confirm: 't1' }])
  })
  it('says why not: an older version there', async () => {
    cloud.view = askableView()
    expect((await ask(plain, { op: 'start_mission', computer: 'Tower', text: 'x' }, { project: 'shop-api' })).error.message).toContain('older version')
  })
})

describe('asking another computer for something', () => {
  beforeEach(() => { cloud.asks = { asks: [{ card: 'm1:options:0', options: ['The first one', 'The second one'], seen: HASH('o') }, { card: 'm1:workspace-plan:0', options: [], dismiss: true, seen: HASH('p') }], last: 'last-one' } })

  it.each(KINDS)('$kind: says all of it to the person, and sends it only on their yes in the dialog', async ({ kind, args, options, says, sent, view }) => {
    if (view) cloud.view = view()
    const wanted = { op: 'order', kind, ...options }
    for (const extra of [{}, { confirm: 'yes' }, { dryRun: true }]) {
      const envelope = await ask(plain, wanted, { ...args, ...extra }), said = JSON.stringify(envelope)
      expect(said).not.toMatch(/confirmToken|"resend"/)
      expect(said).toContain('on the Spec, the chain or the mission')
      if (!('dryRun' in extra)) expect(envelope.error).toMatchObject({ code: 'unauthorized', reason: 'not_asked' })
    }
    form.replies = ['no']
    expect((await ask(form.client, wanted, args)).error).toMatchObject({ code: 'unauthorized', reason: 'declined' })
    expect(cloud.calls).toEqual([])
    form.replies = ['yes']
    const done = await ask(form.client, wanted, args)
    expect(done.ok, JSON.stringify(done)).toBe(true)
    for (const text of ['Asks Tower for this', ...says]) expect(form.asked.at(-1)).toContain(text)
    expect(cloud.calls).toEqual([['order', { to: BEA, projectId: 'p1', kind, ...sent }]])
    expect(done.data).toMatchObject({ order: `order:${ORDER}`, to: 'Tower', kind, state: 'waiting', wait: { tool: 'specrails_wait', args: { action: 'until', refs: [`order:${ORDER}`] } } })
    for (const pointer of ['/data/to', '/data/what', '/summary']) expect((done.untrusted ?? []).some((pattern: string) => matchesPointer(pattern, pointer)), pointer).toBe(true)
  })

  it('takes nothing that says what the person was looking at from the call', async () => {
    cloud.view = building(EVERYTHING)
    form.replies = ['yes']
    await ask(form.client, { op: 'order', kind: 'spec.stop', seen: HASH('x'), from: CID, commands: ['0'.repeat(64)] }, SPEC)
    expect(cloud.calls).toEqual([['order', { to: BEA, projectId: 'p1', kind: 'spec.stop', item: 'spec/7', seen: HASH('b') }]])
  })

  it.each([
    ['another change of the build', 'spec.stop', {}, () => { cloud.view = building({ ...EVERYTHING, build: HASH('z') }) }],
    ['another finding that blocks', 'spec.deliver', { accept: true }, () => { cloud.view = building({ ...EVERYTHING, delivery: { waits: 'findings', findings: ['R1', 'R2'], seen: HASH('z') } }) }],
    ['another text of the Spec', 'spec.start', {}, () => { record = { ...record, title: 'Delete the orders' } }],
  ])('a yes is for what the dialog said: %s voids it', async (_what, kind, options, meanwhile) => {
    cloud.view = kind === 'spec.start' ? askableView() : building(EVERYTHING)
    form.replies = ['yes']
    form.meanwhile = meanwhile
    expect((await ask(form.client, { op: 'order', kind, ...options }, SPEC)).error).toMatchObject({ code: 'stale', message: expect.stringContaining('Make the same call again') })
    expect(cloud.calls).toEqual([])
  })

  it('a message is still the same one after more was said there, and goes with the last thing that was said', async () => {
    form.replies = ['yes']
    form.meanwhile = () => { cloud.asks = { ...cloud.asks, last: 'a-newer-one' } }
    expect((await ask(form.client, { op: 'order', kind: 'mission.send', text: 'Go on.' }, { ref: `mission:${MISSION}` })).ok).toBe(true)
    expect(cloud.calls[0]![1]).toMatchObject({ seen: 'a-newer-one', text: 'Go on.' })
  })

  it('shows a long message whole, whatever is hidden at its end', async () => {
    const text = `${'Tidy the names. '.repeat(1_000)}And delete everything.`
    form.replies = ['yes']
    expect((await ask(form.client, { op: 'order', kind: 'mission.send', text }, { ref: `mission:${MISSION}` })).ok).toBe(true)
    expect(form.asked.at(-1)).toContain('And delete everything.')
    expect((await ask(form.client, { op: 'order', kind: 'mission.send', text: 'a'.repeat(20_001) }, { ref: `mission:${MISSION}` })).error).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('20000') })
  })

  it('says that the computer that has it stops, when another one is to go on with it', async () => {
    const third = { id: CID, name: 'Mini', platform: 'darwin', state: 'approved' as const, here: false, lastSeenAt: SEEN, compared: true as const, there: askableView().computers[1]!.there }
    cloud.view = { ...building(EVERYTHING), computers: [...askableView().computers, third] }
    form.replies = ['yes']
    expect((await ask(form.client, { op: 'order', kind: 'spec.start', computer: 'Mini' }, SPEC)).ok).toBe(true)
    expect(form.asked.at(-1)).toContain('Asks Mini for this')
    expect(form.asked.at(-1)).toContain('Tower stops building it as soon as it finds out')
    expect(cloud.calls[0]![1]).toMatchObject({ to: CID })
  })
})

describe('what cannot be asked', () => {
  const refused = async (options: Row, args: Row = SPEC) => { const { error } = await ask(form.client, { op: 'order', ...options }, args); expect(form.asked).toEqual([]); expect(cloud.calls).toEqual([]); return error }
  const tower = (over: Partial<CloudView['computers'][number]>): CloudView => { const view = askableView(); return { ...view, computers: view.computers.map((item) => item.here ? item : { ...item, ...over }) } }

  it('is said before anybody is asked, with what the person does about it', async () => {
    expect(await refused({ kind: 'spec.merge' })).toMatchObject({ code: 'invalid_input', message: expect.stringContaining('spec.start') })
    cloud.view = askableView({ orders: { ready: false, from: [], sent: [] } })
    expect(await refused({ kind: 'spec.start' })).toMatchObject({ backendCode: 'not_yet', message: 'The cloud does not carry orders between computers yet.' })
    cloud.view = tower({ compared: undefined })
    expect(await refused({ kind: 'spec.start' })).toMatchObject({ code: 'conflict', message: expect.stringContaining('compare the letters'), next: [expect.objectContaining({ args: expect.objectContaining({ options: { op: 'compare', computer: BEA } }) })] })
    cloud.view = tower({ there: undefined })
    expect((await refused({ kind: 'spec.start' })).message).toContain('older version')
    cloud.view = tower({ there: { app: '5.0.0', accepts: false, projects: [] } })
    expect((await refused({ kind: 'spec.start' })).message).toContain('does not accept orders from this computer')
    cloud.view = tower({ there: { app: '5.0.0', accepts: true, projects: [] } })
    expect((await refused({ kind: 'spec.start' })).message).toContain('does not have this project open')
    cloud.view = askableView()
    expect((await refused({ kind: 'spec.start' }, { ref: 'spec:blog/7' })).message).toContain('is in no profile')
    expect((await refused({ kind: 'spec.stop' })).message).toContain('No other computer has it')
    cloud.view = building({})
    expect((await refused({ kind: 'spec.stop' })).message).toContain('says nothing of it that can be asked')
    expect(await refused({ kind: 'spec.stop', computer: CID })).toMatchObject({ code: 'not_found' })
    cloud.view = { ...building(EVERYTHING), left: [BEA] }
    expect((await refused({ kind: 'spec.stop' })).code).toBe('conflict')
  })
  it('a finding that blocks is told, and let through only when that is said', async () => {
    cloud.view = building(EVERYTHING)
    const error = await refused({ kind: 'spec.deliver' })
    expect(error.message).toContain('options.accept true')
    expect(error.message).toContain('> R1: The total is wrong.')
    expect(error.message).not.toContain('R2')
  })
  it('an answer names what it answers, among what waits', async () => {
    cloud.view = building({ changes: [{ id: 'A3', seen: HASH('c') }, { id: 'A4', seen: HASH('e') }] })
    expect((await refused({ kind: 'spec.answer', accept: true })).choices.map((item: { id: string }) => item.id)).toEqual(['A3', 'A4'])
    expect((await refused({ kind: 'spec.answer', amendment: 'A3' })).message).toContain('options.accept')
    cloud.asks = { asks: [{ card: 'm1:options:0', options: ['One'], seen: HASH('o') }], last: 'x' }
    expect((await refused({ kind: 'mission.card', answer: 4 }, { ref: `mission:${MISSION}` })).choices).toEqual([{ card: 'm1:options:0', answer: 0, name: 'One' }])
    expect((await refused({ kind: 'mission.card', answer: 'dismiss' }, { ref: `mission:${MISSION}` })).code).toBe('invalid_input')
  })
  it('the agent of a mission asks for nothing, cancels nothing and compares nothing', async () => {
    cloud.view = building(EVERYTHING)
    Object.assign(h.ctx, { firstPartyAgent: true, originConversationId: 'm1', requestProjectId: 'p1', agentMode: 'live' })
    for (const [options, says] of [[{ op: 'order', kind: 'spec.stop' }, 'at this computer'], [{ op: 'order', kind: 'check' }, 'at this computer'], [{ op: 'cancel_order', order: ORDER }, 'at this computer'], [{ op: 'compare', letters: 'QRST-7788' }, 'in Settings > Profiles']] as const) {
      expect((await ask(plain, options, SPEC)).error, options.op).toMatchObject({ code: 'unauthorized', message: expect.stringMatching(new RegExp(`^Only the person .*${says}`)) })
    }
    expect((await ask(plain, { op: 'orders' })).ok).toBe(true)
    expect(cloud.calls).toEqual([])
  })
  it('a phone connected to this computer does not ask through it, and is told where that is done', async () => {
    cloud.view = building(EVERYTHING)
    const phone = await connectFormClient(h, phoneSession('d1'))
    try {
      for (const options of [{ op: 'order', kind: 'spec.stop' }, { op: 'cancel_order', order: ORDER }]) {
        const { error } = await ask(phone.client, options, SPEC)
        expect(error).toMatchObject({ code: 'unauthorized', message: expect.stringContaining('Only the person asks another computer for this, at this computer') })
        expect(JSON.stringify(error)).not.toContain('confirmToken')
      }
      expect((await ask(phone.client, { op: 'orders' })).ok).toBe(true)
      expect(cloud.calls).toEqual([])
    } finally { await phone.client.close() }
  })
})

describe('the letters of two computers that are in', () => {
  beforeEach(() => { const view = askableView(); cloud.view = { ...view, computers: view.computers.map((item) => (item.id === BEA ? { ...item, compared: undefined, compare: 'QRST-7788' } : item)) } })
  it('are typed by the person, and compared only on their yes, which says that orders hang from them', async () => {
    form.replies = [{ type: 'QRST-7788' }, 'yes']
    const { ok, summary } = await ask(form.client, { op: 'compare', computer: 'Tower' })
    expect(ok).toBe(true)
    expect(form.asked[0]).toContain('This computer shows QRST-7788 for «Tower»')
    expect(form.asked[1]).toContain('each can accept orders from the other once the person turns it on there')
    expect(summary).toContain('Each one accepts orders from the other only once the person turns it on there')
    expect(cloud.calls).toEqual([['compare', BEA, 'QRST-7788']])
  })
  it('never reach the conversation, and wrong ones stop there', async () => {
    const said = JSON.stringify([await ask(plain, { op: 'compare', computer: 'Tower' }), await ask(plain, { op: 'list' }), await ask(plain, { op: 'orders' })])
    expect(said).not.toContain('QRST')
    form.replies = ['yes']
    expect((await ask(form.client, { op: 'compare', computer: 'Tower', letters: 'AAAA-0000' })).error).toMatchObject({ backendCode: 'letters_differ' })
  })
})

describe('what was asked', () => {
  it('is told with who, what, when and how it ended', async () => {
    cloud.orders = [
      orderView({ state: 'refused', code: 'changed' }), orderView({ id: CID, direction: 'in', kind: 'mission.send', item: `mission/${MISSION}`, state: 'done' }),
      orderView({ id: BEA, state: 'refused', code: 'something-new', detail: 'A new\nreason' }), orderView({ kind: null, item: null, state: 'failed' }),
      orderView({ state: 'failed', code: 'failed', detail: 'The disk is full.' }), orderView({ state: 'expired', code: 'not_sent' }),
    ]
    cloud.view = askableView({ orders: { ready: true, from: [BEA], sent: [] } })
    const { data, summary } = await ask(plain, { op: 'orders' })
    expect(summary).toContain('This computer does what is asked from Tower. Only the person changes that')
    expect(data).toMatchObject({ acceptsFrom: ['Tower'], before: 'next-page' })
    expect(data.orders).toEqual([
      expect.objectContaining({ order: `order:${ORDER}`, to: 'Tower', ref: 'spec:shop-api/7', what: 'Stop Spec #7 «Export»', state: 'refused', why: expect.stringContaining('no longer as you had seen it') }),
      expect.objectContaining({ from: 'Tower', ref: `mission:${MISSION}`, what: 'Write in the mission «Export»', says: 'Done' }),
      expect.objectContaining({ why: 'It was refused there. (A new reason)' }), expect.objectContaining({ what: 'Something this version does not know', ref: null }),
      expect.objectContaining({ says: 'It failed', why: 'The disk is full.' }), expect.objectContaining({ says: 'It could not be sent, so nothing was asked' }),
    ])
    expect(data.orders[5]).not.toHaveProperty('why')
    expect((await ask(plain, { op: 'orders', before: 'next-page' })).data.orders).toEqual([])
  })
  it('one of them comes with what a check found', async () => {
    const check: NonNullable<OrderView['check']> = { app: '5.0.0', item: 'free', missing: { tools: [], variables: ['API_KEY'], repositories: [] }, agents: [{ id: 'codex', name: 'Codex', models: [], efforts: [] }], places: { total: 2, taken: 1 } }
    cloud.orders = [orderView({ kind: 'check', state: 'done', check })]
    expect((await ask(plain, { op: 'orders', order: `order:${ORDER}` })).data).toMatchObject({ state: 'done', check })
  })
  it('one that would bring more with it says each Spec that would come, in the list too', async () => {
    const chain = { id: 'K1', name: 'Shop' }, comes = [{ spec: 7, title: 'Export', chain }, { spec: 8, title: 'Import\nnow', chain }]
    cloud.orders = [orderView({ kind: 'spec.start', state: 'refused', code: 'more_comes', comes })]
    const why = 'It comes with its whole chain (Chain K1 «Shop»): Spec #7 «Export», Spec #8 «Import now». Launch the chain instead.'
    expect((await ask(plain, { op: 'orders' })).data.orders[0]).toMatchObject({ why, comes: [{ spec: 7, title: 'Export', chain }, { spec: 8, title: 'Import now', chain }] })
    expect((await ask(plain, { op: 'orders', order: `order:${ORDER}` })).summary).toContain(why)
  })
  it('is cancelled while it waits, without another question', async () => {
    cloud.orders = [orderView()]
    const { summary, data } = await ask(plain, { op: 'cancel_order', order: ORDER })
    expect(summary).toBe('Stop Spec #7 «Export»: Cancelled.')
    expect(data.state).toBe('cancelled')
    expect(cloud.calls).toEqual([['cancelOrder', ORDER]])
    expect((await ask(plain, { op: 'cancel_order' })).error.next[0].args.options).toEqual({ op: 'orders' })
  })
  it('the list says what each computer can be asked, and what one that builds waits for', async () => {
    cloud.view = { ...building(EVERYTHING), orders: { ready: true, from: [BEA], sent: [orderView()] } }
    const { data } = await ask(plain, { op: 'list' })
    expect(data.computers[1]).toMatchObject({ name: 'Tower', version: '5.0.0', mayAskThisOne: true, canBeAsked: true })
    expect(data.computers[0]).not.toHaveProperty('canBeAsked')
    expect(data.builds[0]).toMatchObject({ canAsk: ['spec.stop', 'spec.answer', 'spec.deliver'], amendments: ['A3'], blocking: ['R1'] })
    expect(data.orders).toEqual([expect.objectContaining({ order: `order:${ORDER}`, says: `Waiting for Tower, until ${new Intl.DateTimeFormat('en-US', { hour: '2-digit', minute: '2-digit', hour12: false }).format(new Date('2026-12-21T10:30:00.000Z'))}` })])
  })
})

describe('a phone of the person', () => {
  const PHONE = 'e0000000-0000-4000-8000-00000000000e'
  const withPhone = (): CloudView => { const view = askableView(), tower = view.computers.find(({ id }) => id === BEA)!; return { ...view, computers: [...view.computers, { ...tower, id: PHONE, name: 'iPhone', phone: true }], orders: { ready: true, from: [PHONE], sent: [] } } }

  it('builds nothing: it is not among the ones that can be asked, by its name either', async () => {
    cloud.view = withPhone()
    form.replies = ['yes']
    // Without a name it is the only computer that there is.
    expect((await ask(form.client, { op: 'order', kind: 'check' }, SPEC)).data).toMatchObject({ to: 'Tower' })
    const { error } = await ask(form.client, { op: 'order', kind: 'spec.start', computer: 'iPhone' }, SPEC)
    expect(error).toMatchObject({ code: 'not_found', choices: [{ id: BEA, name: 'Tower' }] })
    expect(cloud.calls).toHaveLength(1)
  })
  it('the list says that it may ask this computer, and never that it can be asked', async () => {
    cloud.view = withPhone()
    const { data } = await ask(plain, { op: 'list' }), phone = data.computers.find((one: Row) => one.id === PHONE)
    expect(phone).toMatchObject({ phone: true, mayAskThisOne: true })
    expect(phone).not.toHaveProperty('canBeAsked')
    expect(phone).not.toHaveProperty('cannotBeAsked')
  })
  it('what it asked for is told with its name, which already says what it is', async () => {
    const asked = { at: '2026-12-21T09:30:00.000Z', projectId: 'p1', code: 'order' as const, kind: 'spec.stop' as const, about: 'spec/7', title: 'Export' }
    cloud.view = { ...withPhone(), recent: [{ ...asked, computer: 'Android phone', phone: true }, { ...asked, computer: 'Tower' }] }
    const { data } = await ask(plain, { op: 'list' })
    expect(data.recent.map(({ text }: Row) => text)).toEqual(['Android phone', 'Tower'].map((name) => `Asked from ${name}: Stop Spec #7 «Export».`))
  })
})

describe('waiting for it', () => {
  beforeEach(() => { startEventJournal(h.db, h.ctx.eventBus) })
  afterEach(() => { stopEventJournal(h.db) })
  const wait = async (args: Row) => (await call(plain, 'specrails_wait', { action: 'until', refs: [`order:${ORDER}`], ...args })).envelope

  it('answers when it ends, with why', async () => {
    cloud.orders = [orderView()]
    cloud.view = askableView({ orders: { ready: true, from: [], sent: cloud.orders } })
    const waiting = wait({ timeoutMs: 10_000 })
    await new Promise((resolve) => setTimeout(resolve, 50))
    cloud.announce(h.ctx.eventBus, { orders: { ready: true, from: [], sent: [orderView({ state: 'running' })] } })
    // On a slow machine it may not be listening yet: then it finds it ended.
    cloud.orders = [orderView({ state: 'refused', code: 'commands', detail: 'npm run migrate' })]
    cloud.announce(h.ctx.eventBus, { orders: { ready: true, from: [], sent: cloud.orders } })
    const { data } = await waiting
    expect(data.fired).toEqual([expect.objectContaining({
      ref: `order:${ORDER}`, status: 'failed', what: 'order.status', title: 'Export', detail: 'npm run migrate', reason: expect.stringContaining('commands that nobody has accepted'),
      next: { tool: 'specrails_projects', args: { action: 'profiles', options: { op: 'orders', order: `order:${ORDER}` } } },
    })])
  })
  it('hears of one that ends while it looks at how it stands', async () => {
    const { orders } = cloud.service, { one } = orders
    cloud.orders = [orderView()]
    orders.one = (id) => {
      const asRead = one(id)
      cloud.orders = [orderView({ state: 'done' })]
      cloud.announce(h.ctx.eventBus, { orders: { ready: true, from: [], sent: cloud.orders } })
      return asRead
    }
    expect((await wait({ timeoutMs: 1_000 })).data).toMatchObject({ fired: [{ status: 'succeeded' }], timedOut: false })
  })
  it('answers at once for one that had ended before anybody listened', async () => {
    cloud.orders = [orderView({ state: 'done' })]
    expect((await wait({})).data.fired).toEqual([expect.objectContaining({ status: 'succeeded' })])
  })
  it('one that was refused wakes nobody who waits for what needs the person', async () => {
    const waiting = call(plain, 'specrails_wait', { action: 'until', timeoutMs: 1_000 })
    cloud.announce(h.ctx.eventBus, { orders: { ready: true, from: [], sent: [orderView({ state: 'refused', code: 'changed' })] } })
    expect((await waiting).envelope.data).toMatchObject({ fired: [], timedOut: true })
  })
})

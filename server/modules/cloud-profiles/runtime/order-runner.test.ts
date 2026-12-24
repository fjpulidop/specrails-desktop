import { randomUUID } from 'crypto'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import { createKeyPair, openReply, sealOrder, type DeviceKind, type OwnKeys, type Peer } from '../domain/encryption'
import { ORDER_LIMITS, readReply, writeOrder, type Order, type OrderReply } from '../domain/orders'
import { CloudRefusal, CloudUnreachable } from '../ports'
import { createOrderLedger, type OrderLedger } from './order-ledger'
import { createOrderRunner, type Looked, type OrderRunner, type OrderRunnerDeps } from './order-runner'

const T0 = Date.parse('2026-05-04T10:00:00Z'), MINUTE = 60_000, HOUR = 60 * MINUTE
const ACCOUNT = 'account', PROFILE = randomUUID(), PROJECT = randomUUID(), SEEN = 'a'.repeat(43)
type Side = OwnKeys & Peer & { accountId: string; name: string; kind: DeviceKind }
const side = async (name: string, kind: DeviceKind = 'computer'): Promise<Side> => ({ ...await createKeyPair(), id: randomUUID(), accountId: ACCOUNT, name, kind })
const never = <T>(): Promise<T> => new Promise(() => undefined)

/** The computer that gets orders, with a server that keeps them and can be made to lie. */
let studio: Side, laptop: Side, phone: Side, stranger: Side
let clock: number, seq: number, ledger: OrderLedger, runner: OrderRunner
let server: Map<string, { state: 'waiting' | 'taken' | 'answered' | 'cancelled'; replies: Array<string | null> }>
let trusted: Side[], ran: Order[], told: string[], steps: string[], looks: () => Looked, comesOut: (order: Order) => Promise<OrderReply>
let deps: OrderRunnerDeps

beforeEach(async () => {
  [studio, laptop, phone, stranger] = await Promise.all([side('Studio'), side('Laptop'), side('Phone', 'phone'), side('Stranger')])
  clock = T0; seq = 1; server = new Map(); trusted = [laptop, phone]; ran = []; told = []; steps = []
  looks = () => ({ projectId: 'project', title: 'Export invoices' })
  comesOut = async () => ({ v: 1, state: 'done' })
  ledger = createOrderLedger(initDesktopDb(':memory:'))
  ledger.accept(laptop.id, T0 - HOUR)
  const row = (id: string) => { const order = server.get(id); if (!order) throw new CloudRefusal(404, 'not_found'); return order }
  deps = {
    api: {
      takeOrder: async id => { steps.push('take'); const order = row(id); if (order.state === 'waiting') order.state = 'taken'; return order.state === 'taken' },
      answerOrder: async (id, body, final) => { steps.push(final ? 'answer' : 'say'); const order = row(id); if (order.state === 'cancelled' || order.state === 'answered') throw new CloudRefusal(409, 'order_changed'); order.replies.push(body); if (final) order.state = 'answered' },
    },
    keys: { self: () => studio, compared: id => trusted.find(one => one.id === id) ?? null },
    ledger, now: () => clock,
    look: () => { steps.push('look'); return looks() },
    bring: async () => { steps.push('bring') }, isBehind: () => false,
    prepare: async () => { steps.push('prepare'); return null },
    run: async order => { steps.push('run'); ran.push(order); return comesOut(order) },
    recall: () => null,
    begins: (order, _project, title, sender) => { told.push(`${sender.name} ${order.kind} ${title}`) },
    changed: () => undefined,
  }
  runner = createOrderRunner(deps)
})

const order = (more: Record<string, unknown> = {}): Order => ({ v: 1, seq: seq++, at: clock, expiresAt: clock + HOUR, kind: 'spec.stop', profile: PROFILE, project: PROJECT, item: 'spec/1', seen: SEEN, ...more }) as Order
interface Came { id: string; from: string; body: string }
async function send(content: Order | Uint8Array, { from = laptop, to = studio, id = randomUUID() as string, says = from.id } = {}): Promise<Came> {
  const bytes = content instanceof Uint8Array ? content : new TextEncoder().encode(JSON.stringify(content))
  server.set(id, { state: 'waiting', replies: [] })
  return { id, from: says, body: Buffer.from(await sealOrder(bytes, from, to, { accountId: ACCOUNT, orderId: id })).toString('base64') }
}
/** What the server has of it, opened by whoever sent it. */
async function heard(id: string, by = laptop): Promise<Array<OrderReply | null>> {
  const replies = await Promise.all(server.get(id)!.replies.map(async body => body === null ? null : openReply(Buffer.from(body, 'base64'), by, studio, { accountId: ACCOUNT, orderId: id })))
  const numbers = replies.flatMap(reply => reply ? [reply.n] : [])
  expect(numbers).toEqual([...new Set(numbers)].sort((a, b) => a - b))
  return replies.map(reply => reply && readReply(reply.content))
}
const attend = async (...came: Came[]): Promise<void> => { await runner.receive(came); await runner.idle() }
const said = async (content: Order, options: Parameters<typeof send>[1] = {}): Promise<OrderReply | null | undefined> => { const came = await send(content, options); await attend(came); return (await heard(came.id, options.from)).at(-1) }

it('carries it out, says that it began and how it ended, and writes it down', async () => {
  const came = await send(order())
  await attend(came)
  expect(steps).toEqual(['look', 'prepare', 'take', 'look', 'run', 'say', 'answer'])
  expect(await heard(came.id)).toEqual([{ v: 1, state: 'running' }, { v: 1, state: 'done' }])
  expect(told).toEqual(['Laptop spec.stop Export invoices'])
  expect(ledger.find('in', came.id)).toMatchObject({ peer: laptop.id, name: 'Laptop', kind: 'spec.stop', item: 'spec/1', title: 'Export invoices', state: 'done', taken: true, answered: true })
})

describe('what does not open', () => {
  it('is answered with nothing when it comes from somebody whose letters were not compared here', async () => {
    const came = await send(order(), { from: stranger })
    await attend(came)
    expect(server.get(came.id)).toEqual({ state: 'answered', replies: [null] })
    expect([ran, ledger.page()]).toEqual([[], []])
  })
  it('is of no use with another sender, another id or another computer', async () => {
    const other = await side('Other')
    trusted.push(stranger)
    const swapped = await send(order(), { says: stranger.id }), elsewhere = await send(order(), { to: other }), moved = { ...await send(order()), id: randomUUID() as string }
    server.set(moved.id, { state: 'waiting', replies: [] })
    await attend(swapped, elsewhere, moved, { ...await send(order()), body: 'AAAA' })
    expect([ran, ledger.page()]).toEqual([[], []])
  })
  it('does not open for whoever was removed', async () => {
    const came = await send(order())
    trusted = []
    await attend(came)
    expect([ran, ledger.page(), server.get(came.id)!.replies]).toEqual([[], [], [null]])
  })
  it('is not opened again however many times the server gives it, not even when that computer is compared later', async () => {
    const came = await send(order(), { from: stranger })
    await attend(came)
    trusted.push(stranger); ledger.accept(stranger.id, T0 - HOUR)
    await attend(came)
    expect(ran).toEqual([])
  })
})

describe('what it says', () => {
  const bad = async (content: Order | Uint8Array): Promise<void> => {
    const came = await send(content)
    await attend(came)
    expect((await heard(came.id)).at(-1)).toEqual({ v: 1, state: 'refused', code: 'bad_order' })
    expect(ledger.find('in', came.id)).toMatchObject({ kind: null, state: 'refused', answered: true })
    expect(ran).toEqual([])
  }
  it('is refused when it is not of the list', () => bad(order({ kind: 'spec.merge' })))
  it('is refused with one field more', () => bad(order({ route: '/api/projects/x/tickets/1' })))
  it('is refused with a text that is too long', () => bad(order({ kind: 'mission.send', item: `mission/${randomUUID()}`, seen: 'm1', text: 'a'.repeat(ORDER_LIMITS.text + 1) })))
  it('is refused when it is not even an order', () => bad(new Uint8Array([1, 2, 3])))
  it('is refused when it would live too long, or ends before it begins', async () => {
    await bad(order({ expiresAt: clock + 25 * HOUR })).catch(() => undefined)
    expect(await said(order({ expiresAt: clock + 25 * HOUR }))).toMatchObject({ state: 'refused', code: 'bad_order' })
    expect(await said(order({ expiresAt: clock }))).toMatchObject({ state: 'refused', code: 'bad_order' })
    expect(ran).toEqual([])
  })
})

describe('the same one again', () => {
  it('has the same answer and is not carried out twice', async () => {
    const came = await send(order())
    await attend(came)
    server.get(came.id)!.state = 'waiting'
    await attend(came, came)
    expect(ran).toHaveLength(1)
    expect((await heard(came.id)).at(-1)).toEqual({ v: 1, state: 'done' })
  })
  it('has the same refusal, though it would not be refused now', async () => {
    const content = order({ at: T0 - 2 * HOUR, expiresAt: T0 + MINUTE }), came = await send(content)
    await attend(came)
    ledger.stopAccepting(laptop.id); ledger.accept(laptop.id, T0 - 3 * HOUR)
    server.get(came.id)!.state = 'waiting'
    await attend(came)
    expect((await heard(came.id)).at(-1)).toMatchObject({ code: 'not_accepted' })
    expect(ran).toEqual([])
  })
  it('does nothing while it is in hand', async () => {
    let finish!: (reply: OrderReply) => void
    comesOut = () => new Promise(resolve => { finish = resolve })
    const came = await send(order())
    await runner.receive([came]); await vi.waitFor(() => expect(ran).toHaveLength(1))
    await runner.receive([came, came])
    finish({ v: 1, state: 'done' })
    await runner.idle()
    expect(ran).toHaveLength(1)
  })
  it('is not taken for another one with the id of one that came from somebody else', async () => {
    const came = await send(order())
    await attend(came)
    ledger.accept(phone.id, T0 - HOUR)
    await attend(await send(order(), { from: phone, id: came.id }))
    expect(ran).toHaveLength(1)
    expect(server.get(came.id)!.replies).toEqual([null])
  })
})

describe('when it was sent', () => {
  it('is refused from a clock that is ahead', async () => {
    expect(await said(order({ at: clock + 5 * MINUTE + 1, expiresAt: clock + HOUR }))).toMatchObject({ code: 'clock' })
    expect(await said(order({ at: clock + 5 * MINUTE, expiresAt: clock + HOUR }))).toMatchObject({ state: 'done' })
  })
  it('is refused when its time is over, though the server held it back and gives it now', async () => {
    const came = await send(order())
    clock += HOUR
    await attend(came)
    expect((await heard(came.id)).at(-1)).toMatchObject({ code: 'expired' })
    expect(ran).toEqual([])
  })
})

describe('of two about the same thing', () => {
  it('the older one is not carried out after the newer', async () => {
    const [older, newer] = [await send(order({ seq: 10 })), await send(order({ seq: 11 }))]
    await attend(newer, older)
    expect((await heard(older.id)).at(-1)).toEqual({ v: 1, state: 'refused', code: 'out_of_order', seq: 11 })
    expect(ran.map(({ seq }) => seq)).toEqual([11])
  })
  it('the number is of that thing and of that sender', async () => {
    ledger.accept(phone.id, T0 - HOUR)
    await attend(await send(order({ seq: 10 })), await send(order({ seq: 9, item: 'spec/2' })), await send(order({ seq: 8 }), { from: phone }))
    expect(ran).toHaveLength(3)
  })
  it('one that was refused does not hold back the ones before it', async () => {
    looks = () => ({ why: 'elsewhere', again: false })
    await said(order({ seq: 50 }))
    looks = () => ({ projectId: 'project', title: '' })
    expect(await said(order({ seq: 20 }))).toMatchObject({ state: 'done' })
  })
  it('goes one after another, and what stops it waits for nothing', async () => {
    const finish = new Map<string, () => void>()
    comesOut = ({ kind }) => new Promise(resolve => { finish.set(kind, () => resolve({ v: 1, state: 'done' })) })
    await runner.receive([await send(order({ kind: 'spec.start' })), await send(order({ kind: 'spec.stop' })), await send(order({ kind: 'spec.discard' })), await send(order({ kind: 'chain.hold', item: 'chain/K1' }))])
    await vi.waitFor(() => expect(ran.map(({ kind }) => kind).sort()).toEqual(['chain.hold', 'spec.start', 'spec.stop']))
    for (const kind of ['spec.start', 'spec.stop', 'chain.hold']) finish.get(kind)!()
    await vi.waitFor(() => expect(ran.at(-1)).toMatchObject({ kind: 'spec.discard' }))
    finish.get('spec.discard')!()
    await runner.idle()
  })
  it('one that was waiting when the person sent a stop after it is not carried out', async () => {
    let finish!: () => void
    comesOut = ({ kind }) => kind === 'spec.start' ? new Promise(resolve => { finish = () => resolve({ v: 1, state: 'done' }) }) : Promise.resolve({ v: 1, state: 'done' })
    const waits = await send(order({ kind: 'spec.answer', change: 'A1', accept: true, seq: 2 }))
    await runner.receive([await send(order({ kind: 'spec.start', seq: 1 })), waits, await send(order({ kind: 'spec.stop', seq: 3 }))])
    await vi.waitFor(() => expect(ran.map(({ kind }) => kind)).toEqual(['spec.start', 'spec.stop']))
    finish()
    await runner.idle()
    expect((await heard(waits.id)).at(-1)).toMatchObject({ code: 'out_of_order', seq: 3 })
  })
})

describe('whom it accepts them from', () => {
  it('is nobody unless the person said so', async () => {
    expect(await said(order(), { from: phone })).toMatchObject({ code: 'not_accepted' })
    ledger.stopAccepting(laptop.id)
    expect(await said(order())).toMatchObject({ code: 'not_accepted' })
    expect(ran).toEqual([])
  })
  it('is not for what was sent before saying it', async () => {
    const before = await send(order())
    ledger.stopAccepting(laptop.id)
    clock += MINUTE
    ledger.accept(laptop.id, clock)
    await attend(before)
    expect((await heard(before.id)).at(-1)).toMatchObject({ code: 'not_accepted' })
    expect(ran).toEqual([])
  })
  it('is over for what waits in hand when the person turns it off meanwhile', async () => {
    deps.prepare = async () => { ledger.stopAccepting(laptop.id); return null }
    expect(await said(order())).toMatchObject({ code: 'not_accepted' })
    expect(ran).toEqual([])
  })
  it('is over for what waits in hand when that computer is removed meanwhile, before anything else notices', async () => {
    let finish!: () => void
    comesOut = ({ kind }) => kind === 'spec.start' ? new Promise(resolve => { finish = () => resolve({ v: 1, state: 'done' }) }) : Promise.resolve({ v: 1, state: 'done' })
    await runner.receive([await send(order({ kind: 'spec.start' })), await send(order({ kind: 'spec.discard' }))])
    await vi.waitFor(() => expect(ran).toHaveLength(1))
    trusted = []
    finish()
    await runner.idle()
    expect(ran.map(({ kind }) => kind)).toEqual(['spec.start'])
  })
})

describe('how many', () => {
  const hold = (): Order => order({ kind: 'chain.hold', item: 'chain/K1' })
  it('is limited for each sender, whatever becomes of them', async () => {
    looks = () => ({ why: 'changed', again: false })
    // One that nobody can read is one more.
    await attend(await send(new Uint8Array([1])))
    for (let sent = 1; sent < ORDER_LIMITS.perHour; sent++) await said(hold())
    looks = () => ({ projectId: 'project', title: '' })
    expect(await said(hold())).toMatchObject({ code: 'too_many' })
    clock += HOUR + 1
    expect(await said(hold())).toMatchObject({ state: 'done' })
  })
  it('never holds back what stops something, which does not count for the others either, and is written down', async () => {
    const stops: Array<Record<string, unknown>> = [{ kind: 'spec.stop' }, { kind: 'mission.stop', item: `mission/${randomUUID()}`, seen: undefined }]
    for (let sent = 0; sent < ORDER_LIMITS.perHour - 1; sent++) { await said(hold()); if (sent % 3 === 0) { clock += MINUTE / 2; await said(order(stops[sent % 2])) } }
    const written = ledger.page(undefined, 1_000).filter(({ kind }) => kind !== 'chain.hold').length
    expect(written).toBe(20)
    expect(await said(hold())).toMatchObject({ state: 'done' })
    expect(await said(hold())).toMatchObject({ code: 'too_many' })
    for (const stop of stops) expect(await said(order(stop))).toMatchObject({ state: 'done' })
    expect(ledger.page(undefined, 1_000).filter(({ kind }) => kind !== 'chain.hold')).toHaveLength(written + 2)
  })
  it('of what stops something is so many in a minute that nobody who means it gets there', async () => {
    for (let sent = 0; sent < ORDER_LIMITS.stopsPerMinute; sent++) expect(await said(order())).toMatchObject({ state: 'done' })
    expect(await said(order())).toMatchObject({ code: 'too_many' })
    ledger.accept(phone.id, T0 - HOUR)
    expect(await said(order({ item: 'spec/9' }), { from: phone })).toMatchObject({ state: 'done' })
    expect(await said(hold())).toMatchObject({ state: 'done' })
    clock += MINUTE + 1
    expect(await said(order())).toMatchObject({ state: 'done' })
  })
  it('is less for what begins a build', async () => {
    for (let sent = 0; sent < ORDER_LIMITS.launchesPerHour; sent++) await said(order({ kind: 'spec.start', item: `spec/${sent + 1}` }))
    expect(await said(order({ kind: 'chain.launch', item: 'chain/K1' }))).toMatchObject({ code: 'too_many' })
    expect(await said(order())).toMatchObject({ state: 'done' })
    expect(ran).toHaveLength(ORDER_LIMITS.launchesPerHour + 1)
  })
})

describe('what it is about', () => {
  it('is refused as it is found, without asking the server for it', async () => {
    looks = () => ({ why: 'project_closed', again: false })
    expect(await said(order())).toMatchObject({ code: 'project_closed' })
    expect(steps).toEqual(['look', 'answer'])
  })
  it('is looked at once more with what the others have done, when that may put it right', async () => {
    let brought = false
    deps.bring = async () => { brought = true }
    looks = () => brought ? { projectId: 'project', title: '' } : { why: 'changed', again: true }
    expect(await said(order())).toMatchObject({ state: 'done' })
    looks = () => ({ why: 'changed', again: true, title: 'Export' })
    const came = await send(order())
    await attend(came)
    expect((await heard(came.id)).at(-1)).toMatchObject({ code: 'changed' })
    expect(ledger.find('in', came.id)).toMatchObject({ title: 'Export' })
  })
  it('is looked at with what the cloud has of it, when this computer has not read it yet', async () => {
    deps.isBehind = () => true
    deps.bring = async () => { looks = () => ({ why: 'elsewhere', again: true }) }
    runner = createOrderRunner(deps)
    expect(await said(order())).toMatchObject({ code: 'elsewhere' })
  })
  it('is looked at again after it is given: nothing begins with what changed meanwhile', async () => {
    const take = deps.api.takeOrder
    deps.api = { ...deps.api, takeOrder: async id => { looks = () => ({ why: 'changed', again: true }); return take(id) } }
    runner = createOrderRunner(deps)
    const came = await send(order())
    await attend(came)
    expect((await heard(came.id)).at(-1)).toMatchObject({ code: 'changed' })
    expect([ran, ledger.find('in', came.id)!.taken]).toEqual([[], false])
  })
  it('needs what a build needs, and says what is missing', async () => {
    deps.prepare = async () => ({ v: 1, state: 'refused', code: 'agent' })
    expect(await said(order())).toMatchObject({ code: 'agent' })
    expect(steps).not.toContain('take')
  })
})

describe('asking the server for it', () => {
  it('does nothing when the person took it back first', async () => {
    const came = await send(order())
    server.get(came.id)!.state = 'cancelled'
    await attend(came)
    expect(ran).toEqual([])
    expect(ledger.find('in', came.id)).toMatchObject({ state: 'cancelled', answered: true, taken: false })
  })
  it('asks again when nobody answered, though the server had given it and does not show it any more', async () => {
    const { takeOrder } = deps.api
    let away = true
    deps.api = { ...deps.api, takeOrder: async id => { const taken = await takeOrder(id); if (away) throw new CloudUnreachable('away'); return taken } }
    runner = createOrderRunner(deps)
    const came = await send(order())
    await attend(came)
    expect([ran, runner.owes(), ledger.find('in', came.id)!.state]).toEqual([[], true, 'waiting'])
    away = false
    await attend()
    expect((await heard(came.id)).at(-1)).toEqual({ v: 1, state: 'done' })
    expect([ran.length, runner.owes()]).toEqual([1, false])
  })
  it('does not go on asking for what somebody asked who is not in the account any more', async () => {
    deps.api = { ...deps.api, takeOrder: async () => { throw new CloudUnreachable('away') } }
    runner = createOrderRunner(deps)
    await attend(await send(order()))
    expect([runner.owes(), runner.isAsking()]).toEqual([true, true])
    trusted = [phone]
    await attend()
    expect([runner.owes(), runner.isAsking(), ran]).toEqual([false, false, []])
  })
})

describe('how it ended', () => {
  it('is told again until the server has it', async () => {
    const { answerOrder } = deps.api
    let away = true
    deps.api = { ...deps.api, answerOrder: async (...args) => { if (away) throw new CloudUnreachable('away'); return answerOrder(...args) } }
    runner = createOrderRunner(deps)
    const came = await send(order())
    await attend(came)
    expect([runner.owes(), ledger.find('in', came.id)!.answered]).toEqual([true, false])
    away = false
    await runner.answerOwed()
    expect(await heard(came.id)).toEqual([{ v: 1, state: 'done' }])
    expect([runner.owes(), ledger.find('in', came.id)!.answered, ran.length]).toEqual([false, true, 1])
  })
  it('is a failure when it breaks, with its reason', async () => {
    comesOut = async () => { throw new Error('the disk is full') }
    expect(await said(order())).toEqual({ v: 1, state: 'failed', code: 'failed', detail: 'the disk is full' })
  })
})

describe('an answer that cannot be told as it is', () => {
  const check = (models: number): OrderReply['check'] => ({ app: '1', item: 'free', missing: { tools: [], variables: [], repositories: [] }, places: { total: 1, taken: 0 }, agents: [1, 2, 3].map(agent => ({ id: `${agent}`, name: 'Agent', efforts: [], models: Array.from({ length: models }, (_, model) => ({ id: `${model}`.padEnd(200, 'x'), name: 'M'.repeat(200) })) })) })
  it('still says how it ended when it has something that no answer has', async () => {
    comesOut = async () => ({ v: 1, state: 'done', detail: 'x'.repeat(501) })
    expect(await said(order())).toEqual({ v: 1, state: 'done' })
    comesOut = async () => ({ v: 1, state: 'refused', code: 'two words' })
    expect(await said(order())).toEqual({ v: 1, state: 'refused', code: 'refused' })
  })
  it('says that there is too much to tell, and the ones after it go on', async () => {
    comesOut = async () => ({ v: 1, state: 'done', check: check(100) })
    expect(await said(order({ kind: 'check', seen: undefined }))).toMatchObject({ state: 'failed', detail: expect.any(String) })
    comesOut = async () => ({ v: 1, state: 'done', check: check(20) })
    expect(await said(order({ kind: 'check', seen: undefined }))).toMatchObject({ state: 'done', check: { app: '1' } })
    expect([ledger.unanswered(), runner.owes()]).toEqual([[], false])
  })
})

/** Specrails closes at each step: what was in hand never goes on, and the database is all that is left. */
describe('closing in the middle', () => {
  /** After opening again with the same database, and with the server giving again whatever it still has waiting. */
  async function reopened(came: Came): Promise<OrderReply | null | undefined> {
    runner.stop()
    ran = []
    looks = () => ({ projectId: 'project', title: 'Export invoices' })
    comesOut = async () => ({ v: 1, state: 'done' })
    runner = createOrderRunner({ ...working })
    runner.recover()
    await attend(...server.get(came.id)!.state === 'waiting' ? [came] : [])
    await runner.answerOwed()
    return (await heard(came.id)).at(-1)
  }
  let working: OrderRunnerDeps
  async function closedAt(change: (deps: OrderRunnerDeps) => OrderRunnerDeps, until: () => boolean): Promise<Came> {
    working = deps
    runner = createOrderRunner(change({ ...deps }))
    const came = await send(order({ kind: 'spec.start' }))
    void runner.receive([came])
    await vi.waitFor(() => { if (!until()) throw new Error('not yet') })
    return came
  }
  it('while it is brought up to date: it is carried out after opening', async () => {
    looks = () => ({ why: 'changed', again: true })
    let asked = false
    const came = await closedAt(deps => ({ ...deps, bring: () => { asked = true; return never() } }), () => asked)
    expect(await reopened(came)).toEqual({ v: 1, state: 'done' })
  })
  it('while it is looked at what it needs: it is carried out after opening', async () => {
    let asked = false
    const came = await closedAt(deps => ({ ...deps, prepare: () => { asked = true; return never() } }), () => asked)
    expect(await reopened(came)).toEqual({ v: 1, state: 'done' })
    expect(ran).toHaveLength(1)
  })
  it.each([['before the server has it', false], ['after the server gave it', true]])('while it is asked for, %s: nothing was done, and it is said', async (_, reached) => {
    let asked = false
    const came = await closedAt(deps => ({ ...deps, api: { ...deps.api, takeOrder: async id => { if (reached) await deps.api.takeOrder(id); asked = true; return never() } } }), () => asked)
    expect(await reopened(came)).toEqual({ v: 1, state: 'refused', code: 'interrupted' })
    expect(ran).toEqual([])
  })
  it('once it is written that it begins: nobody knows how far it got, and it is not carried out again', async () => {
    const came = await closedAt(deps => ({ ...deps, run: async order => { ran.push(order); return never() } }), () => ran.length === 1)
    expect(await reopened(came)).toEqual({ v: 1, state: 'unknown' })
    server.get(came.id)!.state = 'waiting'
    await attend(came)
    expect(ran).toEqual([])
  })
  it('once it began, with something that knows how it went: that is said', async () => {
    const came = await closedAt(deps => ({ ...deps, run: async order => { ran.push(order); return never() } }), () => ran.length === 1)
    working.recall = () => ({ v: 1, state: 'done' })
    expect(await reopened(came)).toEqual({ v: 1, state: 'done' })
    expect(ran).toEqual([])
  })
  it('once it ended, before it is told: it is told after opening', async () => {
    const came = await closedAt(deps => ({ ...deps, api: { ...deps.api, answerOrder: async (id, body, final) => final ? never() : deps.api.answerOrder(id, body, final) } }), () => ledger.page()[0]?.state === 'done')
    expect(await reopened(came)).toEqual({ v: 1, state: 'done' })
    expect(ran).toEqual([])
  })
  it('once it was told, before it is written that it was: it is told again and nothing else happens', async () => {
    let told = false
    const came = await closedAt(deps => ({ ...deps, api: { ...deps.api, answerOrder: async (id, body, final) => { await deps.api.answerOrder(id, body, final); if (final) { told = true; return never() } } } }), () => told)
    expect(await reopened(came)).toEqual({ v: 1, state: 'done' })
    expect([ran, ledger.find('in', came.id)!.answered]).toEqual([[], true])
  })
  it('while it is refused: the same refusal is told after opening', async () => {
    ledger.stopAccepting(laptop.id)
    let asked = false
    const came = await closedAt(deps => ({ ...deps, api: { ...deps.api, answerOrder: () => { asked = true; return never() } } }), () => asked)
    ledger.accept(laptop.id, T0 - HOUR)
    expect(await reopened(came)).toMatchObject({ state: 'refused', code: 'not_accepted' })
    expect(ran).toEqual([])
  })
  it('does nothing when it cannot be written down that it begins, and tries again', async () => {
    const change = ledger.change
    let full = true
    ledger.change = (...args) => { if (full && args[2].state === 'running') throw new Error('disk full'); change(...args) }
    vi.spyOn(console, 'error').mockImplementation(() => undefined)
    const came = await send(order())
    await attend(came)
    expect([ran, runner.owes()]).toEqual([[], true])
    full = false
    await attend()
    expect((await heard(came.id)).at(-1)).toEqual({ v: 1, state: 'done' })
    expect(ran).toHaveLength(1)
    vi.restoreAllMocks()
  })
})

it('does nothing while nobody is signed in here, nor after it stops', async () => {
  const came = await send(order())
  deps.keys = { ...deps.keys, self: () => null }
  runner = createOrderRunner(deps)
  await attend(came)
  expect([steps, ledger.page()]).toEqual([[], []])
  runner.stop()
  await attend(came)
  expect(ledger.page()).toEqual([])
})
describe('signing out in the middle', () => {
  let who: Side | null
  /** Signs out while it is brought up to date, asked for or prepared, and in as somebody else. */
  const leaves = (): void => { who = null; trusted = []; ledger.clear() }
  beforeEach(() => { who = studio; deps.keys = { ...deps.keys, self: () => who } })
  it.each(['bring', 'prepare', 'takeOrder'] as const)('leaves nothing done nor written for whoever signs in next: %s', async step => {
    looks = () => ({ why: 'changed', again: true })
    if (step === 'bring') deps.bring = async () => leaves()
    else { looks = () => ({ projectId: 'project', title: '' }); if (step === 'prepare') deps.prepare = async () => { leaves(); return null }; else deps.api = { ...deps.api, takeOrder: async () => { leaves(); return true } } }
    runner = createOrderRunner(deps)
    await attend(await send(order()))
    who = await side('Somebody else')
    runner.forget()
    await attend()
    expect([ran, ledger.page(), runner.owes()]).toEqual([[], [], false])
  })
  it('does not ask again, as another one, for what it had asked for', async () => {
    deps.api = { ...deps.api, takeOrder: async () => { throw new CloudUnreachable('away') } }
    runner = createOrderRunner(deps)
    const came = await send(order())
    await attend(came)
    expect(runner.owes()).toBe(true)
    who = await side('Studio again'); trusted = []
    runner.forget()
    expect([runner.owes(), ledger.find('in', came.id)]).toMatchObject([false, { state: 'refused', reply: { code: 'interrupted' }, answered: true }])
    await attend()
    expect(server.get(came.id)!.replies).toEqual([])
  })
})
it('writes a real order as its schema says', () => { expect(() => writeOrder(order())).not.toThrow() })

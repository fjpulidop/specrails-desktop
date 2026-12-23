import { randomUUID } from 'crypto'
import { beforeEach, describe, expect, it } from 'vitest'
import { getDesktopSetting, initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { createKeyPair, openOrder, sealReply, type DeviceKind, type OwnKeys, type Peer } from '../domain/encryption'
import { readOrder, writeReply, type Order, type OrderReply, type OrderSays } from '../domain/orders'
import { CloudRefusal, CloudUnreachable } from '../ports'
import { createOrderLedger, type OrderLedger } from './order-ledger'
import { createOrderSender, type OrderPost, type OrderSenderDeps } from './order-sender'

const T0 = Date.parse('2026-05-04T10:00:00Z'), MINUTE = 60_000, HOUR = 60 * MINUTE
const ACCOUNT = 'account', PLACE = { profile: randomUUID() as string, project: randomUUID() as string }, SEEN = 'a'.repeat(43)
type Side = OwnKeys & Peer & { accountId: string; name: string; kind: DeviceKind }
const side = async (name: string): Promise<Side> => ({ ...await createKeyPair(), id: randomUUID(), accountId: ACCOUNT, name, kind: 'computer' })
type Sent = Parameters<OrderPost['hear']>[0][number]

let laptop: Side, studio: Side, tower: Side, trusted: Side[]
let clock: number, db: DbInstance, ledger: OrderLedger, sender: OrderPost
let mailbox: Map<string, { to: string; body: string; urgent: boolean; expiresInMs: number; state: Sent['state'] }>
/** What goes wrong before the server has it, and after. */
let before: () => void, after: () => void
let deps: OrderSenderDeps

beforeEach(async () => {
  [laptop, studio, tower] = await Promise.all([side('Laptop'), side('Studio'), side('Tower')])
  trusted = [studio, tower]; clock = T0; mailbox = new Map(); before = after = () => undefined
  db = initDesktopDb(':memory:'); ledger = createOrderLedger(db)
  deps = {
    api: {
      sendOrder: async ({ id, to, body, urgent, expiresInMs }) => {
        before()
        const known = mailbox.get(id)
        if (known && known.body !== body) throw new CloudRefusal(409, 'order_exists')
        if (!known) mailbox.set(id, { to, body, urgent, expiresInMs, state: 'waiting' })
        after()
        return { state: mailbox.get(id)!.state }
      },
      cancelOrder: async id => { before(); const order = mailbox.get(id); if (!order) throw new CloudRefusal(404, 'not_found'); if (order.state === 'waiting') order.state = 'cancelled'; after(); return order.state === 'cancelled' },
    },
    keys: { self: () => laptop, compared: id => trusted.find(one => one.id === id) ?? null },
    ledger, settings: { get: key => getDesktopSetting(db, key), set: (key, value) => setDesktopSetting(db, key, value) },
    now: () => clock, changed: () => undefined,
  }
  sender = createOrderSender(deps)
})

const stop: OrderSays = { kind: 'spec.stop', item: 'spec/1', seen: SEEN }
const send = (says: OrderSays = stop, to = studio.id) => sender.send(to, says, PLACE, 'Export invoices')
const opened = async (id: string, by = studio): Promise<Order | null> => readOrder(await openOrder(Buffer.from(mailbox.get(id)!.body, 'base64'), by, laptop, { accountId: ACCOUNT, orderId: id }))
const answer = async (id: string, reply: OrderReply, { n = 1, by = studio, of = id, state = 'answered' as Sent['state'] } = {}): Promise<Sent> => ({ id, to: studio.id, state, reply: Buffer.from(await sealReply(writeReply(reply), by, laptop, { accountId: ACCOUNT, orderId: of }, n)).toString('base64'), expiresAt: 0 })
const stateOf = (id: string) => ledger.find('out', id)!.state

it('goes sealed for that computer, with its number and its time, and is written down', async () => {
  const row = await send(), again = await send({ kind: 'mission.send', item: `mission/${randomUUID()}`, seen: 'm1', text: 'the secret of it' })
  expect(await opened(row.id)).toEqual({ v: 1, seq: T0, at: T0, expiresAt: T0 + 10 * MINUTE, ...PLACE, ...stop })
  expect(await opened(again.id)).toMatchObject({ seq: T0 + 1, expiresAt: T0 + HOUR, text: 'the secret of it' })
  expect(mailbox.get(row.id)).toMatchObject({ to: studio.id, urgent: true, expiresInMs: 10 * MINUTE })
  expect(mailbox.get(again.id)).toMatchObject({ urgent: false, expiresInMs: HOUR })
  await expect(opened(row.id, tower)).rejects.toThrow()
  expect(ledger.find('out', row.id)).toMatchObject({ state: 'waiting', name: 'Studio', title: 'Export invoices', kind: 'spec.stop', body: null })
  // Its text is in no row, not even sealed, once the server has it.
  expect(JSON.stringify(db.prepare('SELECT * FROM cloud_orders').all())).not.toContain('secret')
})
it('goes on above the last number after opening again, and with a clock that was put back', async () => {
  const first = await send()
  clock = T0 - HOUR
  sender = createOrderSender(deps)
  expect((await send()).seq).toBe(first.seq + 1)
})
it('goes to nobody whose letters were not compared here, nor while nobody is signed in', async () => {
  trusted = []
  await expect(send()).rejects.toMatchObject({ code: 'not_compared' })
  deps.keys = { ...deps.keys, self: () => null }
  sender = createOrderSender(deps)
  await expect(send()).rejects.toMatchObject({ code: 'signed_out' })
  expect([mailbox.size, ledger.page()]).toEqual([0, []])
})
it('is not sent when it is not one of the list', async () => {
  await expect(send({ ...stop, command: 'rm' } as unknown as OrderSays)).rejects.toMatchObject({ code: 'bad_request' })
  await expect(send({ kind: 'mission.send', item: `mission/${randomUUID()}`, seen: 'm1', text: '\u0000'.repeat(20_000) })).rejects.toMatchObject({ code: 'bad_request' })
  expect(ledger.page()).toEqual([])
})

describe('without a connection', () => {
  it('stays here and goes later: the same one, with the time it has left', async () => {
    before = () => { throw new CloudUnreachable('away') }
    const row = await send({ kind: 'spec.discard', item: 'spec/1', seen: SEEN })
    expect(row).toMatchObject({ state: 'sending' })
    before = () => undefined; clock += 20 * MINUTE
    await sender.flush()
    expect(stateOf(row.id)).toBe('waiting')
    expect(mailbox.get(row.id)).toMatchObject({ expiresInMs: 40 * MINUTE })
    expect(await opened(row.id)).toMatchObject({ seq: row.seq, at: T0 })
  })
  it('is one only when it had arrived and nobody said so', async () => {
    after = () => { throw new CloudUnreachable('away') }
    const row = await send()
    after = () => undefined
    await sender.flush()
    expect([mailbox.size, stateOf(row.id)]).toEqual([1, 'waiting'])
  })
  it('goes after closing and opening again', async () => {
    before = () => { throw new CloudUnreachable('away') }
    const row = await send()
    before = () => undefined
    await createOrderSender(deps).flush()
    expect([mailbox.has(row.id), stateOf(row.id)]).toEqual([true, 'waiting'])
  })
  it('does not go when there is no time left for it', async () => {
    before = () => { throw new CloudUnreachable('away') }
    const row = await send()
    before = () => undefined; clock += 9 * MINUTE + 1
    await sender.flush()
    expect([mailbox.size, ledger.find('out', row.id)]).toMatchObject([0, { state: 'expired', reply: { code: 'not_sent' }, body: null }])
    before = () => { throw new CloudUnreachable('away') }
    const { id } = await send()
    clock += 10 * MINUTE + 1
    sender.expire()
    expect(ledger.find('out', id)).toMatchObject({ state: 'expired', reply: { code: 'not_sent' } })
  })
  it('is not tried for ever when the server does not take it', async () => {
    before = () => { throw new CloudRefusal(429, 'too_many_orders') }
    await expect(send()).rejects.toMatchObject({ code: 'too_many_orders' })
    expect(ledger.page()[0]).toMatchObject({ state: 'failed', reply: { code: 'not_sent', detail: 'too_many_orders' } })
  })
})

describe('what becomes of it', () => {
  it('is what that computer says', async () => {
    const { id } = await send()
    await sender.hear([{ id, to: studio.id, state: 'taken', reply: null, expiresAt: 0 }])
    expect(stateOf(id)).toBe('running')
    await sender.hear([await answer(id, { v: 1, state: 'running' }, { state: 'taken' })])
    await sender.hear([await answer(id, { v: 1, state: 'refused', code: 'changed' }, { n: 2 })])
    expect(ledger.find('out', id)).toMatchObject({ state: 'refused', reply: { code: 'changed' } })
  })
  it('is not what somebody else says, nor what was said of another one', async () => {
    const { id } = await send(), other = await send()
    await sender.hear([await answer(id, { v: 1, state: 'done' }, { by: tower, state: 'taken' }), await answer(other.id, { v: 1, state: 'done' }, { of: id, state: 'taken' })])
    expect([stateOf(id), stateOf(other.id)]).toEqual(['waiting', 'waiting'])
    await sender.hear([{ ...await answer(id, { v: 1, state: 'done' }), to: tower.id }])
    expect(stateOf(id)).toBe('waiting')
  })
  it('is not known when the server says that it was answered and what it gives does not open', async () => {
    const { id } = await send()
    await sender.hear([await answer(id, { v: 1, state: 'done' }, { by: tower })])
    expect(stateOf(id)).toBe('unknown')
    await sender.hear([await answer(id, { v: 1, state: 'done' })])
    expect(stateOf(id)).toBe('done')
  })
  it('does not go back with an older answer, nor changes once it ended', async () => {
    const { id } = await send(), late = await answer(id, { v: 1, state: 'running' }, { n: 1, state: 'taken' })
    await sender.hear([await answer(id, { v: 1, state: 'running' }, { n: 3, state: 'taken' }), await answer(id, { v: 1, state: 'failed', code: 'x' }, { n: 2 })])
    expect(stateOf(id)).toBe('running')
    await sender.hear([await answer(id, { v: 1, state: 'done' }, { n: 4 }), late, { id, to: studio.id, state: 'cancelled', reply: null, expiresAt: 0 }])
    expect(stateOf(id)).toBe('done')
  })
  it('is that they are not known to each other when that computer can say nothing', async () => {
    const { id } = await send()
    await sender.hear([{ id, to: studio.id, state: 'answered', reply: null, expiresAt: 0 }])
    expect(ledger.find('out', id)).toMatchObject({ state: 'refused', reply: { code: 'not_opened' } })
    // Only the server has said it: what that computer says of it counts, if it says something after all.
    await sender.hear([{ id, to: studio.id, state: 'cancelled', reply: null, expiresAt: 0 }])
    expect(stateOf(id)).toBe('refused')
    await sender.hear([await answer(id, { v: 1, state: 'done' })])
    expect(stateOf(id)).toBe('done')
  })
  it('raises the number when that computer had a higher one', async () => {
    const { id } = await send()
    await sender.hear([await answer(id, { v: 1, state: 'refused', code: 'out_of_order', seq: T0 + 5_000 })])
    expect((await send()).seq).toBe(T0 + 5_001)
  })
  it('raises it no further than a clock can say: that computer cannot keep this one from asking anything of anybody again', async () => {
    const { id } = await send()
    await sender.hear([await answer(id, { v: 1, state: 'refused', code: 'out_of_order', seq: Number.MAX_SAFE_INTEGER })])
    for (const to of [studio.id, tower.id]) expect(await send(stop, to)).toMatchObject({ state: 'waiting' })
  })
  it('is what that computer said, whatever the server says afterwards that became of it', async () => {
    const [begun, gone] = [await send(), await send()]
    await sender.hear([await answer(begun.id, { v: 1, state: 'running' }, { state: 'taken' }), await answer(gone.id, { v: 1, state: 'running' }, { state: 'taken' })])
    await sender.hear([{ id: begun.id, to: studio.id, state: 'answered', reply: null, expiresAt: 0 }, { id: gone.id, to: studio.id, state: 'cancelled', reply: null, expiresAt: 0 }])
    expect([stateOf(begun.id), stateOf(gone.id)]).toEqual(['unknown', 'unknown'])
    await sender.hear([await answer(begun.id, { v: 1, state: 'done' }, { n: 2 })])
    expect(stateOf(begun.id)).toBe('done')
  })
  it('is that nobody was there when its time is over, unless that computer says something later', async () => {
    const { id } = await send()
    sender.expire()
    expect(stateOf(id)).toBe('waiting')
    clock += 10 * MINUTE + 1
    sender.expire()
    expect(ledger.find('out', id)).toMatchObject({ state: 'expired', reply: null })
    await sender.hear([await answer(id, { v: 1, state: 'done' })])
    expect(stateOf(id)).toBe('done')
  })
  it('too late there, while it is in time here, is that their clocks are not the same', async () => {
    const late = { v: 1, state: 'refused', code: 'expired' } as const, first = await send(), second = await send({ kind: 'mission.stop', item: 'mission/11111111-1111-4111-8111-111111111111' })
    await sender.hear([await answer(first.id, late)])
    clock += 10 * MINUTE + 1
    await sender.hear([await answer(second.id, late)])
    expect([first, second].map(({ id }) => ledger.find('out', id)!.reply)).toEqual([{ ...late, code: 'clock' }, late])
  })
  it('is not known when it was taken and a whole day went by', async () => {
    const { id } = await send()
    await sender.hear([{ id, to: studio.id, state: 'taken', reply: null, expiresAt: 0 }])
    clock += 24 * HOUR
    sender.expire()
    expect(stateOf(id)).toBe('running')
    clock += 1
    sender.expire()
    expect(stateOf(id)).toBe('unknown')
  })
})

it('ends for whoever this computer was before signing in again: nothing goes in its name, and nobody will say how it went', async () => {
  const waits = await send()
  before = () => { throw new CloudUnreachable('away') }
  const stays = await send()
  before = () => undefined
  sender.forget()
  await sender.flush()
  expect([stateOf(waits.id), stateOf(stays.id), [...mailbox.keys()], ledger.find('out', stays.id)!.body]).toEqual(['unknown', 'unknown', [waits.id], null])
})

describe('taking it back', () => {
  it('ends it while nobody has taken it', async () => {
    const { id } = await send()
    expect(await sender.cancel(id)).toMatchObject({ state: 'cancelled' })
    expect(mailbox.get(id)!.state).toBe('cancelled')
  })
  it('arrives late when that computer has it: it goes on, and how it ends is heard', async () => {
    const { id } = await send()
    mailbox.get(id)!.state = 'taken'
    expect(await sender.cancel(id)).toMatchObject({ state: 'running' })
    await sender.hear([await answer(id, { v: 1, state: 'done' })])
    expect(await sender.cancel(id)).toMatchObject({ state: 'done' })
  })
  it('says how it ended when that is heard before the server says that it was late', async () => {
    const { id } = await send(), done = await answer(id, { v: 1, state: 'done' }), { cancelOrder } = deps.api
    mailbox.get(id)!.state = 'answered'
    deps.api = { ...deps.api, cancelOrder: async one => { const cancelled = await cancelOrder(one); await sender.hear([done]); return cancelled } }
    sender = createOrderSender(deps)
    expect(await sender.cancel(id)).toMatchObject({ state: 'done' })
  })
  it('keeps one that never left from leaving', async () => {
    before = () => { throw new CloudUnreachable('away') }
    const { id } = await send()
    expect(await sender.cancel(id)).toMatchObject({ state: 'cancelled' })
    before = () => undefined
    await sender.flush()
    expect(mailbox.size).toBe(0)
  })
  it('reaches one that had left without this computer knowing', async () => {
    after = () => { throw new CloudUnreachable('away') }
    const { id } = await send()
    before = () => { throw new CloudUnreachable('away') }
    expect(await sender.cancel(id)).toMatchObject({ state: 'cancelled' })
    before = after = () => undefined
    await sender.hear([{ id, to: studio.id, state: 'waiting', reply: null, expiresAt: 0 }])
    expect([mailbox.get(id)!.state, stateOf(id)]).toEqual(['cancelled', 'cancelled'])
  })
  it('says so when it could not be asked: it is still there', async () => {
    const { id } = await send()
    before = () => { throw new CloudUnreachable('away') }
    await expect(sender.cancel(id)).rejects.toBeInstanceOf(CloudUnreachable)
    expect(stateOf(id)).toBe('waiting')
    await expect(sender.cancel('nothing')).rejects.toMatchObject({ code: 'not_found' })
  })
  it('keeps from leaving one that waits its turn to leave', async () => {
    before = () => { throw new CloudUnreachable('away') }
    const first = await send(); clock++
    const second = await send(), { sendOrder } = deps.api
    before = () => undefined
    deps.api = { ...deps.api, sendOrder: async order => { if (order.id === first.id) await sender.cancel(second.id); return sendOrder(order) } }
    sender = createOrderSender(deps)
    await sender.flush()
    expect([[...mailbox.keys()], stateOf(second.id)]).toEqual([[first.id], 'cancelled'])
  })
  it('wins over a sending that is under way', async () => {
    let arrive!: () => void
    const { sendOrder } = deps.api
    deps.api = { ...deps.api, sendOrder: order => new Promise((resolve, reject) => { arrive = () => { sendOrder(order).then(resolve, reject) } }) }
    sender = createOrderSender(deps)
    const going = send()
    await expect.poll(() => ledger.page().length).toBe(1)
    await expect.poll(() => !!arrive).toBe(true)
    const taken = sender.cancel(ledger.page()[0]!.id)
    arrive()
    expect(await taken).toMatchObject({ state: 'cancelled' })
    await going
    expect([stateOf(ledger.page()[0]!.id), mailbox.get(ledger.page()[0]!.id)!.state]).toEqual(['cancelled', 'cancelled'])
  })
})

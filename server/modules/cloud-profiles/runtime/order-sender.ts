/**
 * What the person asks from here of another of their computers. It is written down before it leaves, with the number it will always
 * have, so sending it again after losing the answer is sending the same one. What becomes of it is said by that computer, sealed;
 * the server only knows whether it was taken.
 */
import { randomUUID } from 'crypto'
import { ORDER_BYTES, openReply, sealOrder } from '../domain/encryption'
import { ORDER_LIMITS, isUrgent, lifeOf, readReply, writeOrder, type Order, type OrderReply, type OrderSays } from '../domain/orders'
import { CloudRefusal, CloudUnreachable, type CloudApi, type DeviceKeys } from '../ports'
import type { OrderLedger, OrderRow, OrderState } from './order-ledger'
import { CloudError } from './refusal'

export interface OrderSenderDeps {
  api: Pick<CloudApi, 'sendOrder' | 'cancelOrder'>
  keys: DeviceKeys
  ledger: OrderLedger
  settings: { get(key: string): string | undefined; set(key: string, value: string): void }
  now(): number
  changed(): void
}
type Sent = Awaited<ReturnType<CloudApi['orders']>>['sent'][number]

/** The highest number given to an order. */
const LAST_SEQ = 'cloud_orders_seq'
const MINUTE_MS = 60_000
/** The last moment that a clock can say, and so the highest number that another computer can have seen. Above it there would soon be none left. */
const TOP_SEQ = 8.64e15
/** The least that the server keeps one. */
const LEAST_MS = MINUTE_MS
/** What it was taken for and never said how it ended is not said to go on. */
const SILENT_MS = 24 * 60 * MINUTE_MS
const isAway = (error: unknown): boolean => error instanceof CloudUnreachable || (error instanceof CloudRefusal && (error.status >= 500 || error.status === 401 || error.status === 403))
/** That computer said how it ended, or it never left. */
const isSettled = (state: OrderState): boolean => ['done', 'refused', 'failed'].includes(state)

export type OrderPost = ReturnType<typeof createOrderSender>
export function createOrderSender({ api, keys, ledger, settings, now, changed }: OrderSenderDeps) {
  function nextSeq(): number {
    const seq = Math.max(now(), (Number(settings.get(LAST_SEQ)) || 0) + 1)
    settings.set(LAST_SEQ, String(seq))
    return seq
  }
  /** Whoever reads how it ended is told that it is not known to have left, which is not that nobody was there. */
  const notSent = (state: 'failed' | 'expired', detail?: string): [OrderState, OrderReply] => [state, { v: 1, state: 'failed', code: 'not_sent', ...(detail ? { detail } : {}) }]
  const settle = (id: string, state: OrderState, reply: OrderReply | null, more: Partial<Pick<OrderRow, 'replies'>> = {}): void => { ledger.change('out', id, { state, reply, body: null, ...more }, now()); changed() }
  /** What the server says that became of it: until that computer says something itself. After that, all it can tell is that nothing more will come. */
  function become(id: string, state: 'running' | 'cancelled' | 'refused', reply: OrderReply | null = null): void {
    const row = ledger.find('out', id)
    if (!row || isSettled(row.state)) return
    const next = row.replies === 0 ? state : state === 'running' ? row.state : 'unknown'
    if (next !== row.state) settle(id, next, next === state ? reply : null)
  }

  const leaving = new Map<string, Promise<boolean>>()
  /** Whether the server has it now. False: it could not be asked. */
  function post(row: OrderRow): Promise<boolean> {
    const going = leaving.get(row.id) ?? deliver(row).finally(() => leaving.delete(row.id))
    leaving.set(row.id, going)
    return going
  }
  async function deliver(row: OrderRow): Promise<boolean> {
    const left = row.expiresAt - now()
    if (left < LEAST_MS) { settle(row.id, ...notSent('expired')); return true }
    try {
      const { state } = await api.sendOrder({ id: row.id, to: row.peer, urgent: !!row.kind && isUrgent(row.kind), body: row.body!, expiresInMs: Math.min(left, ORDER_LIMITS.longestLifeMs) })
      // Taken back meanwhile, or taken: what the mailbox says of it comes with the next look.
      if (ledger.find('out', row.id)?.state === 'sending') { ledger.change('out', row.id, { state: state === 'cancelled' ? 'cancelled' : 'waiting', body: null }, now()); changed() }
      return true
    } catch (error) {
      if (isAway(error)) return false
      if (ledger.find('out', row.id)?.state === 'sending') settle(row.id, ...notSent('failed', error instanceof CloudRefusal ? error.code : undefined))
      throw error instanceof CloudRefusal && error.status === 404 ? new CloudError('not_found') : error
    }
  }

  async function hear({ id, to, state, reply }: Sent): Promise<void> {
    const row = ledger.find('out', id), own = keys.self()
    if (!row || !own || row.peer !== to || isSettled(row.state)) return
    if (state === 'cancelled') return become(id, 'cancelled')
    // It was taken back when nobody could say whether it had left.
    if (row.state === 'cancelled' && state === 'waiting') { if (!await api.cancelOrder(id)) become(id, 'running'); return }
    if (reply === null) {
      // It is all that whoever does not know this computer can say.
      if (state === 'answered') become(id, 'refused', { v: 1, state: 'refused', code: 'not_opened' })
      else if (state === 'taken' ? row.state !== 'running' && row.state !== 'unknown' : row.state === 'sending') { ledger.change('out', id, { state: state === 'taken' ? 'running' : 'waiting', body: null }, now()); changed() }
      return
    }
    const from = keys.compared(to)
    let said: { n: number; reply: OrderReply | null } | null = null
    try { if (from) { const { n, content } = await openReply(Buffer.from(reply, 'base64'), own, from, { accountId: own.accountId, orderId: id }); said = { n, reply: readReply(content) } } } catch { /* it is not of that computer */ }
    if (said && said.n <= row.replies) return
    if (!said?.reply) { if (state === 'answered') settle(id, 'unknown', null); return }
    if (said.reply.code === 'out_of_order' && said.reply.seq !== undefined) settings.set(LAST_SEQ, String(Math.max(Number(settings.get(LAST_SEQ)) || 0, Math.min(said.reply.seq, TOP_SEQ))))
    settle(id, said.reply.state, said.reply, { replies: said.n })
  }

  return {
    /** Written down, and on its way: the row says how it is. Without a connection it stays here, and goes with the next look until it is too late. */
    async send(to: string, says: OrderSays, place: { profile: string; project: string }, title: string): Promise<OrderRow> {
      const own = keys.self(), peer = keys.compared(to)
      if (!own) throw new CloudError('signed_out')
      if (!peer) throw new CloudError('not_compared')
      const id = randomUUID(), at = now(), order = { v: 1, seq: nextSeq(), at, expiresAt: at + lifeOf(says.kind), ...place, ...says } as Order
      let content: Uint8Array
      try { content = writeOrder(order) } catch { throw new CloudError('bad_request', 'This cannot be asked of another computer.') }
      if (content.length > ORDER_BYTES) throw new CloudError('bad_request', 'It is too long.')
      const body = Buffer.from(await sealOrder(content, own, peer, { accountId: own.accountId, orderId: id })).toString('base64')
      const row: OrderRow = { direction: 'out', id, peer: to, name: peer.name, kind: says.kind, profile: place.profile, project: place.project, item: says.item, title, seq: order.seq, taken: false, at, expiresAt: order.expiresAt, state: 'sending', reply: null, replies: 0, answered: false, body, createdAt: at, changedAt: at }
      ledger.add(row)
      changed()
      await post(row)
      return ledger.find('out', id)!
    },
    /** Only while nobody has taken it: then it is that computer that says how it goes. */
    async cancel(id: string): Promise<OrderRow> {
      const row = ledger.find('out', id)
      if (!row) throw new CloudError('not_found')
      if (row.state !== 'sending' && row.state !== 'waiting') return row
      // Not on its way any more, whether it is there or not.
      if (row.state === 'sending') { await leaving.get(id)?.catch(() => undefined); if (ledger.find('out', id)!.state === 'sending') settle(id, 'cancelled', null) }
      try { become(id, await api.cancelOrder(id) ? 'cancelled' : 'running') }
      catch (error) {
        if (error instanceof CloudRefusal && error.status === 404) become(id, 'cancelled')
        // One that may have got there without this computer knowing is taken back when the server says that it has it (`hear`).
        else if (ledger.find('out', id)!.state !== 'cancelled') throw error
      }
      return ledger.find('out', id)!
    },
    /** What could not leave before. */
    async flush(): Promise<void> {
      for (const { id } of ledger.open('out')) {
        // As it is when its turn comes: it may have been taken back while the ones before it left.
        const row = ledger.find('out', id)
        if (row?.state === 'sending' && row.body !== null && !await post(row).catch(() => true)) return
      }
    },
    /** This computer is another one for the cloud, or somebody else's: what it had asked for went with who it was. */
    forget(): void { for (const { id } of ledger.open('out')) settle(id, 'unknown', null) },
    async hear(sent: readonly Sent[]): Promise<void> { for (const one of sent) await hear(one) },
    /** After having looked: what nobody took in time, and what was taken so long ago that nobody will say anything of it. */
    expire(): void {
      for (const { id, state, expiresAt, at } of ledger.open('out')) {
        if (state === 'sending' && expiresAt < now()) settle(id, ...notSent('expired'))
        else if (state === 'waiting' && expiresAt < now()) settle(id, 'expired', null)
        else if (state === 'running' && at + SILENT_MS < now()) settle(id, 'unknown', null)
      }
    },
  }
}

/**
 * What the person asks from here of another of their computers. It is written down before it leaves, with the number it will always
 * have, so sending it again after losing the answer is sending the same one. What becomes of it is said by that computer, sealed;
 * the server only knows whether it was taken.
 */
import { randomUUID } from 'crypto'
import { ORDER_BYTES, openReply, sealOrder } from '../domain/encryption'
import { LEAST_MS, afterHearing, asOfHere, hasEnded, nextSeq, notSent, orderOf, overdue, seqAfter, serverSays, type Change } from '../domain/order-state'
import { ORDER_LIMITS, isUrgent, readReply, writeOrder, type OrderReply, type OrderSays } from '../domain/orders'
import { CloudRefusal, isUnanswered, type CloudApi, type DeviceKeys } from '../ports'
import type { OrderLedger, OrderRow } from './order-ledger'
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

export type OrderPost = ReturnType<typeof createOrderSender>
export function createOrderSender({ api, keys, ledger, settings, now, changed }: OrderSenderDeps) {
  const lastSeq = (): number => Number(settings.get(LAST_SEQ)) || 0
  function newSeq(): number {
    const seq = nextSeq(lastSeq(), now())
    settings.set(LAST_SEQ, String(seq))
    return seq
  }
  /** Nothing of it has to leave any more. */
  function become(id: string, change: Change | null): void { if (change) { ledger.change('out', id, { ...change, body: null }, now()); changed() } }
  const saidBy = (id: string, word: 'running' | 'cancelled'): void => { const row = ledger.find('out', id); if (row) become(id, serverSays(row, word)) }

  const leaving = new Map<string, Promise<boolean>>()
  /** Whether the server has it now. False: it could not be asked. */
  function post(row: OrderRow): Promise<boolean> {
    const going = leaving.get(row.id) ?? deliver(row).finally(() => leaving.delete(row.id))
    leaving.set(row.id, going)
    return going
  }
  async function deliver(row: OrderRow): Promise<boolean> {
    const left = row.expiresAt - now()
    if (left < LEAST_MS) { become(row.id, notSent('expired')); return true }
    try {
      const { state } = await api.sendOrder({ id: row.id, to: row.peer, urgent: !!row.kind && isUrgent(row.kind), body: row.body!, expiresInMs: Math.min(left, ORDER_LIMITS.longestLifeMs) })
      // Taken back meanwhile, or taken: what the mailbox says of it comes with the next look.
      if (ledger.find('out', row.id)?.state === 'sending') become(row.id, { state: state === 'cancelled' ? 'cancelled' : 'waiting' })
      return true
    } catch (error) {
      if (isUnanswered(error)) return false
      if (ledger.find('out', row.id)?.state === 'sending') become(row.id, notSent('failed', error instanceof CloudRefusal ? error.code : undefined))
      throw error instanceof CloudRefusal && error.status === 404 ? new CloudError('not_found') : error
    }
  }

  async function hear({ id, to, state, reply }: Sent): Promise<void> {
    const row = ledger.find('out', id), own = keys.self()
    if (!row || !own || row.peer !== to || hasEnded(row)) return
    let said: { n: number; reply: OrderReply | null } | null | undefined
    if (reply !== null) {
      const from = keys.compared(to)
      said = null
      try { if (from) { const { n, content } = await openReply(Buffer.from(reply, 'base64'), own, from, { accountId: own.accountId, orderId: id }), says = readReply(content); said = { n, reply: says && asOfHere(says, row.expiresAt, now()) } } } catch { /* it is not of that computer */ }
    }
    // As it is now: it may have been taken back while its answer was opened.
    const change = afterHearing(ledger.find('out', id) ?? row, { state, said })
    if (change === 'take back') { if (!await api.cancelOrder(id)) saidBy(id, 'running'); return }
    if (change?.replies) settings.set(LAST_SEQ, String(seqAfter(lastSeq(), change.reply!)))
    become(id, change)
  }

  return {
    /** Written down, and on its way: the row says how it is. Without a connection it stays here, and goes with the next look until it is too late. */
    async send(to: string, says: OrderSays, place: { profile: string; project: string }, title: string): Promise<OrderRow> {
      const own = keys.self(), peer = keys.compared(to)
      if (!own) throw new CloudError('signed_out')
      if (!peer) throw new CloudError('not_compared')
      const id = randomUUID(), at = now(), order = orderOf(says, place, newSeq(), at)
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
      if (row.state === 'sending') { await leaving.get(id)?.catch(() => undefined); if (ledger.find('out', id)!.state === 'sending') become(id, { state: 'cancelled' }) }
      try { saidBy(id, await api.cancelOrder(id) ? 'cancelled' : 'running') }
      catch (error) {
        if (error instanceof CloudRefusal && error.status === 404) saidBy(id, 'cancelled')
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
    forget(): void { for (const { id } of ledger.open('out')) become(id, { state: 'unknown', reply: null }) },
    async hear(sent: readonly Sent[]): Promise<void> { for (const one of sent) await hear(one) },
    /** After having looked: what nobody took in time, and what was taken so long ago that nobody will say anything of it. */
    expire(): void { for (const row of ledger.open('out')) become(row.id, overdue(row, now())) },
  }
}

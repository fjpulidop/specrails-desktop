/**
 * What the person asks this computer to do from another one of theirs. It never takes what it is sent as good: each order goes
 * through the same steps, in the same order, and the first that fails answers and ends it.
 *
 *  1 it opens with a key that the person compared here       8 its project is open here, and what it is about is here
 *  2 it is one of the list, exactly                          9 it is still as it was for whoever sent it
 *  3 it was never carried out here                          10 the server gives it to this computer: nobody took it back
 *  4 it is of now                                           11 it is written down that it begins
 *  5 it is later than the last one about the same thing     12 it is carried out, through the app's own routes
 *  6 this computer accepts orders from its sender           13 it is written down how it ended, and answered
 *  7 they are not too many
 *
 * One that had begun and not finished when Specrails closed is never carried out again: nobody knows how far it got.
 *
 * A `call` of a phone waits behind nothing, as the ones of a phone that is connected directly: what it says of what it saw is looked at by whoever answers it.
 *
 * An order comes through the mailbox or over a direct line (`live-links.ts`), and the same one may come both ways: a phone whose line was cut leaves it in the
 * mailbox too. It is one order, by its id: it goes through the same steps once, and how it ends is told everywhere it came from. Over the line the server has
 * nothing to give (10): nobody but its sender can take it back, and a phone that did not hear does not say that it was not done.
 */
import { ORDER_LIMITS, isLaunch, isOfNow, isQuiet, isUrgent, readOrder, writeReply, type Order, type OrderKind, type OrderRefusalCode, type OrderReply } from '../domain/orders'
import { ORDER_BYTES, openOrder, sealReply } from '../domain/encryption'
import { CloudRefusal, type CloudApi, type DeviceKeys } from '../ports'
import type { OrderLedger, OrderRow } from './order-ledger'

/** Who sent it: a device of the account whose letters were compared here. */
export type OrderSender = NonNullable<ReturnType<DeviceKeys['compared']>>
/** What an order is about, as it is on this computer. `again`: the last changes of the others may put it right. */
export type Looked = { projectId: string; title: string } | { why: OrderRefusalCode; again: boolean; title?: string }
export interface OrderRunnerDeps {
  api: Pick<CloudApi, 'takeOrder' | 'answerOrder'>
  keys: DeviceKeys
  ledger: OrderLedger
  now(): number
  /** 8 and 9, with what this computer has now. Nothing is asked of anybody. */
  look(order: Order): Looked
  /** Brings what the other computers have of it. */
  bring(order: Order): Promise<void>
  /** The cloud has something of its profile that this computer has not read yet. */
  isBehind(order: Order): boolean
  /** What it needs here, before it is taken: null when it is all there. Nothing changes. */
  prepare(order: Order, projectId: string, sender: OrderSender): Promise<OrderReply | null>
  run(order: Order, id: string, projectId: string, sender: OrderSender): Promise<OrderReply>
  /** What is known of one that was cut in the middle, or null. */
  recall(row: OrderRow): OrderReply | null
  /** One begins. */
  begins(order: Order, projectId: string, title: string, sender: OrderSender): void
  changed(): void
}

const MINUTE_MS = 60_000, HOUR_MS = 60 * MINUTE_MS
/** The ids of what did not open: whoever holds the mailbox may give it again for ever. */
const UNOPENED_KEPT = 1_000
const messageOf = (error: unknown): string => (error instanceof Error ? error.message : String(error)).slice(0, 500)
export const refused = (code: OrderRefusalCode, detail?: string): OrderReply => ({ v: 1, state: 'refused', code, ...(detail ? { detail: detail.slice(0, 500) } : {}) })
/** What does not fit in an answer, or cannot be written in one, is still told: that it ended, and how. */
function sayable(reply: OrderReply): OrderReply {
  try { if (writeReply(reply).length <= ORDER_BYTES) return reply } catch { /* it has something that no answer has */ }
  return reply.check ? { v: 1, state: 'failed', code: 'failed', detail: 'What this computer has does not fit in one answer.' } : { v: 1, state: reply.state, ...(reply.state === 'refused' || reply.state === 'failed' ? { code: reply.state } : {}) }
}
/** The server has said that it is not of this computer any more. Anything else may be answered later. */
const isSettledThere = (error: unknown): boolean => error instanceof CloudRefusal && (error.status === 404 || error.status === 409)

interface Came { id: string; from: string; body: string | null }
/** A direct line that an order came over. False: it is closed, and nobody heard. */
export interface OrderLine { tell(id: string, body: string, final: boolean): boolean }
export type OrderRunner = ReturnType<typeof createOrderRunner>
export function createOrderRunner(deps: OrderRunnerDeps) {
  const { api, keys, ledger, now } = deps
  /** One after another for the same thing. What stops it waits behind nothing but another stop. */
  const lanes = new Map<string, Promise<void>>()
  /** The ones in hand, by id: the server gives them at every look. */
  const inHand = new Map<string, Promise<void>>(), unopened = new Set<string>()
  /** The ones asked for whose beginning is not written: the server does not give again what it gave, even when nobody heard that it did. */
  const asked = new Map<string, Came>()
  /** Where each one in hand came from, besides the mailbox. `isMailed`: the server has it; `isTold`: and how it ended. One that nobody knows here came through the mailbox. */
  const ways = new Map<string, { lines: Set<OrderLine>; isMailed: boolean; isTold?: boolean }>()
  const isMailed = (id: string): boolean => ways.get(id)?.isMailed ?? true
  /** Something could not be asked of the server: it is looked at again, with news or without. */
  let owed = false, stopped = false
  /** Specrails closes, or this computer has signed out, and may be somebody else's by now: nothing more is begun nor written for who it was. */
  const isOver = (here: string): boolean => stopped || keys.self()?.id !== here

  /** 4 to 7. */
  function refusalOf(id: string, order: Order, sender: OrderSender): OrderReply | null {
    const at = now()
    if (order.expiresAt <= order.at || order.expiresAt - order.at > ORDER_LIMITS.longestLifeMs) return refused('bad_order')
    if (order.at > at + ORDER_LIMITS.aheadMs) return refused('clock')
    if (order.expiresAt <= at) return refused('expired')
    const last = ledger.lastTaken(sender.id, order.project, order.item)
    // What a phone does goes one after another as the person does it, and each answer is waited for: two at once are of two different screens.
    if (!isOfNow(order.kind) && order.seq <= last) return { ...refused('out_of_order'), seq: last }
    const since = ledger.acceptedSince(sender.id)
    // It may have waited a while since it was opened: whoever was removed meanwhile asks for nothing.
    if (since === null || order.at < since || !keys.compared(sender.id)) return refused('not_accepted')
    return areTooMany(id, order.kind, sender.id, at) ? refused('too_many') : null
  }
  /** What stops something has a measure of its own: however much was asked before, the person can always stop it. */
  function areTooMany(id: string, kind: OrderKind, peer: string, at: number): boolean {
    const isStop = isUrgent(kind), sort = (of: OrderKind | null): string => of !== null && isOfNow(of) ? of : of !== null && isUrgent(of) ? 'stop' : 'other', came = ledger.cameBeside(id, peer, at - (isStop ? MINUTE_MS : HOUR_MS)).filter(other => sort(other.kind) === sort(kind))
    const total = (of: 'all' | 'taken', some = came): number => some.reduce((sum, other) => sum + other[of], 0)
    return total('all') >= (isStop ? ORDER_LIMITS.stopsPerMinute : kind === 'call' ? ORDER_LIMITS.callsPerHour : kind === 'connect' ? ORDER_LIMITS.connectsPerHour : ORDER_LIMITS.perHour) || (isLaunch(kind) && total('taken', came.filter(other => other.kind !== null && isLaunch(other.kind))) >= ORDER_LIMITS.launchesPerHour)
  }
  const isWrong = (looked: Looked): looked is Extract<Looked, { why: string }> => 'why' in looked

  /** Said as many times as it takes: each one goes above the last, so that an old one is never taken for it. */
  async function say(id: string, reply: OrderReply, final: boolean): Promise<void> {
    const row = ledger.find('in', id), own = keys.self(), to = row && keys.compared(row.peer)
    if (!row) return
    // Whoever sent it is not in the account any more: nobody waits for it.
    if (!to) return ledger.change('in', id, { answered: true }, row.changedAt)
    if (!own) { owed = true; return }
    const n = row.replies + 1
    ledger.change('in', id, { replies: n }, row.changedAt)
    try {
      const body = Buffer.from(await sealReply(writeReply(reply), own, to, { accountId: own.accountId, orderId: id }, n)).toString('base64')
      for (const line of ways.get(id)?.lines ?? []) line.tell(id, body, final)
      // Who did not hear it over the line leaves the same order in the mailbox, and it is said there then.
      if (!isMailed(id)) { if (final && !stopped) ledger.change('in', id, { answered: true }, row.changedAt); return }
      if (final && ways.has(id)) ways.get(id)!.isTold = true
      await api.answerOrder(id, body, final)
    } catch (error) {
      if (!isSettledThere(error)) { if (final) owed = true; return }
    }
    if (final && !stopped) ledger.change('in', id, { answered: true }, row.changedAt)
  }
  async function end(id: string, how: OrderReply): Promise<void> {
    if (stopped) return
    const reply = sayable(how)
    ledger.change('in', id, { state: reply.state, reply }, now())
    deps.changed()
    await say(id, reply, true)
  }
  const asRow = (id: string, sender: OrderSender, order: Order | null, more: Pick<OrderRow, 'state' | 'reply' | 'taken' | 'title'> & Partial<OrderRow>): OrderRow => {
    const at = now()
    return { direction: 'in', id, peer: sender.id, name: sender.name, kind: order?.kind ?? null, profile: order?.profile ?? null, project: order?.project ?? null, item: order?.item ?? null, seq: order?.seq ?? 0, at: order?.at ?? at, expiresAt: order?.expiresAt ?? at, replies: 0, answered: false, body: null, createdAt: at, changedAt: at, ...more }
  }
  async function refuse(id: string, sender: OrderSender, order: Order | null, why: OrderReply, title = ''): Promise<void> {
    const reply = sayable(why)
    if (!ledger.find('in', id)) ledger.add(asRow(id, sender, order, { state: 'refused', reply, taken: false, title }))
    asked.delete(id)
    await end(id, reply)
  }

  /** `here`: who this computer was when it came. */
  async function carryOut(came: Came, order: Order, sender: OrderSender, here: string): Promise<void> {
    const { id } = came
    let why = refusalOf(id, order, sender), looked = why ? undefined : deps.look(order)
    // It may be that this computer has not heard the last thing yet.
    if (looked && (isWrong(looked) ? looked.again : deps.isBehind(order))) {
      await deps.bring(order).catch(() => undefined)
      if (isOver(here)) return
      why = refusalOf(id, order, sender)
      looked = why ? undefined : deps.look(order)
    }
    why ??= isWrong(looked!) ? refused(looked!.why) : await deps.prepare(order, looked!.projectId, sender)
    if (isOver(here)) return
    if (why) return refuse(id, sender, order, why, looked?.title)
    // Closed between asking for it and beginning, whoever sent it is told that nothing was done.
    if (!ledger.find('in', id)) ledger.add(asRow(id, sender, order, { state: 'waiting', reply: null, taken: false, title: looked!.title! }))
    asked.set(id, came)
    let taken = false
    try { taken = !isMailed(id) || await api.takeOrder(id) } catch (error) { if (!isSettledThere(error)) return }
    if (isOver(here)) return
    if (!taken) { ledger.change('in', id, { state: 'cancelled', answered: true }, now()); asked.delete(id); return deps.changed() }
    // Looking at what it needs and asking for it take their time: what this computer decides is looked at again, and from here to the line that says that it begins nothing else happens.
    const late = refusalOf(id, order, sender)
    looked = late ? undefined : deps.look(order)
    if (!looked || isWrong(looked)) return refuse(id, sender, order, late ?? refused((looked as Extract<Looked, { why: string }>).why))
    const { projectId, title } = looked
    ledger.change('in', id, { state: 'running', taken: true }, now())
    asked.delete(id)
    const told = isQuiet(order.kind) ? undefined : say(id, { v: 1, state: 'running' }, false)
    let reply: OrderReply
    try { deps.begins(order, projectId, title, sender); reply = await deps.run(order, id, projectId, sender) } catch (error) { reply = { v: 1, state: 'failed', code: 'failed', detail: messageOf(error) } }
    await told
    await end(id, reply)
  }

  const attendTo = (id: string, work: Promise<void>): void => {
    inHand.set(id, work.finally(() => {
      const way = ways.get(id), row = way?.isMailed && !way.isTold ? ledger.find('in', id) : undefined
      inHand.delete(id); ways.delete(id)
      // It was left in the mailbox too just when it had been told over the line: whoever left it there did not hear.
      if (way?.lines.size && row?.reply && row.state !== 'running' && !stopped) attendTo(id, say(id, row.reply, true))
    }))
  }
  async function receive(came: Came, line?: OrderLine): Promise<void> {
    const { id, from, body } = came
    const own = keys.self()
    // Before anything else: one that is in hand already is told everywhere it has come from.
    if (own && keys.compared(from) && (line || ways.has(id))) {
      const way = ways.get(id) ?? { lines: new Set(), isMailed: inHand.has(id) || asked.has(id) }
      if (line) way.lines.add(line); else way.isMailed = true
      ways.set(id, way)
    }
    if (inHand.has(id) || !own) return
    const sender = keys.compared(from)
    let content: Uint8Array | null = null
    try { if (sender && body !== null && !unopened.has(id)) content = await openOrder(Buffer.from(body, 'base64'), own, sender, { accountId: own.accountId, orderId: id }) } catch { /* it is not of who it says, or not for this computer */ }
    if (stopped || inHand.has(id)) return
    const known = ledger.find('in', id)
    if (!content || !sender || (known && known.peer !== from)) {
      if (unopened.size >= UNOPENED_KEPT) unopened.clear()
      unopened.add(id)
      asked.delete(id)
      if (!isMailed(id)) { ways.delete(id); return }
      // Nothing can be told to somebody nobody here knows, except that.
      await api.answerOrder(id, null, true).catch(error => { if (!isSettledThere(error)) owed = true })
      return
    }
    // It was carried out, or refused, and its answer was lost: the same one goes again.
    if (known && known.state !== 'waiting') { if (known.reply && known.state !== 'running') attendTo(id, say(id, known.reply, true)); else if (!inHand.has(id)) ways.delete(id); return }
    const order = readOrder(content), lane = !order || isOfNow(order.kind) ? id : `${order.project}/${order.item}${isUrgent(order.kind) ? ' stop' : ''}`
    const work = async (): Promise<void> => {
      try { if (!isOver(own.id)) await (order ? carryOut(came, order, sender, own.id) : refuse(id, sender, null, refused('bad_order'))) }
      catch (error) { if (!stopped) console.error('[cloud-profiles] an order could not be attended to:', error) }
    }
    const mine = (lanes.get(lane) ?? Promise.resolve()).then(work)
    lanes.set(lane, mine)
    attendTo(id, mine)
    void mine.finally(() => { if (lanes.get(lane) === mine) lanes.delete(lane) })
  }

  return {
    /** What waits for this computer, in the order it was sent. Nobody waits for it to be carried out. */
    async receive(waiting: readonly Came[]): Promise<void> { for (const one of [...asked.values(), ...waiting]) await receive(one) },
    /** One that came over a direct line. */
    receiveOver: (line: OrderLine, came: Came): Promise<void> => receive(came, line),
    /** It is in hand, or how it ended is written down. */
    knows: (id: string): boolean => inHand.has(id) || !!ledger.find('in', id),
    /** What ended and could not be told. */
    async answerOwed(): Promise<void> {
      if (!keys.self()) return
      owed = false
      for (const row of ledger.unanswered()) if (!stopped && !inHand.has(row.id) && row.reply) await say(row.id, row.reply, true)
    },
    /** There is something to ask the server for again, with news or without. */
    owes: (): boolean => owed || [...asked.keys()].some(id => !inHand.has(id)),
    /** The server has not said yet whether it gives what it was asked for. */
    isAsking: (): boolean => asked.size > 0,
    /** Specrails starts: what was being carried out when it closed is over. */
    recover(): void {
      for (const row of ledger.open('in')) {
        const reply: OrderReply = row.state === 'waiting' ? refused('interrupted') : deps.recall(row) ?? { v: 1, state: 'unknown' }
        ledger.change('in', row.id, { state: reply.state, reply }, now())
      }
    },
    /** This computer is another one for the cloud, or somebody else's: what it had asked for is not for it any more, and there is nobody to tell. */
    forget(): void {
      asked.clear(); unopened.clear(); owed = false
      for (const { id, state } of ledger.open('in')) if (state === 'waiting') ledger.change('in', id, { state: 'refused', reply: refused('interrupted'), answered: true }, now())
    },
    /** Until nothing is in hand. */
    async idle(): Promise<void> { while (inHand.size) await Promise.all(inHand.values()) },
    stop(): void { stopped = true },
  }
}

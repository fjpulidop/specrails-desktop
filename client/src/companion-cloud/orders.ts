/**
 * What the person asks of their computers from this page (`/v1/orders`). Each order is written down before it leaves, sealed once and
 * with the number it will always have, so sending it again after losing the answer is sending the same one. What becomes of it is
 * said by that computer, sealed; the server only knows whether it was taken. By the same rules as Desktop (`order-state.ts`).
 *
 * The browser keeps nothing of what an order is about (`keep.ts`). Titles are looked up when they are shown, and what a computer
 * said in its own words is read again from its sealed answer when the page opens.
 */
import { z } from 'zod'
import { saysOf, type WhyNotAsked } from '../../../server/modules/cloud-profiles/domain/asking'
import { ORDER_BYTES, openReply, sealOrder } from '../../../server/modules/cloud-profiles/domain/encryption'
import { LEAST_MS, afterHearing, hasEnded, nextSeq, notSent, orderOf, overdue, seqAfter, serverSays, type Change, type OrderState } from '../../../server/modules/cloud-profiles/domain/order-state'
import { ORDER_KINDS, ORDER_LIMITS, isLaunch, isRead, isUrgent, readReply, writeOrder, type OrderKind, type OrderReply } from '../../../server/modules/cloud-profiles/domain/orders'
import { CloudRefusal, CloudUnreachable, isUnanswered } from '../../../server/modules/cloud-profiles/ports'
import { isItem, keyOf, type About, type Before, type Can, type Thing } from './about'
import type { Reply } from './answers'
import type { Cloud, HeardOrder } from './cloud'
import type { KeptOrder, Keep } from './keep'
import type { Session } from './session'
import { bytesOf } from './unseal'

/** As the app shows it. */
export interface OrderShown extends Pick<OrderReply, 'code' | 'detail' | 'comes' | 'check'> {
  id: string; to: { id: string; name: string }; kind: OrderKind; project: string; item: string; title: string; at: string; expiresAt: string; state: OrderState
}

const MINUTE_MS = 60_000
/** What was done there comes a moment after its answer, with everything else. */
const ARRIVES_MS = 15_000, CLOSELY_MS = 3_000, AWAITED_MS = 5_000
/** What was not answered in its time is asked about for a while more: the phone or the server may have been away. */
const LATE_MS = 60 * MINUTE_MS
/** What ended is told beside what it was about for this long. */
const TOLD_MS = 24 * 60 * MINUTE_MS
const OPEN: readonly OrderState[] = ['sending', 'waiting', 'running']

/** What the app sends: what it was offered, as it came, and what the person decided. Anything else in it is not looked at. */
const Text = z.string().max(500)
const Asked = z.object({
  to: z.guid(), project: z.guid(), kind: z.enum(ORDER_KINDS), item: z.string().refine(isItem),
  seen: Text.optional(), from: z.guid().optional(), change: z.union([Text, z.object({ id: Text }).transform(({ id }) => id)]).optional(), card: Text.optional(),
  accept: z.boolean().optional(), acceptFindings: z.array(Text).max(ORDER_LIMITS.findings).optional(), text: z.string().optional(), answer: z.union([z.int(), z.literal('dismiss')]).optional(),
  engine: z.object({ provider: Text, model: Text.optional(), effort: Text.optional() }).optional(),
}).refine(({ kind, item }) => kind === 'check' ? !item.startsWith('mission/') : item.startsWith(`${kind.split('.')[0]!}/`))
type Asked = z.infer<typeof Asked>

/** Nothing was asked. */
class No extends Error { constructor(readonly status: number, readonly code: string, readonly detail?: string) { super(code) } }
const changed = (): No => new No(409, 'changed'), badOrder = (detail?: string): No => new No(400, 'bad_order', detail), notHere = (): No => new No(409, 'not_available')
const WHY: Record<WhyNotAsked, string> = { notCompared: 'not_compared', older: 'not_accepted', notAccepting: 'not_accepted', noProject: 'project_closed' }
const isSameSet = (some: readonly string[], others: readonly string[]): boolean => some.length === others.length && some.every(one => others.includes(one))
/** The person can only say one of the things that they were offered. */
function isOffered(can: Can, { acceptFindings = [], answer, accept }: Asked): boolean {
  if (can.kind === 'spec.answer') return accept !== undefined
  if (can.kind === 'spec.deliver') return isSameSet(acceptFindings, can.findings.map(({ id }) => id))
  return can.kind !== 'mission.card' || (answer === 'dismiss' ? !!can.dismiss : answer !== undefined && can.options[answer] !== undefined)
}

export interface OrdersDeps {
  keep: Keep
  cloud: Cloud
  session: Session
  about: About
  /** Everything there is has been read. */
  isReady: () => boolean
  /** The server could not be reached the last time. */
  isOffline: () => boolean
  /** One moved. */
  tell: (order: OrderShown) => void
  /** Looks again now. */
  look: () => void
  /** Something is awaited since a moment ago: the next look may be sooner. */
  soon: () => void
  now: () => number
}
export function createOrders({ keep, cloud, session, about, isReady, isOffline, tell, look, soon, now }: OrdersDeps) {
  /** What the computers said of them. */
  let said = new Map<string, OrderReply>()
  /** What was offered to the person, and how the document was: of the ones that left from this page since it opened. */
  let offered = new Map<string, Pick<Before, 'key' | 'rev'>>()
  /** What the app knows of each one. Null: nothing yet, and it will ask for them. */
  let told: Map<string, string> | null = null
  /** `since`: what the server has already said. */
  let since = 0, isLooked = false, isHeard = false, answeredAt = -Infinity
  /** As they were the last time somebody looked. */
  let last: readonly KeptOrder[] = []
  const leaving = new Map<string, Promise<boolean>>()

  const isOpen = ({ state }: Pick<KeptOrder, 'state'>): boolean => OPEN.includes(state)
  /** Somebody may still say something of it that is not known. */
  const isAwaited = (order: KeptOrder): boolean => isOpen(order) || (!hasEnded(order) && (order.state !== 'cancelled' || !!order.isUnsure) && now() < order.expiresAt + LATE_MS)
  const rows = async (): Promise<KeptOrder[]> => { const own = session.identity(); return own ? keep.orders(own.device) : [] }

  function shown({ id, to, kind, project, item, at, expiresAt, state, code }: KeptOrder): OrderShown {
    const { detail, comes, check } = said.get(id) ?? {}
    return { id, to: { id: to, name: about.known(to)?.name ?? '' }, kind, project, item, title: about.find(project, item)?.title ?? '', at: new Date(at).toISOString(), expiresAt: new Date(expiresAt).toISOString(), state, ...(code ? { code } : {}), ...(detail ? { detail } : {}), ...(comes ? { comes } : {}), ...(check ? { check } : {}) }
  }
  let telling: Promise<void> = Promise.resolve()
  /** Tells what is not as it was, also when it was another tab that asked, or that heard of it. */
  function news(): Promise<void> {
    return telling = telling.catch(() => undefined).then(async () => {
      last = await rows()
      if (!isReady()) return
      const isFirst = told === null, known = told ??= new Map()
      for (const order of [...last].reverse()) {
        const mark = JSON.stringify([order.state, order.code, order.replies, said.has(order.id)])
        if (known.get(order.id) === mark) continue
        known.set(order.id, mark)
        if (!isFirst) tell(shown(order))
      }
    })
  }

  /** `by` is given the order as it is then: somebody else may have moved it meanwhile. Nothing of it has to leave any more. */
  async function become(device: string, id: string, by: (order: KeptOrder) => Change | null, isUnsure = false): Promise<void> {
    let change: Change | null = null
    const after = await keep.changeOrder(device, id, order => {
      const { body: _sealed, code, isUnsure: _wasUnsure, ...rest } = order
      change = by(order)
      if (!change) return null
      const { state, reply, replies = order.replies } = change, why = reply === undefined ? code : reply?.code
      return { ...rest, state, replies, changedAt: now(), ...(why ? { code: why } : {}), ...(isUnsure ? { isUnsure: true as const } : {}) }
    })
    const { reply } = (change ?? {}) as Partial<Change>
    if (!after || session.identity()?.device !== device) return
    if (reply) said.set(id, reply); else if (reply === null) said.delete(id)
    if (hasEnded(after) && !isRead(after.kind)) answeredAt = now()
  }

  // ── What goes ────────────────────────────────────────────────────────────────────────────

  /** Whether the server has it now. False: nobody said yes or no. It throws the no of the server. */
  function post(device: string, order: KeptOrder): Promise<boolean> {
    const going = leaving.get(order.id) ?? deliver(device, order).finally(() => leaving.delete(order.id))
    leaving.set(order.id, going)
    return going
  }
  async function deliver(device: string, { id, to, kind, body, expiresAt }: KeptOrder): Promise<boolean> {
    const left = expiresAt - now()
    if (left < LEAST_MS) { await become(device, id, ({ state }) => state === 'sending' ? notSent('expired') : null); return true }
    if (session.identity()?.device !== device) return false
    let state: HeardOrder['state']
    try { state = await cloud.sendOrder(session.credentials(), { id, to, urgent: isUrgent(kind), body: body!, expiresInMs: Math.min(left, ORDER_LIMITS.longestLifeMs) }) } catch (error) {
      if (isUnanswered(error)) return false
      throw error
    }
    // Taken back meanwhile, or taken: what the mailbox says of it comes with the next look.
    await become(device, id, order => order.state === 'sending' ? { state: state === 'cancelled' ? 'cancelled' : 'waiting' } : null)
    return true
  }

  const beforeOf = async ({ project: { row }, item }: Thing): Promise<Before[]> => (await rows()).filter(order => order.project === row.id && order.item === item && !isRead(order.kind)).map(order => ({ kind: order.kind, ...offered.get(order.id), isOpen: isOpen(order), isDone: order.state === 'done' }))
  /** What the person was offered, if it still stands and they answer that. */
  async function offerOf(thing: Thing, asked: Asked): Promise<Can> {
    const { kind, to, seen, from, change, card } = asked, key = keyOf({ kind, ...(change ? { change: { id: change } } : {}), ...(card ? { card } : {}) } as Can)
    const can = (await about.canOf(thing, await beforeOf(thing))).find(one => keyOf(one) === key)
    if (!can) throw changed()
    if (('seen' in can ? can.seen : undefined) !== (can.kind === 'mission.stop' ? undefined : seen) || ('from' in can ? can.from : undefined) !== from) throw changed()
    if (isLaunch(kind) ? !about.goesTo(thing, to) : to !== thing.holder) throw changed()
    if (!isOffered(can, asked)) throw badOrder()
    return can
  }
  /** One at a time: of two taps on the same thing, the second one finds it asked. */
  let turn: Promise<unknown> = Promise.resolve()
  function inTurn<Value>(work: () => Promise<Value>): Promise<Value> { const own = turn.then(work); turn = own.catch(() => undefined); return own }

  /** Checked against what is known here, sealed and written down. */
  async function write(asked: Asked): Promise<{ device: string; order: KeptOrder }> {
    const { to, kind, item } = asked, thing = about.find(asked.project, item), computer = about.known(to)
    if (!thing) throw new No(404, 'not_there')
    const why = computer ? about.whyNot(computer, thing.project) : 'notCompared'
    if (why) throw new No(409, WHY[why])
    const can = isRead(kind) ? null : await offerOf(thing, asked), own = session.self(), peer = session.peer(to)
    if (!own) throw notHere()
    if (!peer) throw new No(409, WHY.notCompared)
    const { device } = session.identity()!, id = crypto.randomUUID(), says = saysOf(asked, { to, holder: thing.holder }), place = { profile: thing.project.profile.id, project: thing.project.row.id }
    const seq = await keep.number(device, number => nextSeq(number, now()))
    if (seq === undefined) throw notHere()
    const sealing = orderOf(says, place, seq, now())
    let content: Uint8Array
    try { content = writeOrder(sealing) } catch { throw badOrder() }
    if (content.length > ORDER_BYTES) throw badOrder('It is too long.')
    const body = base64(await sealOrder(content, own, peer, { accountId: own.accountId, orderId: id }))
    const order: KeptOrder = { id, to, kind, ...place, item, seq, at: sealing.at, expiresAt: sealing.expiresAt, state: 'sending', replies: 0, body, changedAt: sealing.at }
    if (!await keep.addOrder(device, order, one => !isAwaited(one))) throw notHere()
    if (can) offered.set(id, { key: keyOf(can), rev: about.revOf(thing) })
    return { device, order }
  }
  async function send(body: unknown): Promise<OrderShown> {
    if (session.carries() === 'never') throw new No(409, 'not_yet')
    const read = Asked.safeParse(body)
    if (!read.success) throw badOrder()
    // Nothing waits here for the network to come back. The person may have done something else by then.
    if (isOffline() || session.carries() !== 'now') { look(); throw new No(503, 'offline') }
    const { device, order } = await inTurn(() => write(read.data))
    try { await post(device, order) } catch (error) {
      if (!(error instanceof CloudRefusal)) throw error
      // The server does not have it, and the person is told now: there is nothing to follow, unless it was told meanwhile that it was leaving.
      if (told?.has(order.id)) { await become(device, order.id, () => notSent('failed', error.code)); await news() } else await keep.dropOrder(device, order.id)
      if (error.status === 429) throw new No(429, 'too_many_orders')
      if (error.status !== 404) throw badOrder(error.code)
      // That computer is not in the account any more.
      session.meetAgain(); look()
      throw changed()
    }
    return after(order.id)
  }
  async function after(id: string): Promise<OrderShown> {
    await news()
    soon()
    return one(id)
  }
  async function one(id: string): Promise<OrderShown> {
    const order = (await rows()).find(order => order.id === id)
    if (!order) throw new No(404, 'not_there')
    return shown(order)
  }
  /** Only while nobody has taken it: then it is that computer that says how it goes. */
  async function cancel(id: string): Promise<OrderShown> {
    const device = session.identity()?.device, before = (await rows()).find(order => order.id === id)
    if (!device || !before) throw new No(404, 'not_there')
    if (before.state !== 'sending' && before.state !== 'waiting') return shown(before)
    if (before.state === 'sending') {
      // It does not leave any more. One that may have got there without this page knowing is looked for, and taken back if it is there (`hear`).
      await leaving.get(id)?.catch(() => undefined)
      await become(device, id, ({ state }) => state === 'sending' ? { state: 'cancelled', reply: null } : null, true)
    }
    try { await takeBack(device, id) } catch (error) {
      const isGone = error instanceof CloudRefusal && error.status === 404
      if (isGone) await become(device, id, order => serverSays(order, 'cancelled'), true)
      else if ((await rows()).find(order => order.id === id)?.state !== 'cancelled') throw error instanceof CloudRefusal || error instanceof CloudUnreachable ? new No(503, 'offline') : error
    }
    return after(id)
  }
  async function takeBack(device: string, id: string): Promise<void> {
    if (session.carries() !== 'now' || session.identity()?.device !== device) throw new CloudUnreachable('the server carries no orders now')
    const isBack = await cloud.cancelOrder(session.credentials(), id)
    await become(device, id, order => isBack && order.state === 'cancelled' ? { state: 'cancelled' } : serverSays(order, isBack ? 'cancelled' : 'running'))
  }

  // ── What becomes of them ─────────────────────────────────────────────────────────────────

  async function flush(device: string): Promise<void> {
    for (const { id } of (await keep.orders(device)).filter(({ state }) => state === 'sending').reverse()) {
      // As it is when its turn comes: it may have been taken back while the ones before it left.
      const order = (await keep.orders(device)).find(order => order.id === id)
      if (order?.state !== 'sending' || !order.body) continue
      // That computer is not believed any more: it does not get what was being asked of it.
      if (!session.peer(order.to)) { await become(device, id, () => notSent('failed')); continue }
      try { if (!await post(device, order)) return } catch (error) {
        if (!(error instanceof CloudRefusal)) throw error
        await become(device, id, ({ state }) => state === 'sending' ? notSent('failed', error.code) : null)
      }
    }
  }
  async function hear(device: string, { id, to, state, reply }: HeardOrder): Promise<void> {
    const before = (await keep.orders(device)).find(order => order.id === id), own = session.self()
    if (!before || before.to !== to || own?.id !== device) return
    let heard: { n: number; reply: OrderReply | null } | null | undefined
    if (reply !== null) {
      const from = session.peer(to)
      heard = null
      try { if (from) { const { n, content } = await openReply(bytesOf(reply), own, from, { accountId: own.accountId, orderId: id }); heard = { n, reply: readReply(content) } } } catch { /* it is not of that computer, or not about this */ }
    }
    // Its words were only in the memory of a page that was closed.
    if (heard?.reply && heard.n === before.replies && heard.reply.state === before.state && session.identity()?.device === device) said.set(id, heard.reply)
    let isThere = false, raise: OrderReply | null = null
    await become(device, id, order => {
      const change = afterHearing(order, { state, ...(heard === undefined ? {} : { said: heard }) })
      isThere = change === 'take back'
      if (change === 'take back') return null
      raise = change?.replies ? change.reply ?? null : null
      return change
    })
    if (isThere) await takeBack(device, id)
    if (raise) await keep.number(device, number => seqAfter(number, raise!))
  }
  /** Without the server, all that is known is that it is late for what had not left. Of one that carries orders no more, nothing else will come. */
  async function lapse(): Promise<void> {
    const device = session.identity()?.device
    if (!device) return
    for (const { id } of (await rows()).filter(isOpen)) {
      await become(device, id, order => order.state !== 'waiting' ? overdue(order, now()) : session.carries() === 'before' && order.expiresAt + LATE_MS < now() ? { state: 'unknown', reply: null } : null)
    }
    await news()
  }
  /** Sends what could not leave, and asks what became of the rest. Only when there is something to ask for. */
  async function attend(): Promise<void> {
    isHeard = false
    const device = session.identity()?.device
    if (!device) return
    if (session.carries() !== 'now') return lapse()
    await flush(device)
    const mine = await keep.orders(device)
    if (mine.some(isAwaited) || (mine.length && !isLooked)) {
      for (let after: number | undefined; ;) {
        const page = await cloud.orders(session.credentials(), since, after), from = after ?? since
        for (const one of page.sent) await hear(device, one)
        if (session.identity()?.device !== device) return
        if (!page.more) { since = Math.max(since, page.since); break }
        if (page.since <= from) throw new CloudUnreachable('the orders do not go on')
        after = page.since
      }
    }
    isLooked = true
    for (const { id } of (await keep.orders(device)).filter(isOpen)) await become(device, id, order => overdue(order, now()))
    isHeard = true
    await news()
  }

  async function route(asked: string, query: URLSearchParams, body: unknown): Promise<unknown> {
    const [, method, what, act] = /^(GET|POST) \/v1\/orders(?:\/([^/]+)(\/cancel)?)?$/.exec(asked) ?? []
    if (method === 'GET' && what === 'about' && !act) {
      const item = query.get('item'), project = query.get('project') ?? ''
      if (!isItem(item)) throw badOrder()
      const thing = about.find(project, item)
      if (!thing) throw new No(404, 'not_there')
      const recent = (order: KeptOrder): boolean => order.project === project && order.item === item && (isOpen(order) || now() - order.changedAt < TOLD_MS)
      return { ...await about.about(thing, await beforeOf(thing)), orders: (await rows()).filter(recent).map(shown) }
    }
    if (method === 'GET' && !act) return what ? { order: await one(what) } : { orders: (await rows()).slice(0, 50).map(shown) }
    if (method === 'POST' && !what) return { order: await send(body) }
    if (method === 'POST' && act) return { order: await cancel(what!) }
    throw notHere()
  }

  return {
    attend, lapse, news,
    /** What the app asks of all this, by its call. */
    async answer(asked: string, query: URLSearchParams, body: unknown): Promise<Reply> {
      try { return { status: 200, json: await route(asked, query, body) } } catch (error) {
        if (error instanceof No) return { status: error.status, json: { error: error.code, ...(error.detail ? { detail: error.detail } : {}) } }
        console.error('[cloud] what was asked about the orders failed:', error)
        return { status: 500, json: { error: 'internal' } }
      }
    },
    /** How long until the next look, at most. Null: nobody waits for one, or the last one failed. */
    pace(): number | null {
      if (!isHeard) return null
      if (Math.abs(now() - answeredAt) < ARRIVES_MS) return CLOSELY_MS
      return last.some(({ state }) => state === 'waiting' || state === 'running') ? AWAITED_MS : null
    },
    /** This phone is somebody else, or nobody. */
    forget(): void { said = new Map(); offered = new Map(); told = null; since = 0; isLooked = false; isHeard = false; answeredAt = -Infinity; last = [] },
  }
}
export type Orders = ReturnType<typeof createOrders>
const base64 = (some: Uint8Array): string => { let text = ''; for (const byte of some) text += String.fromCharCode(byte); return btoa(text) }

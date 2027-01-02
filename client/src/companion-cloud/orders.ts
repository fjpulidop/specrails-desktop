/**
 * What the person asks of their computers from this page (`/v1/orders`). Each order is written down before it leaves, sealed once and
 * with the number it will always have, so sending it again after losing the answer is sending the same one. What becomes of it is
 * said by that computer, sealed; the server only knows whether it was taken. By the same rules as Desktop (`order-state.ts`).
 *
 * With a direct line to that computer (`live.ts`) it goes over it, the same one, and how it ends comes back the same way. If the line is cut before that, it is left in
 * the mailbox as it was: that computer knows it by its number and says what became of it, without doing it again. What may have got there is never said not to have been done.
 *
 * The browser keeps nothing of what an order is about (`keep.ts`). Titles are looked up when they are shown, and what a computer
 * said in its own words is read again from its sealed answer when the page opens.
 */
import { z } from 'zod'
import { saysOf, type WhyNotAsked } from '../../../server/modules/cloud-profiles/domain/asking'
import { ORDER_BYTES, PICTURE_BYTES, openReply, sealOrder } from '../../../server/modules/cloud-profiles/domain/encryption'
import { LEAST_MS, afterHearing, asOfHere, hasEnded, nextSeq, notSent, orderOf, overdue, seqAfter, serverSays, type Change, type OrderState } from '../../../server/modules/cloud-profiles/domain/order-state'
import { PICTURE_LIMITS } from '../../../server/modules/cloud-profiles/domain/pictures'
import { ORDER_KINDS, ORDER_LIMITS, isLaunch, isOfNow, isQuiet, isUrgent, readReply, writeOrder, type OrderKind, type OrderReply, type OrderSays } from '../../../server/modules/cloud-profiles/domain/orders'
import { CloudRefusal, CloudUnreachable, isToWait, isUnanswered } from '../../../server/modules/cloud-profiles/ports'
import { isItem, keyOf, type About, type Before, type Can, type Thing } from './about'
import type { Reply } from './answers'
import type { Cloud, HeardOrder } from './cloud'
import type { KeptOrder, Keep } from './keep'
import type { Answered, Live } from './live'
import type { Session } from './session'
import { base64Of, bytesOf } from './unseal'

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
  accept: z.boolean().optional(), acceptFindings: z.array(Text).max(ORDER_LIMITS.findings).optional(), text: z.string().optional(), pictures: z.array(z.object({ name: z.string().min(1).max(200), base64: z.base64().min(1).max(Math.ceil(PICTURE_BYTES / 3) * 4) })).max(PICTURE_LIMITS.sent).optional(), answer: z.union([z.int(), z.literal('dismiss')]).optional(),
  engine: z.object({ provider: Text, model: Text.optional(), effort: Text.optional() }).optional(),
}).refine(({ kind, item }) => kind === 'check' ? !item.startsWith('mission/') : item.startsWith(`${kind.split('.')[0]!}/`))
type Asked = z.infer<typeof Asked>

/** Nothing was asked. */
export class No extends Error { constructor(readonly status: number, readonly code: string) { super(code) } }
const changed = (): No => new No(409, 'changed'), badOrder = (): No => new No(400, 'bad_order'), notHere = (): No => new No(409, 'not_available')
const WHY: Record<WhyNotAsked, string> = { notCompared: 'not_compared', older: 'not_accepted', notAccepting: 'not_accepted', noProject: 'project_closed' }
const isSameSet = (some: readonly string[], others: readonly string[]): boolean => some.every(one => others.includes(one)) && others.every(one => some.includes(one))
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
  /** Leaves these for that computer. Their ids. */
  sendPictures: (to: string, pictures: ReadonlyArray<{ name: string; content: Uint8Array }>) => Promise<SentPicture[]>
  /** Something is awaited since a moment ago: the next look may be sooner. */
  soon: () => void
  /** The direct lines, where there are. */
  live?: () => Pick<Live, 'isOpen' | 'order'> | null
  now: () => number
}
interface SentPicture { id: string; name: string }
/** `isDirect`: it was said over a direct line, and not by a look at the mailbox. */
interface Ended { state: OrderState; reply: OrderReply | null; isDirect?: boolean }
/** What nobody took is taken back a moment before it would lapse: the server keeps it no longer either. */
const CALL_WAITS_MS = ORDER_LIMITS.callLifeMs - 5_000
/** What somebody took ends when it ends: an answer that takes longer than this is not coming. */
const CALL_ENDS_MS = 10 * MINUTE_MS
/** Somebody is in front of the screen until it comes. */
const CALL_MS = 1_500
/** One that another tab sent over its line is of that tab, unless nothing has been known of it for this long. */
const OTHERS_MS = 20_000
export function createOrders({ sendPictures, keep, cloud, session, about, isReady, isOffline, tell, look, soon, live = () => null, now }: OrdersDeps) {
  /** The last thing that its computer said of each one, by its number. Null: the server has it no more, or says that there will be none. */
  let said = new Map<string, { n: number; reply: OrderReply | null }>()
  /** What was offered to the person, and how the document was: of the ones that left from this page since it opened. */
  let offered = new Map<string, Pick<Before, 'key' | 'rev'>>()
  /** What the app knows of each one. Null: nothing yet, and it will ask for them. */
  let told: Map<string, string> | null = null
  /** `since`: what the server has already said. */
  let since = 0, isHeard = false, answeredAt = -Infinity
  /** As they were the last time somebody looked. */
  let last: readonly KeptOrder[] = []
  const leaving = new Map<string, Promise<boolean>>()
  /** Whoever made a call waits for how it ends. */
  const waited = new Map<string, (how: Ended) => void>()
  /** The ones that went over a line of this page, and where: nothing of them is asked to the server while it is open. */
  const direct = new Map<string, string>()

  const isOpen = ({ state }: Pick<KeptOrder, 'state'>): boolean => OPEN.includes(state)
  /** Somebody may still say something of it that is not known. */
  const isAwaited = (order: KeptOrder): boolean => isOpen(order) || (!hasEnded(order) && (order.state !== 'cancelled' || !!order.isUnsure) && now() < order.expiresAt + LATE_MS)
  /** Its computer said something that this page has not heard: it was closed, or another tab asked first. */
  const isUnheard = ({ id, replies }: KeptOrder): boolean => (said.get(id)?.n ?? 0) < replies
  const wordsOf = ({ id, replies }: KeptOrder): OrderReply | null => { const last = said.get(id); return last?.n === replies ? last.reply : null }
  const rows = async (): Promise<KeptOrder[]> => { const own = session.identity(); return own ? keep.orders(own.device) : [] }

  function shown(order: KeptOrder): OrderShown {
    const { id, to, kind, project, item, at, expiresAt, state, code } = order, { detail, comes, check } = wordsOf(order) ?? {}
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
        const mark = JSON.stringify([order.state, order.code, order.replies, !!wordsOf(order)])
        if (known.get(order.id) === mark) continue
        known.set(order.id, mark)
        // What a computer says that it has is waited for on the screen; a call has its own answer.
        if (!isFirst && !isOfNow(order.kind)) tell(shown(order))
      }
    })
  }

  /** `by` is given the order as it is then: somebody else may have moved it meanwhile. Nothing of it has to leave any more. Answers how it is now; undefined: there is none. */
  async function become(device: string, id: string, by: (order: KeptOrder) => Change | null, isUnsure = false): Promise<KeptOrder | undefined> {
    const moved: { change?: Change } = {}
    const after = await keep.changeOrder(device, id, order => {
      const { body, code, isUnsure: _wasUnsure, isDirect, ...rest } = order, asked = by(order)
      if (!asked) return null
      // Nobody but its computer can say that it was not done.
      const change: Change = order.isTried && asked.replies === undefined && !isOpen(asked) && asked.state !== 'unknown' ? { state: 'unknown', reply: null } : asked
      moved.change = change
      const { state, reply, replies = order.replies } = change, why = reply === undefined ? code : reply?.code
      // Until it is known how it ended, it may still have to be left in the mailbox.
      const stays = isDirect && OPEN.includes(state) ? { isDirect, ...(body ? { body } : {}) } : {}
      return { ...rest, ...stays, state, replies, changedAt: now(), ...(why ? { code: why } : {}), ...(isUnsure ? { isUnsure: true as const } : {}) }
    })
    if (after && moved.change && session.identity()?.device === device) {
      const { reply } = moved.change
      if (reply !== undefined) said.set(id, { n: after.replies, reply })
      if (hasEnded(after) && !isQuiet(after.kind)) answeredAt = now()
    }
    if (after && !isOpen(after)) { waited.get(id)?.({ state: after.state, reply: wordsOf(after), isDirect: direct.has(id) }); waited.delete(id); direct.delete(id) }
    return after
  }

  // ── What goes ────────────────────────────────────────────────────────────────────────────

  /** Whether the server has it now. False: nobody said yes or no. It throws the no of the server. */
  function post(device: string, order: KeptOrder): Promise<boolean> {
    const going = leaving.get(order.id) ?? deliver(device, order).finally(() => leaving.delete(order.id))
    leaving.set(order.id, going)
    return going
  }
  async function deliver(device: string, order: KeptOrder): Promise<boolean> {
    if (await deliverOver(device, order)) return true
    const { id, to, kind, body, expiresAt } = order, { isTried } = (await keep.orders(device)).find(one => one.id === id) ?? order
    // That computer looks at its time by itself. One that it may have is left there even if it is late: it is how it is asked what it did.
    const left = isTried ? Math.max(expiresAt - now(), LEAST_MS) : expiresAt - now()
    if (left < LEAST_MS) { await become(device, id, ({ state }) => state === 'sending' ? notSent('expired') : null); return true }
    if (session.identity()?.device !== device) return false
    let state: HeardOrder['state']
    try { state = await cloud.sendOrder(session.credentials(), { id, to, urgent: isUrgent(kind), body: body!, expiresInMs: Math.min(left, ORDER_LIMITS.longestLifeMs) }) } catch (error) {
      if (isUnanswered(error) && !isToWait(error)) return false
      if (!isTried) throw error
      // Nothing is known of it, which is not that it was not done. It is asked again while it is in time.
      if (!isToWait(error)) await become(device, id, ({ replies }) => ({ state: 'unknown', reply: null, replies }))
      return !isToWait(error)
    }
    // Taken back meanwhile, or taken: what the mailbox says of it comes with the next look.
    const kept = await become(device, id, order => order.state === 'sending' ? { state: state === 'cancelled' ? 'cancelled' : 'waiting' } : null)
    // The server had said no to another tab, and the person was told that nothing was asked.
    if (!kept && session.identity()?.device === device) await cloud.cancelOrder(session.credentials(), id)
    return true
  }

  /** Over the line, if there is one. False: it has to go through the mailbox, also when it may have got there. */
  async function deliverOver(device: string, { id, to, kind, project, item, seq, body, expiresAt, isTried }: KeptOrder): Promise<boolean> {
    const line = live()
    if (!line?.isOpen(to) || kind === 'connect' || !body || isTried || expiresAt <= now() || session.identity()?.device !== device) return false
    // Of two about the same thing that computer takes the last one that was asked: this one does not go past one that is still in the mailbox.
    if ((await keep.orders(device)).some(one => one.to === to && one.project === project && one.item === item && one.seq < seq && !isQuiet(one.kind) && !one.isDirect && (one.state === 'sending' || one.state === 'waiting'))) return false
    // It is written first: whatever happens from here on, it may be there.
    const tried = await keep.changeOrder(device, id, order => order.state === 'sending' ? { ...order, isTried: true, isDirect: true } : null)
    if (tried?.state !== 'sending' || !tried.isDirect) return false
    direct.set(id, to)
    if (await line.order(to, id, body)) { await become(device, id, order => order.state === 'sending' ? { state: 'running' } : null); return true }
    return relayed(device, id)
  }
  /** It is for the mailbox from now on. True: it ended meanwhile, and there is nothing to leave. */
  async function relayed(device: string, id: string): Promise<boolean> {
    direct.delete(id)
    const order = await keep.changeOrder(device, id, ({ isDirect, ...order }) => isDirect && isOpen(order) ? { ...order, state: 'sending' } : null)
    return !order || !isOpen(order)
  }
  /** What went over a line that is not there any more is left in the mailbox, as it was. */
  async function relay(device: string): Promise<void> {
    for (const { id, to, isDirect, state, changedAt } of await keep.orders(device)) {
      if (!isDirect || !isOpen({ state }) || leaving.has(id)) continue
      if (direct.has(id) ? !live()?.isOpen(to) : Math.abs(now() - changedAt) > OTHERS_MS) await relayed(device, id)
    }
  }

  const beforeOf = async ({ project: { row }, item }: Thing): Promise<Before[]> => (await rows()).filter(order => order.project === row.id && order.item === item && !isQuiet(order.kind)).map(order => ({ kind: order.kind, ...offered.get(order.id), isOpen: isOpen(order), isDone: order.state === 'done' }))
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
  async function write(asked: Asked, pictures: readonly SentPicture[]): Promise<{ device: string; order: KeptOrder }> {
    const { to, kind, item } = asked, thing = about.find(asked.project, item), computer = about.known(to)
    if (!thing) throw new No(404, 'not_there')
    const why = computer ? about.whyNot(computer, thing.project) : 'notCompared'
    if (why) throw new No(409, WHY[why])
    const can = isQuiet(kind) ? null : await offerOf(thing, asked), says = saysOf({ ...asked, pictures: pictures.map(({ id, name }) => ({ id, name })) }, { to, holder: thing.holder })
    const written = await seal(to, says, thing.project)
    if (can) offered.set(written.order.id, { key: keyOf(can), rev: about.revOf(thing) })
    return written
  }
  async function seal(to: string, says: OrderSays, project: Thing['project']): Promise<{ device: string; order: KeptOrder }> {
    const own = session.self(), peer = session.peer(to), { kind, item } = says
    if (!own) throw notHere()
    if (!peer) throw new No(409, WHY.notCompared)
    const { device } = session.identity()!, id = crypto.randomUUID(), place = { profile: project.profile.id, project: project.row.id }
    const seq = await keep.number(device, number => nextSeq(number, now()))
    if (seq === undefined) throw notHere()
    const sealing = orderOf(says, place, seq, now())
    let content: Uint8Array
    try { content = writeOrder(sealing) } catch { throw badOrder() }
    if (content.length > ORDER_BYTES) throw badOrder()
    const body = base64Of(await sealOrder(content, own, peer, { accountId: own.accountId, orderId: id }))
    const order: KeptOrder = { id, to, kind, ...place, item, seq, at: sealing.at, expiresAt: sealing.expiresAt, state: 'sending', replies: 0, body, changedAt: sealing.at }
    if (!await keep.addOrder(device, order, one => !isAwaited(one))) throw notHere()
    return { device, order }
  }
  /** They go before the message that names them: without them it would say something else. */
  async function leavePictures({ kind, to, pictures = [] }: Asked): Promise<SentPicture[]> {
    if (!pictures.length) return []
    if (kind !== 'mission.send' || !session.offers('pictures') || !session.peer(to)) throw badOrder()
    try { return await sendPictures(to, pictures.map(({ name, base64 }) => ({ name, content: bytesOf(base64) }))) } catch (error) {
      if (error instanceof CloudRefusal) throw error.status === 429 ? new No(429, isToWait(error) ? 'slow_down' : 'too_many_orders') : badOrder()
      throw new No(503, 'offline')
    }
  }
  async function send(body: unknown): Promise<OrderShown> {
    if (session.carries() === 'never') throw new No(409, 'not_yet')
    const read = Asked.safeParse(body)
    if (!read.success) throw badOrder()
    // Nothing waits here for the network to come back. The person may have done something else by then.
    if (isOffline() || session.carries() !== 'now') { look(); throw new No(503, 'offline') }
    const { device, order } = await leavePictures(read.data).then(pictures => inTurn(() => write(read.data, pictures)))
    try { await post(device, order) } catch (error) {
      if (!(error instanceof CloudRefusal)) throw error
      // The person is told now, and there is nothing to follow, unless it was told meanwhile that it was leaving.
      const isTold = told?.has(order.id), left = isTold ? await become(device, order.id, ({ state }) => state === 'sending' ? notSent('failed') : null) : await keep.dropOrder(device, order.id)
      // Another tab got it there.
      if (left && left.state !== 'failed') return after(order.id)
      if (isTold) await news()
      if (error.status === 429) throw new No(429, isToWait(error) ? 'slow_down' : 'too_many_orders')
      if (error.status !== 404) throw badOrder()
      // That computer is not in the account any more.
      session.meetAgain(); look()
      throw changed()
    }
    return after(order.id)
  }
  /** Sends what the person does and waits for its answer. Of what nobody took it says that it was cancelled, and then it was not done. */
  const call = ({ to, project, ...says }: { to: string; project: Thing['project'] } & Omit<OrderSays & { kind: 'call' }, 'kind'>): Promise<Ended> => ask(to, { kind: 'call', ...says } as OrderSays, project)
  /** Asks a computer for a direct line. Null: it was not there, or it said no. */
  async function connect(to: string, project: Thing['project'], offer: string): Promise<Answered | null> {
    const { reply } = await ask(to, { kind: 'connect', item: 'project', offer }, project)
    return reply?.state === 'done' && reply.sdp && reply.pass ? { sdp: reply.sdp, pass: reply.pass } : null
  }
  async function ask(to: string, says: OrderSays, project: Thing['project']): Promise<Ended> {
    if (isOffline() || session.carries() !== 'now') { look(); throw new No(0, 'offline') }
    const { device, order } = await inTurn(() => seal(to, says, project)), { id } = order
    let late: ReturnType<typeof setTimeout> | undefined
    const ends = new Promise<Ended>(resolve => { waited.set(id, resolve) })
    try {
      try { await post(device, order) } catch (error) {
        await keep.dropOrder(device, id)
        if (!(error instanceof CloudRefusal)) throw new No(0, 'offline')
        throw error.status === 429 ? new No(429, isToWait(error) ? 'slow_down' : 'too_many_orders') : error.status === 404 ? notHere() : badOrder()
      }
      last = await rows()
      soon()
      const nobody = new Promise<'nobody'>(resolve => { late = setTimeout(() => resolve('nobody'), CALL_WAITS_MS) })
      const how = await Promise.race([ends, nobody])
      if (how !== 'nobody') return how
      // It may have been taken in this very moment: then it is waited for.
      await cancel(id).catch(() => undefined)
      const { state } = (await rows()).find(order => order.id === id) ?? { state: 'cancelled' as const }
      if (state !== 'running') return await Promise.race([ends, Promise.resolve<Ended>({ state: state === 'waiting' || state === 'sending' ? 'unknown' : state, reply: null })])
      return await Promise.race([ends, new Promise<Ended>(resolve => { late = setTimeout(() => resolve({ state: 'unknown', reply: null }), CALL_ENDS_MS) })])
    } finally { clearTimeout(late); waited.delete(id) }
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
      // It went over the line meanwhile, and nobody can take it back from there.
      if (direct.has(id)) return after(id)
      await become(device, id, ({ state }) => state === 'sending' ? { state: 'cancelled', reply: null } : null, true)
    }
    try { await takeBack(device, id) } catch (error) {
      const isGone = error instanceof CloudRefusal && error.status === 404
      if (isGone) await become(device, id, order => serverSays(order, 'cancelled'), true)
      else if ((await rows()).find(order => order.id === id)?.state !== 'cancelled') throw isToWait(error) ? new No(429, 'slow_down') : error instanceof CloudRefusal || error instanceof CloudUnreachable ? new No(503, 'offline') : error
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
    await relay(device)
    for (const { id } of (await keep.orders(device)).filter(({ state }) => state === 'sending').reverse()) {
      // As it is when its turn comes: it may have been taken back while the ones before it left.
      const order = (await keep.orders(device)).find(order => order.id === id)
      if (order?.state !== 'sending' || !order.body) continue
      // That computer is not believed any more: it does not get what was being asked of it.
      if (!session.peer(order.to)) { await become(device, id, () => notSent('failed')); continue }
      try { if (!await post(device, order)) return } catch (error) {
        if (!(error instanceof CloudRefusal)) throw error
        // It said nothing of the order, which leaves later if it is still in time.
        if (isToWait(error)) return
        await become(device, id, ({ state }) => state === 'sending' ? notSent('failed') : null)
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
      try { if (from) { const { n, content } = await openReply(bytesOf(reply), own, from, { accountId: own.accountId, orderId: id }), says = readReply(content); heard = { n, reply: says && asOfHere(says, before.expiresAt, now()) } } } catch { /* it is not of that computer, or not about this */ }
    }
    const found: { isThere?: boolean; news?: OrderReply; known?: OrderReply } = {}
    const after = await become(device, id, order => {
      const change = afterHearing(order, { state, ...(heard === undefined ? {} : { said: heard }) })
      if (change === 'take back') { found.isThere = true; return null }
      if (change?.replies && change.reply) found.news = change.reply
      if (!change && heard?.reply && heard.n === order.replies && heard.reply.state === order.state) found.known = heard.reply
      // It was cancelled there and that was not known: nobody looks for it any more.
      return change ?? (state === 'cancelled' && order.isUnsure ? { state: order.state } : null)
    })
    const { isThere, news: next, known } = found
    if (isThere) await takeBack(device, id)
    if (next) await keep.number(device, number => seqAfter(number, next))
    // Only the words were missing: they are never written down.
    if (known && after && session.identity()?.device === device) said.set(id, { n: after.replies, reply: known })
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
    // What is on its way over a line is said over it.
    const mine = (await keep.orders(device)).filter(({ isDirect }) => !isDirect)
    if (mine.some(order => isAwaited(order) || isUnheard(order))) {
      for (let after: number | undefined; ;) {
        const page = await cloud.orders(session.credentials(), since, after), from = after ?? since
        for (const one of page.sent) await hear(device, one)
        if (session.identity()?.device !== device) return
        if (!page.more) { since = Math.max(since, page.since); break }
        if (page.since <= from) throw new CloudUnreachable('the orders do not go on')
        after = page.since
      }
      // The server does not have it any more: it is not asked for again.
      for (const { id, replies } of mine.filter(isUnheard)) said.set(id, { n: replies, reply: null })
    }
    for (const { id } of (await keep.orders(device)).filter(isOpen)) await become(device, id, order => overdue(order, now()))
    isHeard = true
    await news()
  }

  async function route(asked: string, query: URLSearchParams, body: unknown): Promise<unknown> {
    const [, method, what, act] = /^(GET|POST) \/v1\/orders(?:\/([^/]+)(\/cancel)?)?$/.exec(asked) ?? []
    if (method === 'GET' && what === 'places' && !act) {
      const places = await about.places(query.get('project') ?? '')
      if (!places) throw new No(404, 'not_there')
      return { places }
    }
    if (method === 'GET' && what === 'about' && !act) {
      const item = query.get('item'), project = query.get('project') ?? ''
      if (!isItem(item)) throw badOrder()
      const thing = about.find(project, item)
      if (!thing) throw new No(404, 'not_there')
      const recent = (order: KeptOrder): boolean => order.project === project && order.item === item && !isQuiet(order.kind) && (isOpen(order) || now() - order.changedAt < TOLD_MS)
      return { ...await about.about(thing, await beforeOf(thing)), orders: (await rows()).filter(recent).map(shown) }
    }
    if (method === 'GET' && !act) return what ? { order: await one(what) } : { orders: (await rows()).filter(({ kind }) => !isQuiet(kind)).slice(0, 50).map(shown) }
    if (method === 'POST' && !what) return { order: await send(body) }
    if (method === 'POST' && act) return { order: await cancel(what!) }
    throw notHere()
  }

  return {
    attend, lapse, news, call, connect,
    /** Its computer says something of one over the line. */
    async said(from: string, id: string, body: string): Promise<void> {
      const device = session.identity()?.device
      if (!device) return
      await hear(device, { id, to: from, state: 'answered', reply: body })
      await news()
    },
    /** A line was cut: what had gone over it is looked for through the mailbox, now. */
    async cut(from: string): Promise<void> {
      // Also when there is another one before this is looked at.
      for (const [id, to] of direct) if (to === from) direct.set(id, '')
      const device = session.identity()?.device
      if (!device || session.carries() !== 'now') return
      await flush(device)
      last = await rows()
      soon()
    },
    /** What the app asks of all this, by its call. */
    async answer(asked: string, query: URLSearchParams, body: unknown): Promise<Reply> {
      try { return { status: 200, json: await route(asked, query, body) } } catch (error) {
        if (error instanceof No) return { status: error.status, json: { error: error.code } }
        console.error('[cloud] what was asked about the orders failed:', error)
        return { status: 500, json: { error: 'internal' } }
      }
    },
    /** How long until the next look, at most. Null: nobody waits for one, or the last one failed. */
    pace(): number | null {
      if (!isHeard) return null
      if ([...waited.keys()].some(id => !direct.has(id))) return CALL_MS
      if (Math.abs(now() - answeredAt) < ARRIVES_MS) return CLOSELY_MS
      return last.some(({ id, state }) => (state === 'waiting' || state === 'running') && !direct.has(id)) ? AWAITED_MS : null
    },
    /** This phone is somebody else, or nobody. */
    forget(): void { for (const end of waited.values()) end({ state: 'unknown', reply: null }); waited.clear(); direct.clear(); said = new Map(); offered = new Map(); told = null; since = 0; isHeard = false; answeredAt = -Infinity; last = [] },
  }
}
export type Orders = ReturnType<typeof createOrders>

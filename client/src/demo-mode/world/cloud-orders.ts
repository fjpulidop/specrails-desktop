/**
 * What the person asks of another of their computers from this one. In the demo both are in the page: an order takes a moment to get
 * there, and then does there what the app does for it. What is looked at before, in which order, and what is answered is as on the
 * server (`runtime/orders.ts` and `runtime/order-kinds.ts` of server/modules/cloud-profiles).
 */
import { SpecChainError } from '../../../../server/modules/specs/domain/spec-chain'
import { definitionOf } from '../../../../server/modules/specs/domain/spec-history'
import { decideAmendment, discardSpec, SpecRecordError } from '../../../../server/modules/specs/domain/spec-record'
import { extractAgentOptions } from '../../features/missions/components/agent-options'
import type { MissionAsk, OrderCheck, OrderKind, OrderRequest, OrderView, OrdersView } from '../../features/cloud-profiles/lib/types'
import { demoCatalog } from './agents'
import { buildWorld, deliver, isBegun, RAIL_CAPACITY } from './build-world'
import { chainWorld } from './chain-world'
import { computers } from './computers'
import { historyWorld } from './history-world'
import { missionWorld, type TurnStage } from './mission-world'
import { DemoRefusal } from './refusal'
import { demoHash, specWorld } from './spec-world'

/** What an order needs of the rest of the cloud. */
export interface OrderPorts {
  here: string
  /** Another one of the account, with the projects that it has open. */
  computer(id: string): { phone?: boolean; compared?: boolean; app: string; projects: readonly string[] } | undefined
  /** What a project of this computer is called in the cloud, if it is there. */
  inCloud(projectId: string): string | undefined
  /** What the agent of a mission does with what the person writes in it. */
  answer(conversationId: string, text: string, stage: TurnStage): Promise<void>
  pause(ms: number): Promise<void>
  changed(): void
}
/** What was asked already when the scene opens: `minutesAgo`, newest first. */
export type PastOrder = Pick<OrderView, 'id' | 'direction' | 'kind' | 'projectId' | 'item' | 'title' | 'state'> & { computer: string; minutesAgo: number }
type Reply = Partial<Pick<OrderView, 'state' | 'code' | 'detail' | 'check'>>
type Kept = OrderView & { endedAt?: number }

const MINUTE_MS = 60_000, PAGE = 100
/** Until when it is carried out, and for how long after its end it is still shown where it was asked. */
const LIFE_MS = 60 * MINUTE_MS, STOP_LIFE_MS = 10 * MINUTE_MS, SHOWN_MS = 10 * MINUTE_MS
/** What it takes to leave, to be seen there, and to be done. */
const LEAVES_MS = 450, SEEN_MS = 1_500, DONE_MS = 1_000
const KINDS: readonly OrderKind[] = ['check', 'spec.start', 'spec.stop', 'spec.answer', 'spec.deliver', 'spec.discard', 'chain.launch', 'chain.hold', 'mission.send', 'mission.card', 'mission.stop']
/** What a computer begins with an order; what is under way, only when it takes it from the one that is at it. */
const TO_START: readonly string[] = ['saved', 'stopped', 'draft', 'held'], UNDER_WAY: readonly string[] = ['building', 'running']

let ports: OrderPorts
let orders: Kept[] = []
/** The computers and phones that this one does things for. */
let accepted = new Set<string>()
let count = 0

const refused = (code: string, detail?: string): Reply => ({ state: 'refused', code, ...(detail ? { detail } : {}) })
const isOpen = ({ state }: OrderView): boolean => state === 'sending' || state === 'waiting' || state === 'running'
const isLaunch = (kind: OrderKind): boolean => kind === 'spec.start' || kind === 'chain.launch'
const keyOf = (item: string): string => item.slice(item.indexOf('/') + 1)
/** What it is about: how it is called, in which state it is and who has it. Undefined: there is no such thing. */
function about(item: string): { title: string; state?: string; holder?: string } | undefined {
  const key = keyOf(item)
  if (item.startsWith('mission/')) { const mission = missionWorld.get(key); return mission && { title: mission.title ?? '', holder: mission.elsewhere?.computerId ?? ports.here } }
  const chain = item.startsWith('chain/'), found = chain ? chainWorld.find(key) : specWorld.get(Number(key))
  if (!found) return undefined
  // Nobody has what has not begun.
  const { state } = found, holder = computers.of(item) ?? (state === 'running' || state === 'held' || isBegun(state as Parameters<typeof isBegun>[0]) ? ports.here : undefined)
  return { title: 'name' in found ? found.name : found.title, state, ...(holder ? { holder } : {}) }
}

/** What a mission asks the person, once its agent has stopped to hear it. */
function asksOf(id: string): MissionAsk[] {
  const last = missionWorld.messages(id).filter(({ role }) => role !== 'system').pop()
  const options = last?.role === 'assistant' && !missionWorld.busy(id) ? extractAgentOptions(last.content).options : null
  if (!last || !options) return []
  const card = `${last.id}:options:0`
  return [{ card, options, seen: demoHash(JSON.stringify([card, options])) }]
}
/** How something stands, for whoever asks for it from what both computers can read. Of the rest, the one that has it says it. */
function standsAt({ kind, item }: OrderRequest): string | undefined {
  const asked = (id: number): unknown[] => { const record = specWorld.get(id)!; return [definitionOf({}, record), record.rules] }
  const key = keyOf(item), id = Number(key)
  if (kind === 'spec.start' || kind === 'spec.discard') { const { state, stop } = specWorld.get(id) ?? {}; return JSON.stringify([state, stop?.at, kind === 'spec.start' && state ? asked(id) : []]) }
  if (kind !== 'chain.launch' && kind !== 'chain.hold') return undefined
  const { state, specs = [] } = chainWorld.find(key) ?? {}
  return JSON.stringify([state, specs, kind === 'chain.launch' ? specs.map(asked) : []])
}
/** What is there now is what the person had in front of them. An order about anything else does nothing. */
function isAsSeen(request: OrderRequest): boolean {
  const { kind, item, seen, change, card } = request, key = keyOf(item), asks = () => buildWorld.progress(specWorld.get(Number(key))!).asks
  switch (kind) {
    case 'check': case 'mission.stop': return true
    case 'spec.stop': return asks()?.build === seen
    case 'spec.answer': return asks()?.changes?.find(({ id }) => id === change)?.seen === seen
    case 'spec.deliver': return asks()?.delivery?.seen === seen
    case 'mission.send': return missionWorld.messages(key).some(({ id }) => id === seen)
    case 'mission.card': return asksOf(key).find(one => one.card === card)?.seen === seen
    default: return standsAt(request) === seen
  }
}

/** What that computer has to build it with. */
function whatItHas(to: string, item: string): OrderCheck {
  const { holder } = about(item) ?? {}
  return {
    app: ports.computer(to)!.app, item: holder === undefined ? 'free' : holder === to ? 'here' : 'elsewhere', missing: { tools: [], variables: [], repositories: [] },
    agents: demoCatalog().providers.map(({ id, displayName, models, effortsByModel }, index) => ({
      id, name: displayName, ...(index === 0 ? { usual: true as const } : {}), models: models.map(({ value, label }, first) => ({ id: value, name: label, ...(first === 0 ? { usual: true as const } : {}) })),
      efforts: [...new Set(Object.values(effortsByModel).flat())],
    })),
    places: { total: RAIL_CAPACITY, taken: buildWorld.working(to) },
  }
}

/** Why it is not done there, before anything is. */
function whyNotNow(request: OrderRequest): Reply | null {
  const { to, kind, item } = request, project = ports.inCloud(request.projectId)
  if (!project || !ports.computer(to)?.projects.includes(project)) return refused('project_closed')
  if (kind === 'check') return null
  const { state, holder } = about(item) ?? {}, isTaken = holder !== undefined && holder !== to
  if (holder === undefined && state === undefined) return refused('not_there')
  // Whoever asks for a launch had it, and lets it go.
  if (isTaken && !(isLaunch(kind) && holder === ports.here)) return refused('elsewhere')
  if (!isAsSeen(request)) return refused('changed')
  if (isLaunch(kind) && !TO_START.includes(state!) && !(isTaken && UNDER_WAY.includes(state!))) return refused('not_to_start')
  // An agent that builds alone goes on by itself: what stops it is stopping the build.
  if (kind === 'mission.stop' && specWorld.all().some(({ conversationId, state: how, mode }) => conversationId === keyOf(item) && how === 'building' && mode === 'alone')) return refused('built_alone')
  return null
}

/** What the app does there for it. */
async function carryOut(id: string, request: OrderRequest): Promise<Reply> {
  const { to, kind, item, engine } = request, key = keyOf(item), spec = Number(key)
  const act = (does: () => unknown): Reply => { historyWorld.asPerson(does, 'order'); return {} }
  const say = (text: string): Reply => { missionWorld.person(key, text, id, (stage, said) => ports.answer(key, said, stage), { by_order: ports.here }); return {} }
  switch (kind) {
    case 'check': return { check: whatItHas(to, item) }
    case 'spec.start': return act(() => { chainWorld.mayStart(spec); buildWorld.pass(spec, to); buildWorld.start(spec, 'alone', undefined); chainWorld.started(spec) })
    case 'spec.stop': return act(() => buildWorld.stop(spec))
    case 'spec.answer': return act(() => specWorld.change(spec, (record, now) => decideAmendment(record, request.change!, request.accept === true, now)))
    case 'spec.deliver':
      buildWorld.delivering(spec, true)
      try { await ports.pause(1_800); return act(() => deliver(spec, true)) } finally { buildWorld.delivering(spec, false) }
    case 'spec.discard': return act(() => { if (specWorld.get(spec)?.state === 'building') buildWorld.stop(spec); specWorld.change(spec, discardSpec) })
    case 'chain.launch': return act(() => { chainWorld.pass(key, to); chainWorld.launch(key, engine ? { engine } : {}) })
    case 'chain.hold': return act(() => chainWorld.hold(key))
    case 'mission.send': return say(request.text ?? '')
    case 'mission.card': return say(asksOf(key)[0]!.options[Number(request.answer)]!)
    case 'mission.stop': missionWorld.abort(key, { keepQueue: true }); return {}
  }
}
/** What the app says no to there is a refusal, in its own words. */
function whyNotDone(error: unknown): Reply {
  if (error instanceof SpecRecordError || error instanceof SpecChainError || error instanceof DemoRefusal) return refused(error.code, error.message)
  throw error
}

const find = (id: string): Kept => orders.find(order => order.id === id) ?? (() => { throw new DemoRefusal('not_found', '', 404) })()
function change(id: string, now: Reply): void {
  const next: Kept = { ...find(id), ...now }
  if (!isOpen(next)) next.endedAt = Date.now()
  orders = orders.map(order => order.id === id ? next : order)
  ports.changed()
}
/** From the moment it has left. */
async function follow(id: string, request: OrderRequest, isStill: () => boolean): Promise<void> {
  await ports.pause(SEEN_MS)
  if (!isStill() || find(id).state !== 'waiting') return
  const no = whyNotNow(request)
  if (no) return change(id, no)
  change(id, { state: 'running' })
  await ports.pause(DONE_MS)
  if (!isStill()) return
  const reply = await carryOut(id, request).catch(whyNotDone)
  if (isStill()) change(id, { state: 'done', ...reply })
}

const shown = ({ endedAt: _endedAt, ...order }: Kept): OrderView => ({ ...order, computer: { ...order.computer, name: computers.name(order.computer.id) } })
export const cloudOrders = {
  reset(next: OrderPorts, { accepts, past }: { accepts: readonly string[]; past: readonly PastOrder[] }): void {
    ports = next
    accepted = new Set(accepts)
    orders = past.map(({ minutesAgo, computer, ...order }) => {
      const at = Date.now() - minutesAgo * MINUTE_MS
      return { ...order, computer: { id: computer, name: '' }, at: new Date(at).toISOString(), expiresAt: new Date(at + LIFE_MS).toISOString(), endedAt: at }
    })
  },
  view: (): OrdersView => ({ ready: true, from: [...accepted], sent: orders.filter(order => order.direction === 'out' && (isOpen(order) || order.endedAt! > Date.now() - SHOWN_MS)).map(shown) }),
  async send(request: OrderRequest): Promise<OrderView> {
    const { to, projectId, kind, item } = request, mine = ports
    if (!ports.inCloud(projectId)) throw new DemoRefusal('not_found', '', 404)
    if (!KINDS.includes(kind) || !/^(?:spec|chain|mission)\/[A-Za-z0-9-]+$/.test(item) || (kind !== 'check' && kind.split('.')[0] !== item.split('/')[0])) throw new DemoRefusal('bad_request', 'This cannot be asked of another computer.', 400)
    const there = ports.computer(to), title = about(item)?.title, before = standsAt(request)
    if (!there?.compared || there.phone) throw new DemoRefusal('not_compared', '')
    if (title === undefined) throw new DemoRefusal('not_found', '', 404)
    await ports.pause(LEAVES_MS)
    if (standsAt(request) !== before) throw new DemoRefusal('nothing_asked', '')
    const at = Date.now(), id = `order-${++count}`, life = kind === 'spec.stop' || kind === 'mission.stop' ? STOP_LIFE_MS : LIFE_MS
    orders = [{ id, direction: 'out', computer: { id: to, name: '' }, kind, projectId, item, title, at: new Date(at).toISOString(), expiresAt: new Date(at + life).toISOString(), state: 'waiting' }, ...orders]
    ports.changed()
    void follow(id, before === undefined ? request : { ...request, seen: before }, () => mine === ports)
    return shown(find(id))
  },
  /** What the other one has not begun yet. */
  cancel(id: string): OrderView { if (find(id).state === 'waiting') change(id, { state: 'cancelled' }); return shown(find(id)) },
  one: (id: string): OrderView => shown(find(id)),
  /** `before`: what the page before said in `next`. */
  page(before: string | null, size = PAGE): { orders: OrderView[]; next: string | null } {
    const mark = ({ at, id }: OrderView): string => `${Date.parse(at)}:${id}`, start = before === null ? 0 : orders.findIndex(order => mark(order) === before) + 1
    if (before !== null && !start) throw new DemoRefusal('bad_request', 'before is what the page before said in next.', 400)
    if (!Number.isInteger(size) || size < 1 || size > PAGE) throw new DemoRefusal('bad_request', `size goes from 1 to ${PAGE}.`, 400)
    const page = orders.slice(start, start + size)
    return { orders: page.map(shown), next: page.length === size ? mark(page[size - 1]!) : null }
  },
  /** Whether this computer does what is asked from that one, or from that phone. */
  accept(id: string, on: boolean): void {
    if (on && !ports.computer(id)?.compared) throw new DemoRefusal('not_compared', '')
    if (on) accepted.add(id); else accepted.delete(id)
  },
  /** What a mission that another computer has asks the person, and the last thing that was said in it. */
  asks(id: string): { asks: MissionAsk[]; last: string | null } {
    if (!missionWorld.get(id)?.elsewhere) throw new DemoRefusal('not_found', '', 404)
    return { asks: asksOf(id), last: missionWorld.messages(id).slice(-1)[0]?.id ?? null }
  },
  /** It is not in the account any more: it asks for nothing here, and nobody will say how what it was asked for went. */
  left(id: string): void {
    accepted.delete(id)
    for (const order of orders) if (order.computer.id === id && isOpen(order)) change(order.id, { state: 'unknown' })
  },
}

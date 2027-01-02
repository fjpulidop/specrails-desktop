/**
 * What the person asks between their computers, as the rest of cloud profiles sees it: what goes from here (`order-sender.ts`), what
 * comes and is carried out here (`order-runner.ts`), and when the mailbox of this computer is looked at. An order is about
 * a project that both have open, and each one says what it saw of it from the same documents.
 */
import { gunzipSync } from 'zlib'
import { commandHashes } from '../../accepted-commands/domain/command-hash'
import type { ChainEngine } from '../../specs/domain/spec-chain'
import type { Buildable } from '../../specs/domain/spec-ownership'
import type { SpecAsks } from '../../specs/domain/spec-progress'
import { SYNC_INTERVAL_MS, documentName, type CloudNotice, type ComesWithMission, type ComputerView, type Json, type LocalName, type MissionAsk, type MissionDocument, type OrderRequest, type OrderView, type OrdersView, type SpecDocument } from '../domain/contract'
import { saysOf as sayingOf, seenNow as seenIn, specsIn } from '../domain/asking'
import { isLiveRead } from '../domain/live-link'
import { ORDER_KINDS, ORDER_LIMITS, isLaunch, isQuiet, isToStart, type Order, type OrderCheck, type OrderKind, type OrderOf, type OrderRefusalCode, type OrderReply, type OrderSays } from '../domain/orders'
import { LONGEST_ANSWER, readCallAnswer, renamed, type CallAnswer } from '../domain/phone-calls'
import { SCHEDULE_THERE, kindOf, projectsOf, type ScheduleAsk, type ScheduleSaid } from '../domain/schedule-there'
import { hasNoNetwork, isToWait, type CloudApi, type MissionAway } from '../ports'
import type { ComputerDocuments } from './computer-documents'
import { itemOf, messageOf, titleIn } from './documents'
import { seenOf } from './order-asks'
import { DONE, answerOf, callsOf, deliveredOr, saidNo, stoppedOr, whyNotDelivered } from './order-kinds'
import { createLiveLinks, type AnswerPeer, type LiveLink } from './live-links'
import type { OrderLedger, OrderRow } from './order-ledger'
import { createOrderRunner, refused, type Looked, type OrderLine, type OrderSender } from './order-runner'
import { createOrderSender } from './order-sender'
import { CloudError, MoreComes } from './refusal'
import { carryCall, readLive, type PhoneCallPorts } from './phone-calls'
import { answerThere, askedFor, heardFrom, type AnswerSchedule, type NoAnswer } from './schedule-there'
import type { Rests } from './rests'
import type { CloudSession } from './session'
import type { CloudStore, StoredProject } from './store'

/** What the app does for what is asked of this computer. */
export interface OrderHost extends PhoneCallPorts {
  /** What another computer of the person asks of the schedule of this one. */
  schedule: AnswerSchedule
  /** Of Specrails. */
  version(): string
  /** One of the app's own routes, for that computer or phone of the person, by its id: its name is what the cloud says, and may be none. Throws when nobody answers, which says nothing of what was done. */
  call(from: string, method: 'POST' | 'PATCH', route: string, body: object): Promise<{ status: number; body: unknown }>
  /** How the delivery under way of a Spec ends, or has just ended. */
  deliveryOf(projectId: string, spec: number): Promise<unknown> | undefined
  /** What building it here needs and is not there. Null: it can begin. Nothing of the project changes. */
  preflight(projectId: string, item: Buildable, engine: ChainEngine | undefined): Promise<{ code: string; detail?: string } | null>
  /** What building it here would run and is not accepted on this computer, as the person reads it. */
  toAccept(projectId: string, item: Buildable): Array<{ hash: string; line: string }>
  accept(projectId: string, item: Buildable, hashes: string[]): void
  agents(projectId: string, item: Buildable): Promise<OrderCheck['agents']>
  places(): OrderCheck['places']
  /** That mission builds a Spec alone. */
  isRail(projectId: string, mission: string): boolean
  /** The message that this order brought is in it. */
  hasMessage(mission: string, order: string): boolean
  /** A direct line with a phone (`live-links.ts`). */
  answerPeer: AnswerPeer
  /** What happens in the missions, for whoever has one in front: each thing with the project it is of here. */
  followMissions(followers: (projectId: string) => MissionWatcher[], tell: (watcher: MissionWatcher, frame: Record<string, unknown>) => void): { /** What was gathered goes now: before a read that has it already. */ tellNow(): void; stop(): void }
}
export interface MissionWatcher { watchedMissions: ReadonlySet<string> | null }
export interface OrdersDeps {
  api: Pick<CloudApi, 'sendOrder' | 'orders' | 'takeOrder' | 'answerOrder' | 'cancelOrder'>
  session: CloudSession
  store: CloudStore
  ledger: OrderLedger
  /** How long what fails is left alone; the mailbox by itself. */
  rests: Rests
  computers: ComputerDocuments
  settings: { get(key: string): string | undefined; set(key: string, value: string): void }
  host: OrderHost
  now(): number
  /** This computer, also under the identity it had before signing in again. */
  isOurs(id: string): boolean
  /** The cloud could not be reached the last time. */
  isAway(): boolean
  /** A document of a project of this computer, as its files say it now. */
  read(project: StoredProject & { projectId: string }, local: LocalName): Json | undefined
  /** The same one as the cloud has it. */
  there(project: StoredProject, local: LocalName): Json | undefined
  mission(id: string): MissionAway | null | undefined
  /** Brings and publishes everything of the project. Refuses when it is not in step after it. */
  inStep(profileId: string, cloudProjectId: string): Promise<void>
  /** The last round found news of that profile, and has not brought them yet. */
  isBehind(profileId: string): boolean
  /** Only from that computer. */
  takeOver(projectId: string, item: Buildable, from: string): Promise<void>
  missing(project: StoredProject): Promise<OrderCheck['missing']>
  /** The ones that came with a message, kept as attachments of its mission. */
  takePictures(mission: string, from: OrderSender, pictures: ReadonlyArray<{ id: string; name: string }>): Promise<string[]>
  /** The one that came with a call. */
  takePicture(from: OrderSender, id: string): Promise<Uint8Array>
  note(notice: CloudNotice): void
  changed(): void
  /** The mailbox is to be looked at before what was planned. */
  soon(): void
}

/** What was sent is shown where it was asked for until it ends, and this long after. */
const SHOWN_MS = 10 * 60_000
/** Somebody is in front of the screen, waiting for another computer: closely at first. */
const CLOSELY_MS = 3_000, CLOSELY_FOR_MS = 2 * 60_000, AWAITED_MS = 10_000
/** What was done there comes a moment after its answer, with everything else. */
const ARRIVES_MS = 15_000
/** A phone that had a direct line sleeps in a pocket, and asks for another as soon as it is looked at: it is not made to wait. */
const AFTER_LINE_MS = 10 * 60_000
/** Whoever sends an order here waits this long for it to be seen. */
const ACCEPTING_MS = 15_000
/** What it is called among what is left alone (`rests.ts`). */
const MAILBOX = 'mailbox'
const PAGE = 100
/** A call lives less than this, with the time that its answer takes. */
const CARRIES_MS = ORDER_LIMITS.callLifeMs + 45_000
/** Nothing is lost by no longer waiting for what was only to be read: one that is on sees it well before this, and the person is told sooner that it is not. */
const READS_MS = 40_000
/** Something may still be said of it. After any other state nothing more comes, or nothing that whoever waits for its answer can do anything with. */
const isUnderWay = ({ state }: OrderRow): boolean => state === 'sending' || state === 'waiting' || state === 'running'
const short = (text: string, most = 200): string => text.slice(0, most)

export type Orders = ReturnType<typeof createOrders>
export function createOrders(deps: OrdersDeps) {
  const { api, session, store, ledger, rests, host, now, read } = deps
  type Open = StoredProject & { projectId: string }
  const holderOf = (project: StoredProject, local: LocalName): string | null => { const record = store.recordOf(project.profileId, documentName(project.id, local)); return record ? store.claim(project.profileId, record.recordId)?.deviceId ?? null : null }
  const isHere = (id: string | null): boolean => id !== null && deps.isOurs(id)

  /** What says that the person was looking at what is there now, of what both computers can read by themselves. */
  function seenNow(kind: OrderKind, project: Open, local: LocalName, before = false): string | null {
    const seen = seenIn(kind, local, name => read(project, name as LocalName), before)
    return seen === null ? null : seenOf(seen)
  }

  // ── What comes ───────────────────────────────────────────────────────────────────────────

  const asksOf = (project: Open, local: LocalName): SpecAsks => { const here = session.deviceId(); return (here ? (read(project, local) as unknown as SpecDocument | null | undefined)?.progress?.[here]?.asks : undefined) ?? {} }
  const cardOf = (project: Open, order: OrderOf<'mission.card'>): MissionAsk | undefined => (read(project, order.item as LocalName) as unknown as MissionDocument | null | undefined)?.asks?.find(({ card }) => card === order.card)
  /** What is there now is what whoever sent it had in front. */
  function isAsSeen(order: Order, project: Open): boolean {
    const local = order.item as LocalName
    switch (order.kind) {
      // What a phone saw when it makes a call is in the call, and whoever answers it looks at it.
      case 'check': case 'mission.stop': case 'call': case 'connect': return true
      case 'spec.stop': return asksOf(project, local).build === order.seen
      case 'spec.answer': return asksOf(project, local).changes?.find(({ id }) => id === order.change)?.seen === order.seen
      case 'spec.deliver': return asksOf(project, local).delivery?.seen === order.seen
      case 'mission.send': return !!(read(project, local) as unknown as MissionDocument | null | undefined)?.messages.some(({ id }) => id === order.seen)
      case 'mission.card': return cardOf(project, order)?.seen === order.seen
      default: return seenNow(order.kind, project, local) === order.seen || (isLaunch(order.kind) && seenNow(order.kind, project, local, true) === order.seen)
    }
  }
  const openProject = (order: Pick<Order, 'project' | 'profile'>): Open | null => { const project = store.project(order.project); return project?.projectId && project.profileId === order.profile ? { ...project, projectId: project.projectId } : null }
  function look(order: Order): Looked {
    const project = openProject(order), local = order.item as LocalName
    if (!project) return { why: 'project_closed', again: false }
    if (order.item === 'project') return { projectId: project.projectId, title: '' }
    const content = read(project, local), title = short(titleIn(content) ?? ''), looked = { projectId: project.projectId, title }
    if (order.kind === 'check') return looked
    const no = (why: OrderRefusalCode, again = true): Looked => ({ why, again, title })
    if (!content) return no('not_there')
    const holder = holderOf(project, local), isElsewhere = holder !== null && !isHere(holder)
    if (local.startsWith('mission/')) {
      const mission = deps.mission(local.slice('mission/'.length))
      if (mission === undefined) return no('not_there')
      if (mission) return no('elsewhere')
    } else if (isElsewhere && !('from' in order && order.from === holder)) return no('elsewhere')
    if (!isAsSeen(order, project)) return no('changed')
    if (isLaunch(order.kind) && !isToStart(content, isElsewhere)) return no('not_to_start', false)
    if (order.kind === 'mission.card') {
      const { options, dismiss } = cardOf(project, order)!
      if (order.answer === 'dismiss' ? !dismiss : options[order.answer] === undefined) return no('only_there', false)
    }
    return looked
  }
  /** What the sender saw that would run. A phone is not where a command is written: what it says of them is not taken into account. */
  const acceptedThere = (order: Order, sender: OrderSender): string[] => 'commands' in order && order.commands && sender.kind === 'computer' ? order.commands : []
  async function prepare(order: Order, projectId: string, sender: OrderSender): Promise<OrderReply | null> {
    if (order.kind === 'mission.stop') return host.isRail(projectId, order.item.slice('mission/'.length)) ? refused('built_alone') : null
    if (order.kind !== 'spec.start' && order.kind !== 'chain.launch') return null
    const item = itemOf(order.item as LocalName)!, seen = acceptedThere(order, sender), left = host.toAccept(projectId, item).filter(({ hash }) => !seen.includes(hash))
    if (left.length) return refused('commands', left.map(({ line }) => line).join('\n'))
    const wrong = await host.preflight(projectId, item, order.engine)
    return wrong && refused(wrong.code as OrderRefusalCode, wrong.detail)
  }

  async function check(order: OrderOf<'check'>, project: Open): Promise<OrderReply> {
    const local = order.item as LocalName, item = itemOf(local)!, holder = holderOf(project, local), [missing, agents] = await Promise.all([deps.missing(project), host.agents(project.projectId, item)])
    return { ...DONE, check: {
      app: short(host.version()), item: !read(project, local) ? 'missing' : holder === null ? 'free' : isHere(holder) ? 'here' : 'elsewhere',
      missing: { tools: missing.tools.slice(0, 50).map(({ id, name, why }) => ({ id: short(id), name: short(name), why: short(why) })), variables: missing.variables.slice(0, 500).map(name => short(name)), repositories: missing.repositories.slice(0, 100).map(name => short(name)), ...(missing.unchecked ? { unchecked: true as const } : {}) },
      agents, places: host.places(),
    } }
  }
  /** Whoever asked for one Spec is told each one that would come with it, by its name. */
  const allOf = (project: Open, comes: readonly ComesWithMission[]): NonNullable<OrderReply['comes']> => comes.flatMap(({ spec, title, chain }) => {
    if (!chain) return [{ spec, title: short(title) }]
    const { specs = [spec] } = read(project, `chain/${chain.id}`) as { specs?: number[] } | null ?? {}
    return specs.map(one => ({ spec: one, title: short(titleIn(read(project, `spec/${one}`)) ?? ''), chain: { id: short(chain.id), name: short(chain.name) } }))
  })
  async function run(order: Order, id: string, projectId: string, sender: OrderSender): Promise<OrderReply> {
    const project = openProject(order)!, local = order.item as LocalName
    if (order.kind === 'check') return check(order, project)
    if (order.kind === 'connect') return sender.kind !== 'phone' ? refused('not_accepted') : links.open(sender.id, order.offer, openedAfter => {
      // Where this computer is goes no further than the line. What stays is whether their networks let them through: nothing else says whether a relay is missed.
      const row = ledger.find('in', id)
      if (row) ledger.change('in', id, { reply: { v: 1, state: 'done', ...(openedAfter === null ? { code: 'not_connected' } : { code: 'connected', detail: `${openedAfter} ms` }) } }, row.changedAt)
    })
    if (order.kind === 'call') {
      const inStep = (): Promise<void> => deps.inStep(order.profile, order.project)
      try {
        // Of the window of a computer. A phone has the tools for it, which ask it before anything begins.
        if (order.tool === SCHEDULE_THERE && sender.kind === 'computer') return await answerThere(order, sender.id, host.schedule, shared(), inStep)
        const picture = order.picture ? await deps.takePicture(sender, order.picture) : undefined
        return await carryCall(order, projectId, sender.id, host, { ...(picture ? { picture } : {}), isLive: links.of(sender.id), inStep, shared: shared() })
      } catch (error) { return { v: 1, state: 'unknown', detail: short(messageOf(error), 500) } }
    }
    if (order.kind === 'spec.start' || order.kind === 'chain.launch') {
      const item = itemOf(local)!, seen = acceptedThere(order, sender)
      if (seen.length) host.accept(projectId, item, seen)
      if (order.from && holderOf(project, local) === order.from && !isHere(order.from)) {
        try { await deps.takeOver(projectId, item, order.from) } catch (error) {
          if (error instanceof MoreComes) return { ...refused('more_comes'), comes: allOf(project, error.comes).slice(0, 100) }
          const { code, message } = error as { code?: unknown; message?: string }
          return saidNo(typeof code !== 'string' || code === 'built-elsewhere' ? 'elsewhere' : code, message?.slice(0, 500))
        }
      }
    }
    const card = order.kind === 'mission.card' ? cardOf(project, order) : undefined, isBuilding = (read(project, local) as { record?: { state?: string } } | null | undefined)?.record?.state === 'building'
    let attached: string[] = []
    if (order.kind === 'mission.send' && order.pictures) {
      // Without what it shows, the message would say something else: it is not sent.
      try { attached = await deps.takePictures(local.slice('mission/'.length), sender, order.pictures) } catch (error) { return { v: 1, state: 'failed', code: 'failed', detail: short(messageOf(error), 500) } }
    }
    for (const { method, route, body } of callsOf(order, { id, projectId, isBuilding, ...(card ? { card } : {}), attached })) {
      let answer: { status: number; body: unknown }
      try { answer = await host.call(sender.id, method, route, body) } catch (error) { return { v: 1, state: 'unknown', detail: short(messageOf(error), 500) } }
      const no = answerOf(answer)
      if (no) return no
      if (order.kind === 'mission.stop') return stoppedOr(answer.body)
      if (order.kind !== 'spec.deliver') continue
      const ending = answer.status === 202 ? host.deliveryOf(projectId, Number(local.slice('spec/'.length))) : Promise.resolve(answer.body)
      return ending ? ending.then(deliveredOr, whyNotDelivered) : { v: 1, state: 'unknown' }
    }
    return DONE
  }

  const runner = createOrderRunner({
    api, keys: session, ledger, now, look, prepare, run, changed: deps.changed,
    bring: order => deps.inStep(order.profile, order.project), isBehind: order => deps.isBehind(order.profile),
    recall: ({ kind, item, id }) => (kind === 'mission.send' || kind === 'mission.card') && item && host.hasMessage(item.slice('mission/'.length), id) ? DONE : null,
    begins: (order, projectId, title, sender) => {
      if (!isQuiet(order.kind)) deps.note({ code: 'order', at: new Date(now()).toISOString(), projectId, computer: sender.name, ...(sender.kind === 'phone' ? { phone: true as const } : {}), kind: order.kind, about: order.item, title })
    },
  })

  // ── Over a direct line ───────────────────────────────────────────────────────────────────

  const isLetIn = (device: string): boolean => !!session.self() && session.compared(device)?.kind === 'phone' && ledger.acceptedSince(device) !== null
  /** What each line is for whoever tells what happens in the missions. */
  const watchers = new Map<MissionWatcher, LiveLink>()
  let following: ReturnType<OrderHost['followMissions']> | null = null
  const links = createLiveLinks({
    answer: host.answerPeer, now, isLetIn,
    order(link, { id, body }) {
      const line = lineOf(link)
      void runner.receiveOver(line, { id, from: link.device, body }).then(() => { if (runner.knows(id)) link.say({ t: 'got', id }) }, () => undefined)
    },
    async read(link, { profile, project, slug, tool, args }) {
      const open = openProject({ profile, project })
      if (!open) return { status: 409, json: { error: 'project_closed' } }
      if (!isLiveRead(tool, args)) return { status: 403, json: { error: 'action_not_allowed_for_companion' } }
      following?.tellNow()
      return readLive({ project, slug, tool, args }, open.projectId, link.device, host)
    },
    // The same mission is called the same on all of them, and its project is not.
    changed() {
      watchers.clear()
      for (const link of links.now()) watchers.set({ get watchedMissions() { return link.watched } }, link)
      if (!watchers.size) { following?.stop(); following = null; return }
      following ??= host.followMissions(projectId => store.projectOf(projectId) ? [...watchers.keys()] : [], (watcher, frame) => {
        const project = typeof frame.projectId === 'string' ? store.projectOf(frame.projectId) : undefined
        if (project) watchers.get(watcher)?.say({ t: 'frame', frame: { ...frame, projectId: project.id } })
      })
    },
  })
  ledger.forgetLines()
  const lineOfLinks = new WeakMap<LiveLink, OrderLine>()
  /** The same one each time, so that an order that is sent twice over it is answered once. */
  function lineOf(link: LiveLink): OrderLine {
    const line = lineOfLinks.get(link) ?? { tell: (id: string, body: string, final: boolean) => link.say({ t: 'reply', id, body, final }) }
    lineOfLinks.set(link, line)
    return line
  }
  const sender = createOrderSender({ api, keys: session, ledger, settings: deps.settings, now, changed: deps.changed })

  // ── What goes ────────────────────────────────────────────────────────────────────────────

  function needOrders(): void { if (!session.offers('orders')) throw deps.isAway() ? new CloudError('offline') : new CloudError('not_yet') }
  /** What each kind says, with what this computer finds out by itself. */
  function saysOf(request: OrderRequest, project: Open): OrderSays {
    const { kind, item, to } = request, local = item as LocalName, asked = { ...request, seen: seenNow(kind, project, local) ?? request.seen }, holder = holderOf(project, local)
    if (!isLaunch(kind)) return sayingOf(asked, { to, holder })
    const waiting = new Set(host.toAccept(project.projectId, itemOf(local)!).map(({ hash }) => hash)), specs = specsIn<Json>(local, name => read(project, name as LocalName))
    return sayingOf(asked, { to, holder, commands: commandHashes({ settings: read(project, 'settings'), specs }).filter(hash => !waiting.has(hash)).slice(0, ORDER_LIMITS.commands) })
  }
  async function send(request: OrderRequest): Promise<OrderView> {
    needOrders()
    const { to, kind, item } = request, linked = store.projectOf(request.projectId), local = item as LocalName
    if (!linked?.projectId) throw new CloudError('not_found')
    if (!(ORDER_KINDS as readonly OrderKind[]).includes(kind) || !/^(?:spec|chain|mission)\/[A-Za-z0-9-]+$/.test(item) || (kind !== 'check' && kind.split('.')[0] !== item.split('/')[0])) throw new CloudError('bad_request', 'This cannot be asked of another computer.')
    if (session.compared(to)?.kind !== 'computer') throw new CloudError('not_compared')
    if (!there(to)) throw new CloudError('earlier_version')
    const project: Open = { ...linked, projectId: linked.projectId }
    if (!read(project, local)) throw new CloudError('not_found')
    // What is asked is about what the person has just seen: what they changed here goes first, and nothing that comes meanwhile is asked for in their name.
    const before = seenNow(kind, project, local)
    if (before !== null) {
      await deps.inStep(project.profileId, project.id)
      if (store.projectOf(project.projectId)?.id !== project.id || seenNow(kind, project, local) !== before) throw new CloudError('nothing_asked')
    }
    const row = await sender.send(to, saysOf(request, project), { profile: project.profileId, project: project.id }, short(titleIn(read(project, local)) ?? ''))
    deps.soon()
    return viewOf(row)
  }

  // ── What is shown ────────────────────────────────────────────────────────────────────────

  function viewOf(row: OrderRow): OrderView {
    const { id, direction, kind, item, title, state, reply } = row, project = row.project ? store.project(row.project) : undefined
    return {
      id, direction, computer: { id: row.peer, name: session.computerName(row.peer) || row.name }, kind, projectId: project?.projectId ?? null, item, title, at: new Date(row.at).toISOString(), expiresAt: new Date(row.expiresAt).toISOString(), state,
      ...(reply?.code ? { code: reply.code } : {}), ...(reply?.detail ? { detail: reply.detail } : {}), ...(reply?.comes ? { comes: reply.comes } : {}), ...(reply?.check ? { check: reply.check } : {}),
    }
  }
  const view = (): OrdersView => ({ ready: session.offers('orders'), from: ledger.senders(), sent: ledger.sentSince(now() - SHOWN_MS).map(viewOf) })
  /**
   * A call of the person to another of their computers, as their phone makes it: it goes through the same door there. Whoever makes it waits, and
   * nothing is left for later: what is not taken in a moment runs out. `answer`: what it said, with what this computer calls the project.
   */
  async function carry(to: string, projectId: string, tool: string, args: Record<string, unknown>): Promise<{ order: OrderView; answer?: CallAnswer }> {
    const linked = store.projectOf(projectId), { row, packed, slug } = await carried(to, linked, tool, args), cloudId = linked!.id
    const answer = packed ? readCallAnswer(gunzipSync(Buffer.from(packed, 'base64'), { maxOutputLength: LONGEST_ANSWER }).toString('utf8')) : null
    return { order: viewOf(row), ...(answer ? { answer: renamed(answer, { id: cloudId, slug }, { id: projectId, slug }) } : {}) }
  }
  async function carried(to: string, linked: StoredProject | undefined, tool: string, args: Record<string, unknown>, isRead = false): Promise<{ row: OrderRow; packed?: string; slug: string }> {
    needOrders()
    const said = there(to)
    if (!linked?.projectId) throw new CloudError('not_found')
    if (session.compared(to)?.kind !== 'computer') throw new CloudError('not_compared')
    if (!said?.calls) throw new CloudError('earlier_version')
    const slug = host.slug(linked.projectId), { id } = await sender.send(to, { kind: 'call', item: 'project', tool, slug, args: { ...args, project: linked.id } }, { profile: linked.profileId, project: linked.id }, '')
    const from = Date.now(), until = (state: OrderRow['state']): number => from + (isRead && state !== 'running' ? READS_MS : CARRIES_MS)
    let row = ledger.find('out', id)!
    deps.soon()
    while (isUnderWay(row) && Date.now() < until(row.state)) { await new Promise(resolve => setTimeout(resolve, 200)); row = ledger.find('out', id)! }
    return { row, slug, ...(row.state === 'done' && row.reply?.answer ? { packed: row.reply.answer } : {}) }
  }
  /** The projects of the cloud that are open here, by both of their ids. */
  const shared = (): Array<{ id: string; projectId: string }> => store.projects().flatMap(({ id, projectId }) => projectId ? [{ id, projectId }] : [])
  /**
   * The schedule of another computer, asked as its own window asks it. It is of no project: it goes in the name of the first one that it
   * names, whose changes that computer brings before giving it an hour, or of any that the two have.
   */
  async function schedule(to: string, ask: ScheduleAsk): Promise<ScheduleSaid | { no: NoAnswer; why?: string }> {
    const has = there(to)?.projects ?? [], named = projectsOf(ask), linked = named.length ? store.projectOf(named[0]!) : store.projects().find(({ id, projectId }) => projectId && has.includes(id))
    const { row, packed } = await carried(to, linked, SCHEDULE_THERE, askedFor(ask, shared()), kindOf(ask) === 'read')
    return heardFrom(viewOf(row), packed, shared())
  }
  /** What a computer of the account says of itself. */
  function there(id: string): ComputerView['there'] { const said = deps.computers.of(id), here = session.deviceId(); return said ? { app: said.app, accepts: !!here && said.accepts.includes(here), projects: said.projects, ...(said.calls && { calls: true as const }) } : undefined }

  // ── The mailbox ──────────────────────────────────────────────────────────────────────────

  /** `since`: what it has already been told of its own. `mail`: the mark the mailbox had when it was looked at last. */
  let since = 0, mail: string | null | undefined, isLooked = false
  /** It has been looked at, and it is not known yet whether the server attended to everything. */
  let isTried = false
  /** The mark that there was then. */
  let tried: string | null | undefined
  /** Who is not in the account any more, or has another key, sends nothing here: letting it in again is another decision. And nobody will say how what it was asked for went. */
  function forgetStrangers(): void {
    for (const id of ledger.senders()) if (!session.compared(id)) ledger.stopAccepting(id)
    links.look()
    for (const { id, peer } of ledger.open('out')) if (!session.compared(peer)) { ledger.change('out', id, { state: 'unknown', reply: null, body: null }, now()); deps.changed() }
  }
  /** `heard`: the mark that the mailbox has now; undefined when nobody has said it, and then it is looked at. `isWhole`: it is looked at whatever the mark. `isAwaited`: the person is waiting. */
  async function attend(heard: string | null | undefined, { isWhole = false, isAwaited = false } = {}): Promise<void> {
    if (!session.self()) return
    // Also of a cloud that says that it carries no orders now: by the time it does, that one may be in again.
    forgetStrangers()
    if (!session.offers('orders')) return
    noteHowItWent()
    // Something has come since: it may be somebody who wants a build stopped, and that does not wait for whatever else fails here.
    const isNews = heard !== undefined && heard !== tried
    if (rests.isOn(MAILBOX) && !isAwaited && !isNews) return
    if (heard !== undefined) tried = heard
    try { await exchange(isWhole ? undefined : heard); isTried = true } catch (error) { if (!hasNoNetwork(error) && !isToWait(error)) rests.failed(MAILBOX); throw error }
  }
  /** What is taken and answered goes on after a look has ended, and nobody is told that it failed: at the next one there is something left to ask for again, or not. */
  function noteHowItWent(): void {
    if (!isTried) return
    if (runner.owes() || ledger.open('out').some(({ state, body }) => state === 'sending' && body !== null)) rests.failed(MAILBOX)
    else if (runner.isAsking()) return
    else rests.over(MAILBOX)
    isTried = false
  }
  async function exchange(heard: string | null | undefined): Promise<void> {
    await sender.flush()
    if (!isLooked || heard === undefined || heard !== mail || runner.owes()) {
      let page: Awaited<ReturnType<CloudApi['orders']>>, after: number | undefined
      do {
        page = await api.orders(since, after)
        await runner.receive(page.waiting)
        await sender.hear(page.sent)
        after = page.since
      } while (page.more)
      since = Math.max(since, page.since); isLooked = true
      if (heard !== undefined) mail = heard
    }
    await runner.answerOwed()
    sender.expire()
    ledger.prune(now())
  }
  /** How long until the next look, at most. Null: nobody waits for one. */
  function rhythm(): number | null {
    if (!session.offers('orders')) return null
    if (ledger.sentSince(now() - ARRIVES_MS).some(({ state, kind }) => state === 'done' && kind !== null && !isQuiet(kind))) return CLOSELY_MS
    // Whoever has just written in a mission of this computer is probably still in front of it there.
    if (ledger.cameSince(now() - CLOSELY_FOR_MS) || now() - links.endedAt() < AFTER_LINE_MS) return CLOSELY_MS
    const last = Math.max(0, ...ledger.open('out').map(({ createdAt }) => createdAt))
    return last ? now() - last < CLOSELY_FOR_MS ? CLOSELY_MS : AWAITED_MS : runner.owes() ? SYNC_INTERVAL_MS : ledger.senders().length ? ACCEPTING_MS : null
  }

  return {
    attend, rhythm, view, there, send, carry, schedule,
    async cancel(id: string): Promise<OrderView> { needOrders(); const row = await sender.cancel(id); return viewOf(row) },
    one(id: string): OrderView { const row = ledger.find('out', id) ?? ledger.find('in', id); if (!row) throw new CloudError('not_found'); return viewOf(row) },
    /** `size`: how many of them, up to a whole page. */
    page(before?: string, size = PAGE): { orders: OrderView[]; next: string | null } {
      const [, createdAt, id] = /^(\d{1,16}):([0-9a-f-]{36})$/i.exec(before ?? '') ?? []
      if (before !== undefined && !id) throw new CloudError('bad_request', 'before is what the page before said in next.')
      if (!Number.isInteger(size) || size < 1 || size > PAGE) throw new CloudError('bad_request', `size goes from 1 to ${PAGE}.`)
      const rows = ledger.page(id ? { createdAt: Number(createdAt), id } : undefined, size), last = rows[rows.length - 1]
      return { orders: rows.map(viewOf), next: rows.length === size && last ? `${last.createdAt}:${last.id}` : null }
    },
    /** Whether this computer does what is asked from that one, or from that phone. What was sent before saying yes is not done. */
    accept(id: string, on: boolean): void {
      if (!on) { ledger.stopAccepting(id); links.close(id); return }
      needOrders()
      if (!session.compared(id) || isHere(id)) throw new CloudError('not_compared')
      ledger.accept(id, now())
    },
    /** What a mission that another computer has asks the person, and the last thing that was said in it, as this one knows it. */
    asksOf(id: string): { asks: MissionAsk[]; last: string | null } {
      const mission = deps.mission(id), project = mission?.projectId ? store.projectOf(mission.projectId) : undefined
      if (!mission) throw new CloudError('not_found')
      const said = project && deps.there(project, `mission/${id}`) as unknown as MissionDocument | null | undefined
      return { asks: said?.asks ?? [], last: said?.messages.at(-1)?.id ?? null }
    },
    forgetStrangers,
    recover: runner.recover,
    /** It is another person's account. */
    clear(): void { links.close(); ledger.clear() },
    /** What was done here is in the cloud: who has a direct line looks at its copy now. */
    news: links.news,
    /** A phone is connected to this computer. */
    isLinked: links.isAny,
    /** What that phone said over its line, the last time. */
    heard: links.heard,
    /** Nothing more is taken from any of them. */
    unlink: (): void => links.close(),
    /** This computer is another one for the server, which keeps nothing of what the one before sent or was asked for. */
    signedInAgain(): void { since = 0; mail = tried = undefined; isLooked = false; links.close(); runner.forget(); sender.forget() },
    idle: runner.idle,
    stop(): void { links.stop(); runner.stop() },
  }
}

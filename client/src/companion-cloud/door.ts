/**
 * What Companion's page asks when the projects are read through the cloud, with no computer at hand. The app and this
 * speak as the app and a paired Desktop do: the same frames, and the same answers of the same tools.
 *
 * It keeps the keys and opens the records. The app gets words and answers, and never a key, a token or a sealed record.
 *
 * It changes nothing by itself. What the person does leaves sealed to the one computer that does it (`calls.ts`, `orders.ts`). And the
 * computers may tell this phone something while the page is closed, if the person wants it (`notices.ts`).
 */
import { SUPPORTED_LANGS } from '../../../server/mcp/v2/core/lang'
import { FORMAT, parseDocumentName } from '../../../server/modules/cloud-profiles/domain/contract'
import { ORDER_KINDS } from '../../../server/modules/cloud-profiles/domain/orders'
import { CloudRefusal, CloudUnreachable, isToWait } from '../../../server/modules/cloud-profiles/ports'
import { createAbout } from './about'
import { createAnswers, notAvailable, type Reply } from './answers'
import { createCalls } from './calls'
import { createCloud, type Credentials, type ListedProfile } from './cloud'
import { createCopy, type ProfileCopy, type Reading } from './copy'
import { bindDesk, createDesk } from './desk/desk'
import { framesOf } from './frames'
import { openKeep } from './keep'
import { createLive } from './live'
import { thisOffer, type OfferPeer } from './live-peer'
import { createLiveReads } from './live-reads'
import { createLooks, thisPage, type Around } from './looks'
import { createNews, type News } from './news'
import { createNotices, type NoticesState, type SetNotices, type TestNotices } from './notices'
import { createPictures } from './pictures'
import { createOrders } from './orders'
import { createPush, type Browser } from './push'
import { createSession, type Approver, type KnownComputer, type SignInError } from './session'
import { bytesOf } from './unseal'

export const CONTRACT = 1
/** The format of a profile whose key can change. A higher one is of a newer Specrails. */
const NEWEST_FORMAT = FORMAT + 1
/** A phone that leaves waits this long, at most, for a server that asks to be left alone: whoever left is still to be told if it did not work. */
const LEAVING_MS = 15_000
/** While an agent works in a mission that is on the screen, what it has finished saying is looked for this often. */
const AT_WORK_MS = 4_000
/** A computer that was heard of within this may be there. */
const THERE_MS = 10 * 60_000

export interface Options {
  server: string
  redirectUri: string
  device: { name: string; platform: string }
  language: string
  /** The path of the script that shows the notices, which has to be served next to the page. Without it there are none. */
  worker?: string
  onState(state: string): void
  onFrame(frame: string): void
}
export interface State {
  session: 'out' | 'waiting' | 'in'
  error?: SignInError
  account: { name: string } | null
  approvers: Approver[]
  computers: KnownComputer[]
  reading: 'nothing' | Reading
  /** Each profile that opens, by its name; the ones that wait for a key are only counted, in `reading` and in the answers. */
  profiles: Array<{ id: string; name: string; reading: Reading }>
  syncedAt: string | null
  offline: boolean
  needsUpdate?: true
  /** The computers that this phone has a direct line with, by their ids: what happens in them is seen as it happens. Without it, none. */
  live?: string[]
  /** Only while it is in, once it is known whether the server has them. */
  notices?: NoticesState
  /** What waits for the person, and what happened in the last day, the newest first. Only while it is in, once something has been read. */
  news?: News[]
}
/** One from before this was said answers nothing: for the app, that is `done`. */
export type SignedOut = 'done' | 'not_told'
export interface Door {
  state(): string
  beginSignIn(): Promise<string>
  finishSignIn(answer: string): Promise<'none' | 'done' | 'failed'>
  confirm(computerId: string, letters: string): Promise<'done' | 'letters_differ' | 'not_found'>
  refresh(): Promise<void>
  send(frame: string): void
  /** Out as soon as `onState` says so. It ends later, once the server was told. `not_told`: it could not be, and has this phone in the account. */
  signOut(): Promise<SignedOut>
  /** `change`: `{ on?, names?, computers?: { [id]: boolean } }`. To turn them on it has to be called straight from a tap: the browser asks the person. It never fails. */
  setNotices(change: string): Promise<SetNotices>
  /** That computer sends one within about a minute, if it is on. It never fails. */
  testNotices(computer: string): Promise<TestNotices>
  /** The person has seen these: `keys` is a JSON array with the `key` of each one. It never fails, and `onState` says them as seen. */
  seen(keys: string): Promise<void>
  /** The app is in another language now: what the notices say goes with it. */
  speak(language: string): void
  close(): void
}
/** Of the page it runs in. */
export interface Surroundings { factory?: IDBFactory; fetch?: typeof fetch; around?: Around; browser?: Browser; now?: () => number; /** Null: there are no direct lines. */ offer?: OfferPeer | null }

interface OneProfile { name: string; copy: ProfileCopy; /** What the server gives now opens it. */ opens: boolean; /** It could not be read to the end the last time. */ failed: boolean }

/** The records go sealed, but not the token: only to a server with a certificate, or to this same computer. */
function originOf(address: string): string {
  const { protocol, hostname, origin } = new URL(address)
  if (protocol !== 'https:' && !(protocol === 'http:' && ['127.0.0.1', 'localhost', '[::1]'].includes(hostname))) throw new Error('The cloud has to be asked through https')
  return origin
}
const languageOf = (asked: string): string => (SUPPORTED_LANGS as readonly string[]).includes(asked) ? asked : 'en'
const refusalOf = (error: unknown): string | null => error instanceof CloudRefusal ? error.code : null
const isObject = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const count = (many: number, one: string, more: string): string => `${many} ${many === 1 ? one : more}`

export async function openDoor(options: Options, { factory, fetch, around = thisPage, browser = globalThis as Browser, now = Date.now, offer = thisOffer ?? null }: Surroundings = {}): Promise<Door> {
  const server = originOf(options.server)
  let isReplaced = false, language = languageOf(options.language)
  const keep = await openKeep(factory, () => { isReplaced = true; void publish() })
  const cloud = createCloud({ server, now, ...(fetch ? { fetch } : {}) }), session = createSession({ keep, cloud, redirectUri: options.redirectUri, device: options.device, entering: async () => notices?.undo(), now })
  const desk = createDesk({ now }), profiles = new Map<string, OneProfile>()
  const liveReads = createLiveReads({ desk, live: () => live })
  const answers = createAnswers({ live: liveReads.read, desk, language: () => language, missing, orders: () => session.carries() === 'never' ? [] : ORDER_KINDS, calls: { works: () => calls.works(), acts: (project, item) => calls.acts(project, item), make: (tool, args) => calls.make(tool, args), standing: (project, id, copied) => calls.standing(project, id, copied) } })
  /** The server has said which profiles there are. Until then none is known, which is not the same as none. */
  let listed = false, syncedAt: string | null = null, offline = false, isNewer = false, closed = false
  /** What the app knows of the projects and the computers, to tell it when it is something else. */
  let told = { ids: new Set<string>(), projects: '[]', computers: '[]', hands: false }
  /** Who this phone was when all of this was read. In another tab it may have left, and entered as somebody else. */
  let owner: string | undefined
  const isOwner = (): boolean => session.identity()?.device === owner

  const pictures = createPictures({ keep, cloud, session, desk, now })
  const orders = createOrders({
    sendPictures: pictures.send,
    keep, cloud, session, about: createAbout({ desk, session }), now, isReady: () => reading() === 'ready', isOffline: () => offline, live: () => live,
    tell: order => tell('onFrame', JSON.stringify({ type: 'cloud.order', order })), look: () => void looks.look(), soon: () => looks.plan(),
  })

  /** Whoever waits for what there is now to have been read. */
  let readers: Array<() => void> = []
  const calls = createCalls({
    desk, session, orders, now, fresh: isDirect => isDirect ? looks.look() : new Promise(resolve => { readers.push(resolve) }), isLinked: to => !!live?.isOpen(to),
    changed: project => tell('onFrame', JSON.stringify({ type: 'spec_record_updated', projectId: project.row.id })),
    sendFile: async (to, file) => (await pictures.send(to, [file]))[0]!.id,
  })

  /** With whom a direct line can be had now, and in the name of which project: one that both have. */
  const places = () => {
    const me = session.identity()?.device, all = desk.projects.all()
    if (!me || !session.isIn() || reading() !== 'ready' || offline || session.carries() !== 'now' || cloud.isLeft()) return []
    return session.known().filter(({ compared, lastSeenAt }) => compared && now() - Date.parse(lastSeenAt) < THERE_MS).sort((a, b) => Date.parse(b.lastSeenAt) - Date.parse(a.lastSeenAt)).flatMap(({ id }) => {
      const said = desk.computers.saysOf(id), project = said?.live && said.accepts.includes(me) ? all.find(({ row }) => said.projects.includes(row.id)) : undefined
      return project ? [{ id, project }] : []
    })
  }
  const live = offer && createLive({
    offer, now, isHidden: around.isHidden, there: () => places().map(({ id }) => id),
    ask: async (to, where) => { const place = places().find(({ id }) => id === to); return place ? orders.connect(to, place.project, where).catch(error => { if (error instanceof Error && !(error instanceof CloudRefusal)) console.warn('[cloud] no direct line:', error.message); return null }) : null },
    reply: (from, { id, body }) => void orders.said(from, id, body).catch(error => console.error('[cloud] what was said of an order could not be written down:', error)),
    // It says only what happens in the missions of that computer.
    frame: (_from, frame) => { if (isObject(frame) && frame.type === 'mission.updated' && typeof frame.projectId === 'string' && told.ids.has(frame.projectId)) tell('onFrame', JSON.stringify(frame)) },
    news: () => void looks.look(), changed: () => { looks.plan(); void publish().catch(error => console.error('[cloud]', error)) },
    cut: from => void orders.cut(from).catch(error => console.warn('[cloud] what went over a line is looked for later:', (error as Error).message)),
  })

  const notices = options.worker ? createNotices({
    keep, cloud, session, push: createPush(options.worker, browser), saysOf: desk.computers.saysOf, isRead: () => reading() === 'ready', page: options.redirectUri, language: () => language, now,
    changed: () => publish().catch(error => console.error('[cloud]', error)),
  }) : null
  const news = createNews({ desk, keep, me: () => session.identity()?.device, now, changed: () => publish().catch(error => console.error('[cloud]', error)) })
  /** The last list of devices that the notices were brought in step with. */
  let looked: ReturnType<typeof session.row> = null

  const isReady = ({ opens, copy }: OneProfile): boolean => opens && copy.reading() === 'ready'
  const readingOf = ({ opens, copy }: OneProfile): Reading => opens ? copy.reading() : 'preparing'
  function reading(): State['reading'] {
    if (!session.isIn() || !listed) return 'nothing'
    const each = [...profiles.values()].map(readingOf)
    return !each.length || each.includes('ready') ? 'ready' : each.includes('first') ? 'first' : 'preparing'
  }
  /** The person still has something to say, here or on a computer. Also when the letters were compared here again and not yet there: nothing is being prepared. */
  const isToBeLetIn = (): boolean => !!session.identity() && (!session.isIn() || (session.isAwaited() && ['nothing', 'preparing'].includes(reading())))
  /** The app recognises them by their words, when there is something that the person can do: `still being prepared`, `brought up to date`, `cannot be read`. */
  function missing(): string[] {
    const all = [...profiles.values()], each = all.map(readingOf), waits = each.filter(one => one === 'preparing').length, first = each.filter(one => one === 'first').length, broken = all.filter(({ failed }) => failed).length, unreadable = all.reduce((sum, { copy }) => sum + copy.unreadable(), 0)
    return [
      ...(waits ? [`${count(waits, 'profile is', 'profiles are')} still being prepared`] : []), ...(first ? [`${count(first, 'profile is', 'profiles are')} being read for the first time`] : []),
      ...(broken ? [`${count(broken, 'profile', 'profiles')} could not be brought up to date`] : []),
      ...(unreadable ? [`${count(unreadable, 'thing', 'things')} of the profiles cannot be read`] : []),
    ]
  }

  // ── What the app is told ─────────────────────────────────────────────────────────────────

  function tell(how: 'onState' | 'onFrame', text: string): void {
    if (closed) return
    try { options[how](text) } catch (error) { console.error('[cloud] the app failed:', error) }
  }
  async function stateNow(): Promise<State> {
    const own = session.identity(), error = session.error(), [approvers, computers] = await Promise.all([session.approvers(), session.computers()]), told = notices?.state(), fresh = reading() === 'ready' ? news.all() : undefined
    const isWaiting = isToBeLetIn()
    return {
      session: !own ? 'out' : isWaiting ? 'waiting' : 'in', ...(error && !own ? { error } : {}), account: own ? { name: own.account.name } : null, approvers: isWaiting ? approvers : [], computers,
      reading: isWaiting ? 'nothing' : reading(), profiles: (session.isIn() ? [...profiles] : []).flatMap(([id, profile]) => profile.opens ? [{ id, name: profile.name, reading: readingOf(profile) }] : []),
      syncedAt, offline, ...(live?.all().length ? { live: live.all() } : {}), ...(isNewer || isReplaced ? { needsUpdate: true as const } : {}), ...(told ? { notices: told } : {}), ...(fresh ? { news: fresh } : {}),
    }
  }
  let shown = '', last = 0
  /** The letters take a while: whoever finishes late does not write over what came after. */
  async function publish(): Promise<void> {
    const own = ++last, state = JSON.stringify(await stateNow())
    if (own !== last || state === shown) return
    shown = state
    tell('onState', state)
  }
  /** What has been read goes to the desk, and what is not as it was is said. */
  function show(changed: Set<string>): void {
    const computers = session.known(), projectsOf = new Set([...changed].flatMap(name => parseDocumentName(name)?.cloudProjectId ?? []))
    desk.put([...profiles].filter(([, profile]) => isReady(profile)).map(([id, { name, copy }]) => ({ profile: { id, name }, copy })), projectsOf, session.identity()?.account.name ?? '', computers)
    const projects = desk.projects.all(), next = { ids: new Set(projects.map(({ row }) => row.id)), projects: JSON.stringify(projects.map(({ row, profile }) => [row.id, row.name, profile])), computers: JSON.stringify(computers.map(({ id, name, compared }) => [id, name, compared, desk.computers.isGone(id), desk.computers.saysOf(id)])), hands: calls.works() }
    // Of one that was not there nothing is open: that there is one more says it all.
    const frames = framesOf(changed, next.computers === told.computers ? [] : next.ids).filter(({ projectId }) => projectId === undefined || told.ids.has(projectId as string))
    if (next.projects !== told.projects && !frames.some(({ type }) => type === 'hub.projects')) frames.unshift({ type: 'hub.projects' })
    // What can be done from here may be more now, or less.
    if (next.hands !== told.hands) frames.push({ type: 'cloud.capabilities' })
    told = next
    if (reading() === 'ready') for (const frame of frames) tell('onFrame', JSON.stringify(frame))
  }
  function forgetAll(): void {
    profiles.clear(); listed = false; isNewer = false; offline = false; syncedAt = null
    live?.forget(); liveReads.forget(); orders.forget(); calls.forget(); pictures.forget(); news.forget()
    desk.put([], new Set(), '', [])
    told = { ids: new Set(), projects: '[]', computers: '[]', hands: false }
  }
  /** Nothing of this account stays in the browser. It is said once it is so. What it answers ends once no computer can tell this phone anything: nobody has to wait for that. */
  async function leave(why?: SignInError): Promise<{ undone: Promise<unknown> }> {
    forgetAll()
    const undoing = notices?.undo()
    try { await session.signedOut(why) } finally { await publish() }
    // Once more now that nobody is in: another tab may have made a subscription meanwhile.
    return { undone: Promise.all([undoing, notices?.undo()]) }
  }

  /** Who it was is only in memory by now: if the page goes away before this ends, the server is not told. */
  async function sayGoodbye(who: Credentials): Promise<SignedOut> {
    for (let left = LEAVING_MS; ;) {
      const rest = cloud.rest()
      if (rest > left) { console.warn('[cloud] the server could not be told: it asks to be left alone'); return 'not_told' }
      left -= rest
      if (rest) await new Promise(resolve => setTimeout(resolve, rest))
      try { await cloud.leave(who); return 'done' } catch (error) {
        if (isToWait(error)) continue
        // Somebody had already removed it.
        if (refusalOf(error) === 'signed_out') return 'done'
        console.warn('[cloud] the server could not be told:', (error as Error).message)
        return 'not_told'
      }
    }
  }

  // ── What the server says ─────────────────────────────────────────────────────────────────

  /**
   * What the browser already had of the profiles that are not here yet, all together and before anything of them is asked: nobody who was in reads
   * that it is the first time, nor that something is missing, while it is only being opened.
   */
  async function recall(there: readonly ListedProfile[]): Promise<void> {
    const found = new Map<string, OneProfile>(), names = new Set<string>()
    for (const profile of there) {
      const { id, sealedName } = profile
      if (profiles.has(id)) continue
      const one: OneProfile = { name: '', copy: createCopy({ profile: id, keep, cloud, credentials: session.credentials, now }), opens: false, failed: false }
      found.set(id, one)
      try {
        const by = await session.opens(profile)
        if (!by) continue
        one.name = await by.cipher.openName(bytesOf(sealedName))
        await one.copy.recall(by)
        one.opens = !await session.removed(one.copy.removed()) || !!await session.opens(profile)
        for (const name of one.copy.changed()) names.add(name)
      } catch { /* The look that comes now says what is wrong with it. */ }
    }
    if (!found.size || !session.isIn() || !isOwner()) return
    for (const [id, one] of found) profiles.set(id, one)
    listed = true
    show(names)
    await publish()
  }
  async function read(hurry: boolean): Promise<void> {
    const there = await cloud.profiles(session.credentials()), ids = new Set(there.map(({ id }) => id)), kept = await keep.copies().catch(() => [])
    if (!session.isIn() || !isOwner()) return
    isNewer = there.some(({ format }) => format > NEWEST_FORMAT)
    await session.letInTo(there)
    if (!session.isIn() || !isOwner()) return
    await recall(there)
    if (!session.isIn() || !isOwner()) return
    listed = true
    for (const id of new Set([...profiles.keys(), ...kept])) if (!ids.has(id)) { profiles.delete(id); await keep.drop(id).catch(() => undefined) }
    for (const profile of there) {
      const { id, sealedName } = profile, one = profiles.get(id)!
      try {
        const by = await session.opens(profile)
        one.opens = !!by
        if (by) {
          one.name = await by.cipher.openName(bytesOf(sealedName))
          if (one.copy.reading() !== 'ready') await publish()
          await one.copy.look(profile, by, { hurry, seenAt: Math.max(0, ...session.known().map(({ lastSeenAt }) => Date.parse(lastSeenAt))) })
          // It may be the one that gave this very key.
          if (await session.removed(one.copy.removed())) one.opens = !!await session.opens(profile)
        }
        one.failed = false
      } catch (error) {
        if (!isToWait(error) && !cloud.isLeft()) one.failed = true
        // What is wrong with one profile does not take the others away. That nobody answers, or that it is out, is of all.
        if (refusalOf(error) !== 'not_found' && (error instanceof CloudRefusal || error instanceof CloudUnreachable)) throw error
        console.warn('[cloud] a profile could not be read:', (error as Error).message)
      } finally {
        // Signed out meanwhile: what was being read is of nobody here.
        const changed = one.copy.changed()
        if (changed.size && profiles.get(id) === one) show(changed)
      }
      if (!session.isIn() || !isOwner()) return
      await publish()
    }
    show(new Set())
  }
  /** What is new by now, also when the look could not read everything. False: the app cannot say it. */
  async function renew(): Promise<boolean> {
    if (closed || cloud.isLeft() || !isOwner() || reading() !== 'ready') return false
    try { await news.look([...profiles].filter(([, profile]) => isReady(profile)).map(([id]) => id)); return true } catch (error) { console.error('[cloud] what is new could not be told:', error); return false }
  }
  /** One that is left halfway says nothing of itself, neither that something is wrong: another one begins at once. */
  async function look(hurry: boolean): Promise<void> {
    cloud.goOn()
    const onScreen = notices?.onScreen()
    let isUpToDate = false
    try {
      await session.load()
      const isOther = !isOwner()
      if (isOther) { forgetAll(); owner = session.identity()?.device; await notices?.load() }
      // Also when nobody is in: what was left of whoever was has to go. Nothing here waits for it.
      if (isOther || !owner) void notices?.bring()
      if (!owner) return
      if (await session.meetServer()) {
        // What is under way does not wait for the rest to be read, and that it fails does not leave the person without the rest.
        const failure = await orders.attend().then(() => null, (error: unknown) => error)
        await read(hurry)
        if (failure instanceof CloudRefusal || failure instanceof CloudUnreachable) throw failure
        await (failure ? Promise.reject(failure) : orders.news()).catch(reason => console.error('[cloud] the orders could not be looked at:', reason))
      }
      isUpToDate = true
    } catch (error) {
      const code = refusalOf(error)
      if (closed || !isOwner() || cloud.isLeft()) return
      if (code === 'signed_out' || code === 'not_invited' || code === 'blocked') await leave(code).catch(reason => console.error('[cloud] this browser does not let go of what it had:', reason))
      else if (code === 'device_pending') session.isOut()
      else {
        // One that asks to be left alone is there, and this goes on by itself when it can: there is nothing to tell.
        offline = !isToWait(error)
        if (offline) console.warn('[cloud] not up to date:', (error as Error).message)
        await orders.lapse().catch(reason => console.warn('[cloud] the orders could not be looked at:', reason))
      }
    } finally {
      if (session.row() !== looked) { looked = session.row(); if (looked) void notices?.bring() }
      const isRenewed = await renew()
      // Together with what is new: once it has looked, the app takes what there is for all that came while nobody saw the page.
      if (isUpToDate && isOwner() && !cloud.isLeft()) { syncedAt = new Date(now()).toISOString(); offline = false }
      for (const done of readers.splice(0)) done()
      if (!closed) { live?.bring(); await publish().catch(error => console.error('[cloud]', error)) }
      const there = isUpToDate && isRenewed ? await onScreen : undefined
      // From here on the app says all that was on the screen of the phone when it began. What came while the page was hidden is for the look that begins now.
      if (there && !cloud.isLeft() && !around.isHidden()) void notices?.looked(there, news.ended())
    }
  }
  /** The missions that are on the screen. */
  let watched: unknown[] = []
  /** Over a line it is told as it happens: it is not looked for. */
  function isOneAtWork(): boolean { return !offline && watched.some(id => { const there = desk.missions.get(String(id))?.elsewhere; return there?.workingSince && !there.gone && !live?.isOpen(there.computerId) }) }
  const looks = createLooks({
    look, leaveOff: cloud.leaveOff, isWaiting: isToBeLetIn, awaited: () => Math.min(orders.pace() ?? Infinity, isOneAtWork() ? AT_WORK_MS : Infinity),
    shown: () => { void notices?.shown(); void notices?.bring(); live?.awake() }, hidden: () => { void notices?.hidden(news.isUnseen); live?.asleep() }, online: () => live?.awake(), now, around,
  })

  // ── What the app asks ────────────────────────────────────────────────────────────────────

  async function answer(method: unknown, path: unknown, body: unknown): Promise<Reply> {
    const [at = '', search] = String(path).split('?'), asked = `${String(method).slice(0, 10)} ${at.slice(0, 400)}`, who = session.identity()?.device
    // Whoever asks for one of these is told with a word.
    const isOrder = /^\w+ \/v1\/orders(?:\/|$)/.test(asked), notNow = (): Reply => isOrder ? { status: 409, json: { error: 'not_available' } } : notAvailable(asked)
    // Until everything there is has been read once, what is not there yet would pass for something that is not.
    if (reading() !== 'ready') return notNow()
    if (asked === 'GET /v1/capabilities') return { status: 200, json: answers.capabilities() }
    if (asked === 'POST /v1/orders/wake') { const { project, to } = isObject(body) ? body : {} as Record<string, unknown>; calls.wake(project, to); return { status: 200, json: {} } }
    const tool = /^POST \/v1\/mcp\/(specrails_[a-z_]{1,40})$/.exec(asked)?.[1]
    const reply = isOrder ? await orders.answer(asked, new URLSearchParams(search), body) : pictures.asks(asked) ? await pictures.answer(asked, new URLSearchParams(search)) : tool ? await answers.call(tool, isObject(body) ? body : {}) : notAvailable(asked)
    // It left meanwhile: nothing more is said of what was here.
    return session.identity()?.device === who ? reply : notNow()
  }
  async function receive({ type, id, method, path, body, t, conversationIds }: Record<string, unknown>): Promise<void> {
    if (type === 'ping') return tell('onFrame', JSON.stringify({ type: 'pong', ...(typeof t === 'number' ? { t } : {}) }))
    // Everything that changes is told: which projects it looks at makes no difference, and which missions, only to how soon.
    if (type === 'watch_missions') { watched = Array.isArray(conversationIds) ? conversationIds : []; live?.watch(watched.map(String)); return looks.plan() }
    if (type !== 'rpc') return
    let reply: Reply
    try { reply = await answer(method, path, body) } catch (error) {
      console.error('[cloud] what the app asked for failed:', error)
      reply = { status: 500, json: { v: 2, ok: false, summary: 'The call failed.', error: { code: 'internal', message: 'The call failed.', retryable: true } } }
    }
    tell('onFrame', JSON.stringify({ type: 'rpc_result', id, ...reply }))
  }

  try { await session.load(); await notices?.load(); shown = JSON.stringify(await stateNow()) } catch (error) { looks.stop(); keep.close(); throw error }
  bindDesk(desk)
  looks.used()
  if (!around.isHidden()) void notices?.shown()

  return {
    state: () => shown,
    beginSignIn: () => session.beginSignIn(),
    async finishSignIn(brought) {
      const how = await session.finishSignIn(brought)
      if (how === 'none') return how
      // The browser may throw away what it keeps when it needs room, and with it who this phone is.
      if (how === 'done') { void globalThis.navigator?.storage?.persist?.().catch(() => false); void looks.look() }
      await publish()
      return how
    },
    async confirm(computer, letters) {
      const how = await session.confirm(computer, letters)
      if (how !== 'done') return how
      // With the next look it would wait for the next list of computers, and the page may be closed by then.
      if (session.isIn()) void notices?.bring({ hand: true })
      await publish(); void looks.look()
      return how
    },
    refresh: () => looks.look(),
    send(text) {
      if (closed) return
      looks.used()
      let frame: unknown = null
      try { frame = JSON.parse(text) } catch { /* it is not one */ }
      if (isObject(frame)) void receive(frame)
    },
    async signOut() {
      const who = session.identity() && session.credentials()
      // First what is here: the server may not answer. If this browser does not let go, it is told all the same, and the person does not wait for that to know.
      const { undone } = await leave().catch((error: unknown) => { if (who) void sayGoodbye(who); throw error })
      const [how] = await Promise.all([who ? sayGoodbye(who) : 'done' as const, undone])
      return how
    },
    setNotices: async change => notices ? notices.set(change) : 'unsupported',
    testNotices: async computer => notices ? notices.test(computer) : 'failed',
    seen: keys => news.seen(keys),
    speak(next) { language = languageOf(next); void notices?.speak() },
    close() { if (closed) return; closed = true; live?.stop(); notices?.stop(); looks.stop(); keep.close(); bindDesk(null) },
  }
}

let current: Door | null = null, turn: Promise<unknown> = Promise.resolve()
/** One at a time in a page: another one closes the one before. */
export function open(options: Options, surroundings?: Surroundings): Promise<Door> {
  const opening = turn.then(async () => { current?.close(); current = null; return current = await openDoor(options, surroundings) })
  turn = opening.catch(() => undefined)
  return opening
}

/**
 * What is going on now in each mission: the turn that runs and the piece of it that is open (what the agent is saying,
 * or the calls it is making), what the status line says, and the messages that wait.
 *
 * It lives outside React so that a word that arrives draws again only the message it is of, and not every consumer of
 * the chat context (app shell, sidebar, the open conversation with all of its markdown). Components subscribe to
 * exactly what they render (see hooks/useAgentLive.ts):
 * - `subscribe`: some mission's slice changed (who works, what waits). Never for text alone.
 * - `subscribeId`: this mission's slice changed.
 * - `subscribePiece`: more of this text is seen, or this group of calls changed.
 *
 * A piece is told by its id, which is that of the row it becomes, and its text by offsets: what is held already is
 * ignored, and what is missing is waited for. A piece that has its row is closed and a turn that ended is over: what
 * comes late about them changes nothing. What was already there when a mission is opened is seen whole; what comes
 * while it is on the screen comes out at its rhythm (`text-flow.ts`).
 */
import { parseTimestampMs } from '../../../lib/relative-time'
import type { AgentAttachment, AgentLive, AgentLiveTurn, AgentMessage, AgentPendingMessage } from './agent-api'
import { cameWhole } from './followed'
import { saysAt, statusAt, type MissionStatus, type StatusSaid, type TurnNews } from './mission-status'
import { createTextFlow, type TextFlow } from './text-flow'
import type { ToolCallView } from './tool-activity'
import type { TurnWork } from './turn-work'

/** Input awaiting native delivery, a safe tool checkpoint or a resumed turn. */
export interface AgentQueuedItem extends AgentPendingMessage {}

type TurnOrigin = 'user' | 'subagent' | 'system'

/** What is open of a turn. The text of what it says and the calls it makes are read by its id. */
export type LivePiece =
  | { kind: 'said'; id: string; startedAt: string }
  | { kind: 'work'; id: string; startedAt: string; work: TurnWork }

export interface LiveTurn {
  id: string
  origin: TurnOrigin
  startedAt: string
  piece: LivePiece | null
}

/** Live state of ONE mission: the others go on working while the person reads this one. */
export interface AgentConvLive {
  /** A turn of the person's runs: from the moment the message goes until it ends. */
  isStreaming: boolean
  startedAt: string | null
  /** That turn, from its first news. */
  turn: LiveTurn | null
  /** A turn that the agent runs on its own, beside it. */
  background: LiveTurn | null
  /** What the status line says while something runs or comes out, and since when; only for a mission on the screen. */
  status: MissionStatus | null
  since: string | null
  /** Pieces and rows that have come and are not drawn yet: the text before them is still coming out. */
  waiting: ReadonlySet<string>
  queued: AgentQueuedItem[]
}

const NONE: ReadonlySet<string> = new Set()
export const EMPTY_LIVE: AgentConvLive = { isStreaming: false, startedAt: null, turn: null, background: null, status: null, since: null, waiting: NONE, queued: [] }

export type LiveMap = ReadonlyMap<string, AgentConvLive>

interface PieceOf { turnId: string; origin: TurnOrigin; id: string; startedAt: string }
/** Text that grows, from `offset` on. `attachments`: the pictures that it shows by then, when it shows one more. */
export interface TextNews extends PieceOf { offset: number; delta: string; attachments?: readonly AgentAttachment[] }
/** A call that began, or that ended (then without its name and input). Null: it only moves the plan, which has its own place. */
export interface CallNews extends PieceOf { work: TurnWork; call: (Partial<ToolCallView> & { id: string }) | null }

type Lane = 'turn' | 'background'
const LANES: readonly Lane[] = ['turn', 'background']

/**
 * Something of a mission was missed: it has to be read again. `left`: a piece that was open and whose row did not come,
 * as the row that it would have, so that it does not leave the screen in the meantime.
 */
export type OnMissed = (id: string, left: AgentMessage | null) => void

export interface LiveStore {
  /** Listens to the window until the function that it returns is called. It can be started again. */
  start(onMissed?: OnMissed): () => void
  get(id: string): AgentConvLive | undefined
  /** Immutable map; its identity changes whenever any slice changes. */
  snapshot(): LiveMap
  subscribe(listener: () => void): () => void
  subscribeId(id: string, listener: () => void): () => void
  subscribePiece(pieceId: string, listener: () => void): () => void
  /** Changes the queue of a mission, or forgets the mission (`null`). */
  patch(id: string, fn: (previous: AgentConvLive) => AgentConvLive | null): void

  /** What is heard has an order: what an answer brings is older than what was heard after asking for it. */
  mark(): number
  /** Something was heard of a mission. */
  heard(id: string): void
  heardSince(id: string, mark: number): boolean

  /** A message goes, from this window or another one: a turn of the person's runs. */
  begin(id: string, startedAt: string): void
  /**
   * This window is sending one. Until the function that it returns is called, because it got there or could not, no read
   * knows more of the turn or of what waits, and the turn that begins with it has not got there.
   */
  sending(id: string): () => void
  /** The agent begins a turn of its own. */
  beginBackground(id: string, turn: Omit<LiveTurn, 'piece'>): void
  hearText(id: string, news: TextNews): void
  hearCall(id: string, news: CallNews): void
  /** A call is being written: nothing else is known of it. */
  hearCallComing(id: string): void
  /** The row of a piece, which is closed with it, or another row that comes in the middle of a turn. */
  hearRow(id: string, row: AgentMessage): void
  /** What was growing was not of the agent: it leaves the screen, and will have no row. */
  withdraw(id: string, pieceId: string): void
  hearRetrying(id: string): void
  /** This window lost its connection, or has it again. */
  setCut(isCut: boolean): void
  /** Between Stop and the end of the turn. */
  stop(id: string, isStopping: boolean): void
  /** The person's turn is over. What is known of it (`turnId`, `at`) tells whether it is the one that runs: a read can be ahead of the news. */
  end(id: string, which?: { turnId?: string; at?: string }): void
  /** A turn that the agent ran on its own is over. */
  endBackground(id: string, turnId: string): void
  /** What a read says (`asked`: the mark when it was asked for). Nothing heard since is lost, and no text gets shorter. */
  adopt(id: string, answer: { live?: AgentLive; rows?: readonly AgentMessage[]; queued?: AgentQueuedItem[] }, asked: number): void
  /** After a cut: the turns of the person that run now, in all missions. Returns the ones that were not known to be over. */
  reconcile(turns: ReadonlyArray<{ id: string; live: AgentLive; queued?: AgentQueuedItem[] }>, asked: number): string[]

  /** The mission is on the screen until the function that it returns is called. */
  watch(id: string): () => void
  /** All that is coming out is seen, now. */
  showAll(id: string): void
  /** What is seen of a text that is open or coming out; undefined when it is out: its row has it. */
  textOf(pieceId: string): string | undefined
  /** The pictures that a text shows, as it was heard, also after it has its row; undefined when nothing was said of them. */
  picturesOf(pieceId: string): readonly AgentAttachment[] | undefined
  /** It came faster than it is written out, or all at once. */
  cameWhole(pieceId: string): boolean
  /** The calls of a group that this window has seen; not all of them when it was opened in the middle. */
  callsOf(pieceId: string): readonly ToolCallView[]
}

/** Groups that keep their calls in memory (oldest dropped first), and calls that each one keeps. */
const MAX_GROUPS = 300
const MAX_CALLS = 400
/** Ids of pieces and turns that are over: enough for what may come late. */
const MAX_OVER = 2_000
const RECENT_ROWS = 400
/** A hidden or covered window gets no animation frames: a timer goes on for them. */
const FRAME_FALLBACK_MS = 250
/** With no more text for this long, a word that waits for its end is seen as it is. */
const PAUSE_MS = 500
export const NO_CALLS: readonly ToolCallView[] = []

interface GrowingText {
  text: string
  ahead: Array<{ offset: number; text: string }>
  /** When its first words came, and its last ones. Of one that is known from its middle on, the first ones came long ago. */
  since: number
  last: number
}

/** Adds what is missing. What comes beyond a hole waits for what goes before it. */
function add(growing: GrowingText, offset: number, delta: string): void {
  const { ahead } = growing
  if (offset <= growing.text.length) growing.text += delta.slice(growing.text.length - offset)
  else {
    const last = ahead[ahead.length - 1]
    if (last && last.offset + last.text.length === offset) last.text += delta
    else {
      ahead.push({ offset, text: delta })
      ahead.sort((a, b) => a.offset - b.offset)
    }
  }
  while (ahead[0] && ahead[0].offset <= growing.text.length) {
    const next = ahead.shift()!
    growing.text += next.text.slice(growing.text.length - next.offset)
  }
}

function remember(ids: Set<string>, id: string): void {
  ids.delete(id)
  ids.add(id)
  if (ids.size > MAX_OVER) ids.delete(ids.values().next().value!)
}

const quiet = (now: number): TurnNews => ({ isStopping: false, isRetrying: false, isCalling: false, isComingOut: false, sentAt: null, calledAt: null, saidAt: null, heardAt: now })

const isIdle = (live: AgentConvLive): boolean => !live.isStreaming && !live.background && !live.status && !live.queued.length && !live.waiting.size

/** The row that a piece would have. */
export function rowOfPiece(conversationId: string, turn: LiveTurn, piece: LivePiece, text = ''): AgentMessage {
  return {
    id: piece.id, conversation_id: conversationId, created_at: piece.startedAt, core_turn_id: turn.id, turn_origin: turn.origin,
    ...(piece.kind === 'said' ? { role: 'assistant' as const, content: text } : { role: 'system' as const, content: JSON.stringify(piece.work) }),
  }
}

/** `isMotionReduced`: the person asks for less motion, and text is seen as it comes. */
export function createLiveStore({ isMotionReduced = () => false }: { isMotionReduced?: () => boolean } = {}): LiveStore {
  let map: LiveMap = new Map()
  let clock = 0
  let onMissed: OnMissed = () => {}
  const heardAt = new Map<string, number>()
  /** When each lane and the queue of a mission last changed by something heard. */
  const touched = new Map<string, number>()
  /** Messages of this window that are on their way, by mission. */
  const going = new Map<string, number>()
  const news = new Map<string, TurnNews>()
  const says = new Map<string, StatusSaid>()
  const texts = new Map<string, GrowingText>()
  const calls = new Map<string, readonly ToolCallView[]>()
  const pictures = new Map<string, readonly AgentAttachment[]>()
  const closed = new Set<string>()
  /** Texts that came bit by bit and are closed. */
  const flowed = new Set<string>()
  const over = new Set<string>()
  const watched = new Map<string, number>()
  const flows = new Map<string, TextFlow>()
  const timers = new Map<string, ReturnType<typeof setTimeout>>()
  const listeners = new Set<() => void>()
  const idListeners = new Map<string, Set<() => void>>()
  const pieceListeners = new Map<string, Set<() => void>>()
  let isCutOff = false
  let frame = 0
  let frameTimer: ReturnType<typeof setTimeout> | null = null

  const time = (): number => performance.now()
  const isUnseen = (): boolean => typeof document !== 'undefined' && document.hidden
  const tell = (all: ReadonlySet<() => void> | undefined): void => { if (all) for (const listener of [...all]) listener() }
  const listen = (by: Map<string, Set<() => void>>, key: string, listener: () => void): (() => void) => {
    const own = by.get(key) ?? new Set()
    by.set(key, own.add(listener))
    return () => {
      own.delete(listener)
      if (!own.size && by.get(key) === own) by.delete(key)
    }
  }
  const touch = (id: string, what: Lane | 'queue'): void => { touched.set(`${what}:${id}`, ++clock) }
  const isTouchedSince = (id: string, what: Lane | 'queue', mark: number): boolean => going.has(id) || (touched.get(`${what}:${id}`) ?? 0) > mark
  const liveOf = (id: string): AgentConvLive => map.get(id) ?? EMPTY_LIVE
  const newsOf = (id: string): TurnNews => {
    const known = news.get(id) ?? quiet(time())
    news.set(id, known)
    return known
  }
  const freshNews = (id: string, more: Partial<TurnNews> = {}): void => { Object.assign(newsOf(id), { heardAt: time(), sentAt: null, isRetrying: false, ...more }) }
  const finish = (id: string): void => { flows.get(id)?.finish() }

  const commit = (id: string, next: AgentConvLive): void => {
    const copy = new Map(map)
    if (isIdle(next)) {
      copy.delete(id)
      news.delete(id)
    } else copy.set(id, next)
    map = copy
    tell(idListeners.get(id))
    tell(listeners)
  }

  /** What the status line says and what waits follow from the rest: they are told with it, or when their time comes. */
  const settle = (id: string, next: AgentConvLive = liveOf(id)): void => {
    clearTimeout(timers.get(id))
    timers.delete(id)
    const flow = flows.get(id)
    const waiting = flow?.waiting() ?? NONE
    const isRunning = next.isStreaming || next.background !== null
    const isComingOut = flow?.isMoving() ?? false
    let status: MissionStatus | null = null
    if (flow && (isRunning || isComingOut)) {
      const isCalling = newsOf(id).isCalling || LANES.some((lane) => next[lane]?.piece?.kind === 'work' && next[lane].piece.work.running > 0)
      const now = time()
      const told = newsOf(id)
      const said = saysAt(says.get(id) ?? null, statusAt({ ...told, isRetrying: told.isRetrying || isCutOff, isCalling, isComingOut }, now), now)
      says.set(id, said)
      status = said.status
      const pausesAt = (told.saidAt ?? -Infinity) + PAUSE_MS
      const wakesAt = Math.min(said.until ?? Infinity, pausesAt > now ? pausesAt : Infinity)
      if (wakesAt !== Infinity) timers.set(id, setTimeout(() => { if (time() >= pausesAt) flow.rest(); settle(id) }, wakesAt - now))
    } else says.delete(id)
    const since = next.isStreaming ? next.startedAt : next.background?.startedAt ?? (status ? next.since : null)
    const settled = status === next.status && since === next.since && waiting === next.waiting ? next : { ...next, status, since, waiting }
    if (settled !== map.get(id) && !(isIdle(settled) && !map.has(id))) commit(id, settled)
    if (isComingOut) scheduleFrame()
  }

  const clearFrame = (): void => {
    if (frame) cancelAnimationFrame(frame)
    if (frameTimer) clearTimeout(frameTimer)
    frame = 0
    frameTimer = null
  }
  const onFrame = (): void => {
    clearFrame()
    const now = time()
    for (const [id, flow] of flows) {
      if (!flow.isMoving()) continue
      flow.advance(now)
      settle(id)
    }
  }
  const scheduleFrame = (): void => {
    if (frame || frameTimer) return
    if (typeof requestAnimationFrame === 'function') frame = requestAnimationFrame(onFrame)
    frameTimer = setTimeout(onFrame, FRAME_FALLBACK_MS)
  }

  /** Where the text of a mission comes out; null when nobody is looking at it. */
  const flowOf = (id: string): TextFlow | null => (isUnseen() ? null : flows.get(id) ?? null)
  const keep = <T>(all: Map<string, readonly T[]>, pieceId: string, list: readonly T[]): void => {
    all.delete(pieceId)
    all.set(pieceId, list)
    if (all.size > MAX_GROUPS) all.delete(all.keys().next().value!)
    tell(pieceListeners.get(pieceId))
  }
  const keepCalls = (pieceId: string, list: readonly ToolCallView[]): void => keep(calls, pieceId, list.slice(-MAX_CALLS))

  /** A piece has its row. What a read brings and had not been heard is seen whole; what was coming out goes on. */
  const closePiece = (id: string, live: AgentConvLive, row: AgentMessage, isHeard: boolean): AgentConvLive => {
    const flow = flowOf(id)
    const isNew = isHeard && !closed.has(row.id)
    const lane = LANES.find((one) => live[one]?.piece?.id === row.id)
    if (row.role === 'assistant') {
      const written = texts.get(row.id)
      texts.delete(row.id)
      if (written && !cameWhole(row.content.length, written.last - written.since)) remember(flowed, row.id)
      if (flow && (flow.seen(row.id) !== undefined || (isNew && !written && !isMotionReduced()))) flow.closed(row.id, row.content, time())
      else tell(pieceListeners.get(row.id))
    } else if (isNew && !lane) flow?.came(row.id, time())
    remember(closed, row.id)
    return lane ? { ...live, [lane]: { ...live[lane]!, piece: null } } : live
  }
  /** What is open in a lane is left behind without its row. */
  const leave = (id: string, live: AgentConvLive, lane: Lane): AgentConvLive => {
    const turn = live[lane]
    if (!turn?.piece) return live
    const left = rowOfPiece(id, turn, turn.piece, texts.get(turn.piece.id)?.text)
    const next = closePiece(id, live, left, true)
    onMissed(id, left)
    return next
  }

  const laneOf = (id: string, { turnId, origin }: PieceOf): Lane | null => {
    if (over.has(turnId)) return null
    return LANES.find((lane) => map.get(id)?.[lane]?.id === turnId) ?? (origin === 'user' ? 'turn' : 'background')
  }
  /** News of a turn: it runs, and `piece` is what it has open; undefined when that cannot be told yet. */
  const run = (id: string, lane: Lane, { turnId, origin, startedAt: began }: PieceOf, piece: LivePiece | null | undefined): AgentConvLive => {
    let live = liveOf(id)
    if (live[lane] && (live[lane].id !== turnId || (piece !== undefined && live[lane].piece?.id !== piece?.id))) live = leave(id, live, lane)
    const known = live[lane]?.id === turnId ? live[lane] : null
    // A turn of the person's can be tried again: for them it is the same one. One whose beginning was not heard runs since what
    // is heard of it, by the hour of who sends it: by the hour here, its end could seem to be from before it.
    const startedAt = (lane === 'turn' && live.isStreaming ? live.startedAt : known?.startedAt) ?? began
    return {
      ...live,
      [lane]: { ...(known ?? { id: turnId, origin, startedAt, piece: null }), ...(piece === undefined ? {} : { piece }) },
      ...(lane === 'turn' ? { isStreaming: true, startedAt } : {}),
    }
  }
  const endLane = (id: string, lane: Lane): void => {
    touch(id, lane)
    const live = leave(id, liveOf(id), lane)
    if (live[lane]) remember(over, live[lane].id)
    Object.assign(newsOf(id), { isStopping: false, isRetrying: false, isCalling: false })
    settle(id, lane === 'turn' ? { ...live, isStreaming: false, startedAt: null, turn: null } : { ...live, background: null })
  }

  /** What an answer says of a lane; null: nothing runs in it. `isNew`: it brings something that had not been heard. */
  const adoptLane = (id: string, before: AgentConvLive, lane: Lane, given: { startedAt?: string; text: string; turn: AgentLiveTurn | null } | null, asked: number): { live: AgentConvLive; isNew: boolean } => {
    const turn = given?.turn && !over.has(given.turn.id) ? given.turn : null
    const piece = turn?.piece && !closed.has(turn.piece.id) ? turn.piece : null
    let isNew = false
    let open: LivePiece | null = null
    if (piece?.kind === 'said') {
      if (piece.attachments) keep(pictures, piece.id, piece.attachments)
      const growing = texts.get(piece.id) ?? { text: '', ahead: [], since: -Infinity, last: time() }
      const length = growing.text.length
      add(growing, 0, given!.text)
      isNew = growing.text.length > length
      if (growing.text) {
        texts.set(piece.id, growing)
        open = { kind: 'said', id: piece.id, startedAt: piece.startedAt }
      }
    } else if (piece) {
      open = { kind: 'work', id: piece.id, startedAt: piece.startedAt, work: piece.work }
      const known = calls.get(piece.id) ?? []
      const { now } = piece
      if (now && !known.some((call) => call.id === now.toolId)) keepCalls(piece.id, [...known, { id: now.toolId, tool: now.tool, at: now.startedAt, ...(now.do ? { do: now.do } : {}), ...(now.input ? { input: now.input } : {}) }])
    }
    const known = before[lane]
    const startedAt = given?.startedAt ?? turn?.startedAt ?? known?.startedAt ?? new Date().toISOString()
    if (isTouchedSince(id, lane, asked)) {
      // What was heard since is newer. It could not tell when the turn began, nor a piece whose beginning was missed.
      if (!known || known.id !== turn?.id) return { live: before, isNew }
      return { live: { ...before, [lane]: { ...known, startedAt, piece: known.piece ?? open }, ...(lane === 'turn' ? { startedAt } : {}) }, isNew }
    }
    isNew ||= open !== null && open.id !== known?.piece?.id
    const live = known?.piece && known.piece.id !== open?.id ? leave(id, before, lane) : before
    if (known && known.id !== turn?.id) remember(over, known.id)
    const isRunning = given !== null && !(given.turn && !turn)
    const next = isRunning && turn ? { id: turn.id, origin: turn.origin, startedAt, piece: open } : null
    if (lane === 'background') return { live: next || known ? { ...live, background: next } : live, isNew }
    return { live: isRunning ? { ...live, isStreaming: true, startedAt, turn: next } : live.isStreaming ? { ...live, isStreaming: false, startedAt: null, turn: null } : live, isNew }
  }
  const adoptLive = (id: string, live: AgentConvLive, given: AgentLive, asked: number): { live: AgentConvLive; isNew: boolean } => {
    const isRetrying = [given.turn, given.background?.turn].some((turn) => turn?.isRetrying === true)
    if ((isRetrying || news.has(id)) && (heardAt.get(id) ?? 0) <= asked) newsOf(id).isRetrying = isRetrying
    const person = adoptLane(id, live, 'turn', given.isStreaming ? { startedAt: given.startedAt, text: given.streamingText, turn: given.turn ?? null } : null, asked)
    const { background } = given
    // Undefined: the answer says nothing of it.
    if (background === undefined) return person
    const own = adoptLane(id, person.live, 'background', background && { startedAt: background.startedAt, text: background.text, turn: background.turn }, asked)
    return { live: own.live, isNew: person.isNew || own.isNew }
  }
  const adoptQueue = (id: string, live: AgentConvLive, queued: AgentQueuedItem[] | undefined, rows: readonly AgentMessage[], asked: number): AgentConvLive => {
    if (!queued) return live
    const isNewer = isTouchedSince(id, 'queue', asked)
    if (!isNewer) return { ...live, queued }
    const own = new Map(live.queued.map((item) => [item.queueId, item]))
    // What is in the conversation already waits no more: that it went may not have been heard.
    const isKnown = ({ queueId }: AgentQueuedItem): boolean => queued.some((item) => item.queueId === queueId) || rows.some((row) => row.queue_id === queueId)
    return { ...live, queued: [...queued.map((item) => own.get(item.queueId) ?? item), ...live.queued.filter((item) => !isKnown(item))] }
  }

  return {
    start(missed = () => {}) {
      onMissed = missed
      const onVisibility = (): void => {
        // Nobody sees it: what is coming out is out when the person comes back.
        if (isUnseen()) for (const id of flows.keys()) { finish(id); settle(id) }
      }
      document.addEventListener('visibilitychange', onVisibility)
      return () => {
        document.removeEventListener('visibilitychange', onVisibility)
        clearFrame()
        for (const timer of timers.values()) clearTimeout(timer)
        timers.clear()
      }
    },
    get: (id) => map.get(id),
    snapshot: () => map,
    subscribe(listener) {
      listeners.add(listener)
      return () => { listeners.delete(listener) }
    },
    subscribeId: (id, listener) => listen(idListeners, id, listener),
    subscribePiece: (pieceId, listener) => listen(pieceListeners, pieceId, listener),
    patch(id, fn) {
      const previous = liveOf(id)
      const next = fn(previous)
      if (next) {
        if (next.queued !== previous.queued) touch(id, 'queue')
        settle(id, next)
        return
      }
      finish(id)
      for (const lane of LANES) {
        touch(id, lane)
        if (previous[lane]?.piece) texts.delete(previous[lane].piece.id)
      }
      if (map.has(id)) commit(id, EMPTY_LIVE)
    },

    mark: () => ++clock,
    heard(id) { heardAt.set(id, ++clock) },
    heardSince: (id, mark) => (heardAt.get(id) ?? 0) > mark,

    begin(id, startedAt) {
      touch(id, 'turn')
      finish(id)
      const live = liveOf(id)
      // It was known: this window sent the message, or a read told of the turn before its news came.
      if (live.isStreaming) {
        newsOf(id).sentAt = null
        settle(id)
        return
      }
      news.set(id, { ...quiet(time()), sentAt: going.has(id) ? time() : null })
      settle(id, { ...live, isStreaming: true, startedAt, turn: null })
    },
    sending(id) {
      going.set(id, (going.get(id) ?? 0) + 1)
      let isGoing = true
      return () => {
        if (!isGoing) return
        isGoing = false
        const others = going.get(id)! - 1
        if (others) going.set(id, others)
        else going.delete(id)
        touch(id, 'turn')
        touch(id, 'queue')
        const known = news.get(id)
        if (others || !known || known.sentAt === null) return
        known.sentAt = null
        settle(id)
      }
    },
    beginBackground(id, turn) {
      if (over.has(turn.id) || map.get(id)?.background?.id === turn.id) return
      touch(id, 'background')
      const live = leave(id, liveOf(id), 'background')
      if (!live.isStreaming) news.set(id, quiet(time()))
      settle(id, { ...live, background: { ...turn, piece: null } })
    },
    hearText(id, piece) {
      const lane = laneOf(id, piece)
      if (!lane || closed.has(piece.id)) return
      touch(id, lane)
      if (piece.attachments) keep(pictures, piece.id, piece.attachments)
      const now = time()
      freshNews(id, { saidAt: now, isCalling: false })
      const growing = texts.get(piece.id) ?? { text: '', ahead: [], since: now, last: now }
      texts.set(piece.id, growing)
      const before = growing.text.length
      add(growing, piece.offset, piece.delta)
      growing.last = now
      // A text begins to be a piece with its first word.
      const live = run(id, lane, piece, growing.text ? { kind: 'said', id: piece.id, startedAt: piece.startedAt } : undefined)
      if (growing.text.length > before) {
        const flow = flowOf(id)
        if (flow) flow.grew(piece.id, growing.text, before, now, isMotionReduced())
        else tell(pieceListeners.get(piece.id))
      }
      const known = map.get(id)
      settle(id, before && known?.[lane]?.piece?.id === piece.id ? known : live)
      if (growing.ahead.length) onMissed(id, null)
    },
    hearCall(id, { work, call, ...piece }) {
      const known = calls.get(piece.id) ?? []
      if (call && known.some(({ id: callId }) => callId === call.id)) keepCalls(piece.id, known.map((one) => (one.id === call.id ? { ...one, ...call } : one)))
      else if (call?.tool) keepCalls(piece.id, [...known, call as ToolCallView])
      const lane = laneOf(id, piece)
      if (!lane) return
      touch(id, lane)
      freshNews(id, { calledAt: time(), isCalling: false })
      // A call that ends after its group was closed: the row of the group is written again.
      if (closed.has(piece.id)) { settle(id); return }
      // It takes its place once: what is on the screen already does not leave it for what another turn writes.
      const isNew = work.calls > 0 && liveOf(id)[lane]?.piece?.id !== piece.id
      const live = run(id, lane, piece, work.calls ? { kind: 'work', id: piece.id, startedAt: piece.startedAt, work } : null)
      if (isNew) flowOf(id)?.came(piece.id, time())
      settle(id, live)
    },
    hearCallComing(id) {
      freshNews(id, { isCalling: true })
      settle(id)
    },
    hearRow(id, row) {
      const live = liveOf(id)
      const lane = LANES.find((one) => row.core_turn_id && live[one]?.id === row.core_turn_id)
      if (lane) {
        touch(id, lane)
        freshNews(id)
      }
      settle(id, closePiece(id, live, row, true))
    },
    withdraw(id, pieceId) {
      const live = liveOf(id)
      const lane = LANES.find((one) => live[one]?.piece?.id === pieceId)
      if (!lane) { remember(closed, pieceId); return }
      const turn = live[lane]!
      touch(id, lane)
      settle(id, closePiece(id, live, rowOfPiece(id, turn, turn.piece!), true))
    },
    hearRetrying(id) {
      newsOf(id).isRetrying = true
      settle(id)
    },
    setCut(isCut) {
      isCutOff = isCut
      for (const id of flows.keys()) settle(id)
    },
    stop(id, isStopping) {
      newsOf(id).isStopping = isStopping
      settle(id)
    },
    end(id, { turnId, at } = {}) {
      const { turn, startedAt } = liveOf(id)
      const isOther = turnId !== undefined && (over.has(turnId) || (turn !== null && turn.id !== turnId))
      if (turnId) remember(over, turnId)
      if (!isOther && !(at && startedAt && parseTimestampMs(at) < parseTimestampMs(startedAt))) endLane(id, 'turn')
    },
    endBackground(id, turnId) {
      remember(over, turnId)
      const lane = LANES.find((one) => map.get(id)?.[one]?.id === turnId)
      if (lane) endLane(id, lane)
    },
    adopt(id, { live: given, rows = [], queued }, asked) {
      let live = liveOf(id)
      let isNew = false
      // The last ones: what may still be talked about.
      for (const row of rows.slice(-RECENT_ROWS)) {
        if (row.role === 'user' || !row.core_turn_id) continue
        isNew ||= !closed.has(row.id) && !texts.has(row.id)
        live = closePiece(id, live, row, false)
      }
      live = adoptQueue(id, live, queued, rows, asked)
      if (given) {
        const adopted = adoptLive(id, live, given, asked)
        live = adopted.live
        isNew ||= adopted.isNew
      }
      // Something had been missed: nobody has to wait for it now.
      if (isNew) finish(id)
      for (const lane of LANES) if (live[lane]?.piece) tell(pieceListeners.get(live[lane].piece.id))
      settle(id, live)
    },
    reconcile(turns, asked) {
      const running = new Map(turns.map((turn) => [turn.id, turn]))
      const ended: string[] = []
      for (const id of new Set([...map.keys(), ...running.keys()])) {
        const known = liveOf(id)
        const turn = running.get(id)
        if (known.isStreaming && !turn && !isTouchedSince(id, 'turn', asked)) ended.push(id)
        const { live, isNew } = adoptLive(id, known, turn?.live ?? { isStreaming: false, streamingText: '' }, asked)
        if (isNew) finish(id)
        settle(id, adoptQueue(id, live, turn?.queued, [], asked))
      }
      return ended
    },

    watch(id) {
      watched.set(id, (watched.get(id) ?? 0) + 1)
      if (!flows.has(id)) {
        flows.set(id, createTextFlow((pieceId) => tell(pieceListeners.get(pieceId))))
        settle(id)
      }
      let isWatching = true
      return () => {
        if (!isWatching) return
        isWatching = false
        const others = watched.get(id)! - 1
        if (others) { watched.set(id, others); return }
        watched.delete(id)
        finish(id)
        flows.delete(id)
        settle(id)
      }
    },
    showAll(id) {
      finish(id)
      settle(id)
    },
    textOf(pieceId) {
      for (const flow of flows.values()) {
        const seen = flow.seen(pieceId)
        if (seen !== undefined) return seen
      }
      return texts.get(pieceId)?.text
    },
    cameWhole(pieceId) {
      const growing = texts.get(pieceId)
      return growing ? cameWhole(growing.text.length, growing.last - growing.since) : !flowed.has(pieceId)
    },
    picturesOf: (pieceId) => pictures.get(pieceId),
    callsOf: (pieceId) => calls.get(pieceId) ?? NO_CALLS,
  }
}

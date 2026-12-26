/**
 * What the agent of each mission is doing now, for whoever opens it in the middle of a turn: the turn the person asked
 * for and, beside it, one its session started on its own (after sub-agents finished, by policy, or the provider CLI's
 * own continuation), each with the piece that is open. What is closed is in the conversation. Whoever writes the rows
 * of a turn keeps it here too (`turn-transcript.ts`). The mission manager also reads the second one to route input: a
 * message sent while it runs is queued or steered into it, never started as a parallel turn.
 * In memory: a turn does not outlive the server that runs it, and an open piece can be read again from Core's journal.
 */
import type { PieceChange, TurnOrigin, TurnWork, WorkKind } from '../../agent-sessions'
import type { Attachment } from '../../specs/runtime/ticket-store'

interface LiveCall {
  toolId: string
  tool: string
  do: WorkKind
  /** A preview of its input. It never leaves this computer. */
  input?: string
  startedAt: string
}
/** What there is in each path that a text shows a picture of; null: no picture of the mission. */
export type ShownPictures = ReadonlyMap<string, Attachment | null>
type LivePiece =
  /** `grewAt`: when its last words came. `pictures`: the ones that it shows so far; undefined while it shows none. */
  | { kind: 'said'; id: string; startedAt: string; grewAt: string; text: string; pictures?: ShownPictures }
  /** `now`: the newest of the calls that run. `firstSeq`: where they begin in the journal of the turn's session. */
  | { kind: 'work'; id: string; startedAt: string; work: TurnWork; now: LiveCall | null; firstSeq: number | null }
export interface LiveTurn {
  turnId: string
  origin: TurnOrigin
  startedAt: string
  /** Its session in Core; null when it does not run there. */
  coreSessionId: string | null
  piece: LivePiece | null
  /** The tool it called last, by the provider's own name; null before the first. */
  tool: string | null
  /** The provider does not answer and its process tries again: so until the next news of the turn. */
  isRetrying: boolean
}
/** `background`: the agent runs it on its own, with nobody of Desktop following it. */
type Lane = 'person' | 'background'

const lanes: Record<Lane, Map<string, LiveTurn>> = { person: new Map(), background: new Map() }
/** The previews of the calls that run, by turn and call. */
const inputs = new Map<string, Map<string, string>>()
const endListeners = new Set<(conversationId: string) => void>()

const find = (conversationId: string, turnId: string): LiveTurn | undefined =>
  (Object.keys(lanes) as Lane[]).map((lane) => lanes[lane].get(conversationId)).find((turn) => turn?.turnId === turnId)

export function liveTurnStarted(conversationId: string, lane: Lane, turn: Pick<LiveTurn, 'turnId' | 'origin' | 'startedAt'> & Partial<Pick<LiveTurn, 'coreSessionId'>>): void {
  const before = lanes[lane].get(conversationId)
  if (before) inputs.delete(before.turnId)
  lanes[lane].set(conversationId, { coreSessionId: null, ...turn, piece: null, tool: null, isRetrying: false })
}

/** `id`: that of the piece, which is the one its row has. `input`: the preview of the call that begins. */
export function liveTurnMoved(conversationId: string, turnId: string, id: string, change: PieceChange, input?: string): void {
  const turn = find(conversationId, turnId)
  if (!turn) return
  turn.isRetrying = false
  if (change.change === 'closed' || change.change === 'withdrawn') { if (turn.piece?.id === id) turn.piece = null; return }
  if (change.change === 'grew') { turn.piece = { kind: 'said', id, startedAt: change.piece.startedAt, grewAt: new Date().toISOString(), text: change.piece.text }; return }
  const { call } = change
  const previews = inputs.get(turnId) ?? new Map<string, string>()
  if (call.endedAt !== null) previews.delete(call.id)
  else {
    turn.tool = call.tool
    if (input) previews.set(call.id, input)
  }
  if (previews.size) inputs.set(turnId, previews)
  else inputs.delete(turnId)
  if (change.closed) return
  const running = change.piece.calls.filter((one) => one.endedAt === null && one.do !== 'plan').at(-1)
  const preview = running && previews.get(running.id)
  turn.piece = {
    kind: 'work', id, startedAt: change.piece.startedAt, work: change.work,
    now: running ? { toolId: running.id, tool: running.tool, do: running.do as WorkKind, ...(preview ? { input: preview } : {}), startedAt: running.startedAt } : null,
    firstSeq: change.piece.seq?.[0] ?? null,
  }
}

/** Its session says so, and not of which turn. */
export function liveTurnsRetrying(conversationId: string): void {
  for (const turn of liveTurnsOf(conversationId)) turn.isRetrying = true
}

/** The turn ended; without a `turnId`, whatever turn was open in that lane did (its session is gone). */
export function liveTurnEnded(conversationId: string, lane: Lane, turnId?: string): void {
  const turn = lanes[lane].get(conversationId)
  if (!turn || (turnId !== undefined && turn.turnId !== turnId)) return
  lanes[lane].delete(conversationId)
  inputs.delete(turn.turnId)
  if (lane === 'background') for (const listener of [...endListeners]) {
    try { listener(conversationId) } catch { /* a listener never breaks the projection */ }
  }
}

export function liveTurnOf(conversationId: string, lane: Lane): LiveTurn | null {
  return lanes[lane].get(conversationId) ?? null
}

/** Both, the person's first. */
export function liveTurnsOf(conversationId: string): LiveTurn[] {
  return (Object.keys(lanes) as Lane[]).map((lane) => lanes[lane].get(conversationId)).filter((turn) => turn !== undefined)
}

/** Called after a turn the agent ran on its own ended (the queue it held can move). Returns the unsubscribe. */
export function onBackgroundTurnEnded(listener: (conversationId: string) => void): () => void {
  endListeners.add(listener)
  return () => { endListeners.delete(listener) }
}

/** What it is saying right now; empty while it works. */
export const openTextOf = (turn: LiveTurn | null): string => turn?.piece?.kind === 'said' ? turn.piece.text : ''

const openText = (conversationId: string, turnId: string, id: string) => {
  const piece = find(conversationId, turnId)?.piece
  return piece?.kind === 'said' && piece.id === id ? piece : undefined
}

/** The pictures of a text that is still open; undefined when it has none, or is not open. */
export const picturesOfOpen = (conversationId: string, turnId: string, id: string): ShownPictures | undefined => openText(conversationId, turnId, id)?.pictures

/** Keeps them with it. To be said again each time that it grows. */
export function liveTextShows(conversationId: string, turnId: string, id: string, pictures: ShownPictures): void {
  const piece = openText(conversationId, turnId, id)
  if (piece) piece.pictures = pictures
}

/** The files of the pictures of a text, as its message says them. */
export const filesShown = (pictures: ShownPictures): Attachment[] => [...pictures.values()].filter((file) => file !== null)

/** The turn as a window gets it: its open text travels beside it, and its calls can be read again when Core has them. */
export function liveTurnView({ turnId, origin, startedAt, coreSessionId, piece, isRetrying }: LiveTurn) {
  return {
    id: turnId, origin, startedAt, ...(isRetrying ? { isRetrying } : {}),
    piece: piece && (piece.kind === 'said'
      ? { kind: piece.kind, id: piece.id, startedAt: piece.startedAt, grewAt: piece.grewAt, ...(piece.pictures ? { attachments: filesShown(piece.pictures) } : {}) }
      : { kind: piece.kind, id: piece.id, startedAt: piece.startedAt, work: coreSessionId ? { ...piece.work, canOpen: true } : piece.work, now: piece.now }),
  }
}

/** How long a last word is waited for, and the longest one: no path, address or key is longer. */
const WORD_WAIT_MS = 1_000
const WORD_MAX = 512

/**
 * What can leave this computer of a text that is being written: all but its last word, which could be the beginning of
 * a path or a key that nobody would tell as such until it is whole. After a second without news it goes too. Only
 * ASCII waits: Chinese and Japanese do not put spaces between their words.
 */
export function sendableText(text: string, quietMs: number): string {
  if (quietMs >= WORD_WAIT_MS) return text
  let end = text.length
  while (end > 0 && text.charCodeAt(end - 1) > 0x20 && text.charCodeAt(end - 1) < 0x7f) {
    end -= 1
    if (text.length - end > WORD_MAX) return text
  }
  return text.slice(0, end)
}

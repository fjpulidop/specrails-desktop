/**
 * A turn of the agent as an ordered list of pieces: each thing it said, and the work it did between one and the next.
 * Pure: the same events make the same pieces, with the same numbers, however many times they are read.
 *
 * Joined: what comes of one message, and the calls that follow one another. Never joined: two messages, what was said
 * before and after a call, and what was said before and after the agent read a message of the person.
 */
import { touchedBy, workKindOf, workOf, type CallState, type TurnCall, type TurnWork } from './turn-work'

export interface TurnImage { imageId: string; path: string; mimeType: string; prompt: string | null }
/** `image`: a picture is a thing said of its own, without text. */
export interface SaidPiece { kind: 'said'; index: number; messageId: string | null; startedAt: string; text: string; image?: TurnImage }
/** `seq`: the first and the last event of it in Core's journal, where its calls are read again when somebody opens it. */
export interface WorkPiece { kind: 'work'; index: number; startedAt: string; calls: TurnCall[]; seq: [number, number] | null }
type Piece = SaidPiece | WorkPiece

export interface TurnPieces {
  turnId: string
  /** The number of the next piece. */
  next: number
  open: Piece | null
  /** What came as thinking just now: it was said if a call follows. */
  note: { text: string; at: string } | null
  /** Closed ones with a call still running: its end is still theirs. */
  unfinished: WorkPiece[]
  /** Each thing it has said, whole, without the notes: the provider does not count them as what the agent says. */
  said: string[]
  images: string[]
  /** The time of the last event, and when the last piece began: the pieces of a turn never go back, and no two begin at once. */
  at: string
  began: string
}

/** `piece` is the whole of it after the change. */
export type PieceChange =
  | { change: 'grew'; piece: SaidPiece; offset: number; delta: string }
  /** A call began or ended. `closed`: it ended after its piece was closed, whose row is written again. */
  | { change: 'worked'; piece: WorkPiece; call: TurnCall; work: TurnWork; closed: boolean }
  | { change: 'closed'; piece: SaidPiece; endedAt: string }
  | { change: 'closed'; piece: WorkPiece; endedAt: string; work: TurnWork }
  /** It was not the agent who said it: whoever has shown it takes it away. */
  | { change: 'withdrawn'; piece: SaidPiece }

type Step = [TurnPieces, PieceChange[]]

/** What the CLI leaves in the place of a note that was cut before it was finished. */
const CUT_NOTE = 'This part of the response was interrupted before it finished.'
const bare = (text: string): string => text.replace(/\s/g, '')
const later = (turn: TurnPieces, at: string): string => at > turn.at ? at : turn.at

export const newTurn = (turnId: string, at: string): TurnPieces => ({ turnId, next: 0, open: null, note: null, unfinished: [], said: [], images: [], at, began: '' })

function beginning(turn: TurnPieces, at: string): string {
  const now = later(turn, at)
  const last = Date.parse(turn.began)
  return now > turn.began || Number.isNaN(last) ? now : new Date(last + 1).toISOString()
}

/** The piece that is open ends here. What was only thought is forgotten. */
export function boundary(turn: TurnPieces, at: string): Step {
  const now = later(turn, at)
  const { open } = turn
  const rest = { ...turn, open: null, note: null, at: now }
  if (!open) return [rest, []]
  if (open.kind === 'work') {
    if (open.calls.every((call) => call.do === 'plan')) return [rest, []]
    const isRunning = open.calls.some(({ endedAt }) => endedAt === null)
    return [{ ...rest, unfinished: isRunning ? [...turn.unfinished, open] : turn.unfinished }, [{ change: 'closed', piece: open, endedAt: now, work: workOf(turn.turnId, open, now) }]]
  }
  const piece = { ...open, text: open.text.trimEnd() }
  return [{ ...rest, said: [...turn.said, piece.text.trim()] }, [{ change: 'closed', piece, endedAt: now }]]
}

export function said(turn: TurnPieces, { messageId = null, delta, at }: { messageId?: string | null; delta: string; at: string }): Step {
  const { open } = turn
  if (open?.kind === 'said' && (messageId === null || open.messageId === null || open.messageId === messageId)) {
    const grown = { ...open, messageId: open.messageId ?? messageId, text: open.text + delta }
    return [{ ...turn, open: grown, note: delta.trim() ? null : turn.note, at: later(turn, at) }, delta ? [{ change: 'grew', piece: grown, offset: open.text.length, delta }] : []]
  }
  // Empty lines are the space in front of a message, not one.
  const text = delta.replace(/^(?:[^\S\n]*\n)+/, '')
  if (!text.trim()) return [turn, []]
  const [closed, changes] = boundary(turn, at)
  const piece: SaidPiece = { kind: 'said', index: closed.next, messageId, startedAt: beginning(closed, at), text }
  return [{ ...closed, next: closed.next + 1, open: piece, began: piece.startedAt }, [...changes, { change: 'grew', piece, offset: 0, delta: text }]]
}

export function thought(turn: TurnPieces, { text, at }: { text: string; at: string }): Step {
  const note = text.trim()
  return [{ ...turn, note: note && note !== CUT_NOTE ? { text: note, at: later(turn, at) } : null }, []]
}

/** An image that comes twice is one. */
export function pictured(turn: TurnPieces, { image, at }: { image: TurnImage; at: string }): Step {
  if (turn.images.includes(image.imageId)) return [turn, []]
  const [closed, changes] = boundary(turn, at)
  const piece: SaidPiece = { kind: 'said', index: closed.next, messageId: null, startedAt: beginning(closed, at), text: '', image }
  return [{ ...closed, next: closed.next + 1, images: [...closed.images, image.imageId], began: piece.startedAt }, [...changes, { change: 'closed', piece, endedAt: closed.at }]]
}

const reached = (piece: WorkPiece, seq?: number): WorkPiece['seq'] => piece.seq && seq !== undefined ? [piece.seq[0], seq] : piece.seq

export function callStarted(turn: TurnPieces, { id, tool, input, at, seq }: { id: string; tool: string; input: unknown; at: string; seq?: number }): Step {
  const changes: PieceChange[] = []
  const move = ([next, more]: Step): void => { turn = next; changes.push(...more) }
  if (turn.note) {
    // What it writes for whoever is watching comes as thinking right in front of the call it introduces.
    const { note } = turn
    move(boundary(turn, note.at))
    const spoken = turn.said
    move(said(turn, { delta: note.text, at: note.at }))
    move(boundary(turn, at))
    turn = { ...turn, said: spoken }
  }
  if (turn.open?.kind === 'said') move(boundary(turn, at))
  const before = turn.open as WorkPiece | null
  if (before?.calls.some((call) => call.id === id)) return [turn, changes]
  const now = later(turn, at)
  const call: TurnCall = { id, tool, do: workKindOf(tool, input), ...touchedBy(tool, input), startedAt: now, endedAt: null, state: 'running' }
  const open: WorkPiece = before
    ? { ...before, calls: [...before.calls, call], seq: reached(before, seq) }
    : { kind: 'work', index: turn.next, startedAt: beginning(turn, at), calls: [call], seq: seq === undefined ? null : [seq, seq] }
  const next = { ...turn, open, next: before ? turn.next : turn.next + 1, at: now, began: open.startedAt }
  return [next, call.do === 'plan' ? changes : [...changes, workedOn(turn.turnId, open, call, null)]]
}

const workedOn = (turnId: string, piece: WorkPiece, call: TurnCall, closedAt: string | null): PieceChange =>
  ({ change: 'worked', piece, call, work: workOf(turnId, piece, closedAt), closed: closedAt !== null })

export function callEnded(turn: TurnPieces, { id, state, at, seq }: { id: string; state: Exclude<CallState, 'running'>; at: string; seq?: number }): Step {
  const now = later(turn, at)
  const holds = (piece: Piece | null): piece is WorkPiece => piece?.kind === 'work' && piece.calls.some((call) => call.id === id && call.endedAt === null)
  const end = (piece: WorkPiece): [WorkPiece, TurnCall] => {
    const calls = piece.calls.map((call) => call.id === id ? { ...call, state, endedAt: now } : call)
    return [{ ...piece, calls, seq: reached(piece, seq) }, calls.find((call) => call.id === id)!]
  }
  if (holds(turn.open)) {
    const [open, call] = end(turn.open)
    return [{ ...turn, open, at: now }, call.do === 'plan' ? [] : [workedOn(turn.turnId, open, call, null)]]
  }
  const closed = turn.unfinished.find(holds)
  if (!closed) return [turn, []]
  const [piece, call] = end(closed)
  const isRunning = piece.calls.some(({ endedAt }) => endedAt === null)
  return [
    { ...turn, at: now, unfinished: turn.unfinished.flatMap((other) => other !== closed ? [other] : isRunning ? [piece] : []) },
    call.do === 'plan' ? [] : [workedOn(turn.turnId, piece, call, now)],
  ]
}

/** What of `whole` comes after `known`, give or take the space in them; null when it does not begin with it. */
function after(known: string, whole: string): string | null {
  const start = bare(known)
  if (!start || !bare(whole).startsWith(start)) return null
  let end = 0
  for (let left = start.length; left > 0; end++) if (bare(whole[end]!)) left--
  return whole.slice(end)
}

/**
 * What of the final text was not streamed. A provider gives there its last message or all of them joined, and of a turn that
 * was cut never more than what had come. All that was said is compared, as what is open can begin as the first thing did.
 */
function missing(turn: TurnPieces, whole: string, isCompleted: boolean): string {
  const open = turn.open?.kind === 'said' ? turn.open.text : ''
  const all = turn.said.join('') + open
  if (!bare(all)) return whole
  if (!isCompleted || bare(all).endsWith(bare(whole))) return ''
  return after(all, whole) ?? after(open, whole) ?? (open || turn.said.includes(whole) ? '' : whole)
}

/**
 * What the agent had said, without the provider's own error, which the Cores of before contract 6.1 and the turns outside
 * Core also give as the last thing it said. The same text when there is none in it.
 */
export function withoutError(text: string, error: string | null | undefined): string {
  const said = text.trimEnd(), last = error?.trim()
  return last && (said.trimStart() === last || said.endsWith(`\n\n${last}`)) ? said.slice(0, -last.length).trimEnd() : text
}

/** `error`: why it failed. */
export function ended(turn: TurnPieces, { text, error, isCompleted, at }: { text: string; error?: string | null; isCompleted: boolean; at: string }): Step {
  const changes: PieceChange[] = []
  const move = ([next, more]: Step): void => { turn = next; changes.push(...more) }
  if (turn.open?.kind === 'said') {
    const { open } = turn
    const own = withoutError(open.text, error)
    if (!own.trim()) changes.push({ change: 'withdrawn', piece: open })
    turn = { ...turn, open: own.trim() ? { ...open, text: own } : null }
  }
  const rest = missing(turn, withoutError(text, error).trim(), isCompleted)
  if (rest && turn.open?.kind === 'said') turn = { ...turn, open: { ...turn.open, text: turn.open.text.trimEnd() } }
  move(said(turn, { delta: rest, at }))
  // Nothing goes on running in a turn that is over, and that a call has no end does not say that it failed.
  const now = later(turn, at)
  const over = (piece: WorkPiece): WorkPiece => ({ ...piece, calls: piece.calls.map((call) => call.endedAt === null ? { ...call, endedAt: now, state: isCompleted ? 'done' : 'cut' } : call) })
  if (turn.open?.kind === 'work') turn = { ...turn, open: over(turn.open) }
  move(boundary(turn, at))
  for (const piece of turn.unfinished.map(over)) changes.push(workedOn(turn.turnId, piece, piece.calls.at(-1)!, now))
  return [{ ...turn, unfinished: [] }, changes]
}

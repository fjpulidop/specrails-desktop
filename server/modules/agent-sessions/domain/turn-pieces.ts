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
  /** The last thing said, whole, and how to tell the others by. */
  lastSaid: string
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

type Step = [TurnPieces, PieceChange[]]

/** What the CLI leaves in the place of a note that was cut before it was finished. */
const CUT_NOTE = 'This part of the response was interrupted before it finished.'
const markOf = (text: string): string => `${text.length}:${text.slice(0, 48)}:${text.slice(-48)}`
const later = (turn: TurnPieces, at: string): string => at > turn.at ? at : turn.at

export const newTurn = (turnId: string, at: string): TurnPieces => ({ turnId, next: 0, open: null, note: null, unfinished: [], lastSaid: '', said: [], images: [], at, began: '' })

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
  return [{ ...rest, lastSaid: piece.text, said: [...turn.said, markOf(piece.text.trim())] }, [{ change: 'closed', piece, endedAt: now }]]
}

export function said(turn: TurnPieces, { messageId = null, delta, at }: { messageId?: string | null; delta: string; at: string }): Step {
  const { open } = turn
  if (open?.kind === 'said' && (messageId === null || open.messageId === null || open.messageId === messageId)) {
    const grown = { ...open, messageId: open.messageId ?? messageId, text: open.text + delta }
    return [{ ...turn, open: grown, note: null, at: later(turn, at) }, delta ? [{ change: 'grew', piece: grown, offset: open.text.length, delta }] : []]
  }
  // Empty lines are the space in front of a message, not one.
  const text = delta.replace(/^(?:[^\S\n]*\n)+/, '')
  if (!text.trim()) return [{ ...turn, note: null }, []]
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
    move(said(turn, { delta: note.text, at: note.at }))
    move(boundary(turn, at))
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

/** What of `whole` was not streamed: `already` is how it begins, give or take the space around it. */
function missing(already: string, whole: string): { kept: string; delta: string } | null {
  const known = already.trim()
  if (whole.length <= known.length || !whole.startsWith(known)) return null
  const rest = whole.slice(known.length)
  const space = already.slice(already.trimEnd().length)
  return rest.startsWith(space) ? { kept: already, delta: rest.slice(space.length) } : { kept: already.trimEnd(), delta: rest }
}

/**
 * What the provider says of the turn at its end is what was streamed, or its last part. It counts only where that fell
 * short, or where nothing was.
 */
export function ended(turn: TurnPieces, { text, isCompleted, at }: { text: string; isCompleted: boolean; at: string }): Step {
  const whole = text.trim()
  const changes: PieceChange[] = []
  const move = ([next, more]: Step): void => { turn = next; changes.push(...more) }
  if (turn.open?.kind === 'said') {
    const more = missing(turn.open.text, whole)
    if (more) move(said({ ...turn, open: { ...turn.open, text: more.kept } }, { delta: more.delta, at }))
  } else if (whole) {
    const last = turn.lastSaid.trim()
    const isKnown = turn.said.includes(markOf(whole)) || (last !== '' && (whole.endsWith(last) || last.endsWith(whole)))
    if (!turn.said.length || (isCompleted && !isKnown)) move(said(turn, { delta: whole, at }))
  }
  // Nothing goes on running in a turn that is over, and that a call has no end does not say that it failed.
  const now = later(turn, at)
  const over = (piece: WorkPiece): WorkPiece => ({ ...piece, calls: piece.calls.map((call) => call.endedAt === null ? { ...call, endedAt: now, state: 'done' as const } : call) })
  if (turn.open?.kind === 'work') turn = { ...turn, open: over(turn.open) }
  move(boundary(turn, at))
  for (const piece of turn.unfinished.map(over)) changes.push(workedOn(turn.turnId, piece, piece.calls.at(-1)!, now))
  return [{ ...turn, unfinished: [] }, changes]
}

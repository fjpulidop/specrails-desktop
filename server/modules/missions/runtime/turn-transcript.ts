/**
 * Where the pieces of a turn go (`agent-sessions/domain/turn-pieces.ts`): the closed ones, to the conversation, a row
 * each; the open one, to the live record; and all of it, to whoever is looking. The session projector writes the turns
 * that run in Core, and the mission manager the ones that do not.
 */
import { createHash } from 'crypto'
import { attachmentManager } from '../../../attachment-manager'
import type { DbInstance } from '../../../db'
import type { PieceChange, SaidPiece, TurnOrigin, TurnWork } from '../../agent-sessions'
import { addAgentMessage, getAgentMessage, type AgentMessage } from '../../agents/runtime/agent-store'
import { coreTurnInvocationId, getSessionCursor } from './agent-session-store'
import { liveTurnMoved, liveTurnOf, liveTurnsOf } from './mission-live'
import { toolInputPreview, toolInputView, toolOutputView } from './mission-tool-detail'
import type { WorkSpan } from './turn-work-calls'

export const TURN_WORK_KIND = 'turn-work'
/** What is stored of a group of calls: never a command, a path or an output. `seq`: where they are in the journal of `session`. */
interface StoredWork extends TurnWork { session?: string; seq?: [number, number] }

export interface TranscribedTurn {
  conversationId: string
  turnId: string
  origin: TurnOrigin
  /** Its session in Core; null when it does not run there. */
  coreSessionId: string | null
}

export interface TranscriptPort {
  db: DbInstance
  send: (message: Record<string, unknown>) => void
  /** Copies a generated image into the conversation's attachments; its id, or null when it cannot be used. */
  importImage: (path: string) => string | null
}

/** Copies the images that a turn makes into the attachments of its conversation. */
export function imageImporter(conversationId: string, copy: (conversationId: string, path: string) => string | null = (id, path) => attachmentManager.importAgentGeneratedImage(id, path)?.id ?? null): TranscriptPort['importImage'] {
  return (path) => {
    try {
      const id = copy(conversationId, path)
      if (!id) console.warn(`[agent-chat] generated image skipped (${conversationId}): ${path} is missing or not an image`)
      return id
    } catch (error) {
      console.warn(`[agent-chat] generated image not attached (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
      return null
    }
  }
}

/** What the provider gave or got back of the call that a change is about. */
export interface CallText { input?: unknown; output?: string | null }

/** The id of a piece, which is that of its row: always the same for the same piece, however many times it is read. */
export function pieceIdOf({ conversationId, turnId, coreSessionId }: Omit<TranscribedTurn, 'origin'>, index: number): string {
  const hash = createHash('sha256').update(`${coreTurnInvocationId(conversationId, turnId, coreSessionId ?? conversationId)}:${index}`).digest('hex')
  return `${hash.slice(0, 8)}-${hash.slice(8, 12)}-5${hash.slice(13, 16)}-8${hash.slice(17, 20)}-${hash.slice(20, 32)}`
}

/** What a turn said, one thing after another, and the message with the last of it. */
export function saidInTurn(db: DbInstance, conversationId: string, turnId: string): { text: string; messageId: string | null } {
  const rows = db.prepare(`SELECT id, content FROM agent_messages WHERE conversation_id = ? AND core_turn_id = ? AND role = 'assistant' ORDER BY created_at, rowid`)
    .all(conversationId, turnId) as Array<{ id: string; content: string }>
  return { text: rows.map(({ content }) => content.trim()).filter(Boolean).join('\n\n'), messageId: rows.at(-1)?.id ?? null }
}

/** The rows that only tell the person what a turn did and how it ended. */
export const TELLS_THE_PERSON = /^\{"kind":"turn-(work|end)"/

/**
 * The messages as whoever writes history for an agent takes them: all that a turn said between two messages of the person
 * is one, in the place of the last of it. So the same turns fill the same room, however many things were said in each.
 */
export function asTurns<T extends { role: string; content: string } & Partial<Pick<AgentMessage, 'core_turn_id' | 'attachment_ids' | 'context_refs'>>>(messages: readonly T[]): T[] {
  const turns: T[] = []
  const saying = new Map<string, T>()
  for (const message of messages) {
    if (message.role === 'system' && TELLS_THE_PERSON.test(message.content)) continue
    if (message.role === 'user') saying.clear()
    const turnId = message.role === 'assistant' ? message.core_turn_id : null
    const before = turnId ? saying.get(turnId) : undefined
    if (before) turns.splice(turns.lastIndexOf(before), 1)
    const whole = !before ? message : {
      ...message,
      content: [before.content, message.content].map((text) => text.trim()).filter(Boolean).join('\n\n'),
      ...(message.attachment_ids ? { attachment_ids: [...before.attachment_ids ?? [], ...message.attachment_ids] } : {}),
      ...(message.context_refs ? { context_refs: [...before.context_refs ?? [], ...message.context_refs] } : {}),
    }
    if (turnId) saying.set(turnId, whole)
    turns.push(whole)
  }
  return turns
}

const isWorkRow = (message: Pick<AgentMessage, 'role' | 'content'>): boolean => message.role === 'system' && message.content.startsWith(`{"kind":"${TURN_WORK_KIND}"`)

export function parseTurnWork(message: Pick<AgentMessage, 'role' | 'content'>): StoredWork | null {
  if (!isWorkRow(message)) return null
  try { return JSON.parse(message.content) as StoredWork } catch { return null }
}

/** The rows as a window gets them: a group of calls says whether it can be opened here, where Core has its journal. */
export function withOpenableWork<T extends AgentMessage>(db: DbInstance, messages: readonly T[]): T[] {
  const here = new Map<string, boolean>()
  return messages.map((message) => {
    const work = parseTurnWork(message)
    if (!work?.session || !work.seq) return message
    const session = work.session
    if (!here.has(session)) here.set(session, getSessionCursor(db, message.conversation_id, session) !== null)
    return here.get(session) ? { ...message, content: JSON.stringify({ ...work, canOpen: true }) } : message
  })
}

/** Where the calls of a group are, of one that is stored or of one that is open; null when no journal has them. */
export function workSpanOf(db: DbInstance, conversationId: string, workId: string): WorkSpan & { coreSessionId: string } | null {
  for (const { coreSessionId, piece } of liveTurnsOf(conversationId)) {
    if (coreSessionId && piece?.kind === 'work' && piece.id === workId && piece.firstSeq !== null) return { coreSessionId, first: piece.firstSeq, last: null, count: piece.work.calls }
  }
  const row = getAgentMessage(db, workId)
  const work = row?.conversation_id === conversationId ? parseTurnWork(row) : null
  return work?.session && work.seq ? { coreSessionId: work.session, first: work.seq[0], last: work.seq[1], count: work.calls } : null
}

function storeSaid({ db, importImage }: TranscriptPort, turn: TranscribedTurn, id: string, piece: Pick<SaidPiece, 'text' | 'startedAt' | 'image'>, endedAt: string): AgentMessage | null {
  // An image is copied once: its row has it already when the journal is read again.
  const stored = piece.image ? getAgentMessage(db, id) : undefined
  if (stored) return stored
  const attachmentId = piece.image ? importImage(piece.image.path) : null
  if (!piece.text && !attachmentId) return null
  return addAgentMessage(db, {
    id, conversationId: turn.conversationId, role: 'assistant', content: piece.text, turnOrigin: turn.origin, coreTurnId: turn.turnId,
    span: { startedAt: piece.startedAt, endedAt }, ...(attachmentId ? { attachmentIds: [attachmentId] } : {}),
  })
}

function storeWork(db: DbInstance, turn: TranscribedTurn, id: string, piece: { startedAt: string; seq: [number, number] | null }, work: TurnWork): AgentMessage {
  const content: StoredWork = { ...work, ...(turn.coreSessionId && piece.seq ? { session: turn.coreSessionId, seq: piece.seq } : {}) }
  return addAgentMessage(db, {
    id, conversationId: turn.conversationId, role: 'system', content: JSON.stringify(content), turnOrigin: turn.origin, coreTurnId: turn.turnId,
    span: { startedAt: piece.startedAt, endedAt: work.endedAt ?? piece.startedAt },
  })
}

const storedListeners = new Set<(conversationId: string) => void>()
/** Called each time that something an agent has finished saying or doing is stored. Returns the unsubscribe. */
export function onPieceStored(listener: (conversationId: string) => void): () => void {
  storedListeners.add(listener)
  return () => { storedListeners.delete(listener) }
}

/** Takes one change of a turn everywhere it goes. The caller owns the transaction. The row it stored, if any. */
export function transcribe(port: TranscriptPort, turn: TranscribedTurn, change: PieceChange, text: CallText = {}): AgentMessage | null {
  const { conversationId, turnId, origin } = turn
  const id = pieceIdOf(turn, change.piece.index)
  const input = change.change === 'worked' && change.call.endedAt === null ? toolInputPreview(text.input) : undefined
  liveTurnMoved(conversationId, turnId, id, change, input)
  if (change.change === 'grew') {
    port.send({ type: 'agent_stream', conversationId, turnId, origin, messageId: id, startedAt: change.piece.startedAt, offset: change.offset, delta: change.delta, timestamp: new Date().toISOString() })
    return null
  }
  let stored: AgentMessage | null = null
  if (change.change === 'worked') {
    const { call, work } = change
    const about = { conversationId, turnId, origin, workId: id, do: call.do, work: turn.coreSessionId ? { ...work, canOpen: true } : work, toolId: call.id }
    if (call.endedAt === null) port.send({ type: 'agent_tool', ...about, tool: call.tool, ...toolInputView(text.input), timestamp: call.startedAt })
    else port.send({ type: 'agent_tool_result', ...about, output: toolOutputView(text.output), ...(call.state === 'failed' || call.state === 'asked' ? { isError: true } : {}), timestamp: call.endedAt })
    if (change.closed) stored = storeWork(port.db, turn, id, change.piece, work)
  } else stored = 'work' in change ? storeWork(port.db, turn, id, change.piece, change.work) : storeSaid(port, turn, id, change.piece, change.endedAt)
  if (stored) {
    port.send({ type: 'agent_message', conversationId, message: withOpenableWork(port.db, [stored])[0], timestamp: new Date().toISOString() })
    for (const listener of storedListeners) {
      try { listener(conversationId) } catch (error) { console.warn('[agent-chat] a listener of what is stored failed:', error) }
    }
  }
  return stored
}

/**
 * Keeps what is still open of a turn of the person that nobody goes on following and that Core has not said is over (a
 * stop that it does not confirm, a host that fell). When Core says how it ended, the same row is written again with it.
 */
export function keepOpenPiece(port: TranscriptPort, turn: TranscribedTurn): void {
  const live = liveTurnOf(turn.conversationId, 'person')
  if (live?.turnId !== turn.turnId || !live.piece) return
  const { piece } = live, endedAt = new Date().toISOString()
  const stored = piece.kind === 'work'
    ? storeWork(port.db, turn, piece.id, { startedAt: piece.startedAt, seq: null }, { ...piece.work, endedAt })
    : storeSaid(port, turn, piece.id, { text: piece.text.trimEnd(), startedAt: piece.startedAt }, endedAt)
  if (stored) port.send({ type: 'agent_message', conversationId: turn.conversationId, message: stored, timestamp: endedAt })
}

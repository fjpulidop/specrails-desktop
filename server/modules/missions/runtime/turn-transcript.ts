/**
 * Where the pieces of a turn go (`agent-sessions/domain/turn-pieces.ts`): the closed ones, to the conversation, a row
 * each; the open one, to the live record; and all of it, to whoever is looking. The session projector writes the turns
 * that run in Core, and the mission manager the ones that do not.
 */
import { createHash } from 'crypto'
import { attachmentManager } from '../../../attachment-manager'
import type { DbInstance } from '../../../db'
import { passingFailure } from '../../../turn-failure'
import type { PieceChange, SaidPiece, TurnOrigin, TurnWork } from '../../agent-sessions'
import { addAgentMessage, getAgentMessage, type AgentMessage } from '../../agents/runtime/agent-store'
import { coreTurnInvocationId, getSessionCursor } from './agent-session-store'
import { filesShown, liveTextShows, liveTurnMoved, liveTurnOf, liveTurnsOf, picturesOfOpen, type ShownPictures } from './mission-live'
import { toolInputPreview, toolInputView, toolResultView } from './mission-tool-detail'
import { parseTurnWork, type StoredWork } from './turn-rows'
import type { WorkSpan } from './turn-work-calls'
import { attachedId } from './written-path'
import { givenFiles, pictureFile, writtenPictures } from './written-pictures'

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
  /** Copies an image into the conversation's attachments, and with it what the text that shows it says; its id, or null when it cannot be used. */
  importImage: (path: string, writtenAs?: string, filename?: string) => string | null
  /** The folders whose files the mission can show. Without them, a picture that a text shows by its path is only its name. */
  folders?: () => readonly string[]
}

/** Copies the images that a turn makes into the attachments of its conversation. */
export function imageImporter(conversationId: string, copy: (conversationId: string, path: string, writtenAs?: string, filename?: string) => string | null = (id, path, writtenAs, filename) => attachmentManager.importAgentGeneratedImage(id, path, writtenAs, filename)?.id ?? null): TranscriptPort['importImage'] {
  return (path, writtenAs, filename) => {
    try {
      const id = copy(conversationId, path, writtenAs, filename)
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

type AttachedFile = NonNullable<ReturnType<typeof attachmentManager.getAgentMeta>>
/** What a file of a conversation is; null when there is nothing of it. */
const fileOf = (conversationId: string, id: string): AttachedFile | null => { try { return attachmentManager.getAgentMeta(conversationId, id) } catch { return null } }

/** Whether a file of a conversation is a picture that a text shows by its path. */
export const isShownInText = (conversationId: string, id: string): boolean => fileOf(conversationId, id)?.writtenAs !== undefined

/** The rows as a window gets them: a message says what each of its files is, so that they have their place from the start. */
export function withFiles<T extends AgentMessage>(messages: readonly T[]): Array<T & { attachments?: AttachedFile[] }> {
  return messages.map((message) => message.attachment_ids.length ? { ...message, attachments: message.attachment_ids.flatMap((id) => fileOf(message.conversation_id, id) ?? []) } : message)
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

/** The pictures of a text that are in its row already. */
const picturesOfRow = (row: AgentMessage | undefined): ShownPictures =>
  new Map((row?.attachment_ids ?? []).map((id) => fileOf(row!.conversation_id, id)).flatMap((file) => file?.writtenAs ? [[file.writtenAs, file]] : []))

/** The pictures that a text shows by their path: the `known` ones, and what there is now where the others say. Each file is copied once. */
function picturesOf(text: string, known: ShownPictures, conversationId: string, { importImage, folders }: TranscriptPort): ShownPictures {
  try {
    const written = folders ? writtenPictures(text).filter((one) => !known.has(one)) : []
    if (!written.length) return known
    const inside = folders!()
    return new Map([...known, ...written.map((one) => {
      // One that is attached already is copied too: it can be of the message that the person sent it with.
      const attached = attachedId(one), its = attached ? fileOf(conversationId, attached) : null
      const file = its ? attachmentManager.getAgentFilePath(conversationId, its.id) : attached ? null : pictureFile(one, inside)
      const id = file && (!its || its.mimeType.startsWith('image/')) ? importImage(file, one, its?.filename) : null
      return [one, id ? fileOf(conversationId, id) : null] as const
    })])
  } catch (error) {
    console.warn(`[agent-chat] the pictures of a text could not be looked for (${conversationId}): ${error instanceof Error ? error.message : String(error)}`)
    return known
  }
}

/** The attached files that a text gives and are not pictures: they go with it, as they are. */
const filesGiven = (text: string, conversationId: string): string[] =>
  givenFiles(text).filter((id) => fileOf(conversationId, id)?.mimeType.startsWith('image/') === false)

/** `shown`: the pictures that were found while it was written. */
function storeSaid(port: TranscriptPort, turn: TranscribedTurn, id: string, piece: Pick<SaidPiece, 'text' | 'startedAt' | 'image'>, endedAt: string, shown?: ShownPictures): AgentMessage | null {
  // What is copied is copied once: its row has it already when the journal is read again.
  const stored = getAgentMessage(port.db, id)
  if (piece.image && stored) return stored
  const generated = piece.image ? port.importImage(piece.image.path) : null
  // The ones that were not there when they were written are looked for once more.
  const known = new Map([...[...shown ?? []].filter(([, file]) => file), ...picturesOfRow(stored)])
  const attachmentIds = generated ? [generated] : [...new Set([...stored?.attachment_ids ?? [], ...filesShown(picturesOf(piece.text, known, turn.conversationId, port)).map(({ id: fileId }) => fileId), ...filesGiven(piece.text, turn.conversationId)])]
  if (!piece.text && !attachmentIds.length) return null
  return addAgentMessage(port.db, {
    id, conversationId: turn.conversationId, role: 'assistant', content: piece.text, turnOrigin: turn.origin, coreTurnId: turn.turnId,
    span: { startedAt: piece.startedAt, endedAt }, attachmentIds,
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
  // What an engine says when it cannot answer comes whole, as if the agent said it, right before the turn fails with it (`ended`).
  // It is told when it closes, or with what comes after it, if it was the agent.
  if (change.change === 'grew' && change.offset === 0 && passingFailure({ error: change.delta })) return null
  const { conversationId, turnId, origin } = turn
  const id = pieceIdOf(turn, change.piece.index)
  const input = change.change === 'worked' && change.call.endedAt === null ? toolInputPreview(text.input) : undefined
  const shown = picturesOfOpen(conversationId, turnId, id)
  // A picture is looked for with the words that end it: it is seen, or known not to be there, as soon as it is written.
  const pictures = change.change === 'grew' && change.delta.includes(')') && change.piece.text.includes('![')
    ? picturesOf(change.piece.text, shown ?? picturesOfRow(getAgentMessage(port.db, id)), conversationId, port) : shown
  liveTurnMoved(conversationId, turnId, id, change, input)
  if (pictures?.size) liveTextShows(conversationId, turnId, id, pictures)
  if (change.change === 'grew') {
    port.send({ type: 'agent_stream', conversationId, turnId, origin, messageId: id, startedAt: change.piece.startedAt, offset: change.offset, delta: change.delta, ...(pictures?.size && pictures !== shown ? { attachments: filesShown(pictures) } : {}), timestamp: new Date().toISOString() })
    return null
  }
  if (change.change === 'withdrawn') {
    port.send({ type: 'agent_message_withdrawn', conversationId, turnId, origin, messageId: id, timestamp: new Date().toISOString() })
    return null
  }
  let stored: AgentMessage | null = null
  if (change.change === 'worked') {
    const { call, work } = change
    const about = { conversationId, turnId, origin, workId: id, do: call.do, work: turn.coreSessionId ? { ...work, canOpen: true } : work, toolId: call.id }
    if (call.endedAt === null) port.send({ type: 'agent_tool', ...about, tool: call.tool, ...toolInputView(text.input), timestamp: call.startedAt })
    else port.send({ type: 'agent_tool_result', ...about, ...toolResultView(call.state, text.output), timestamp: call.endedAt })
    if (change.closed) stored = storeWork(port.db, turn, id, change.piece, work)
  } else stored = 'work' in change ? storeWork(port.db, turn, id, change.piece, change.work) : storeSaid(port, turn, id, change.piece, change.endedAt, shown)
  if (stored) {
    port.send({ type: 'agent_message', conversationId, message: withFiles(withOpenableWork(port.db, [stored]))[0], timestamp: new Date().toISOString() })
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
    : storeSaid(port, turn, piece.id, { text: piece.text.trimEnd(), startedAt: piece.startedAt }, endedAt, piece.pictures)
  if (stored) port.send({ type: 'agent_message', conversationId: turn.conversationId, message: withFiles([stored])[0], timestamp: endedAt })
}

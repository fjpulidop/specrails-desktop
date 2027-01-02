/**
 * What a conversation draws, from top to bottom: its rows and what is still open of the turns that run, one list in the
 * order of their time, each thing with its place in its turn. What is open has the key of the row that it becomes, and a
 * message that waited that of its row, so each goes on being the same element. Pure.
 */
import { parseTimestampMs } from '../../../lib/relative-time'
import type { AgentMessage } from './agent-api'
import { rowOfPiece, type AgentConvLive, type LivePiece, type LiveTurn } from './live-store'
import { turnRowOf } from './turn-work'

export interface TranscriptItem {
  key: string
  row: AgentMessage
  /** More may come to it: its row is not written yet. */
  isOpen: boolean
  /** Its turn runs. */
  isLive: boolean
  /** What is above it: nothing, the words that go with this work, another piece of its turn, or something else. */
  gap: 'none' | 'work' | 'piece' | 'turn'
  /** The first thing of its turn. */
  begins: boolean
  /** The last thing said in a turn that is over. */
  ends: boolean
}

/**
 * System rows that are records: they draw nothing. `spec-framing.committed`: kept in sync with
 * server/modules/missions/runtime/agent-spec-framing.ts. `mission-plan`: the agent's plan of work, which has its own
 * place in the composer (MissionPlanPill).
 */
const SILENT_KINDS = new Set<unknown>(['spec-framing.committed', 'mission-plan'])
const kinds = new WeakMap<AgentMessage, unknown>()

/** What a system row is. */
function kindOf(row: AgentMessage): unknown {
  if (row.role !== 'system' || !row.content.startsWith('{')) return undefined
  if (!kinds.has(row)) {
    let kind: unknown
    try { kind = (JSON.parse(row.content) as { kind?: unknown }).kind } catch { /* it is not a record */ }
    kinds.set(row, kind)
  }
  return kinds.get(row)
}

const isSilent = (row: AgentMessage): boolean => SILENT_KINDS.has(kindOf(row))
/** The line of what a Spec that is built alone waits for. */
const isWait = (row: AgentMessage): boolean => kindOf(row) === 'rail-wait'

/**
 * A `user` row that Specrails wrote itself, not the person: its first reference is `{ kind: 'system-briefing', id: <turn key> }`
 * (server: agent-chat-manager). The key of the turn, or null for a message that the person wrote.
 */
export function automaticTurnKey({ role, context_refs }: { role: string } & Pick<AgentMessage, 'context_refs'>): string | null {
  const first = role === 'user' ? (context_refs ?? [])[0] as { kind?: unknown; id?: unknown } | undefined : undefined
  return first?.kind === 'system-briefing' && typeof first.id === 'string' && first.id ? first.id : null
}

/** It has something to read: what somebody said, or a card. Not a record, nor the lines of what the agent did, how it ended or what it waits for. */
export const isToRead = (row: AgentMessage): boolean => !isSilent(row) && !isWait(row) && !turnRowOf(row)

/** The last thing to read of a conversation, which is what can be answered. */
export function lastToRead(rows: readonly AgentMessage[]): AgentMessage | null {
  for (let i = rows.length - 1; i >= 0; i--) if (isToRead(rows[i])) return rows[i]
  return null
}

const LANES = ['turn', 'background'] as const
/** The row of a piece is the same object while the piece is. */
const open = new WeakMap<LivePiece, AgentMessage>()

function openRow(conversationId: string, turn: LiveTurn, piece: LivePiece): AgentMessage {
  const row = open.get(piece) ?? rowOfPiece(conversationId, turn, piece)
  open.set(piece, row)
  return row
}

const LOCAL = 'local-u-'
const keyOf = (row: AgentMessage): string => row.queue_id ?? (row.id.startsWith(LOCAL) ? row.id.slice(LOCAL.length) : row.id)

function gapOf(row: AgentMessage, above: AgentMessage | undefined): TranscriptItem['gap'] {
  if (!above) return 'none'
  if (!row.core_turn_id || above.core_turn_id !== row.core_turn_id) return 'turn'
  return above.role === 'assistant' && turnRowOf(row)?.kind === 'turn-work' ? 'work' : 'piece'
}

export function transcriptItems(conversationId: string, rows: readonly AgentMessage[], live: AgentConvLive): TranscriptItem[] {
  const drawn = rows.filter((row) => !isSilent(row) && !live.waiting.has(row.id))
  const pieces = new Set<AgentMessage>()
  for (const lane of LANES) {
    const piece = live[lane]?.piece
    if (!piece || live.waiting.has(piece.id) || rows.some((row) => row.id === piece.id)) continue
    const row = openRow(conversationId, live[lane]!, piece)
    const at = parseTimestampMs(piece.startedAt)
    let place = drawn.length
    while (place > 0 && parseTimestampMs(drawn[place - 1].created_at) > at) place--
    drawn.splice(place, 0, row)
    pieces.add(row)
  }
  // What Specrails asked again and again while the agent could not answer is asked once: the last time.
  let next: AgentMessage | undefined
  for (let i = drawn.length - 1; i >= 0; i--) {
    if (isWait(drawn[i])) continue
    if (next && automaticTurnKey(next) && automaticTurnKey(drawn[i])) drawn.splice(i, 1)
    else next = drawn[i]
  }

  const isLive = (row: AgentMessage): boolean => LANES.some((lane) => live[lane] !== null && live[lane].id === row.core_turn_id)
  // A turn of the person's can be tried again with another id: for them it goes on.
  const since = live.isStreaming && live.startedAt ? parseTimestampMs(live.startedAt) : Infinity
  const goesOn = (row: AgentMessage): boolean => isLive(row) || ((row.turn_origin ?? 'user') === 'user' && parseTimestampMs(row.created_at) >= since)

  const last = new Map<string, AgentMessage>()
  for (const row of drawn) if (row.role === 'assistant' && row.core_turn_id) last.set(row.core_turn_id, row)
  const begun = new Set<string>()
  const keys = new Set<string>()
  return drawn.map((row, index) => {
    const turn = row.core_turn_id
    const begins = !turn || !begun.has(turn)
    if (turn) begun.add(turn)
    const key = keys.has(keyOf(row)) ? row.id : keyOf(row)
    keys.add(key)
    return {
      key,
      row,
      isOpen: pieces.has(row),
      isLive: isLive(row),
      gap: gapOf(row, drawn[index - 1]),
      begins,
      ends: row.role === 'assistant' && (!turn || last.get(turn) === row) && !goesOn(row),
    }
  })
}

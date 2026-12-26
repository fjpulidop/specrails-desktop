/**
 * How a turn is told, as the server tells one: each thing the agent says is a message of its own, with its id and the
 * moment it began, and the calls between two of them are one line of work.
 */
import type { AgentLive, AgentMessage } from '../../features/missions/lib/agent-api'
import type { TurnEnd, TurnWork, WorkKind } from '../../features/missions/lib/turn-work'

const KINDS: Record<string, WorkKind> = { Read: 'read', Grep: 'search', Edit: 'edit', Write: 'edit', Bash: 'run' }

interface Said { kind: 'said'; id: string; startedAt: string; text: string }
interface Work {
  kind: 'work'; id: string; startedAt: string; work: TurnWork
  /** What is over, by kind: the files that were read or edited, and each call of the rest. */
  did: Map<WorkKind, Set<string>>
  now: { toolId: string; tool: string; do: WorkKind; input: string; startedAt: string } | null
}

export interface TurnVoice {
  /** More of what it says. */
  word(delta: string): void
  /** It calls a tool. What it returns tells that the call is over. */
  call(tool: string, input: string): (output: string) => void
  /** What it was saying or doing is over and stays written. */
  close(): void
  /** The turn is over. `isStopped`: it did not end by itself, and the conversation says so. */
  end(isStopped: boolean): void
  /** For a screen that opens in the middle. */
  live(): AgentLive
}

type Kept = Pick<AgentMessage, 'id' | 'role' | 'content' | 'created_at' | 'core_turn_id'>
/** `keep`: writes a message in the conversation. `tell`: whoever looks at it hears of what happens. */
export function turnVoice(conversationId: string, { id: turnId, startedAt }: { id: string; startedAt: string }, keep: (row: Kept) => AgentMessage, tell: (news: { type: string } & Record<string, unknown>) => void): TurnVoice {
  const now = (): string => new Date().toISOString()
  const whose = { conversationId, turnId, origin: 'user' }, said: AgentMessage[] = []
  let open: Said | Work | null = null, pieces = 0
  const begins = () => ({ id: `${turnId}-${++pieces}`, startedAt: now() })
  const saying = (): Said => {
    if (open?.kind === 'said') return open
    voice.close()
    return open = { kind: 'said', ...begins(), text: '' }
  }
  const working = (): Work => {
    if (open?.kind === 'work') return open
    voice.close()
    const piece = begins()
    return open = { kind: 'work', ...piece, did: new Map(), now: null, work: { kind: 'turn-work', turnId, startedAt: piece.startedAt, endedAt: null, calls: 0, running: 0, failed: 0, asked: 0, did: [] } }
  }
  /** The call that runs, if any, ends. */
  const callEnds = (piece: Work): void => {
    const { now: call, did, work } = piece
    if (!call) return
    piece.now = null
    work.running--
    did.set(call.do, (did.get(call.do) ?? new Set()).add(call.do === 'read' || call.do === 'edit' ? call.input : call.toolId))
    work.did = [...did].map(([kind, { size }]) => ({ do: kind, n: size }))
  }

  const voice: TurnVoice = {
    word(delta) {
      const piece = saying(), offset = piece.text.length
      piece.text += delta
      tell({ type: 'agent_stream', ...whose, messageId: piece.id, startedAt: piece.startedAt, offset, delta })
    },
    call(tool, input) {
      const piece = working(), { work } = piece, kind = KINDS[tool] ?? 'app', toolId = `${piece.id}-${++work.calls}`
      const moved = (type: string, more: object): void => tell({ type, ...whose, workId: piece.id, do: kind, work: structuredClone(work), toolId, ...more })
      work.running++
      piece.now = { toolId, tool, do: kind, input, startedAt: now() }
      moved('agent_tool', { tool, input, detail: input })
      return output => {
        callEnds(piece)
        moved('agent_tool_result', { output })
      }
    },
    close() {
      const piece = open
      open = null
      if (!piece) return
      // Nothing goes on running in what is over.
      if (piece.kind === 'work') callEnds(piece)
      const row = { id: piece.id, core_turn_id: turnId, created_at: piece.startedAt }
      const message = keep(piece.kind === 'said'
        ? { ...row, role: 'assistant', content: piece.text }
        : { ...row, role: 'system', content: JSON.stringify({ ...piece.work, endedAt: now() }) })
      if (piece.kind === 'said') said.push(message)
      tell({ type: 'agent_message', conversationId, message })
    },
    end(isStopped) {
      voice.close()
      tell({ type: 'agent_done', conversationId, coreTurnId: turnId, messageId: said[said.length - 1]?.id, fullText: said.map(({ content }) => content).join('\n\n') })
      if (!isStopped) return
      const end: TurnEnd = { kind: 'turn-end', turnId, status: 'stopped', code: 'stopped', startedAt, endedAt: now() }
      const { id, created_at } = keep({ id: `${turnId}-end`, role: 'system', core_turn_id: turnId, created_at: end.endedAt!, content: JSON.stringify(end) })
      tell({ type: 'agent_system_row', conversationId, messageId: id, timestamp: created_at, ...end })
    },
    live() {
      const piece = open
      return {
        isStreaming: true, startedAt, streamingText: piece?.kind === 'said' ? piece.text : '',
        turn: {
          id: turnId, origin: 'user', startedAt,
          piece: piece && (piece.kind === 'said'
            ? { kind: 'said', id: piece.id, startedAt: piece.startedAt }
            : { kind: 'work', id: piece.id, startedAt: piece.startedAt, work: structuredClone(piece.work), now: piece.now }),
        },
      }
    },
  }
  return voice
}

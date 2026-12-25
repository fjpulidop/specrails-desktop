/**
 * How a turn is told, as the server tells one: each thing the agent says is a message of its own, with its id and the
 * moment it began, and the calls between two of them are one line of work.
 */
import type { AgentLive, AgentMessage } from '../../features/missions/lib/agent-api'
import type { TurnWork, WorkKind } from '../../features/missions/lib/turn-work'
import { broadcast } from './live'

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
  /** The turn is over. */
  end(): void
  /** For a screen that opens in the middle. */
  live(): AgentLive
}

/** `keep`: writes a message in the conversation. */
export function turnVoice(conversationId: string, turnId: string, keep: (row: Pick<AgentMessage, 'id' | 'role' | 'content' | 'created_at' | 'core_turn_id'>) => AgentMessage): TurnVoice {
  const now = (): string => new Date().toISOString()
  const startedAt = now(), whose = { conversationId, turnId, origin: 'user' }, said: AgentMessage[] = []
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

  const voice: TurnVoice = {
    word(delta) {
      const piece = saying(), offset = piece.text.length
      piece.text += delta
      broadcast({ type: 'agent_stream', ...whose, messageId: piece.id, startedAt: piece.startedAt, offset, delta })
    },
    call(tool, input) {
      const piece = working(), { work } = piece, kind = KINDS[tool] ?? 'app', toolId = `${piece.id}-${++work.calls}`
      const tell = (type: string, more: object): void => broadcast({ type, ...whose, workId: piece.id, do: kind, work: structuredClone(work), toolId, ...more })
      work.running++
      piece.now = { toolId, tool, do: kind, input, startedAt: now() }
      tell('agent_tool', { tool, input, detail: input })
      return output => {
        work.running--
        piece.now = null
        piece.did.set(kind, (piece.did.get(kind) ?? new Set()).add(kind === 'read' || kind === 'edit' ? input : toolId))
        work.did = [...piece.did].map(([of, { size }]) => ({ do: of, n: size }))
        tell('agent_tool_result', { output })
      }
    },
    close() {
      const piece = open
      open = null
      if (!piece) return
      const row = { id: piece.id, core_turn_id: turnId, created_at: piece.startedAt }
      const message = keep(piece.kind === 'said'
        ? { ...row, role: 'assistant', content: piece.text }
        : { ...row, role: 'system', content: JSON.stringify({ ...piece.work, endedAt: now() }) })
      if (piece.kind === 'said') said.push(message)
      broadcast({ type: 'agent_message', conversationId, message })
    },
    end() {
      voice.close()
      broadcast({ type: 'agent_done', conversationId, coreTurnId: turnId, messageId: said[said.length - 1]?.id, fullText: said.map(({ content }) => content).join('\n\n') })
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

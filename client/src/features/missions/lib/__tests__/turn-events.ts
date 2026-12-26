import type { TurnWork, WorkKind } from '../turn-work'

/** What the server sends to a window along a turn, one event at a time (server/modules/missions/runtime/turn-transcript.ts). */
export function turnEvents(send: (message: unknown) => void, conversationId: string, turnId = 'turn-1', origin: 'user' | 'subagent' | 'system' = 'user') {
  const began = new Map<string, string>()
  const written = new Map<string, string>()
  const groups = new Map<string, TurnWork>()
  let last = 0
  const now = (): string => new Date(last = Math.max(Date.now(), last + 1)).toISOString()
  const beginOf = (id: string): string => {
    const at = began.get(id) ?? now()
    began.set(id, at)
    return at
  }
  const base = { conversationId, turnId, origin }
  const row = (id: string, role: 'assistant' | 'system', content: string) =>
    ({ id, conversation_id: conversationId, role, content, core_turn_id: turnId, turn_origin: origin, created_at: beginOf(id) })
  const count = (group: TurnWork, kind: WorkKind): void => {
    const known = group.did.find((one) => one.do === kind)
    if (known) known.n++
    else group.did.push({ do: kind, n: 1 })
  }
  return {
    /** More of what a piece says. */
    say(delta: string, id = `${turnId}:1`, more: object = {}): void {
      const text = written.get(id) ?? ''
      written.set(id, text + delta)
      send({ type: 'agent_stream', ...base, messageId: id, startedAt: beginOf(id), offset: text.length, delta, ...more, timestamp: now() })
    },
    /** A piece is closed: its row. */
    close(id = `${turnId}:1`, content = written.get(id) ?? '', more: object = {}): void {
      send({ type: 'agent_message', conversationId, message: { ...row(id, 'assistant', content), ...more }, timestamp: now() })
    },
    /** What was being written was the error of the provider: it goes, without a row. */
    withdraw(id = `${turnId}:1`): void {
      send({ type: 'agent_message_withdrawn', ...base, messageId: id, timestamp: now() })
    },
    call(toolId: string, tool: string, { input, kind = 'tool', id = `${turnId}:work`, ...more }: { input?: string; kind?: WorkKind; id?: string; detail?: string } = {}): void {
      const group = groups.get(id) ?? { kind: 'turn-work', turnId, startedAt: beginOf(id), endedAt: null, calls: 0, running: 0, failed: 0, asked: 0, did: [], canOpen: true }
      groups.set(id, group)
      group.calls++
      group.running++
      if (kind === 'agent') group.agents = { failed: 0, ...group.agents, calls: (group.agents?.calls ?? 0) + 1, running: (group.agents?.running ?? 0) + 1 }
      send({ type: 'agent_tool', ...base, workId: id, do: kind, work: structuredClone(group), tool, toolId, ...(input ? { input } : {}), ...more, timestamp: now() })
    },
    result(toolId: string, output: string, { kind = 'tool', id = `${turnId}:work`, isError = false }: { kind?: WorkKind; id?: string; isError?: boolean } = {}): void {
      const group = groups.get(id)!
      group.running--
      if (isError) group.failed++
      else count(group, kind)
      if (kind === 'agent') group.agents = { ...group.agents!, running: group.agents!.running - 1, failed: group.agents!.failed + Number(isError) }
      send({ type: 'agent_tool_result', ...base, workId: id, do: kind, work: structuredClone(group), toolId, output, ...(isError ? { isError } : {}), timestamp: now() })
    },
    closeWork(id = `${turnId}:work`): void {
      const group = groups.get(id)!
      group.endedAt = now()
      send({ type: 'agent_message', conversationId, message: row(id, 'system', JSON.stringify(group)), timestamp: now() })
    },
    /** The turn ends by itself, with its last piece closed. */
    done(): void {
      send({ type: 'agent_done', conversationId, fullText: [...written.values()].join('\n\n'), coreTurnId: turnId, timestamp: now() })
      send({ type: 'agent_live', conversationId, live: false, timestamp: now() })
    },
  }
}

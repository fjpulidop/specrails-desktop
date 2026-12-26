/** How the rows of a turn are read: what its agent said, its groups of calls and how it ended. */
import type { TurnWork } from '../../agent-sessions'
import type { AgentMessage } from '../../agents/runtime/agent-store'

export const TURN_WORK_KIND = 'turn-work'
/** What is stored of a group of calls: never a command, a path or an output. `seq`: where they are in the journal of `session`. */
export interface StoredWork extends TurnWork { session?: string; seq?: [number, number] }

/** The rows that only tell the person what a turn did and how it ended. */
export const TELLS_THE_PERSON = /^\{"kind":"turn-(work|end)"/

const STOPPED_BY_THE_PERSON = /^\{"kind":"turn-end".*"code":"stopped"/
/** What an agent has to know of a request that was stopped before a word was said of it, or it takes it for one that waits. */
const NOT_PENDING = 'The person stopped the agent before it answered this. It is not pending.'

/** Whether the last turn there was is one that the person stopped, and nothing has been said since. */
export function isLastStopped(messages: ReadonlyArray<{ role: string; content: string }>): boolean {
  const last = messages.filter(({ role, content }) => role !== 'system' || content.startsWith('{"kind":"turn-end"')).at(-1)
  return last?.role === 'system' && STOPPED_BY_THE_PERSON.test(last.content)
}

/**
 * The messages as whoever writes history for an agent takes them: all that a turn said between two messages of the person
 * is one, in the place of the last of it. So the same turns fill the same room, however many things were said in each.
 */
export function asTurns<T extends { role: string; content: string } & Partial<Pick<AgentMessage, 'core_turn_id' | 'attachment_ids' | 'context_refs'>>>(messages: readonly T[]): T[] {
  const turns: T[] = []
  const saying = new Map<string, T>()
  for (const message of messages) {
    if (message.role === 'system' && TELLS_THE_PERSON.test(message.content)) {
      if (turns.at(-1)?.role === 'user' && STOPPED_BY_THE_PERSON.test(message.content)) turns.push({ ...message, content: NOT_PENDING })
      continue
    }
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

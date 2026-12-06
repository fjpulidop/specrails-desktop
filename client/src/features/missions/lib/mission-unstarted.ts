import type { AgentConversation } from './agent-api'

/**
 * A mission nobody has written in yet: no messages, no agent session and not a
 * branch of another one (those open on their source's transcript). It reads as
 * the new-mission screen, so its project can still be chosen. Requiring no
 * session keeps a mission whose messages are still loading from flashing it.
 */
export function isUnstartedMission(active: Pick<AgentConversation, 'session_id' | 'forkSource'> | null, messageCount: number, streaming: boolean): boolean {
  if (!active) return true
  return messageCount === 0 && !streaming && !active.session_id && !active.forkSource
}

/** What the person says to a mission: pure rules shared by the composer, the sending and the transcript. */
import { parseTimestampMs } from '../../../lib/relative-time'
import type { AgentConversation, AgentMessage } from './agent-api'

/**
 * What they add while its agent works reaches the turn that runs, at its next step, instead of waiting for the next one:
 * in a mission of a project the agent defines and builds with them, and it is about that. The server decides the same.
 */
export const takesWhatIsAdded = (mission: Pick<AgentConversation, 'pinned_project_id'> | null): boolean => !!mission?.pinned_project_id

/** What a message asks was decided after it by another way than the conversation (`answeredAt`, in ms): it is asked no more. */
export const isAnsweredSince = (message: Pick<AgentMessage, 'created_at'>, answeredAt: number | undefined): boolean =>
  answeredAt !== undefined && parseTimestampMs(message.created_at) < answeredAt

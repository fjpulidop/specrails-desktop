import { requestOpenMission } from '../../../../lib/mission-events'
import { createAgentConversation } from '../../../missions/lib/agent-api'
import type { SpecMode, SpecRecord } from '../../lib/spec-record'
import { specApi } from '../../lib/spec-record-api'

/**
 * The conversation a Spec is built in: the one that defined it, the one it is shown in,
 * or, for a Spec that never had one (written by hand, or from before conversations
 * defined them), a new one pinned to its project that holds only the Spec and has its name.
 */
async function conversationForSpec(projectId: string, record: Pick<SpecRecord, 'conversationId' | 'title'>, shownIn?: string | null): Promise<string> {
  return record.conversationId ?? shownIn ?? (await createAgentConversation({ pinnedProjectId: projectId, title: record.title })).id
}

/**
 * Starts to build a Spec in its conversation, or goes on, and answers the one that builds it: when its own
 * cannot (it was archived, or another computer has it) the server gives it a new one.
 */
export async function startInConversation(projectId: string, record: Pick<SpecRecord, 'id' | 'conversationId' | 'title'>, mode: SpecMode, shownIn?: string | null): Promise<string> {
  const conversation = await conversationForSpec(projectId, record, shownIn)
  return (await specApi.start(projectId, record.id, mode, conversation)).record.conversationId ?? conversation
}

export const openConversation = (conversationId: string): void => requestOpenMission(conversationId)

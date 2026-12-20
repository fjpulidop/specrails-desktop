import { requestOpenMission } from '../../../../lib/mission-events'
import { createAgentConversation } from '../../../missions/lib/agent-api'
import type { SpecRecord } from '../../lib/spec-record'

/**
 * The conversation a Spec is built in: the one that defined it, the one it is shown in,
 * or, for a Spec that never had one (written by hand, or from before conversations
 * defined them), a new one pinned to its project that holds only the Spec.
 */
export async function conversationForSpec(projectId: string, record: Pick<SpecRecord, 'conversationId'>, shownIn?: string | null): Promise<string> {
  return record.conversationId ?? shownIn ?? (await createAgentConversation({ pinnedProjectId: projectId })).id
}

export const openConversation = (conversationId: string): void => requestOpenMission(conversationId)

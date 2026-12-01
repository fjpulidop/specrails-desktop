import i18n from '../../../lib/i18n'
import { requestOpenMission } from '../../../lib/mission-events'
import { createAgentConversation } from './agent-api'
import { readLastTierLevel } from './agent-chat-storage'

/**
 * Add project ▸ "Talk it through in a mission": a mission with no project whose
 * agent opens by asking for the goal. From there the agent finds (or creates)
 * the repositories and proposes the project as a workspace plan.
 */
export async function startWorkspaceMission(): Promise<string> {
  const created = await createAgentConversation({
    pinnedProjectId: null,
    tierLevel: readLastTierLevel(),
    opening: { kind: 'workspace', text: i18n.t('agent:workspaceMission.opening') },
  })
  requestOpenMission(created.id)
  return created.id
}

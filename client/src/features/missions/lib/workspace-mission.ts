import i18n from '../../../lib/i18n'
import { requestOpenMission } from '../../../lib/mission-events'
import { createAgentConversation, sendAgentMessage } from './agent-api'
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

/**
 * Add project ▸ "New project": a mission in the project that was just created. With an idea,
 * the idea is its first message and the agent starts defining what to build; without one the
 * mission waits for the person.
 */
export async function startProjectMission(projectId: string, idea: string): Promise<string> {
  const created = await createAgentConversation({ pinnedProjectId: projectId, tierLevel: readLastTierLevel() })
  requestOpenMission(created.id)
  if (idea.trim()) await sendAgentMessage(created.id, idea.trim())
  return created.id
}

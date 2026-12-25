/**
 * Ties the missions to the Intents defined in them. Whoever reads an Intent learns whether its agent is at work and can
 * have it told something, and a turn of that agent begins with what the person did on the card.
 */
import type { DbInstance } from './db'
import { getAgentConversation } from './modules/agents/runtime/agent-store'
import type { BuildEnv } from './modules/harness/runtime/build-service'
import { setDefiningHost } from './modules/harness/runtime/harness-hosts'
import { newsForTurn, newsWereRead } from './modules/harness/runtime/intent-news'
import { turnEnded } from './modules/harness/runtime/intent-reading'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { getAgentInput } from './modules/missions/runtime/agent-input-store'
import { personWroteSince } from './modules/missions/runtime/person-messages'
import { bindTurnNews } from './modules/missions/runtime/turn-news'

export interface DefiningTies {
  db: DbInstance
  missions: Pick<AgentChatManager, 'isBusy' | 'startAutomaticTurn'>
  /** Null: the project is not loaded. */
  envFor: (projectId: string) => BuildEnv | null
}

/** Returns whom to tell that a turn of a mission ended, and whether it got to its end. */
export function tieDefining({ db, missions, envFor }: DefiningTies): (conversationId: string, gotToTheEnd: boolean) => void {
  const envOf = (conversationId: string): BuildEnv | null => {
    const project = getAgentConversation(db, conversationId)?.pinned_project_id
    return project ? envFor(project) : null
  }
  setDefiningHost({
    busy: conversationId => missions.isBusy(conversationId),
    takesMessages: conversationId => {
      const mission = getAgentConversation(db, conversationId)
      return Boolean(mission && !mission.deleted_at && !mission.archivedAt && !mission.elsewhere)
    },
    tell: async (conversationId, text, key) => await missions.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }) === 'started',
    isWaiting: (conversationId, key) => getAgentInput(db, conversationId, key)?.status === 'pending',
    wroteSince: (conversationId, ms) => personWroteSince(db, conversationId, ms),
  })
  bindTurnNews(conversationId => { const env = envOf(conversationId); return env ? newsForTurn(env, conversationId) : '' })
  return (conversationId, gotToTheEnd) => {
    turnEnded(conversationId)
    try { const env = envOf(conversationId); if (env) newsWereRead(env, conversationId, gotToTheEnd) }
    catch (error) { console.error(`[harness] what the agent of ${conversationId} was told could not be noted:`, error) }
  }
}

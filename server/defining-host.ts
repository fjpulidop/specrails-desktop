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
import { restNews, restNotWritten, restTakenBack } from './modules/harness/runtime/rest-service'
import type { AgentChatManager } from './modules/missions/runtime/agent-chat-manager'
import { getAgentInput } from './modules/missions/runtime/agent-input-store'
import { lastTurnCut } from './modules/missions/runtime/last-turn-failure'
import { personWroteSince } from './modules/missions/runtime/person-messages'
import { bindTurnNews } from './modules/missions/runtime/turn-news'
import type { SpecRecord } from './modules/specs/domain/spec-record'

export interface DefiningTies {
  db: DbInstance
  missions: Pick<AgentChatManager, 'isBusy' | 'startAutomaticTurn' | 'sendMessage' | 'networkWait' | 'controlNetworkWait'>
  /** Null: the project is not loaded. */
  envFor: (projectId: string) => BuildEnv | null
  /** Nothing is written in this Spec, and it is shown in another way: every window is told. */
  moved: (projectId: string, record: SpecRecord) => void
}
/** Whom to tell of the turns of the missions. */
export interface DefiningTurns {
  /** One ended. `gotToTheEnd`: nobody cut it. */
  ended: (conversationId: string, gotToTheEnd: boolean) => void
  /** Something that waited in the queue of one will not be said. */
  takenBack: (conversationId: string) => void
}

/** A turn that ended still holds its mission for a moment, and the next one that waits in the queue begins then: it is looked at this often, and this many times. */
const REST_LOOK = { everyMs: 500, times: 10 }

export function tieDefining({ db, missions, envFor, moved }: DefiningTies): DefiningTurns {
  const projectOf = (conversationId: string): string | null | undefined => getAgentConversation(db, conversationId)?.pinned_project_id
  const envOf = (conversationId: string): BuildEnv | null => {
    const project = projectOf(conversationId)
    return project ? envFor(project) : null
  }
  const tell = (conversationId: string, records: readonly SpecRecord[]): void => { const project = projectOf(conversationId); if (project) for (const record of records) moved(project, record) }
  /** What was asked for in a mission and is not written says why, once nothing is at work in it. */
  const lookAtRest = (conversationId: string, times = REST_LOOK.times): void => {
    setTimeout(() => {
      try {
        if (missions.isBusy(conversationId)) { if (times > 1) lookAtRest(conversationId, times - 1); return }
        const env = envOf(conversationId)
        if (env) tell(conversationId, restNotWritten(env, conversationId, () => missions.networkWait(conversationId) ? 'network' : lastTurnCut(db, conversationId) ?? 'unfinished'))
      } catch (error) { console.error(`[harness] what was asked for in ${conversationId} could not be looked at:`, error) }
    }, REST_LOOK.everyMs).unref()
  }
  setDefiningHost({
    busy: conversationId => missions.isBusy(conversationId),
    takesMessages: conversationId => {
      const mission = getAgentConversation(db, conversationId)
      return Boolean(mission && !mission.deleted_at && !mission.archivedAt && !mission.elsewhere)
    },
    tell: async (conversationId, text, key) => await missions.startAutomaticTurn(conversationId, text, { turnKey: key, label: 'Specrails' }) === 'started',
    ask: (conversationId, text, key, from) => {
      missions.sendMessage(conversationId, text, { ...from, queueId: key, deliveryMode: 'queue' }).catch((error: unknown) => console.error(`[harness] what the person asked for in ${conversationId} could not be said:`, error))
      return getAgentInput(db, conversationId, key) !== undefined
    },
    isWaiting: (conversationId, key) => getAgentInput(db, conversationId, key)?.status === 'pending',
    isTakenBack: (conversationId, key) => getAgentInput(db, conversationId, key)?.status === 'cancelled',
    goOn: conversationId => missions.networkWait(conversationId) !== null && missions.controlNetworkWait(conversationId, 'resume').ok,
    wroteSince: (conversationId, ms) => personWroteSince(db, conversationId, ms),
  })
  bindTurnNews(conversationId => {
    const env = envOf(conversationId)
    if (!env) return ''
    const news = newsForTurn(env, conversationId), { text, again } = restNews(env, conversationId)
    tell(conversationId, again)
    return [news, text].filter(Boolean).join('\n\n')
  })
  return {
    ended: (conversationId, gotToTheEnd) => {
      turnEnded(conversationId)
      lookAtRest(conversationId)
      try { const env = envOf(conversationId); if (env) newsWereRead(env, conversationId, gotToTheEnd) }
      catch (error) { console.error(`[harness] what the agent of ${conversationId} was told could not be noted:`, error) }
    },
    takenBack: conversationId => { const env = envOf(conversationId); if (env) tell(conversationId, restTakenBack(env, conversationId)) },
  }
}

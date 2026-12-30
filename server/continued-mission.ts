/**
 * What a mission defined is built without the person, in a conversation of its own: from then on that one is where it goes
 * on, and the mission it came from is put away among the archived ones, whole, so that only one of the two is active.
 */
import type { DbInstance } from './db'
import { archiveAgentConversation, getAgentConversation } from './modules/agents/runtime/agent-store'
import { getAgentChatManager } from './modules/missions/runtime/agent-chat-registry'
import { isMissionLive } from './modules/missions/runtime/mission-at-work'
import { personWroteSince } from './modules/missions/runtime/person-messages'
import type { SpecChain } from './modules/specs/domain/spec-chain'
import { listSpecChains, listSpecRecords, readSpecRecord } from './modules/specs/runtime/spec-record-store'
import { onBoard, type SpecRecordsEnv } from './modules/specs/runtime/spec-records'
import type { WsMessage } from './types'

export interface PutAwayHost { desktopDb: DbInstance; env: SpecRecordsEnv; broadcast: (message: WsMessage) => void }

/** How often, and for how long, what its agent has under way is waited for. */
const LOOK_MS = 1_000, LONGEST_MS = 60 * 60_000

/** Something else of the mission is still in it: another Intent or plan to agree to, or a Spec that is built, or delivered, with the person there. */
function hasMore({ env }: PutAwayHost, conversationId: string): boolean {
  return listSpecRecords(env.projectHome).filter(onBoard(env)).some(record => record.conversationId === conversationId && ['intent', 'building', 'stopped', 'delivered'].includes(record.state))
    || listSpecChains(env.projectHome).some(chain => chain.conversationId === conversationId && chain.state === 'draft')
}

/**
 * Puts `from` away once nothing of it is at work, and tells every window where it goes on. It stays when the person wrote in
 * it meanwhile, when something else of it is pending, and when what was started has been taken back.
 */
export async function putAwayContinued(host: PutAwayHost, from: string | null | undefined, to: string): Promise<void> {
  const { desktopDb, broadcast } = host, since = Date.now()
  /** Nothing when it is one that stays, whatever happens: an assistant outside the app goes on writing in its own. */
  const isOpen = (id: string): boolean => { const mission = getAgentConversation(desktopDb, id); return !!mission && !mission.deleted_at && !mission.archivedAt && !mission.elsewhere && mission.origin !== 'mcp' }
  if (!from || from === to || !isOpen(from)) return
  for (;;) {
    const manager = getAgentChatManager()
    if (!manager) return
    if (!isMissionLive(manager, from) && !manager.pendingMessages(from).length) break
    if (Date.now() - since > LONGEST_MS) return
    await new Promise(resolve => { setTimeout(resolve, LOOK_MS).unref() })
  }
  if (!isOpen(from) || !isOpen(to) || personWroteSince(desktopDb, from, since) || hasMore(host, from) || !archiveAgentConversation(desktopDb, from)) return
  broadcast({ type: 'agent_conversation_changed', conversationId: from, continuedIn: to, timestamp: new Date().toISOString() })
}
/** The same, for whoever does not wait for it. */
export function putAwayWhenDone(host: PutAwayHost, from: string | null | undefined, to: string): void {
  void putAwayContinued(host, from, to).catch(error => console.warn('[missions] a mission that goes on in another one was not put away:', error instanceof Error ? error.message : error))
}
/** A plan left to build alone goes on in the conversation of its first Spec. One begun with the person is still where they are, and one they brought back stays. */
export function putAwayPlanner(host: PutAwayHost, chain: Pick<SpecChain, 'specs' | 'conversationId'>, first: number, to: string): void {
  if (chain.specs.every(id => id === first || !readSpecRecord(host.env.projectHome, id)?.mode)) putAwayWhenDone(host, chain.conversationId, to)
}

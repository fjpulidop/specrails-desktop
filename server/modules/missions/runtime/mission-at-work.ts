/** Whether something of a mission is still at work: its turn, its session, a sub-agent, a process it left running, or another computer that has it. */
import { missionLiveElsewhere } from '../../agents/runtime/mission-home'
import { listBackgroundProcesses } from '../../../transient-children'
import type { AgentChatManager } from './agent-chat-manager'

export function isMissionLive(manager: Pick<AgentChatManager, 'isBusy' | 'sessionState'>, conversationId: string): boolean {
  const session = manager.sessionState(conversationId)
  return manager.isBusy(conversationId) || !!session && (session.residentPhase !== 'idle' || session.liveSubagents > 0)
    || listBackgroundProcesses({ chatId: conversationId }).some(({ status }) => status === 'starting' || status === 'running') || missionLiveElsewhere(conversationId)
}

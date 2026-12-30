import { useEffect, useRef } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { useUiMode } from '../../../context/UiModeContext'
import { OPEN_MISSION_EVENT, type OpenMissionDetail } from '../../../lib/mission-events'
import { useAgentChat } from '../context/AgentChatContext'
import { useOpenMission } from '../hooks/useOpenMission'

/**
 * Answers `requestOpenMission` (lib/mission-events) in the main window: Mission
 * mode shows the mission (switching project when it is pinned elsewhere), Board
 * mode opens it in the floating agent panel.
 *
 * It also follows a mission that was put away because it goes on in another one: whoever
 * had it in front sees that one in its place.
 */
export function MissionOpenRequests() {
  const { uiMode } = useUiMode()
  const { selectConversation, openOn, active } = useAgentChat()
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const openMission = useOpenMission()
  const latest = useRef({ uiMode, selectConversation, openOn, openMission, active })
  latest.current = { uiMode, selectConversation, openOn, openMission, active }
  useEffect(() => {
    const onRequest = (event: Event) => {
      const id = (event as CustomEvent<OpenMissionDetail>).detail?.conversationId
      if (typeof id !== 'string' || !id) return
      const current = latest.current
      if (current.uiMode === 'agent') current.openMission(id)
      else current.openOn(() => current.selectConversation(id))
    }
    window.addEventListener(OPEN_MISSION_EVENT, onRequest)
    return () => { window.removeEventListener(OPEN_MISSION_EVENT, onRequest) }
  }, [])
  useEffect(() => {
    registerHandler('mission-continued', (raw) => {
      const { type, conversationId, continuedIn } = (raw ?? {}) as { type?: unknown; conversationId?: unknown; continuedIn?: unknown }, current = latest.current
      if (type !== 'agent_conversation_changed' || typeof continuedIn !== 'string' || !current.active || current.active.id !== conversationId) return
      if (current.uiMode === 'agent') current.openMission(continuedIn)
      else void current.selectConversation(continuedIn)
    })
    return () => unregisterHandler('mission-continued')
  }, [registerHandler, unregisterHandler])
  return null
}

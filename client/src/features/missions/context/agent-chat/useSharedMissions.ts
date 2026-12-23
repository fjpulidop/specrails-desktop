/**
 * Missions that several computers of the person have. What another one wrote, or that a mission
 * changed hands, comes as one word (`agent_conversation_changed`): here it is read again, quietly.
 * It is never a reply: nothing is marked unread and nothing notifies.
 */
import { useCallback, useEffect, useRef, type Dispatch, type SetStateAction } from 'react'
import type { AgentConversation, MissionElsewhere } from '../../lib/agent-api'
import { placedAt } from '../../lib/mission-elsewhere'
import type { AgentChatCore } from './useAgentChatCore'

/** Many missions change at once when a profile opens or a computer wakes up: one read of the list for all of them. */
const LIST_GAP_MS = 300

export function useSharedMissions(core: AgentChatCore, opts: {
  setConversations: Dispatch<SetStateAction<AgentConversation[]>>
  refreshConversations: () => Promise<void>
  requestResync: () => void
}) {
  const { setActive, activeIdRef, metadataVersion, changeVersionsRef, conversationCacheRef, inflightConversationRef, transcriptEventsRef } = core
  const { setConversations, refreshConversations, requestResync } = opts
  const listTimer = useRef<ReturnType<typeof setTimeout> | null>(null)
  useEffect(() => () => { if (listTimer.current) clearTimeout(listTimer.current); listTimer.current = null }, [])

  const conversationChanged = useCallback((id: string): void => {
    changeVersionsRef.current.set(id, (changeVersionsRef.current.get(id) ?? 0) + 1)
    conversationCacheRef.current.delete(id)
    inflightConversationRef.current.delete(id)
    // The rows of past events are saved by now, and maybe newer there; a note of a failed turn is only here.
    const held = transcriptEventsRef.current.get(id)
    if (held) transcriptEventsRef.current.set(id, held.filter((row) => row.id.startsWith('err-')))
    if (id === activeIdRef.current) requestResync()
    listTimer.current ??= setTimeout(() => { listTimer.current = null; void refreshConversations() }, LIST_GAP_MS)
  }, [refreshConversations, requestResync])

  const setMissionPlace = useCallback((id: string, elsewhere: MissionElsewhere | null): void => {
    metadataVersion.current.set(id, (metadataVersion.current.get(id) ?? 0) + 1)
    setConversations((rows) => rows.map((row) => (row.id === id ? placedAt(row, elsewhere) : row)))
    setActive((current) => (current?.id === id ? placedAt(current, elsewhere) : current))
    conversationChanged(id)
  }, [conversationChanged, setConversations])

  return { conversationChanged, setMissionPlace }
}

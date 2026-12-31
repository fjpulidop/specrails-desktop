import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useUiMode } from '../../../context/UiModeContext'
import { ApiResponseError } from '../../../lib/api-response'
import { notifyError } from '../../../lib/notify-error'
import { useAgentChat } from '../context/AgentChatContext'
import { useMissionSplitViews } from '../context/MissionSplitViewsContext'
import { branchAgentConversation, getAgentConversation } from '../lib/agent-api'

/**
 * A fork of a whole mission, opened next to it with the composer ready: how a person goes on with what another computer
 * has without taking it from there. Up to one message, the selection in the transcript does it (`MissionSelectionMenu`).
 * `showMissionRoute`: for a caller that is also on other screens.
 */
export function useForkMission(showMissionRoute?: () => void): (conversationId: string) => Promise<void> {
  const { t } = useTranslation('agent')
  const { refreshConversations } = useAgentChat()
  const { open } = useMissionSplitViews()
  const { uiMode, toggleUiMode } = useUiMode()
  const busy = useRef(false)
  return useCallback(async (id: string) => {
    if (busy.current) return
    busy.current = true
    try {
      // What is saved of it, not what is on screen: the row of a list has no messages, and the open one may have some that are not saved.
      const { messages } = await getAgentConversation(id)
      const last = messages[messages.length - 1]
      if (!last) { notifyError(t('conversation.emptyElsewhere')); return }
      const fork = await branchAgentConversation(id, last.id, 'fork')
      open(fork.id, { focusComposer: true })
      if (uiMode !== 'agent') toggleUiMode()
      showMissionRoute?.()
      void refreshConversations()
    } catch (error) {
      notifyError(error instanceof ApiResponseError && error.code === 'endpointUnavailable' ? error.message : t('selection.failed'))
    } finally { busy.current = false }
  }, [t, refreshConversations, open, uiMode, toggleUiMode, showMissionRoute])
}

/**
 * Resync of the mission chat after the world moved without us: window focus
 * refreshes the list, a recovered project re-reads the list and the open
 * mission, and a WS reconnect refreshes everything and reconciles active turns.
 */
import { useEffect, useRef } from 'react'

export function useAgentChatResync(opts: {
  connectionStatus: string
  projectRecoveryRevision: number
  refreshConversations: () => Promise<void>
  refreshMcp: () => Promise<void>
  refreshProviders: () => Promise<void>
  resyncActiveConversation: () => Promise<boolean>
  reconcileActiveTurns: () => Promise<void>
}) {
  const { connectionStatus, projectRecoveryRevision, refreshConversations, refreshMcp, refreshProviders, resyncActiveConversation, reconcileActiveTurns } = opts
  useEffect(() => {
    // The open mission's own resync on focus runs through useConversationResync (deduplicated).
    const onFocus = () => { void refreshConversations() }
    window.addEventListener('focus', onFocus)
    return () => window.removeEventListener('focus', onFocus)
  }, [refreshConversations])

  useEffect(() => {
    if (!projectRecoveryRevision) return
    void refreshConversations()
    void resyncActiveConversation()
  }, [projectRecoveryRevision, refreshConversations, resyncActiveConversation])

  const previousConnectionRef = useRef(connectionStatus)
  useEffect(() => {
    const previous = previousConnectionRef.current
    previousConnectionRef.current = connectionStatus
    if (connectionStatus === 'connected' && previous !== 'connected') {
      void refreshConversations()
      void refreshMcp()
      void refreshProviders()
      void resyncActiveConversation()
      void reconcileActiveTurns()
    }
  }, [connectionStatus, refreshConversations, refreshMcp, refreshProviders, resyncActiveConversation, reconcileActiveTurns])
}

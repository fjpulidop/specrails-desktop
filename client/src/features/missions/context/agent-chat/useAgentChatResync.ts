/**
 * Resync of the mission chat after the world moved without us: window focus
 * refreshes the list, a recovered project re-reads the list and the open
 * mission, and a WS reconnect refreshes everything and reconciles active turns.
 * While it is cut, the missions at work say so.
 */
import { useEffect, useRef } from 'react'
import type { LiveStore } from '../../lib/live-store'

export function useAgentChatResync(opts: {
  liveStore: LiveStore
  connectionStatus: string
  projectRecoveryRevision: number
  refreshConversations: () => Promise<void>
  refreshMcp: () => Promise<void>
  refreshProviders: () => Promise<void>
  resyncActiveConversation: () => Promise<boolean>
  reconcileActiveTurns: () => Promise<void>
}) {
  const { liveStore, connectionStatus, projectRecoveryRevision, refreshConversations, refreshMcp, refreshProviders, resyncActiveConversation, reconcileActiveTurns } = opts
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
    // The first connection of all is not one that comes back.
    if (previous === 'connected' && connectionStatus !== 'connected') liveStore.setCut(true)
    if (connectionStatus === 'connected' && previous !== 'connected') {
      void refreshConversations()
      void refreshMcp()
      void refreshProviders()
      // What it shows is of before the cut until it has read what it missed.
      void resyncActiveConversation().then(() => { if (previousConnectionRef.current === 'connected') liveStore.setCut(false) })
      void reconcileActiveTurns()
    }
  }, [liveStore, connectionStatus, refreshConversations, refreshMcp, refreshProviders, resyncActiveConversation, reconcileActiveTurns])
}

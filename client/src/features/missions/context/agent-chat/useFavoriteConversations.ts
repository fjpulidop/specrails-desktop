/**
 * The sidebar's Favorite missions. They live with the mission on the server
 * (migration 46), so every window, the companion and the MCP share them; a
 * change anywhere arrives as an `agent_favorite` event.
 *
 * The favorites this machine kept in localStorage before are moved to the
 * server once, then that key is removed.
 */
import { useCallback, useEffect, useRef, useState } from 'react'
import { useSharedWebSocket } from '../../../../hooks/useSharedWebSocket'
import i18n from '../../../../lib/i18n'
import { notifyError } from '../../../../lib/notify-error'
import { listFavoriteAgentConversations, setAgentConversationFavorite } from '../../lib/agent-api'
import { FAVORITE_CONVERSATIONS_KEY, loadFavoriteConversationIds } from '../../lib/agent-chat-storage'

let handlerSeq = 0

export function useFavoriteConversations() {
  const [favoriteConversationIds, setFavoriteConversationIds] = useState<ReadonlySet<string>>(() => new Set())
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const handlerId = useRef(`favorite-missions-${++handlerSeq}`).current

  useEffect(() => {
    let cancelled = false
    void (async () => {
      try {
        const server = new Set(await listFavoriteAgentConversations())
        // One-time move of this machine's older, local-only favorites.
        const moved: string[] = []
        for (const id of loadFavoriteConversationIds()) {
          if (server.has(id)) continue
          try {
            await setAgentConversationFavorite(id, true)
            moved.push(id)
          } catch { /* a mission deleted since: nothing to move */ }
        }
        try { localStorage.removeItem(FAVORITE_CONVERSATIONS_KEY) } catch { /* storage unavailable */ }
        if (!cancelled) setFavoriteConversationIds((prev) => new Set([...server, ...moved, ...prev]))
      } catch {
        /* server unreachable: the next load reads them */
      }
    })()
    return () => { cancelled = true }
  }, [])

  useEffect(() => {
    const handler = (raw: unknown): void => {
      const msg = raw as { type?: string; conversationId?: string; favorite?: boolean } | null
      if (msg?.type !== 'agent_favorite' || typeof msg.conversationId !== 'string') return
      const id = msg.conversationId
      const favorite = msg.favorite === true
      setFavoriteConversationIds((prev) => {
        if (prev.has(id) === favorite) return prev
        const next = new Set(prev)
        if (favorite) next.add(id)
        else next.delete(id)
        return next
      })
    }
    registerHandler(handlerId, handler)
    return () => unregisterHandler(handlerId)
  }, [registerHandler, unregisterHandler, handlerId])

  // The latest set, so a toggle decides its direction once (an updater may run twice).
  const currentRef = useRef(favoriteConversationIds)
  currentRef.current = favoriteConversationIds

  const toggleFavoriteConversation = useCallback((id: string): void => {
    const favorite = !currentRef.current.has(id)
    const apply = (on: boolean) => setFavoriteConversationIds((prev) => {
      if (prev.has(id) === on) return prev
      const next = new Set(prev)
      if (on) next.add(id)
      else next.delete(id)
      return next
    })
    const commit = (): void => {
      apply(favorite)
      setAgentConversationFavorite(id, favorite).catch(() => {
        // The server did not take it: put it back as it was, and offer to try again.
        apply(!favorite)
        notifyError(i18n.t('agent:header.favoriteFailed'), { retry: commit })
      })
    }
    commit()
  }, [])

  return { favoriteConversationIds, setFavoriteConversationIds, toggleFavoriteConversation }
}

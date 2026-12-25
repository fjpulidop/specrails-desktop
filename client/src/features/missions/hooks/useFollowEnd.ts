import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createFollowEnd, type FollowEnd } from '../lib/follow-end'
import { readMissionScroll, saveMissionScroll } from '../lib/mission-view-state'

/**
 * The scroll of a conversation: it opens where it was left, or at its end, which it follows while it grows. Where it is
 * left is kept as it moves. `isDrawn`: what there is to scroll is there.
 */
export function useFollowEnd(conversationId: string | undefined, isDrawn: boolean) {
  const scrollRef = useRef<HTMLDivElement>(null)
  const contentRef = useRef<HTMLDivElement>(null)
  // Read once: it moves as soon as there is something to scroll.
  const [left] = useState(() => (conversationId ? readMissionScroll(conversationId) : null))
  const [follow] = useState<FollowEnd>(() => createFollowEnd(left?.atBottom ?? true))
  const { isFollowing, isAway } = useSyncExternalStore(follow.subscribe, follow.state)
  /** Where in its middle it was left; null at its end. */
  const leftAt = left && !left.atBottom ? left.top : null

  useLayoutEffect(() => {
    if (scrollRef.current && contentRef.current) return follow.attach(scrollRef.current, contentRef.current)
  }, [follow])
  useLayoutEffect(() => {
    const scroller = scrollRef.current
    if (!isDrawn || !scroller) return
    if (leftAt !== null) follow.scrollBy(() => { scroller.scrollTop = leftAt })
    follow.settle()
    if (!conversationId) return
    const save = (): void => saveMissionScroll(conversationId, { top: scroller.scrollTop, atBottom: follow.state().isFollowing })
    scroller.addEventListener('scroll', save, { passive: true })
    const unsubscribe = follow.subscribe(save)
    return () => {
      save()
      unsubscribe()
      scroller.removeEventListener('scroll', save)
    }
  }, [follow, isDrawn, leftAt, conversationId])
  // Something may go and something as tall come in its place: no height changes, but the browser may have made the scroll
  // fit what there was in between.
  useLayoutEffect(() => { follow.settle() })

  return { scrollRef, contentRef, follow, isFollowing, isAway, leftAt }
}

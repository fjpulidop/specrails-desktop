import { useLayoutEffect, useRef, useState, useSyncExternalStore } from 'react'
import { createFollowEnd, type FollowEnd } from '../lib/follow-end'
import { readMissionScroll, saveMissionScroll } from '../lib/mission-view-state'
import type { TranscriptItem } from '../lib/transcript-list'
import { useLiveStore } from './useAgentLive'

/**
 * The scroll of a conversation: it opens where it was left, or at its end, which it follows while it grows. Where it is
 * left is kept as it moves. `items`: what is drawn of it, each in a child of the content that has its key.
 */
export function useFollowEnd(conversationId: string | undefined, items: readonly TranscriptItem[]) {
  const store = useLiveStore()
  const isDrawn = items.length > 0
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
  useLayoutEffect(() => (store && conversationId ? store.subscribeId(conversationId, follow.look) : undefined), [store, conversationId, follow])
  const newest = useRef<string | null>(null)
  useLayoutEffect(() => {
    const known = newest.current
    newest.current = items[items.length - 1]?.key ?? null
    const last = known === null || known === newest.current ? -1 : items.findIndex(({ key }) => key === known)
    if (last < 0) return
    const drawn = new Map([...contentRef.current?.children ?? []].map((element) => [(element as HTMLElement).dataset.row, element as HTMLElement]))
    follow.arrived(items.slice(last + 1).flatMap(({ key, row }) => {
      const element = drawn.get(key)
      const text = row.role === 'assistant' ? () => ({ isWhole: store?.cameWhole(row.id) ?? true, isComing: store?.textOf(row.id) !== undefined }) : undefined
      return element ? [{ element, text }] : []
    }))
  }, [items, follow, store])
  // Before it is painted, whatever has changed, and once what has come is known.
  useLayoutEffect(() => { follow.settle() })

  return { scrollRef, contentRef, follow, isFollowing, isAway, leftAt }
}

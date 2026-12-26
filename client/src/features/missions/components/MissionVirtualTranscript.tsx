import { useCallback, useLayoutEffect, type ReactNode, type RefObject } from 'react'
import { elementScroll, useVirtualizer, type VirtualItem } from '@tanstack/react-virtual'
import type { AgentMessage } from '../lib/agent-api'
import type { FollowEnd } from '../lib/follow-end'
import type { TranscriptItem } from '../lib/transcript-list'
import { turnRowOf } from '../lib/turn-work'

/** Rows mounted beyond each edge of the viewport. */
const OVERSCAN = 6
/** Without layout (jsdom, a pane still 0px tall) the window acts as this tall. */
const FALLBACK_VIEWPORT_PX = 800
const GAP_PX: Record<TranscriptItem['gap'], number> = { none: 0, work: 4, piece: 12, turn: 20 }
const LINE_PX = 21
const LINE_CHARS = 110

const guessed = new WeakMap<AgentMessage, number>()
/** How tall a row is before it is measured, from what it is: the closer the guess, the less moves above what is read. */
function guessHeight({ row, gap, ends }: TranscriptItem): number {
  let height = guessed.get(row)
  if (height === undefined) {
    if (row.role === 'system') height = turnRowOf(row) ? 24 : 72
    else {
      let lines = Math.ceil(row.content.length / LINE_CHARS)
      for (let at = row.content.indexOf('\n'); at >= 0; at = row.content.indexOf('\n', at + 1)) lines++
      height = lines * LINE_PX + (row.role === 'user' ? 44 : 0)
    }
    guessed.set(row, height)
  }
  return GAP_PX[gap] + height + (ends ? 28 : 0)
}

/** The heights that each conversation had when it was left. */
const measured = new Map<string, VirtualItem[]>()

/**
 * The older rows of a very long mission, virtualised: thousands of rows cost only the ones near the viewport. They are
 * measured as they mount (markdown, cards and images change height), and one that grows above the viewport keeps the
 * reading position. A row that renders nothing takes no room.
 */
export function MissionVirtualTranscript({ conversationId, items, renderItem, scrollRef, follow, leftAt }: {
  conversationId: string
  items: readonly TranscriptItem[]
  renderItem: (item: TranscriptItem, index: number) => ReactNode
  scrollRef: RefObject<HTMLElement | null>
  follow: FollowEnd
  /** Where in its middle it was left; null: it opens at its end. */
  leftAt: number | null
}) {
  const heightOf = (index: number): number => (items[index] ? guessHeight(items[index]) : 0)
  const virtualizer = useVirtualizer({
    count: items.length,
    getScrollElement: () => scrollRef.current,
    estimateSize: heightOf,
    overscan: OVERSCAN,
    // The same function while the rows are the same: another one makes it count them all again.
    getItemKey: useCallback((index: number) => items[index]?.key ?? index, [items]),
    initialRect: { width: 800, height: FALLBACK_VIEWPORT_PX },
    initialMeasurementsCache: leftAt === null ? [] : measured.get(conversationId) ?? [],
    // Its first rows are the ones that are seen: the last of them, or the ones where it was left.
    initialOffset: () => leftAt ?? items.reduce((height, item) => height + guessHeight(item), 0),
    // What keeps the reading position is not a gesture of the person.
    scrollToFn: (...scroll) => follow.scrollBy(() => elementScroll(...scroll)),
    observeElementRect: (instance, cb) => {
      const el = instance.scrollElement as HTMLElement | null
      if (!el) return () => {}
      const measure = () => {
        const rect = el.getBoundingClientRect()
        cb({ width: rect.width || el.clientWidth || 800, height: rect.height || el.clientHeight || FALLBACK_VIEWPORT_PX })
      }
      measure()
      if (typeof ResizeObserver === 'undefined') return () => {}
      const observer = new ResizeObserver(measure)
      observer.observe(el)
      return () => observer.disconnect()
    },
    measureElement: (element) => {
      const height = (element as HTMLElement).getBoundingClientRect().height
      if (height > 0) return height
      // No layout (jsdom): an empty row takes no room, any other keeps its estimate.
      return (element as HTMLElement).firstElementChild ? heightOf(Number((element as HTMLElement).dataset.index)) : 0
    },
  })
  useLayoutEffect(() => () => { measured.set(conversationId, virtualizer.takeSnapshot()) }, [conversationId, virtualizer])

  return (
    <div data-testid="mission-virtual-transcript" data-virtual-rows={items.length} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {virtualizer.getVirtualItems().map(({ key, index, start }) => (
        <div key={key} data-index={index} ref={virtualizer.measureElement} className="absolute left-0 top-0 w-full" style={{ transform: `translateY(${start}px)` }}>
          {items[index] && renderItem(items[index], index)}
        </div>
      ))}
    </div>
  )
}

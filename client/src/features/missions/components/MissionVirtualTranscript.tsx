import { useEffect, useLayoutEffect, useRef, type MutableRefObject, type ReactNode, type RefObject } from 'react'
import { useVirtualizer } from '@tanstack/react-virtual'

/** A mission longer than this many rows renders virtualised (only rows near the viewport mount). */
export const VIRTUALIZE_AFTER_ROWS = 250
/** First guess for a row before it is measured. */
const ESTIMATED_ROW_PX = 140
/** Rows mounted beyond each edge of the viewport. */
const OVERSCAN = 6
/** Without layout (jsdom, a pane still 0px tall) the window acts as this tall. */
const FALLBACK_VIEWPORT_PX = 800

/**
 * The settled rows of a very long mission, virtualised: thousands of rows cost
 * only the ones near the viewport. Rows are measured as they mount (markdown,
 * cards and images change height), and a row growing above the viewport keeps
 * the reading position. While the person is at the bottom (`pinnedRef`), the
 * list stays pinned there as rows measure. A row that renders nothing takes no
 * room.
 */
export function MissionVirtualTranscript({ count, rowKey, renderRow, scrollRef, pinnedRef }: {
  count: number
  rowKey: (index: number) => string
  renderRow: (index: number) => ReactNode
  scrollRef: RefObject<HTMLElement | null>
  pinnedRef: MutableRefObject<boolean>
}) {
  const virtualizer = useVirtualizer({
    count,
    getScrollElement: () => scrollRef.current,
    estimateSize: () => ESTIMATED_ROW_PX,
    overscan: OVERSCAN,
    getItemKey: rowKey,
    initialRect: { width: 800, height: FALLBACK_VIEWPORT_PX },
    // Open at the newest rows, not at the top of a 5 000-row estimate.
    initialOffset: () => Math.max(0, count * ESTIMATED_ROW_PX - FALLBACK_VIEWPORT_PX),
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
      return (element as HTMLElement).firstElementChild ? ESTIMATED_ROW_PX : 0
    },
  })

  // Pinned to the bottom: rows measuring (or the list growing) keep it there.
  const innerRef = useRef<HTMLDivElement>(null)
  useEffect(() => {
    const inner = innerRef.current
    const el = scrollRef.current
    if (!inner || !el || typeof ResizeObserver === 'undefined') return
    const observer = new ResizeObserver(() => { if (pinnedRef.current) el.scrollTop = el.scrollHeight })
    observer.observe(inner)
    return () => observer.disconnect()
  }, [scrollRef, pinnedRef])
  useLayoutEffect(() => {
    const el = scrollRef.current
    if (el && pinnedRef.current) el.scrollTop = el.scrollHeight
  }, [count, scrollRef, pinnedRef])

  const items = virtualizer.getVirtualItems()
  return (
    <div ref={innerRef} data-testid="mission-virtual-transcript" data-virtual-rows={count} className="relative w-full" style={{ height: virtualizer.getTotalSize() }}>
      {items.map((item) => {
        const row = renderRow(item.index)
        return (
          <div
            key={item.key}
            data-index={item.index}
            ref={virtualizer.measureElement}
            className={row ? 'absolute left-0 top-0 w-full pb-5' : 'absolute left-0 top-0 w-full'}
            style={{ transform: `translateY(${item.start}px)` }}
          >
            {row}
          </div>
        )
      })}
    </div>
  )
}

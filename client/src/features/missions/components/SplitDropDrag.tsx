import { useEffect, useRef, useState, type CSSProperties, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { PanelBottom, PanelLeft, PanelRight, PanelTop } from 'lucide-react'
import type { SplitSide } from '../context/MissionSplitViewsContext'

/** Moving this far with the button down starts a drag instead of a click. */
export const DRAG_THRESHOLD = 6

export const SIDE_LABEL: Record<SplitSide, string> = { right: 'split.openRight', down: 'split.openBelow', left: 'split.openLeft', up: 'split.openAbove' }
export const SIDE_ICON: Record<SplitSide, typeof PanelRight> = { right: PanelRight, down: PanelBottom, left: PanelLeft, up: PanelTop }

export interface SplitDrop { paneId: string; side: SplitSide; rect: { left: number; top: number; width: number; height: number } }

/**
 * The pane under a point and the edge it is nearest to: dropping there opens the
 * mission on that side of the pane, previewed as the half it will take. A pane
 * listed in `exclude` (the dragged mission's own) is no target.
 */
export function dropAt(x: number, y: number, exclude: readonly string[] = []): SplitDrop | null {
  const pane = document.elementsFromPoint(x, y)
    .map((element) => element.closest<HTMLElement>('[data-split-pane]'))
    .find((element): element is HTMLElement => !!element && element.getAttribute('aria-hidden') !== 'true')
  if (!pane || exclude.includes(pane.dataset.splitPane!)) return null
  const box = pane.getBoundingClientRect()
  if (!box.width || !box.height) return null
  const distances: Array<[SplitSide, number]> = [
    ['left', (x - box.left) / box.width],
    ['right', (box.right - x) / box.width],
    ['up', (y - box.top) / box.height],
    ['down', (box.bottom - y) / box.height],
  ]
  const side = distances.reduce((best, entry) => (entry[1] < best[1] ? entry : best))[0]
  const half = side === 'left' || side === 'right'
    ? { top: box.top, height: box.height, width: box.width / 2, left: side === 'left' ? box.left : box.left + box.width / 2 }
    : { left: box.left, width: box.width, height: box.height / 2, top: side === 'up' ? box.top : box.top + box.height / 2 }
  return { paneId: pane.dataset.splitPane!, side, rect: half }
}

/**
 * Dragging something that opens as a mission pane ("New mission", a mission in the
 * sidebar) onto the missions in view: a ghost follows the pointer, the half it
 * would take is previewed edge by edge, release opens it there, Escape cancels.
 * `start` begins the drag; `overlay` renders it.
 */
export function useSplitDrag({ ghost, exclude = [], onDrop, onEnd }: {
  ghost: ReactNode
  exclude?: readonly string[]
  onDrop: (drop: SplitDrop) => void
  /** Every end: a drop, a release elsewhere, Escape. */
  onEnd?: () => void
}) {
  const { t } = useTranslation('agent')
  const [drag, setDrag] = useState<{ x: number; y: number; drop: SplitDrop | null } | null>(null)
  const latest = useRef({ exclude, onDrop, onEnd })
  latest.current = { exclude, onDrop, onEnd }

  useEffect(() => {
    if (!drag) return
    const finish = () => {
      setDrag(null)
      document.body.style.cursor = ''
      document.body.style.userSelect = ''
      latest.current.onEnd?.()
    }
    const move = (event: PointerEvent) => setDrag({ x: event.clientX, y: event.clientY, drop: dropAt(event.clientX, event.clientY, latest.current.exclude) })
    const end = (event: PointerEvent) => {
      const drop = event.type === 'pointerup' ? dropAt(event.clientX, event.clientY, latest.current.exclude) : null
      finish()
      if (drop) latest.current.onDrop(drop)
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      event.stopPropagation()
      finish()
    }
    window.addEventListener('pointermove', move)
    window.addEventListener('pointerup', end)
    window.addEventListener('pointercancel', end)
    window.addEventListener('keydown', key, true)
    return () => {
      window.removeEventListener('pointermove', move)
      window.removeEventListener('pointerup', end)
      window.removeEventListener('pointercancel', end)
      window.removeEventListener('keydown', key, true)
    }
  }, [!!drag]) // eslint-disable-line react-hooks/exhaustive-deps -- one listener set per drag

  const start = (x: number, y: number) => {
    document.body.style.cursor = 'grabbing'
    document.body.style.userSelect = 'none'
    setDrag({ x, y, drop: dropAt(x, y, latest.current.exclude) })
  }

  const overlay = drag && createPortal(<>
    {drag.drop && <div
      aria-hidden
      data-testid="split-drop"
      data-side={drag.drop.side}
      className="pointer-events-none fixed z-[90] grid place-items-center rounded-lg bg-foreground/[0.06] ring-1 ring-inset ring-foreground/30 transition-[left,top,width,height] duration-150 ease-out"
      style={drag.drop.rect as CSSProperties}
    >
      <span className="flex items-center gap-1.5 rounded-md bg-popover px-2 py-1 text-xs text-foreground shadow-2">
        {(() => { const Icon = SIDE_ICON[drag.drop.side]; return <Icon className="h-3.5 w-3.5" aria-hidden /> })()}
        {t(SIDE_LABEL[drag.drop.side])}
      </span>
    </div>}
    <div
      aria-hidden
      data-testid="split-drag-ghost"
      className="pointer-events-none fixed z-[95] flex max-w-64 items-center gap-1.5 rounded-md bg-popover px-2 py-1 text-xs text-foreground shadow-3 ring-1 ring-border"
      style={{ left: drag.x + 12, top: drag.y + 12 }}
    >
      {ghost}
    </div>
  </>, document.body)

  return { dragging: !!drag, start, overlay }
}

/**
 * A press that turns into a drag once the pointer travels DRAG_THRESHOLD with the
 * button down (mouse and pen; touch keeps scrolling the list). The click that
 * follows a drag is swallowed, so the row it began on is not also selected. A
 * press inside a field (a name being edited) stays a text selection.
 */
export function useDragPress(start: (x: number, y: number) => void, enabled = true) {
  const press = useRef<{ x: number; y: number } | null>(null)
  const dragged = useRef(false)
  return {
    onPointerDown: (event: React.PointerEvent) => {
      dragged.current = false
      // A press in a field selects its text; it never drags the row.
      const inField = !!(event.target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]')
      press.current = enabled && !inField && event.button === 0 && event.pointerType !== 'touch' ? { x: event.clientX, y: event.clientY } : null
    },
    onPointerMove: (event: React.PointerEvent) => {
      const at = press.current
      if (!at || event.buttons === 0) return
      if (Math.hypot(event.clientX - at.x, event.clientY - at.y) < DRAG_THRESHOLD) return
      press.current = null
      dragged.current = true
      start(event.clientX, event.clientY)
    },
    onPointerUp: () => { press.current = null },
    onClickCapture: (event: React.MouseEvent) => {
      if (!dragged.current) return
      dragged.current = false
      event.preventDefault()
      event.stopPropagation()
    },
  }
}

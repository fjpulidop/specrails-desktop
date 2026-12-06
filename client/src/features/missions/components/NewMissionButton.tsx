import { useEffect, useRef, useState, type CSSProperties } from 'react'
import { createPortal } from 'react-dom'
import { useTranslation } from 'react-i18next'
import { useLocation, useNavigate } from 'react-router-dom'
import { AppWindow, ChevronDown, PanelBottom, PanelLeft, PanelRight, PanelTop, Plus } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { notifyError } from '../../../lib/notify-error'
import { useUiMode } from '../../../context/UiModeContext'
import { useAgentChat } from '../context/AgentChatContext'
import { useMissionSplitViews, type SplitSide } from '../context/MissionSplitViewsContext'
import { useMissionWindows } from '../context/MissionWindowsContext'
import { createAgentConversation } from '../lib/agent-api'
import { readLastTierLevel } from '../lib/agent-chat-storage'

/** Where a new mission can open: here (the main pane), beside a pane, or in a window of its own. */
export type NewMissionTarget = { kind: 'here' } | { kind: 'split'; side: SplitSide; beside?: string } | { kind: 'window' }

/** A press held this long opens the menu (a short click starts a mission here). */
export const HOLD_MS = 450
/** Moving this far with the button down starts a drag instead. */
const DRAG_THRESHOLD = 6

const SIDE_LABEL: Record<SplitSide, string> = { right: 'split.openRight', down: 'split.openBelow', left: 'split.openLeft', up: 'split.openAbove' }
const SIDE_ICON: Record<SplitSide, typeof PanelRight> = { right: PanelRight, down: PanelBottom, left: PanelLeft, up: PanelTop }

interface Drop { paneId: string; side: SplitSide; rect: { left: number; top: number; width: number; height: number } }

/**
 * The pane under a point and the edge it is nearest to: dropping there opens the
 * new mission on that side of the pane, previewed as the half it will take.
 */
export function dropAt(x: number, y: number): Drop | null {
  const pane = document.elementsFromPoint(x, y)
    .map((element) => element.closest<HTMLElement>('[data-split-pane]'))
    .find((element): element is HTMLElement => !!element && element.getAttribute('aria-hidden') !== 'true')
  if (!pane) return null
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
 * "New mission" as a split button. A click starts a mission here, as always. The
 * chevron, a right-click (or the Menu key) and a held press open the ways to open
 * it beside the mission in view or in a window of its own. Dragging the button
 * onto a mission previews where it lands, edge by edge, and opens it there.
 */
export function NewMissionButton({ expanded, projectId, onNewHere, className }: {
  expanded: boolean
  projectId: string | null
  /** A mission here (the sidebar's own start, which also leaves a global route). */
  onNewHere: () => void
  className?: string
}) {
  const { t } = useTranslation('agent')
  const chat = useAgentChat()
  const split = useMissionSplitViews()
  const windows = useMissionWindows()
  const { uiMode, toggleUiMode } = useUiMode()
  const navigate = useNavigate()
  const location = useLocation()
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const [drag, setDrag] = useState<{ x: number; y: number; drop: Drop | null } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const mainButton = useRef<HTMLButtonElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const press = useRef<{ x: number; y: number; pointerId: number; timer: ReturnType<typeof setTimeout> | null; dragging: boolean; consumed: boolean } | null>(null)

  const open = async (target: NewMissionTarget) => {
    setMenuAt(null)
    if (target.kind === 'here') { onNewHere(); return }
    try {
      const created = await createAgentConversation({ pinnedProjectId: projectId, tierLevel: readLastTierLevel() })
      void chat.refreshConversations()
      if (target.kind === 'window') {
        // A window takes the mission in view: show the new one, then move it out.
        await chat.selectConversation(created.id)
        await windows.detach(projectId, created.id)
        return
      }
      if (uiMode !== 'agent') toggleUiMode()
      if (location.pathname !== '/') navigate('/')
      split.open(created.id, { side: target.side, beside: target.beside, focusComposer: true })
    } catch {
      notifyError(t('newMission.failed'))
    }
  }

  const openMenuAtButton = () => {
    const box = root.current?.getBoundingClientRect()
    if (box) setMenuAt({ x: box.left, y: box.bottom + 4 })
  }

  // Menu: outside press, Escape and Tab close it; arrows walk it.
  useEffect(() => {
    if (!menuAt) return
    const down = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setMenuAt(null) }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape' && event.key !== 'Tab') return
      if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation() }
      setMenuAt(null)
      mainButton.current?.focus()
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key, true)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key, true) }
  }, [menuAt])

  // Drag: follow the pointer anywhere, drop on release, Escape cancels.
  useEffect(() => {
    if (!drag) return
    const move = (event: PointerEvent) => setDrag({ x: event.clientX, y: event.clientY, drop: dropAt(event.clientX, event.clientY) })
    const end = (event: PointerEvent) => {
      const drop = dropAt(event.clientX, event.clientY)
      setDrag(null)
      press.current = null
      document.body.style.cursor = ''
      if (drop) void open({ kind: 'split', side: drop.side, beside: drop.paneId })
    }
    const key = (event: KeyboardEvent) => {
      if (event.key !== 'Escape') return
      event.preventDefault()
      setDrag(null)
      press.current = null
      document.body.style.cursor = ''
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
  // eslint-disable-next-line react-hooks/exhaustive-deps -- one listener set per drag
  }, [!!drag])

  useEffect(() => () => { if (press.current?.timer) clearTimeout(press.current.timer) }, [])

  const onPointerDown = (event: React.PointerEvent<HTMLButtonElement>) => {
    if (event.button !== 0) return
    const timer = setTimeout(() => {
      if (!press.current || press.current.dragging) return
      press.current.consumed = true
      press.current.timer = null
      openMenuAtButton()
    }, HOLD_MS)
    press.current = { x: event.clientX, y: event.clientY, pointerId: event.pointerId, timer, dragging: false, consumed: false }
  }
  const onPointerMove = (event: React.PointerEvent<HTMLButtonElement>) => {
    const current = press.current
    if (!current || current.dragging || current.consumed || event.buttons === 0) return
    if (Math.hypot(event.clientX - current.x, event.clientY - current.y) < DRAG_THRESHOLD) return
    if (current.timer) clearTimeout(current.timer)
    current.timer = null
    current.dragging = true
    current.consumed = true
    document.body.style.cursor = 'grabbing'
    setDrag({ x: event.clientX, y: event.clientY, drop: dropAt(event.clientX, event.clientY) })
  }
  const onPointerUp = () => {
    const current = press.current
    if (current?.timer) clearTimeout(current.timer)
    if (current && !current.dragging) press.current = current.consumed ? { ...current, timer: null } : null
  }
  const onClick = () => {
    // A held press already opened the menu, and a drag already dropped: neither is a click.
    if (press.current?.consumed) { press.current = null; return }
    press.current = null
    void open({ kind: 'here' })
  }

  const items: Array<{ key: string; label: string; Icon: typeof Plus; target: NewMissionTarget }> = [
    { key: 'right', label: t(SIDE_LABEL.right), Icon: SIDE_ICON.right, target: { kind: 'split', side: 'right' } },
    { key: 'down', label: t(SIDE_LABEL.down), Icon: SIDE_ICON.down, target: { kind: 'split', side: 'down' } },
    ...(windows.available ? [{ key: 'window', label: t('newMission.inWindow'), Icon: AppWindow, target: { kind: 'window' } as NewMissionTarget }] : []),
  ]

  const tone = 'bg-accent-primary/15 text-accent-primary'
  return <>
    <div
      ref={root}
      data-testid="new-mission"
      className={cn('flex h-8 w-full items-stretch overflow-hidden rounded-md transition-colors', tone, className)}
      onContextMenu={(event) => { event.preventDefault(); setMenuAt({ x: event.clientX, y: event.clientY }) }}
    >
      <button
        ref={mainButton}
        type="button"
        data-testid="new-mission-main"
        onPointerDown={onPointerDown}
        onPointerMove={onPointerMove}
        onPointerUp={onPointerUp}
        onClick={onClick}
        onKeyDown={(event) => {
          if (event.key === 'ContextMenu' || (event.shiftKey && event.key === 'F10')) { event.preventDefault(); openMenuAtButton() }
        }}
        aria-label={t('newAgent')}
        aria-haspopup="menu"
        aria-description={t('newMission.hint')}
        title={expanded ? t('newMission.hint') : t('newAgent')}
        className={cn(
          'flex min-w-0 flex-1 items-center gap-2 touch-none select-none outline-none hover:bg-accent-primary/10',
          'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2',
          expanded ? 'px-2' : 'justify-center',
        )}
      >
        <Plus className="h-4 w-4 flex-shrink-0" aria-hidden />
        {expanded && <span className="whitespace-nowrap text-xs">{t('newAgent')}</span>}
      </button>
      {expanded && <>
        <span aria-hidden className="my-2 w-px bg-current opacity-20" />
        <button
          type="button"
          data-testid="new-mission-options"
          aria-label={t('newMission.options')}
          aria-haspopup="menu"
          aria-expanded={!!menuAt}
          title={t('newMission.options')}
          onClick={openMenuAtButton}
          className="flex w-7 shrink-0 items-center justify-center outline-none hover:bg-accent-primary/10 focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2"
        >
          <ChevronDown className="h-3.5 w-3.5" aria-hidden />
        </button>
      </>}
    </div>

    {menuAt && createPortal(
      <div
        ref={menu}
        role="menu"
        aria-label={t('newMission.options')}
        data-testid="new-mission-menu"
        className="fixed z-[100] w-56 rounded-card border border-border bg-popover p-1 shadow-2"
        style={{ left: Math.max(8, Math.min(menuAt.x, window.innerWidth - 232)), top: Math.max(8, Math.min(menuAt.y, window.innerHeight - 180)) }}
        onKeyDown={(event) => {
          const entries = [...(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])]
          const index = entries.indexOf(document.activeElement as HTMLElement)
          const next = event.key === 'ArrowDown' ? (index + 1) % entries.length : event.key === 'ArrowUp' ? (index - 1 + entries.length) % entries.length
            : event.key === 'Home' ? 0 : event.key === 'End' ? entries.length - 1 : null
          if (next === null) return
          event.preventDefault()
          entries[next]?.focus()
        }}
      >
        {/* A click on the button itself is the mission here, so the menu holds only the other places. */}
        {items.map(({ key, label, Icon, target }, index) => <div key={key}>
          <button
            type="button"
            role="menuitem"
            autoFocus={index === 0}
            tabIndex={index === 0 ? 0 : -1}
            data-testid={`new-mission-${key}`}
            onClick={() => void open(target)}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground hover:bg-muted focus:bg-muted focus:outline-none"
          >
            <Icon className="h-3.5 w-3.5 text-muted-foreground" aria-hidden />
            {label}
          </button>
        </div>)}
        <p className="px-2 pb-1 pt-1.5 text-caption text-muted-foreground">{t('newMission.dragHint')}</p>
      </div>,
      document.body,
    )}

    {drag && createPortal(<>
      {drag.drop && <div
        aria-hidden
        data-testid="new-mission-drop"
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
        data-testid="new-mission-ghost"
        className="pointer-events-none fixed z-[95] flex items-center gap-1.5 rounded-md bg-popover px-2 py-1 text-xs text-foreground shadow-3 ring-1 ring-border"
        style={{ left: drag.x + 12, top: drag.y + 12 }}
      >
        <Plus className="h-3.5 w-3.5" aria-hidden />{t('newAgent')}
      </div>
    </>, document.body)}
  </>
}

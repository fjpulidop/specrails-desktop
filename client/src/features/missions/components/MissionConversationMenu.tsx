import { useAgentChat } from '../context/AgentChatContext'
import { useEffect, useRef, useState, type ReactNode } from 'react'
import { createPortal } from 'react-dom'
import { useLocation, useNavigate } from 'react-router-dom'
import { useUiMode } from '../../../context/UiModeContext'
import { GitFork, MessageSquare, PanelBottom, PanelRight, PanelsTopLeft, Pencil } from 'lucide-react'
import { useTranslation } from 'react-i18next'
import { useMissionSplitViews, type SplitSide } from '../context/MissionSplitViewsContext'
import { useForkMission } from '../hooks/useForkMission'
import { useDragPress, useSplitDrag } from './SplitDropDrag'

const ITEMS: { key: string; side?: SplitSide; Icon: typeof PanelRight }[] = [
  { key: 'split.open', Icon: PanelsTopLeft },
  { key: 'split.openRight', side: 'right', Icon: PanelRight },
  { key: 'split.openBelow', side: 'down', Icon: PanelBottom },
]

/** Right-click or Shift+F10 offers the split actions without selecting the row:
 * Split view (right of the focused pane when it is wide enough, else below),
 * Open to the right and Open below; a mission already in view has none. With
 * `onRename`, Rename follows (for every mission): the row edits its name in
 * place. A mission that another computer has can also be forked. Arrows, Home/End move; Escape closes. A field inside the row keeps the
 * native editing menu and its own text selection.
 * Dragging the row onto the missions in view works as dragging "New mission":
 * the half it would take is previewed edge by edge and release opens it there
 * (a mission already in a pane moves). The mission in the main pane stays put. */
export function MissionConversationMenu({ conversationId, label, children, onOpen, onRename, forkable = false }: {
  conversationId: string; label?: string; children: ReactNode; onOpen?: () => void
  /** Adds Rename to the menu; the row turns its name into a field. */
  onRename?: () => void
  /** Adds the fork of the whole mission: for one that another computer has, the way to go on with it without taking it. */
  forkable?: boolean
}) {
  const { t } = useTranslation('agent')
  const split = useMissionSplitViews()
  const navigate = useNavigate()
  const location = useLocation()
  const { uiMode, toggleUiMode } = useUiMode()
  const { active } = useAgentChat()
  const fork = useForkMission(() => { if (location.pathname !== '/') navigate('/') })
  const visible = uiMode === 'agent' && location.pathname === '/' && (split.conversationIds.includes(conversationId) || split.primaryVisible && active?.id === conversationId)
  const [position, setPosition] = useState<{ x: number; y: number } | null>(null)
  const root = useRef<HTMLDivElement>(null)
  const menu = useRef<HTMLDivElement>(null)
  const trigger = useRef<HTMLElement | null>(null)
  const dismiss = () => { setPosition(null); trigger.current?.focus() }
  useEffect(() => {
    if (!position) return
    const down = (event: PointerEvent) => { if (!menu.current?.contains(event.target as Node)) setPosition(null) }
    const key = (event: KeyboardEvent) => {
      if (event.key === 'Escape' || event.key === 'Tab') {
        if (event.key === 'Escape') { event.preventDefault(); event.stopPropagation() }
        dismiss()
      }
    }
    document.addEventListener('pointerdown', down)
    document.addEventListener('keydown', key)
    return () => { document.removeEventListener('pointerdown', down); document.removeEventListener('keydown', key) }
  }, [position])
  const openSplit = (side?: SplitSide, beside?: string) => {
    if (side) split.openBeside(conversationId, side, beside)
    else split.open(conversationId)
    if (uiMode !== 'agent') toggleUiMode()
    if (location.pathname !== '/') navigate('/')
    onOpen?.()
    dismiss()
  }
  const drag = useSplitDrag({
    ghost: <><MessageSquare className="h-3.5 w-3.5 shrink-0" aria-hidden /><span className="truncate">{label}</span></>,
    exclude: [conversationId],
    onDrop: (drop) => openSplit(drop.side, drop.paneId),
  })
  const press = useDragPress(drag.start, !!label && split.primaryId !== conversationId)
  const items: { key: string; Icon: typeof PanelRight; run: () => void; separated?: boolean }[] = [
    ...(visible ? [] : ITEMS.map(({ key, side, Icon }) => ({ key, Icon, run: () => openSplit(side) }))),
    ...(onRename ? [{ key: 'header.rename', Icon: Pencil, separated: !visible, run: () => { setPosition(null); onRename() } }] : []),
    ...(forkable ? [{ key: 'header.fork', Icon: GitFork, separated: !visible && !onRename, run: () => { setPosition(null); onOpen?.(); void fork(conversationId) } }] : []),
  ]
  const inField = (target: EventTarget) => !!(target as HTMLElement).closest?.('input, textarea, [contenteditable="true"]')
  const onMenuKeyDown = (event: React.KeyboardEvent<HTMLDivElement>) => {
    const items = Array.from(menu.current?.querySelectorAll<HTMLElement>('[role="menuitem"]') ?? [])
    const index = items.indexOf(document.activeElement as HTMLElement)
    const next = event.key === 'ArrowDown' ? (index + 1) % items.length : event.key === 'ArrowUp' ? (index - 1 + items.length) % items.length
      : event.key === 'Home' ? 0 : event.key === 'End' ? items.length - 1 : null
    if (next === null) return
    event.preventDefault()
    items[next]?.focus()
  }
  return <div ref={root} data-dragging={drag.dragging || undefined} {...press} onContextMenu={event => {
    if (inField(event.target)) return
    event.preventDefault(); event.stopPropagation()
    trigger.current = root.current?.querySelector<HTMLElement>('button') ?? null
    if (!items.length) { setPosition(null); return }
    setPosition({ x: event.clientX, y: event.clientY })
  }} onKeyDown={event => {
    if (event.key !== 'ContextMenu' && !(event.shiftKey && event.key === 'F10')) return
    if (inField(event.target)) return
    event.preventDefault(); event.stopPropagation()
    if (!items.length) { setPosition(null); return }
    trigger.current = event.target as HTMLElement
    const rect = event.currentTarget.getBoundingClientRect()
    setPosition({ x: rect.left, y: rect.bottom })
  }}>
    {children}
    {position && items.length > 0 && createPortal(<div ref={menu} role="menu" aria-label={t('split.menu')} onKeyDown={onMenuKeyDown}
      className="fixed z-[100] w-52 select-none rounded-card border border-border bg-popover p-1 shadow-2"
      style={{ left: Math.max(8, Math.min(position.x, window.innerWidth - 216)), top: Math.max(8, Math.min(position.y, window.innerHeight - 12 - items.length * 30)) }}>
      {items.map(({ key, Icon, run, separated }, index) => <div key={key}>
        {separated && <div role="separator" className="-mx-1 my-1 h-px bg-border" />}
        <button autoFocus={index === 0} type="button" role="menuitem" tabIndex={index === 0 ? 0 : -1}
          className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs hover:bg-accent hover:text-accent-foreground focus:bg-accent focus:text-accent-foreground focus:outline-none"
          onClick={event => { event.stopPropagation(); run() }}>
          <Icon className="h-3.5 w-3.5" aria-hidden />{t(key)}
        </button>
      </div>)}
    </div>, document.body)}
    {drag.overlay}
  </div>
}

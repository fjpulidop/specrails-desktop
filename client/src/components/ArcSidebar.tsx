import { parseTimestampMs } from '../lib/relative-time'
import { MissionConversationMenu } from '../features/missions/components/MissionConversationMenu'
import { NewMissionButton } from '../features/missions/components/NewMissionButton'
import { projectMonogram } from '../lib/project-monogram'
import { useOpenMission } from '../features/missions/hooks/useOpenMission'
import { isMacKeyboard } from '../lib/keyboard-label'
import { announce } from '../lib/announce'
import { openProjectSettings } from '../lib/app-settings-events'
import { useState, useEffect, useMemo, useRef, useCallback } from 'react'
import { createPortal } from 'react-dom'
import type { CSSProperties, KeyboardEvent as ReactKeyboardEvent } from 'react'
import { useNavigate, useLocation } from 'react-router-dom'
import { useTranslation } from 'react-i18next'
import { ArrowDown, ArrowUp, FolderOpen, Plus, Settings, X, Workflow, ChevronRight, ChevronDown, MessageSquare, MessagesSquare, LayoutGrid, Search, Home, Heart, Puzzle, RotateCw, Archive, ArchiveRestore } from 'lucide-react'
import { cn } from '../lib/utils'
import { DndContext, PointerSensor, closestCenter, useSensor, useSensors, type DragEndEvent, type Modifier } from '@dnd-kit/core'
import { SortableContext, arrayMove, useSortable, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { useResizableSidebar } from '../hooks/useResizableSidebar'
import { MissionFilterMenu, type MissionFilter } from './MissionFilterMenu'
import { SidebarResizeGrip } from './SidebarResizeGrip'
import { localizedRelativeTime, absoluteTime } from '../lib/relative-time'
import { useAssembleProgress } from '../features/jobs/hooks/useAssembleProgress'
import { useDesktop } from '../hooks/useDesktop'
import type { DesktopProject } from '../hooks/useDesktop'
import { useSidebarPin } from '../context/SidebarPinContext'
import { useUiMode } from '../context/UiModeContext'
import { useInterfaceLevel } from '../context/InterfaceLevelContext'
import { hasHiddenConcepts } from '../lib/interface-level'
import { useAgentChat } from '../features/missions/context/AgentChatContext'
import { useStreamingConversationIds } from '../features/missions/hooks/useAgentLive'
import { useMissionConversationMarks } from '../features/missions/context/MissionExtensionsContext'
import { MissionAttentionMark, MissionModeRowMark } from '../features/missions/components/MissionModeBadge'
import { RunStateDot } from './ui/run-state/run-state-dot'
import { motion } from 'motion/react'
import { useMissionSessions } from '../features/missions/context/MissionSessionsContext'
import type { AgentConversation } from '../features/missions/lib/agent-api'
import { filterActiveConversations } from '../lib/filterActiveConversations'
import { FEATURE_LOOPS_SECTION, FEATURE_AGENT_MODE } from '../lib/feature-flags'

import { notifyError } from '../lib/notify-error'

/** How long an MCP-driven mission stays listed under "active only" after its last activity. */
const RECENT_MCP_MS = 30 * 60_000

const TREE_EXPAND_KEY = 'specrails-desktop:agentTreeExpanded'
const ACTIVE_ONLY_KEY = 'specrails-desktop:agentActiveOnly'
/** How long a destructive "Remove?" / "Delete?" confirmation stays armed. */
const CONFIRM_RESET_MS = 5000
/** Keyboard focus ring shared by every row button in the sidebar. */
/** Selection marker: a 2 px pill on the inner edge that glides between nav items. */
function NavRailIndicator() {
  return (
    <motion.span
      layoutId="arc-nav-rail"
      aria-hidden="true"
      data-testid="nav-rail-indicator"
      className="pointer-events-none absolute left-0 top-1.5 bottom-1.5 w-0.5 rounded-full bg-accent-primary"
      transition={{ duration: 0.2, ease: [0.16, 1, 0.3, 1] }}
    />
  )
}

const ROW_FOCUS = 'focus-visible:outline focus-visible:outline-2 focus-visible:outline-ring focus-visible:-outline-offset-2'
/** Expanded-sidebar group label ("Workspace", "Projects"). 12px per the app's text floor. */
const SECTION_LABEL = 'px-2 pt-2 pb-1 text-label font-medium text-muted-foreground'

function loadExpanded(): Set<string> {
  try {
    const raw = localStorage.getItem(TREE_EXPAND_KEY)
    if (!raw) return new Set()
    const arr = JSON.parse(raw) as unknown
    return Array.isArray(arr) ? new Set(arr.filter((x): x is string => typeof x === 'string')) : new Set()
  } catch {
    return new Set()
  }
}

function saveExpanded(s: Set<string>): void {
  try { localStorage.setItem(TREE_EXPAND_KEY, JSON.stringify([...s])) } catch { /* ignore */ }
}

function loadActiveOnly(): boolean {
  try { return localStorage.getItem(ACTIVE_ONLY_KEY) === 'true' } catch { return false }
}

function saveActiveOnly(value: boolean): void {
  try { localStorage.setItem(ACTIVE_ONLY_KEY, String(value)) } catch { /* ignore */ }
}

/** Dispatch the same synthetic Cmd+K the title-bar SearchPill uses so the
 *  already-mounted CommandPalette opens (works on Windows/Linux via ctrlKey). */
function openCommandPalette(): void {
  window.dispatchEvent(new KeyboardEvent('keydown', { key: 'k', metaKey: true, ctrlKey: true, bubbles: true }))
}

/**
 * Attention badge on a collapsed rail icon: pinned to the tile's top-right
 * corner, with a background-coloured cut-out so it reads as a badge instead
 * of a dot sitting on the monogram's letters.
 */
const COLLAPSED_BADGE = 'pointer-events-none absolute -right-1.5 -top-1.5 flex items-center justify-center rounded-full bg-background p-[2px] leading-none'

export { projectMonogram }

/** Mission state rolled up over a group of conversations (a project, Home,
 *  Favorites) so a closed or collapsed group still shows what waits inside. */
interface MissionRollup {
  needsAttention: boolean
  hasFailed: boolean
  isLive: boolean
  unreadCount: number
}

function rollupMissions(
  conversations: readonly AgentConversation[],
  sets: {
    attention?: ReadonlySet<string>
    attentionKinds?: ReadonlyMap<string, 'decision' | 'failed'>
    live?: ReadonlySet<string>
    unread?: ReadonlySet<string>
  },
): MissionRollup {
  let needsAttention = false
  let hasFailed = false
  let isLive = false
  let unreadCount = 0
  for (const c of conversations) {
    if (sets.attention?.has(c.id)) {
      needsAttention = true
      if (sets.attentionKinds?.get(c.id) === 'failed') hasFailed = true
    }
    if (sets.live?.has(c.id)) isLive = true
    if (sets.unread?.has(c.id)) unreadCount += 1
  }
  return { needsAttention, hasFailed, isLive, unreadCount }
}

/** The rolled-up marks next to a closed group's label (expanded rail). */
function RollupMarks({ rollup }: { rollup: MissionRollup }) {
  const { t } = useTranslation('agent')
  return (
    <>
      {rollup.needsAttention && <MissionAttentionMark kind={rollup.hasFailed ? 'failed' : 'decision'} />}
      {!rollup.needsAttention && rollup.unreadCount > 0 && (
        <span className="inline-flex shrink-0 items-center" data-testid="rollup-unread">
          <span aria-hidden className="h-1.5 w-1.5 rounded-full bg-accent-primary" />
          <span className="sr-only">{t('unreadCount', { count: rollup.unreadCount })}</span>
        </span>
      )}
      {rollup.isLive && <span className="sr-only">{t('live')}</span>}
    </>
  )
}

/** Sentinel key for the Home (null-pinned) conversation group. */
const HOME_KEY = '__home__'
/** Sentinel key for the virtual Favorite missions group. */
const FAVORITES_KEY = '__favorites__'

function ConversationRow({
  conversation,
  active,
  expanded,
  streaming = false,
  unread = false,
  favorite = false,
  onSelect,
  onToggleFavorite,
  onDelete,
  onArchive,
  onUnarchive,
  pending = false,
}: {
  conversation: AgentConversation
  active: boolean
  expanded: boolean
  /** A live agent turn (prompt sent / reply streaming) — sweeps a highlight
   *  over the title; on stop the sweep fades out slowly. */
  streaming?: boolean
  unread?: boolean
  favorite?: boolean
  onSelect: () => void
  onToggleFavorite?: () => void
  onDelete: () => void
  onArchive: () => void
  onUnarchive: () => void
  pending?: boolean
}) {
  const { t } = useTranslation('agent')
  const label = conversation.title?.trim() || t('untitled')
  const [confirming, setConfirming] = useState(false)
  // Marks next to the title: a delivery waits for the person; the mission is in Intent.
  const chat = useAgentChat()
  const attention = chat.attentionConversationIds?.has(conversation.id) ?? false
  const attentionKind = chat.attentionKinds?.get(conversation.id) ?? 'decision'
  const markRefs = useMemo(() => [{ id: conversation.id, pinned_project_id: conversation.pinned_project_id ?? null }], [conversation.id, conversation.pinned_project_id])
  const modeMark = useMissionConversationMarks(markRefs).get(conversation.id) ?? null
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  // Rename from the row's menu or a double-click: the name becomes a field with its text selected.
  // Enter or leaving the field saves, Escape keeps the old name; a blank name
  // goes back to the automatic title (as the mission header does).
  const [renaming, setRenaming] = useState(false)
  const [draft, setDraft] = useState('')
  const rowButtonRef = useRef<HTMLButtonElement>(null)
  const renameInputRef = useRef<HTMLInputElement>(null)
  const settledRef = useRef(false)
  useEffect(() => {
    if (renaming) {
      renameInputRef.current?.focus()
      renameInputRef.current?.select()
    } else if (settledRef.current) {
      // Back to the row the name was edited from (unless focus already moved on).
      settledRef.current = false
      if (!document.activeElement || document.activeElement === document.body) rowButtonRef.current?.focus()
    }
  }, [renaming])
  const startRename = () => {
    settledRef.current = false
    setDraft(conversation.title?.trim() ?? '')
    setRenaming(true)
  }
  const finishRename = (save: boolean) => {
    if (settledRef.current) return
    settledRef.current = true
    setRenaming(false)
    const name = draft.trim()
    if (!save || name === (conversation.title?.trim() ?? '')) return
    chat.renameConversation(conversation.id, name).catch(() => notifyError(t('header.renameFailed')))
  }

  // Keep the shimmer overlay mounted briefly after the turn ends so its
  // opacity can ease to zero (the requested "slow stop") instead of snapping.
  const [fading, setFading] = useState(false)
  const prevStreamingRef = useRef(streaming)
  useEffect(() => {
    if (prevStreamingRef.current && !streaming) {
      setFading(true)
      const timer = setTimeout(() => setFading(false), 900)
      prevStreamingRef.current = streaming
      return () => clearTimeout(timer)
    }
    prevStreamingRef.current = streaming
  }, [streaming])

  // Intent to open (hover/focus, or the press before the click): warm the
  // mission's snapshot so the click paints at once.
  const prefetchTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const prefetchConversation = chat.prefetchConversation
  const armPrefetch = (delayMs: number) => {
    if (!prefetchConversation || active) return
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current)
    prefetchTimerRef.current = setTimeout(() => { prefetchTimerRef.current = null; prefetchConversation(conversation.id) }, delayMs)
  }
  const cancelPrefetch = () => {
    if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current)
    prefetchTimerRef.current = null
  }

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
      if (prefetchTimerRef.current) clearTimeout(prefetchTimerRef.current)
    }
  }, [])

  function handleDeleteClick(e: React.MouseEvent) {
    e.stopPropagation()
    if (confirming) {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
      setConfirming(false)
      onDelete()
    } else {
      setConfirming(true)
      confirmTimerRef.current = setTimeout(() => {
        setConfirming(false)
        confirmTimerRef.current = null
      }, CONFIRM_RESET_MS)
    }
  }

  function handleFavoriteClick(e: React.MouseEvent) {
    e.stopPropagation()
    onToggleFavorite?.()
  }

  return (
    <MissionConversationMenu conversationId={conversation.id} label={label} onRename={expanded ? startRename : undefined}>
    <div
      className={cn(
        'group relative flex items-center gap-1 w-full h-7 rounded-md transition-colors',
        expanded ? 'pr-2' : 'justify-center',
        conversation.archivedAt && 'opacity-60',
        active
          ? 'bg-muted text-foreground'
          : 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
      )}
    >
      {renaming ? (
        <div className={cn('flex-1 min-w-0 flex items-center gap-2 h-full', expanded ? 'pl-7' : 'justify-center')}>
          <MessageSquare aria-hidden className={cn('w-3.5 h-3.5 flex-shrink-0', active && 'text-accent-primary')} />
          <input
            ref={renameInputRef}
            data-testid="conversation-rename-input"
            data-holds-focus
            value={draft}
            maxLength={200}
            aria-label={t('header.rename')}
            placeholder={t('header.renamePlaceholder')}
            onChange={(event) => setDraft(event.target.value)}
            onBlur={() => finishRename(true)}
            onPointerDown={(event) => event.stopPropagation()}
            onClick={(event) => event.stopPropagation()}
            onKeyDown={(event) => {
              // The sidebar's own keys (arrows, type-ahead) stay out of the field.
              event.stopPropagation()
              if (event.key === 'Enter') { event.preventDefault(); finishRename(true) }
              else if (event.key === 'Escape') { event.preventDefault(); finishRename(false) }
            }}
            className="min-w-0 flex-1 h-6 -my-0.5 rounded-sm border border-accent-primary/40 bg-surface/60 px-1.5 text-xs text-foreground outline-none select-text focus:border-accent-primary/70"
          />
        </div>
      ) : (
      <button
        ref={rowButtonRef}
        type="button"
        onClick={onSelect}
        onDoubleClick={expanded ? (event) => { event.preventDefault(); startRename() } : undefined}
        onPointerEnter={() => armPrefetch(120)}
        onPointerLeave={cancelPrefetch}
        onFocus={() => armPrefetch(120)}
        onBlur={cancelPrefetch}
        onPointerDown={() => armPrefetch(0)}
        className={cn(
          'flex-1 min-w-0 flex items-center gap-2 h-full rounded-md text-left',
          expanded ? 'pl-7' : 'justify-center',
          ROW_FOCUS,
        )}
        title={!expanded ? label : undefined}
        aria-label={!expanded ? label : undefined}
        aria-current={active ? 'true' : undefined}
      >
        <MessageSquare
          aria-hidden
          className={cn(
            'w-3.5 h-3.5 flex-shrink-0',
            active && 'text-accent-primary',
            // Secondary live cue alongside the title shimmer: the running tone (its lamp sits at the row's end).
            streaming && !unread && 'text-accent-info',
            unread && 'conversation-unread-glow',
          )}
        />
        {expanded && (
          <>
            <span className={cn('relative text-xs truncate min-w-0 text-left', unread && 'font-medium text-foreground')}>
              {label}
              {(streaming || fading) && (
                <span
                  aria-hidden
                  className={cn(
                    'title-shimmer pointer-events-none absolute inset-0 truncate transition-opacity duration-700',
                    streaming ? 'opacity-100' : 'opacity-0',
                  )}
                >
                  {label}
                </span>
              )}
            </span>
            {conversation.archivedAt && chat.archiveScope === 'all' && <span className="text-caption text-muted-foreground">{t('nav:missionArchive.archived')}</span>}
            {conversation.origin === 'mcp' && (
              <span className="text-caption text-muted-foreground" title={t('agent:mcp.missionBadgeTitle', { client: conversation.origin_client ?? 'MCP' })} data-testid="conversation-mcp-badge">
                <span aria-hidden>MCP</span>
                <span className="sr-only">{t('agent:mcp.missionBadgeTitle', { client: conversation.origin_client ?? 'MCP' })}</span>
              </span>
            )}
            {unread && <span aria-hidden className="h-1.5 w-1.5 flex-shrink-0 rounded-full bg-accent-primary" data-testid="conversation-unread-dot" />}
            <span className="flex-1" aria-hidden />
            {streaming && <RunStateDot state="working" data-testid="conversation-live-dot" />}
            {modeMark && <MissionModeRowMark badge={modeMark} />}
            {attention && <MissionAttentionMark kind={attentionKind} />}
            {unread && <span className="sr-only">{t('unread')}</span>}
            {streaming && <span className="sr-only">{t('live')}</span>}
          </>
        )}
      </button>
      )}
      {expanded && !renaming && (
        <>
          {/* Compact "time since last interaction" (Cursor style) — swaps out
              for the row actions on hover or keyboard focus. */}
          <span
            className={cn(
              'flex-shrink-0 text-xs tabular-nums text-muted-foreground',
              confirming ? 'hidden' : 'group-hover:hidden group-focus-within:hidden',
            )}
            title={absoluteTime(conversation.updated_at)}
          >
            {localizedRelativeTime(conversation.updated_at)}
          </span>
          <button
            type="button"
            onClick={handleFavoriteClick}
            className={cn(
              'flex flex-shrink-0 items-center justify-center w-5 h-5 rounded-sm transition-[color,background-color,opacity] hover:bg-muted',
              ROW_FOCUS,
              favorite
                ? 'text-accent-primary hover:text-accent-primary'
                : 'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-accent-primary',
            )}
            aria-label={favorite ? t('removeFavoriteConversation', { title: label }) : t('addFavoriteConversation', { title: label })}
            title={favorite ? t('removeFavoriteConversation', { title: label }) : t('addFavoriteConversation', { title: label })}
          >
            <Heart className="w-3 h-3" fill={favorite ? 'currentColor' : 'none'} />
          </button>
          <button
            type="button"
            disabled={pending}
            onClick={(event) => { event.stopPropagation(); if (conversation.archivedAt) onUnarchive(); else onArchive() }}
            aria-label={t(conversation.archivedAt ? 'archive.rowRestore' : 'archive.rowAction', { title: label })}
            className={cn('flex flex-shrink-0 items-center justify-center w-5 h-5 rounded-sm text-muted-foreground opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 hover:bg-muted disabled:opacity-40', ROW_FOCUS)}
          >
            {conversation.archivedAt ? <ArchiveRestore className="w-3 h-3" /> : <Archive className="w-3 h-3" />}
          </button>
          {conversation.archivedAt && <button
            type="button"
            disabled={pending}
            onClick={handleDeleteClick}
            className={cn(
              'flex flex-shrink-0 items-center justify-center rounded-sm transition-[color,background-color,opacity] hover:bg-muted',
              ROW_FOCUS,
              confirming
                ? 'px-1.5 h-5 text-caption font-medium text-destructive bg-destructive/10 hover:bg-destructive/20'
                : 'w-5 h-5 opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100 text-muted-foreground hover:text-foreground',
            )}
            aria-label={confirming ? t('confirmDeleteConversation', { title: label }) : t('deleteConversation', { title: label })}
          >
            {confirming ? t('confirmShort') : <X className="w-3 h-3" />}
          </button>}
        </>
      )}
    </div>
    </MissionConversationMenu>
  )
}

interface ArcSidebarProps {
  onAddProject: () => void
  onOpenLoops: () => void
  onOpenPlugins: () => void
}

/** The move is announced by name once it lands (moveProject); dnd-kit's generic lines would read ids. */
const SILENT_DRAG = { announcements: { onDragStart: () => undefined, onDragMove: () => undefined, onDragOver: () => undefined, onDragEnd: () => undefined, onDragCancel: () => undefined } }

/** The lifted frame: a 4 px margin of the card's own colour, a hairline, then the drop shadow
 *  (shadows, so the list underneath never moves). */
const DRAG_FRAME = '0 0 0 4px var(--color-popover), 0 0 0 5px var(--color-border), 0 14px 32px -10px rgb(0 0 0 / 0.55)'

/** Projects move up and down only. */
const verticalOnly: Modifier = ({ transform }) => ({ ...transform, x: 0 })

/**
 * A project (and its open missions) the person can drag up or down. While it
 * moves it lifts into a framed card so it reads as one piece; a 4 px threshold
 * keeps a plain click a click. The row itself stays the keyboard target (its
 * menu offers Move up / Move down), so the wrapper adds no tab stop.
 */
function SortableProject({ id, children }: { id: string; children: React.ReactNode }) {
  const { setNodeRef, listeners, transform, transition, isDragging } = useSortable({ id })
  return (
    <div
      ref={setNodeRef}
      // Grabbed by the project's own row; its missions below keep their clicks and menus.
      onPointerDown={(event) => {
        if ((event.target as Element).closest('[data-project-handle]')) listeners?.onPointerDown?.(event)
      }}
      data-testid={`sortable-project-${id}`}
      data-dragging={isDragging || undefined}
      style={{ transform: CSS.Translate.toString(transform), transition, ...(isDragging ? { boxShadow: DRAG_FRAME } : null) }}
      className={cn('relative rounded-lg', isDragging && 'z-20 cursor-grabbing bg-popover')}
    >
      {children}
    </div>
  )
}

const MENU_ITEM = 'flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-foreground hover:bg-muted focus-visible:bg-muted focus-visible:outline-none'

function ProjectItem({
  project,
  isActive,
  expanded,
  onSelect,
  onRemove,
  agentMode = false,
  hasTree = false,
  treeOpen = false,
  onToggleTree,
  conversations = [],
  activeConversationId = null,
  streamingConversationIds,
  unreadConversationIds,
  attentionConversationIds,
  attentionKinds,
  onSelectConversation,
  onToggleConversationFavorite,
  onDeleteConversation,
  onArchiveConversation,
  onUnarchiveConversation,
  pendingConversationIds,
  onOpenProjectSettings,
  assembleStatus = 'ready',
  onRetryAssemble,
  onMoveUp,
  onMoveDown,
}: {
  project: DesktopProject
  isActive: boolean
  expanded: boolean
  onSelect: () => void
  onRemove: () => void
  agentMode?: boolean
  hasTree?: boolean
  treeOpen?: boolean
  onToggleTree?: () => void
  conversations?: AgentConversation[]
  activeConversationId?: string | null
  /** Ids of EVERY conversation with a live agent turn — background threads keep
   *  their title shimmer, not just the focused one. */
  streamingConversationIds?: ReadonlySet<string>
  unreadConversationIds?: ReadonlySet<string>
  /** Missions waiting for the person (decision) or with a failed run. */
  attentionConversationIds?: ReadonlySet<string>
  attentionKinds?: ReadonlyMap<string, 'decision' | 'failed'>
  onSelectConversation?: (id: string) => void
  onToggleConversationFavorite?: (id: string) => void
  onDeleteConversation?: (id: string) => void
  onArchiveConversation?: (id: string) => void
  onUnarchiveConversation?: (id: string) => void
  pendingConversationIds?: ReadonlySet<string>
  /** Hover gear (Agent Mode): open this project's settings modal. */
  onOpenProjectSettings?: () => void
  /** Silent-add workspace assembly state (silent-project-add). */
  assembleStatus?: 'assembling' | 'failed' | 'ready'
  onRetryAssemble?: () => void
  /** Reorder from the row menu (the keyboard's way to do what dragging does); absent at the edge. */
  onMoveUp?: () => void
  onMoveDown?: () => void
}) {
  const { t } = useTranslation('nav')
  const [confirming, setConfirming] = useState(false)
  const confirmTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)

  useEffect(() => {
    return () => {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
    }
  }, [])

  // Context menu (right-click, the Menu key or Shift+F10) offers the same two-step removal as
  // the hover X, so keyboard and screen-reader users never need that X as a Tab stop.
  const [menuAt, setMenuAt] = useState<{ x: number; y: number } | null>(null)
  const menuItemRef = useRef<HTMLButtonElement | null>(null)
  const rowButtonRef = useRef<HTMLButtonElement | null>(null)
  useEffect(() => {
    if (!menuAt) return
    menuItemRef.current?.focus()
    const close = () => setMenuAt(null)
    // Closing from the keyboard hands focus back to the row it came from.
    const onKey = (ev: KeyboardEvent) => {
      if (ev.key === 'Escape') { ev.stopPropagation(); close(); rowButtonRef.current?.focus() }
      else if (ev.key === 'Tab') { ev.preventDefault(); close(); rowButtonRef.current?.focus() }
    }
    document.addEventListener('pointerdown', close)
    document.addEventListener('keydown', onKey, true)
    window.addEventListener('blur', close)
    return () => {
      document.removeEventListener('pointerdown', close)
      document.removeEventListener('keydown', onKey, true)
      window.removeEventListener('blur', close)
    }
  }, [menuAt])

  function requestRemove() {
    if (confirming) {
      if (confirmTimerRef.current) clearTimeout(confirmTimerRef.current)
      setConfirming(false)
      onRemove()
    } else {
      setConfirming(true)
      // Second step of the two-step removal: say it, the X turning into "Sure?" is silent for a screen reader.
      announce(t('projects.removeConfirmHint', { project: project.name }))
      confirmTimerRef.current = setTimeout(() => {
        setConfirming(false)
        confirmTimerRef.current = null
      }, CONFIRM_RESET_MS)
    }
  }

  function handleRemoveClick(e: React.MouseEvent) {
    e.stopPropagation()
    requestRemove()
  }

  // Mission state of this project's conversations, shown on the project row
  // whenever its tree is not on screen (closed, or the rail is collapsed).
  const rollup = useMemo(
    () => agentMode
      ? rollupMissions(conversations, {
          attention: attentionConversationIds,
          attentionKinds,
          live: streamingConversationIds,
          unread: unreadConversationIds,
        })
      : { needsAttention: false, hasFailed: false, isLive: false, unreadCount: 0 },
    [agentMode, conversations, attentionConversationIds, attentionKinds, streamingConversationIds, unreadConversationIds],
  )
  const treeVisible = treeOpen && expanded
  const liveCue = rollup.isLive && !treeVisible

  const showChevron = agentMode && hasTree && expanded
  const projectIcon = expanded ? (
    <FolderOpen
      aria-hidden
      className={cn(
        'flex-shrink-0 w-4 h-4',
        // Live work inside a closed tree takes the running tone; otherwise the selection's.
        liveCue ? 'text-accent-info' : isActive && 'text-accent-primary',
      )}
    />
  ) : (
    <span
      aria-hidden
      data-testid="project-monogram"
      className={cn(
        'flex h-5 w-5 flex-shrink-0 items-center justify-center rounded-md text-caption font-semibold leading-none',
        isActive ? 'text-foreground' : 'bg-muted text-foreground',
        liveCue && 'text-accent-info',
      )}
      style={isActive ? { background: 'color-mix(in srgb, var(--color-accent-primary) 15%, transparent)' } as CSSProperties : undefined}
    >
      {projectMonogram(project.name)}
    </span>
  )
  const collapsedBadge = !expanded && rollup.needsAttention && (
    <span className={COLLAPSED_BADGE} data-testid="project-attention-badge">
      <MissionAttentionMark kind={rollup.hasFailed ? 'failed' : 'decision'} />
    </span>
  )

  return (
    <div>
      <div
        data-project-handle
        onContextMenu={(e) => {
          e.preventDefault()
          // Opened from the keyboard (Menu key, Shift+F10) there is no pointer: anchor to the row.
          if (e.clientX === 0 && e.clientY === 0) {
            const rect = e.currentTarget.getBoundingClientRect()
            setMenuAt({ x: rect.left + 8, y: rect.bottom })
          } else setMenuAt({ x: e.clientX, y: e.clientY })
        }}
        className={cn(
          'group relative flex items-center gap-1 w-full h-8 rounded-md transition-colors duration-150',
          expanded ? 'pr-2' : 'justify-center',
          isActive
            ? 'bg-muted text-foreground'
            : 'text-muted-foreground hover:text-foreground hover:bg-muted/50'
        )}
      >
        {isActive && <NavRailIndicator />}
        <button
          type="button"
          onClick={onSelect}
          ref={rowButtonRef}
          // The Mac keyboard's delete key reports Backspace; there is no forward Delete.
          onKeyDown={(e) => { if (e.key === 'Delete' || e.key === 'Backspace') { e.preventDefault(); requestRemove() } }}
          aria-keyshortcuts={isMacKeyboard() ? 'Backspace' : 'Delete'}
          className={cn(
            'flex-1 min-w-0 flex items-center gap-2 h-full rounded-md text-left',
            expanded ? 'pl-2' : 'justify-center',
            ROW_FOCUS,
          )}
          title={!expanded ? project.name : undefined}
          aria-label={!expanded ? project.name : undefined}
          aria-current={isActive ? 'page' : undefined}
          data-project-row={project.id}
        >
          <span className="relative flex h-5 w-5 flex-shrink-0 items-center justify-center">
            <span className={cn('flex', showChevron && 'transition-opacity group-hover:opacity-0 group-focus-within:opacity-0')}>
              {projectIcon}
            </span>
            {collapsedBadge}
          </span>
          {expanded && (
            <>
              <span className="text-xs truncate min-w-0 text-left">{project.name}</span>
              {!treeVisible && <RollupMarks rollup={rollup} />}
              <span className="flex-1" aria-hidden />
            </>
          )}
        </button>
        {showChevron && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onToggleTree?.() }}
            className={cn(
              'absolute left-1.5 top-1/2 -translate-y-1/2 flex h-5 w-5 items-center justify-center rounded-sm hover:bg-muted',
              'opacity-0 group-hover:opacity-100 group-focus-within:opacity-100 focus-visible:opacity-100',
              ROW_FOCUS,
            )}
            aria-label={treeOpen ? t('projects.collapse', { name: project.name }) : t('projects.expand', { name: project.name })}
            aria-expanded={treeOpen}
          >
            {treeOpen ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
          </button>
        )}
        {assembleStatus === 'assembling' && (
          <span
            role="status"
            className={cn('inline-flex flex-shrink-0', !expanded && 'absolute bottom-1 right-1')}
            title={t('projects.assembling')}
            data-testid="assemble-indicator"
          >
            <RunStateDot state="working" />
            <span className="sr-only">{t('projects.assembling')}</span>
          </span>
        )}
        {assembleStatus === 'failed' && (
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onRetryAssemble?.() }}
            className={cn(
              'flex flex-shrink-0 items-center justify-center gap-1 rounded text-accent-warning bg-accent-warning/10 hover:bg-accent-warning/20 transition-colors',
              ROW_FOCUS,
              expanded ? 'h-5 px-1.5 text-caption font-medium' : 'absolute -bottom-0.5 right-0 h-4 w-4',
            )}
            title={t('projects.assembleFailed')}
            data-testid="assemble-retry"
            aria-label={t('projects.assembleFailed')}
          >
            <RotateCw className="h-3 w-3" aria-hidden />
            {expanded && <span>{t('projects.retrySetup')}</span>}
          </button>
        )}
        {expanded && (
          <>
            {onOpenProjectSettings && (
              <button
                type="button"
                onClick={(e) => { e.stopPropagation(); onOpenProjectSettings() }}
                className={cn(
                  'flex-shrink-0 flex items-center justify-center rounded-sm transition-all w-5 h-5',
                  'opacity-0 group-hover:opacity-50 group-focus-within:opacity-60 focus-visible:!opacity-100 hover:!opacity-100 hover:bg-muted',
                  ROW_FOCUS,
                )}
                aria-label={t('projects.settings', { name: project.name })}
                title={t('projects.settings', { name: project.name })}
              >
                <Settings className="w-3 h-3" />
              </button>
            )}
            <button
              type="button"
              tabIndex={-1}
              onClick={handleRemoveClick}
              className={cn(
                'flex-shrink-0 flex items-center justify-center rounded-sm transition-all',
                ROW_FOCUS,
                confirming
                  ? 'opacity-100 px-1.5 h-5 text-caption font-medium text-destructive bg-destructive/10 hover:bg-destructive/20'
                  : 'w-5 h-5 opacity-0 group-hover:opacity-50 group-focus-within:opacity-60 focus-visible:!opacity-100 hover:!opacity-100 hover:bg-muted'
              )}
              aria-label={confirming ? t('projects.confirmRemove', { name: project.name }) : t('projects.remove', { name: project.name })}
            >
              {confirming ? t('projects.confirmShort') : <X className="w-3 h-3" />}
            </button>
          </>
        )}
      </div>
      {menuAt && createPortal(
        <div
          role="menu"
          aria-label={project.name}
          data-testid="project-row-menu"
          style={{ position: 'fixed', left: menuAt.x, top: menuAt.y }}
          className="z-[80] min-w-40 rounded-md border border-border bg-popover p-1 text-popover-foreground shadow-3"
          onPointerDown={(e) => e.stopPropagation()}
          onKeyDown={(e) => {
            if (e.key !== 'ArrowDown' && e.key !== 'ArrowUp') return
            e.preventDefault()
            const items = [...e.currentTarget.querySelectorAll<HTMLButtonElement>('[role="menuitem"]')]
            const at = items.indexOf(document.activeElement as HTMLButtonElement)
            items[(at + (e.key === 'ArrowDown' ? 1 : items.length - 1)) % items.length]?.focus()
          }}
        >
          {onMoveUp && (
            <button
              ref={menuItemRef}
              type="button"
              role="menuitem"
              onClick={() => { setMenuAt(null); onMoveUp(); rowButtonRef.current?.focus() }}
              className={MENU_ITEM}
            >
              <ArrowUp className="h-3 w-3" aria-hidden />
              {t('projects.moveUp')}
            </button>
          )}
          {onMoveDown && (
            <button
              ref={onMoveUp ? undefined : menuItemRef}
              type="button"
              role="menuitem"
              onClick={() => { setMenuAt(null); onMoveDown(); rowButtonRef.current?.focus() }}
              className={MENU_ITEM}
            >
              <ArrowDown className="h-3 w-3" aria-hidden />
              {t('projects.moveDown')}
            </button>
          )}
          {(onMoveUp || onMoveDown) && <div role="separator" className="my-1 h-px bg-border" />}
          <button
            ref={onMoveUp || onMoveDown ? undefined : menuItemRef}
            type="button"
            role="menuitem"
            onClick={() => { setMenuAt(null); rowButtonRef.current?.focus(); requestRemove() }}
            className="flex w-full items-center gap-2 rounded-sm px-2 py-1.5 text-left text-xs text-destructive hover:bg-destructive/10 focus-visible:bg-destructive/10 focus-visible:outline-none"
          >
            <X className="h-3 w-3" aria-hidden />
            {t('projects.remove', { name: project.name })}
          </button>
        </div>,
        document.body,
      )}
      {agentMode && treeOpen && expanded && conversations.length > 0 && (
        <div className="mt-0.5 space-y-0.5">
          {conversations.map((c) => (
            <ConversationRow
              key={c.id}
              conversation={c}
              active={c.id === activeConversationId}
              streaming={streamingConversationIds?.has(c.id) ?? false}
              unread={unreadConversationIds?.has(c.id) ?? false}
              expanded={expanded}
              onSelect={() => onSelectConversation?.(c.id)}
              onToggleFavorite={() => onToggleConversationFavorite?.(c.id)}
              onDelete={() => onDeleteConversation?.(c.id)}
              onArchive={() => onArchiveConversation?.(c.id)}
              onUnarchive={() => onUnarchiveConversation?.(c.id)}
              pending={pendingConversationIds?.has(c.id)}
            />
          ))}
        </div>
      )}
    </div>
  )
}

/** Header row of a virtual conversation group (Favorites, Home). The icon
 *  swaps for a disclosure chevron on hover/focus in the expanded rail. */
function GroupHeader({
  icon,
  label,
  open,
  expanded,
  rollup,
  onClick,
}: {
  icon: (cls: string) => React.ReactNode
  label: string
  open: boolean
  expanded: boolean
  rollup: MissionRollup
  onClick: () => void
}) {
  const treeVisible = open && expanded
  return (
    <button
      type="button"
      onClick={onClick}
      className={cn(
        'group flex items-center gap-2 w-full h-8 rounded-md transition-colors',
        'text-muted-foreground hover:text-foreground hover:bg-muted/50',
        expanded ? 'px-2' : 'px-0 justify-center',
        ROW_FOCUS,
      )}
      aria-label={label}
      aria-expanded={open}
      title={!expanded ? label : undefined}
    >
      <span className="relative flex h-5 w-5 flex-shrink-0 items-center justify-center">
        {expanded
          ? (
              <>
                {icon(cn('h-4 w-4 transition-opacity group-hover:opacity-0 group-focus-visible:opacity-0', rollup.isLive && !treeVisible && 'text-accent-info'))}
                <span className="absolute inset-0 hidden items-center justify-center group-hover:flex group-focus-visible:flex">
                  {open ? <ChevronDown className="w-3.5 h-3.5" /> : <ChevronRight className="w-3.5 h-3.5" />}
                </span>
              </>
            )
          : icon(cn('w-4 h-4 flex-shrink-0', rollup.isLive && 'text-accent-info'))}
        {!expanded && rollup.needsAttention && (
          <span className={COLLAPSED_BADGE}>
            <MissionAttentionMark kind={rollup.hasFailed ? 'failed' : 'decision'} />
          </span>
        )}
      </span>
      {expanded && <span className="text-xs truncate min-w-0 text-left">{label}</span>}
      {!treeVisible && <RollupMarks rollup={expanded ? rollup : { ...rollup, needsAttention: false, unreadCount: 0 }} />}
      {expanded && <span className="flex-1" aria-hidden />}
    </button>
  )
}

export function ArcSidebar({
  onAddProject,
  onOpenLoops,
  onOpenPlugins,
}: ArcSidebarProps) {
  const { t } = useTranslation('nav')
  const { t: tAgent } = useTranslation('agent')
  const { projects, activeProjectId, setActiveProjectId, removeProject, reorderProjects } = useDesktop()
  const assembleProgress = useAssembleProgress()
  const navigate = useNavigate()
  const location = useLocation()
  const onLoopsRoute = location.pathname.startsWith('/loops')
  const onPluginsRoute = location.pathname.startsWith('/plugins')
  const onGlobalRoute = onLoopsRoute || onPluginsRoute || location.pathname.startsWith('/docs')
  const { leftMode, setLeftMode } = useSidebarPin()
  const { uiMode, requestedMode, toggleUiMode } = useUiMode()
  // Progressive disclosure: the Board switch and Loops appear once they are useful (or on screen).
  const disclosure = useInterfaceLevel()
  const showModeSwitch = disclosure.isVisible('board') || uiMode === 'kanban' || requestedMode === 'kanban'
  const showLoops = disclosure.isVisible('loops') || onLoopsRoute
  const somethingHidden = hasHiddenConcepts(disclosure.state)
  const [showingEverything, setShowingEverything] = useState(false)
  const showEverything = () => {
    if (showingEverything) return
    setShowingEverything(true)
    disclosure.setLevel('full')
      .then(() => announce(t('arcSidebar.showEverythingDone')))
      .catch(() => notifyError(t('arcSidebar.showEverythingFailed'), { retry: showEverything }))
      .finally(() => setShowingEverything(false))
  }
  const agentChat = useAgentChat()
  // A mission is live while a turn streams or its agents work in the background.
  const { backgroundConversationIds } = useMissionSessions()
  const streamingConversationIds = useStreamingConversationIds()
  const liveConversationIds = useMemo(
    () => backgroundConversationIds.size === 0 ? streamingConversationIds : new Set([...streamingConversationIds, ...backgroundConversationIds]),
    [streamingConversationIds, backgroundConversationIds],
  )
  const agentMode = uiMode === 'agent'

  // Conversations grouped by pinned project (null → Home). A pin to a
  // since-removed project folds into Home — nothing server-side nulls
  // pinned_project_id on project removal, and an unrendered bucket would make
  // the conversation permanently unreachable.
  const archiveScope = agentChat.archiveScope ?? 'active'
  const scopedConversations = useMemo(
    () => agentChat.conversations.filter((conversation) => archiveScope === 'all' || (archiveScope === 'archived') === Boolean(conversation.archivedAt)),
    [agentChat.conversations, archiveScope],
  )
  const grouped = useMemo(() => {
    const map = new Map<string, AgentConversation[]>()
    const liveProjectIds = new Set(projects.map((p) => p.id))
    for (const c of scopedConversations) {
      if (agentChat.favoriteConversationIds.has(c.id)) continue
      const key = c.pinned_project_id && liveProjectIds.has(c.pinned_project_id) ? c.pinned_project_id : HOME_KEY
      const arr = map.get(key)
      if (arr) arr.push(c)
      else map.set(key, [c])
    }
    return map
  }, [scopedConversations, agentChat.favoriteConversationIds, projects])
  const favoriteConversations = useMemo(
    () => scopedConversations.filter((c) => agentChat.favoriteConversationIds.has(c.id)),
    [scopedConversations, agentChat.favoriteConversationIds],
  )

  const [activeOnly, setActiveOnly] = useState<boolean>(loadActiveOnly)
  // One filter for the person: All (every current mission), Active (working now) or Archived.
  // It drives the list's archive scope and the "working now" narrowing together.
  const missionFilter: MissionFilter = archiveScope === 'archived' ? 'archived' : activeOnly ? 'active' : 'all'
  const setArchiveScope = agentChat.setArchiveScope
  const setMissionFilter = useCallback((filter: MissionFilter) => {
    setArchiveScope(filter === 'archived' ? 'archived' : 'active')
    const next = filter === 'active'
    saveActiveOnly(next)
    setActiveOnly(next)
  }, [setArchiveScope])
  // The former "archived and current together" scope is not a choice any more: it reads as All.
  useEffect(() => { if (archiveScope === 'all') setArchiveScope('active') }, [archiveScope, setArchiveScope])
  // The open mission stays listed so the person never loses their place.
  const openConversationId = agentChat.active?.id ?? null
  // A mission an external MCP client is driving has no turn of its own while it logs the
  // client's actions: recent activity keeps it listed, so the person can follow along.
  const keepRecentMcp = useCallback((c: AgentConversation) => c.origin === 'mcp' && Date.now() - parseTimestampMs(c.updated_at) < RECENT_MCP_MS, [])
  const visibleFavorites = useMemo(
    () => activeOnly ? filterActiveConversations(favoriteConversations, liveConversationIds, openConversationId, keepRecentMcp) : favoriteConversations,
    [activeOnly, favoriteConversations, liveConversationIds, openConversationId, keepRecentMcp],
  )
  const visibleGrouped = useMemo(() => {
    if (!activeOnly) return grouped
    const map = new Map<string, AgentConversation[]>()
    for (const [key, list] of grouped) map.set(key, filterActiveConversations(list, liveConversationIds, openConversationId, keepRecentMcp))
    return map
  }, [activeOnly, grouped, liveConversationIds, openConversationId, keepRecentMcp])
  const visibleHome = visibleGrouped.get(HOME_KEY) ?? []
  const filterLeavesNothing = visibleFavorites.length === 0
    && [...visibleGrouped.values()].every((list) => list.length === 0)
  const rollupSets = {
    attention: agentChat.attentionConversationIds,
    attentionKinds: agentChat.attentionKinds,
    live: liveConversationIds,
    unread: agentChat.unreadConversationIds,
  }
  const favoritesRollup = rollupMissions(visibleFavorites, rollupSets)
  const homeRollup = rollupMissions(visibleHome, rollupSets)

  const [expandedTree, setExpandedTree] = useState<Set<string>>(loadExpanded)
  const favoriteTreeOpen = expandedTree.has(FAVORITES_KEY)
  // Default-expand the active project the first time we enter Agent Mode.
  useEffect(() => {
    if (!agentMode || !activeProjectId) return
    setExpandedTree((prev) => {
      if (prev.has(activeProjectId)) return prev
      const next = new Set(prev)
      next.add(activeProjectId)
      saveExpanded(next)
      return next
    })
    // Only on entering agent mode / active project change.
  }, [agentMode, activeProjectId])

  const toggleTree = (projectId: string) => {
    setExpandedTree((prev) => {
      const next = new Set(prev)
      if (next.has(projectId)) next.delete(projectId)
      else next.add(projectId)
      saveExpanded(next)
      return next
    })
  }
  const openTree = (key: string) => {
    setExpandedTree((prev) => {
      if (prev.has(key)) return prev
      const next = new Set(prev)
      next.add(key)
      saveExpanded(next)
      return next
    })
  }

  // Also leaves a global route (/loops, /docs, /settings) so the thread is visible on the agent surface.
  const handleSelectConversation = useOpenMission()

  const pendingMissionActionsRef = useRef(new Set<string>())
  const [pendingMissionActions, setPendingMissionActions] = useState<ReadonlySet<string>>(new Set())
  const [missionActionError, setMissionActionError] = useState<string | null>(null)

  const handleArchiveConversation = async (id: string): Promise<void> => {
    if (pendingMissionActionsRef.current.has(id)) return
    pendingMissionActionsRef.current.add(id)
    setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    setMissionActionError(null)
    try {
      await agentChat.archiveConversation(id)
    } catch (error) {
      const live = error && typeof error === 'object' && 'code' in error && error.code === 'MISSION_LIVE'
      setMissionActionError(tAgent(live ? 'archive.liveRefusal' : 'archive.failed'))
    } finally {
      pendingMissionActionsRef.current.delete(id)
      setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    }
  }

  const handleUnarchiveConversation = async (id: string): Promise<void> => {
    if (pendingMissionActionsRef.current.has(id)) return
    pendingMissionActionsRef.current.add(id)
    setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    setMissionActionError(null)
    try {
      await agentChat.unarchiveConversation(id)
    } catch {
      setMissionActionError(tAgent('archive.restoreFailed'))
    } finally {
      pendingMissionActionsRef.current.delete(id)
      setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    }
  }

  const handleDeleteConversation = async (id: string): Promise<void> => {
    if (pendingMissionActionsRef.current.has(id)) return
    pendingMissionActionsRef.current.add(id)
    setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    setMissionActionError(null)
    try {
      await agentChat.deleteConversation(id)
    } catch {
      setMissionActionError(tAgent('deleteFailed'))
      notifyError(tAgent('deleteFailed'))
    } finally {
      pendingMissionActionsRef.current.delete(id)
      setPendingMissionActions(new Set(pendingMissionActionsRef.current))
    }
  }

  const handleToggleFavoriteConversation = (id: string) => {
    agentChat.toggleFavoriteConversation(id)
  }

  // Selecting a project from the sidebar. When the user is on a GLOBAL route
  // (/loops, /docs) and taps a project, switching activeProjectId alone doesn't
  // leave the global page — and tapping the ALREADY-active project is a no-op
  // (no state change → the route-memory effect never fires). So when on a global
  // route, navigate the active project back to its dashboard explicitly; a
  // different project still goes through setActiveProjectId (the route-memory
  // effect restores its last surface).
  function handleSelectProject(projectId: string) {
    // Agent Mode: selecting a project sets it active AND toggles its tree —
    // never navigates routes (the center is the agent surface, not a route).
    if (agentMode) {
      setActiveProjectId(projectId)
      if (!expanded) {
        // Hidden sidebar: show it on the project's mission list instead of
        // toggling a tree nobody can see.
        setLeftMode('pinned-open')
        openTree(projectId)
        return
      }
      toggleTree(projectId)
      return
    }
    if (projectId === activeProjectId) {
      // Already active: only meaningful when viewing a global page — return to
      // the project's dashboard (no state change would fire the route effect).
      if (onGlobalRoute) {
        navigate('/')
      }
      return
    }
    // Different project: switching activeProjectId fires the route-memory effect,
    // which navigates to that project's last surface (off any global route).
    setActiveProjectId(projectId)
  }

  // The sidebar is either shown (docked, it takes its width from the content)
  // or hidden. It never floats over the content.
  const docked = leftMode === 'pinned-open'
  const expanded = docked
  // Drag-resizable width (persisted), applied imperatively through the panel
  // ref — 300px expanded, 0px when hidden.
  const resize = useResizableSidebar('left-arc', {
    side: 'left', defaultWidth: 300, min: 200, max: 460, collapsedWidth: 0, expanded, docked,
  })

  /** Collapsed rail: a group header opens the sidebar (pinned) on that group. */
  const expandOnGroup = (key: string) => {
    if (expanded) { toggleTree(key); return }
    setLeftMode('pinned-open')
    openTree(key)
  }

  // The person's order of projects: dragged, or moved from a row's menu.
  const dragSensors = useSensors(useSensor(PointerSensor, { activationConstraint: { distance: 4 } }))
  const moveProject = (from: number, to: number) => {
    const ids = arrayMove(projects.map((project) => project.id), from, to)
    announce(t('projects.moved', { name: projects[from].name, position: to + 1, total: projects.length }))
    reorderProjects(ids).catch(() => notifyError(t('projects.reorderFailed')))
  }
  const handleProjectDragEnd = ({ active, over }: DragEndEvent) => {
    if (!over || active.id === over.id) return
    const from = projects.findIndex((project) => project.id === active.id)
    const to = projects.findIndex((project) => project.id === over.id)
    if (from >= 0 && to >= 0) moveProject(from, to)
  }

  async function handleRemove(project: DesktopProject) {
    try {
      await removeProject(project.id)
    } catch {
      // errors handled via toast in parent
    }
  }

  function handleModeRadioKeyDown(e: ReactKeyboardEvent<HTMLButtonElement>) {
    if (!['ArrowLeft', 'ArrowRight', 'ArrowUp', 'ArrowDown'].includes(e.key)) return
    e.preventDefault()
    // Two radios: any arrow lands on the OTHER one. Focus it directly instead of
    // waiting for the transition to repaint aria-checked (the focus would stay on
    // the old radio and the next arrow would flip back).
    toggleUiMode()
    const other = e.currentTarget.parentElement?.querySelector<HTMLElement>('[role="radio"]:not([data-mode="' + e.currentTarget.dataset.mode + '"])')
    other?.focus()
  }

  const rowClass = (activeRow: boolean) => cn(
    'relative flex items-center gap-2 w-full h-8 rounded-md transition-colors duration-150',
    expanded ? 'px-2' : 'px-0 justify-center',
    activeRow
      ? 'bg-muted text-foreground'
      : 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
    ROW_FOCUS,
  )

  return (
    <aside
      ref={resize.wrapperRef}
      tabIndex={-1}
      aria-label={t('arcSidebar.landmark')}
      className="relative h-full flex-shrink-0 transition-[width] duration-200 ease-in-out"
    >
    <div
      ref={resize.panelRef}
      inert={!expanded}
      aria-hidden={!expanded}
      data-testid="arc-sidebar-panel"
      data-area="missions"
      className={cn(
        // App chrome, not a page: a click or right-click never selects its text.
        'area-surface absolute inset-y-0 left-0 z-30 flex flex-col border-r border-border surface-side overflow-hidden select-none',
        // Width is set imperatively by useResizableSidebar (px). The transition
        // animates collapse/expand + keyboard nudges; a drag turns it off itself.
        'transition-[width] duration-200 ease-in-out',
        !expanded && 'invisible border-none',
      )}
    >
      {expanded && (
        <SidebarResizeGrip
          side="left"
          dragging={resize.dragging}
          width={resize.width}
          min={200}
          max={460}
          label={t('arcSidebar.resize')}
          onPointerDown={resize.onGripPointerDown}
          onKeyDown={resize.onGripKeyDown}
        />
      )}

      {/* Agent Mode cluster — mode switch (both modes), New agent + Search (agent).
          One group: 6 px between its controls, the same 8 px above and below. */}
      {FEATURE_AGENT_MODE && (
        <div className="py-2 px-1.5 space-y-1.5 border-b border-border">
          {agentMode && (
            <NewMissionButton
              expanded={expanded}
              projectId={activeProjectId}
              onNewHere={() => {
                // Default the draft pin to the active project (null ⇒ Home).
                agentChat.startNewConversation(activeProjectId)
                if (onGlobalRoute) navigate('/')
              }}
            />
          )}
          {!showModeSwitch ? null : expanded ? (
            <div
              role="radiogroup"
              aria-label={tAgent('modeSwitch.label')}
              className="grid grid-cols-2 gap-0.5 rounded-md border border-border p-0.5"
              data-testid="ui-mode-switch"
            >
              {([
                { mode: 'agent', label: tAgent('modeSwitch.mission'), Icon: MessagesSquare },
                { mode: 'kanban', label: tAgent('modeSwitch.board'), Icon: LayoutGrid },
              ] as const).map(({ mode, label, Icon }) => {
                const checked = (requestedMode ?? uiMode) === mode
                return (
                  <button
                    key={mode}
                    type="button"
                    role="radio"
                    data-mode={mode}
                    aria-checked={checked}
                    tabIndex={checked ? 0 : -1}
                    onClick={() => { if (!checked) toggleUiMode() }}
                    onKeyDown={handleModeRadioKeyDown}
                    className={cn(
                      'flex h-7 min-w-0 items-center justify-center gap-1.5 rounded px-2 text-xs transition-colors',
                      checked
                        ? 'bg-muted text-foreground'
                        : 'text-muted-foreground hover:text-foreground hover:bg-muted/50',
                      ROW_FOCUS,
                    )}
                  >
                    <Icon className={cn('w-3.5 h-3.5 flex-shrink-0', checked && 'text-accent-primary')} aria-hidden />
                    <span className="truncate">{label}</span>
                  </button>
                )
              })}
            </div>
          ) : (
            <button
              type="button"
              onClick={toggleUiMode}
              className={rowClass(false)}
              aria-label={tAgent('modeSwitch.current', { mode: agentMode ? tAgent('modeSwitch.mission') : tAgent('modeSwitch.board') })}
              title={tAgent('modeSwitch.current', { mode: agentMode ? tAgent('modeSwitch.mission') : tAgent('modeSwitch.board') })}
              data-testid="ui-mode-switch"
            >
              {agentMode
                ? <MessagesSquare className="w-4 h-4 flex-shrink-0 text-accent-primary" />
                : <LayoutGrid className="w-4 h-4 flex-shrink-0 text-accent-primary" />}
            </button>
          )}
          {agentMode && (
            <button
              type="button"
              onClick={openCommandPalette}
              className={rowClass(false)}
              aria-label={tAgent('search')}
              title={!expanded ? tAgent('search') : undefined}
            >
              <Search className="w-4 h-4 flex-shrink-0" />
              {expanded && <span className="text-xs whitespace-nowrap">{tAgent('search')}</span>}
            </button>
          )}
        </div>
      )}

      {/* Loops + Plugins — global tools, above the project list */}
      {FEATURE_LOOPS_SECTION && (
        <>
          {/* The tour's Loops stop points here only while Loops is shown. */}
          <nav data-tour={showLoops ? 'sidebar-tools' : undefined} aria-label={t('arcSidebar.sectionTools')} className="py-2 px-1.5">
            {expanded && <div className={SECTION_LABEL} aria-hidden>{t('arcSidebar.sectionTools')}</div>}
            {showLoops && <button
              type="button"
              onClick={onOpenLoops}
              className={rowClass(onLoopsRoute)}
              aria-label={t('arcSidebar.loops')}
              aria-current={onLoopsRoute ? 'page' : undefined}
              title={!expanded ? t('arcSidebar.loops') : undefined}
            >
              {onLoopsRoute && <NavRailIndicator />}
              <Workflow className={cn('w-4 h-4 flex-shrink-0', onLoopsRoute && 'text-accent-primary')} />
              {expanded && <span className="text-xs whitespace-nowrap">{t('arcSidebar.loops')}</span>}
            </button>}
            <button
              type="button"
              onClick={onOpenPlugins}
              className={cn(showLoops && 'mt-0.5', rowClass(onPluginsRoute))}
              aria-label={t('arcSidebar.plugins')}
              aria-current={onPluginsRoute ? 'page' : undefined}
              title={!expanded ? t('arcSidebar.plugins') : undefined}
            >
              {onPluginsRoute && <NavRailIndicator />}
              <Puzzle className={cn('w-4 h-4 flex-shrink-0', onPluginsRoute && 'text-accent-primary')} />
              {expanded && <span className="text-xs whitespace-nowrap">{t('arcSidebar.plugins')}</span>}
            </button>
          </nav>
          <div className="border-t border-border" aria-hidden />
        </>
      )}

      {/* Projects list */}
      <nav data-tour="sidebar-projects" aria-label={t('arcSidebar.sectionProjects')} className="flex-1 overflow-y-auto py-2 px-1.5 space-y-0.5">
        {agentMode && visibleFavorites.length > 0 && (
          <div className="mb-2 space-y-0.5 border-b border-border/70 pb-2">
            <GroupHeader
              icon={(cls) => <Heart aria-hidden className={cn(cls, 'fill-current text-accent-primary')} />}
              label={tAgent('favoriteMissions')}
              open={favoriteTreeOpen}
              expanded={expanded}
              rollup={favoritesRollup}
              onClick={() => expandOnGroup(FAVORITES_KEY)}
            />
            {favoriteTreeOpen && expanded && (
              <div className="mt-0.5 space-y-0.5">
                {visibleFavorites.map((c) => (
                  <ConversationRow
                    key={c.id}
                    conversation={c}
                    active={c.id === agentChat.active?.id}
                    streaming={liveConversationIds.has(c.id)}
                    unread={agentChat.unreadConversationIds.has(c.id)}
                    favorite
                    expanded={expanded}
                    onSelect={() => handleSelectConversation(c.id)}
                    onToggleFavorite={() => handleToggleFavoriteConversation(c.id)}
                    onDelete={() => void handleDeleteConversation(c.id)}
                    onArchive={() => void handleArchiveConversation(c.id)}
                    onUnarchive={() => void handleUnarchiveConversation(c.id)}
                    pending={pendingMissionActions.has(c.id)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        {expanded && (
          <div className={cn(SECTION_LABEL, 'flex items-center justify-between')}>
            <span aria-hidden>{t('arcSidebar.sectionProjects')}</span>
            {agentMode && (
              <MissionFilterMenu value={missionFilter} onChange={setMissionFilter} />
            )}
          </div>
        )}
        {expanded && agentMode && missionActionError && (
          <p role="alert" className="px-2 py-1 text-xs text-destructive">{missionActionError}</p>
        )}
        {expanded && agentMode && agentChat.conversationsLoading && (
          <p role="status" className="px-2 py-1 text-xs text-muted-foreground">{t('missionArchive.loading')}</p>
        )}
        {expanded && agentMode && agentChat.conversationsError && (
          <button type="button" className="px-2 py-1 text-xs text-destructive" onClick={() => void agentChat.refreshConversations()}>{t('missionArchive.loadFailed')}</button>
        )}
        {expanded && agentMode && !agentChat.conversationsLoading && !agentChat.conversationsError && filterLeavesNothing && (
          <p className="px-2 py-1 text-xs text-muted-foreground">{t(`missionFilter.empty.${missionFilter}`)}</p>
        )}
        {/* Home group (agent mode) — conversations with no pinned project */}
        {agentMode && visibleHome.length > 0 && (
          <div>
            <GroupHeader
              icon={(cls) => <Home aria-hidden className={cls} />}
              label={tAgent('home')}
              open={expandedTree.has(HOME_KEY)}
              expanded={expanded}
              rollup={homeRollup}
              onClick={() => expandOnGroup(HOME_KEY)}
            />
            {expandedTree.has(HOME_KEY) && expanded && (
              <div className="mt-0.5 space-y-0.5">
                {visibleHome.map((c) => (
                  <ConversationRow
                    key={c.id}
                    conversation={c}
                    active={c.id === agentChat.active?.id}
                    streaming={liveConversationIds.has(c.id)}
                    unread={agentChat.unreadConversationIds.has(c.id)}
                    expanded={expanded}
                    onSelect={() => handleSelectConversation(c.id)}
                    onToggleFavorite={() => handleToggleFavoriteConversation(c.id)}
                    onDelete={() => void handleDeleteConversation(c.id)}
                    onArchive={() => void handleArchiveConversation(c.id)}
                    onUnarchive={() => void handleUnarchiveConversation(c.id)}
                    pending={pendingMissionActions.has(c.id)}
                  />
                ))}
              </div>
            )}
          </div>
        )}
        <DndContext sensors={dragSensors} collisionDetection={closestCenter} modifiers={[verticalOnly]} onDragEnd={handleProjectDragEnd} accessibility={SILENT_DRAG}>
        <SortableContext items={projects.map((project) => project.id)} strategy={verticalListSortingStrategy}>
        {projects.map((project, index) => {
          const convs = visibleGrouped.get(project.id) ?? []
          return (
            <SortableProject key={project.id} id={project.id}>
            <ProjectItem
              project={project}
              onMoveUp={index > 0 ? () => moveProject(index, index - 1) : undefined}
              onMoveDown={index < projects.length - 1 ? () => moveProject(index, index + 1) : undefined}
              isActive={project.id === activeProjectId && !onGlobalRoute}
              expanded={expanded}
              onSelect={() => handleSelectProject(project.id)}
              onRemove={() => handleRemove(project)}
              agentMode={agentMode}
              hasTree={convs.length > 0}
              treeOpen={expandedTree.has(project.id)}
              onToggleTree={() => toggleTree(project.id)}
              conversations={convs}
              activeConversationId={agentChat.active?.id ?? null}
              streamingConversationIds={liveConversationIds}
              unreadConversationIds={agentChat.unreadConversationIds}
              attentionConversationIds={agentChat.attentionConversationIds}
              attentionKinds={agentChat.attentionKinds}
              onSelectConversation={handleSelectConversation}
              onToggleConversationFavorite={handleToggleFavoriteConversation}
              onDeleteConversation={(id) => void handleDeleteConversation(id)}
              onArchiveConversation={(id) => void handleArchiveConversation(id)}
              onUnarchiveConversation={(id) => void handleUnarchiveConversation(id)}
              pendingConversationIds={pendingMissionActions}
              assembleStatus={assembleProgress.statusFor(project.id)}
              onRetryAssemble={() => { void assembleProgress.retry(project.id) }}
              onOpenProjectSettings={agentMode ? () => openProjectSettings(undefined, undefined, project.id) : undefined}
            />
            </SortableProject>
          )
        })}
        </SortableContext>
        </DndContext>

        {/* Add project */}
        <button
          type="button"
          onClick={onAddProject}
          className={rowClass(false)}
          aria-label={t('projects.addProject')}
          title={!expanded ? t('projects.addProject') : undefined}
        >
          <Plus className="w-4 h-4 flex-shrink-0" />
          {expanded && <span className="text-xs whitespace-nowrap">{t('projects.addProject')}</span>}
        </button>
      </nav>

      {/* Progressive disclosure: a quiet way to see every surface now (Settings ▸ Appearance ▸ Interface). */}
      {expanded && somethingHidden && (
        <div className="shrink-0 px-3.5 pb-2 pt-1">
          <button
            type="button"
            onClick={showEverything}
            disabled={showingEverything}
            title={t('arcSidebar.showEverythingHint')}
            data-testid="show-everything"
            className="rounded-control text-caption text-muted-foreground underline-offset-2 transition-colors hover:text-foreground hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-ring disabled:opacity-60"
          >
            {t('arcSidebar.showEverything')}
          </button>
        </div>
      )}
    </div>
    </aside>
  )
}

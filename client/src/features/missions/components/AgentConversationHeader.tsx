import { PRIMARY_PANE, useMissionPaneClose, useMissionPaneId } from '../context/MissionSplitViewsContext'
import { MissionWindowAction } from './MissionWindowAction'
import { MissionPaneLayoutMenu } from './MissionPaneLayoutMenu'
import { useState, useRef, useEffect, useCallback } from 'react'
import { useTranslation } from 'react-i18next'
import { motion, AnimatePresence } from 'motion/react'
import { MoreVertical, Pencil, Copy, Check, ChevronRight, GitFork, Trash2, Heart, Download, X, SlidersHorizontal, SquareTerminal } from 'lucide-react'
import { useMissionTerminalActions } from './MissionTerminalTabs'
import { MissionPlanReminderPanel } from './MissionPlanReminderPanel'
import { toast } from 'sonner'
import { useAgentChat } from '../context/AgentChatContext'
import { useStreamingConversationIds } from '../hooks/useAgentLive'
import { useForkMission } from '../hooks/useForkMission'
import { useDesktop } from '../../../hooks/useDesktop'
import { cn } from '../../../lib/utils'
import type { AgentConversation, AgentMessage } from '../lib/agent-api'
import { endWords, turnRowOf, workText, type Translate } from '../lib/turn-work'
import { automaticTurnKey } from '../lib/transcript-list'

import { notifyError } from '../../../lib/notify-error'
import { MissionTabControls, useMissionPaneTabbed } from './MissionTabControls'
import { requestTabRename } from '../lib/mission-tab-rename'
type TranscriptProject = {
  name?: string | null
  path?: string | null
}

type TranscriptOptions = {
  exportedAt?: string
}

type TranscriptConversation = Pick<AgentConversation, 'id' | 'title'>

export function formatMissionTranscript(
  active: TranscriptConversation,
  messages: AgentMessage[],
  project: TranscriptProject | null | undefined,
  t: Translate,
  options?: TranscriptOptions,
): string {
  const labelled = (key: string, value = '') => t('common:labelled', { label: t(`header.transcript.${key}`), value }).trim()
  const lines = [
    labelled('mission', active.title?.trim() || t('header.untitled')),
    labelled('id', active.id),
  ]

  if (project?.name) lines.push(labelled('project', project.name))
  if (project?.path) lines.push(labelled('path', project.path))
  lines.push(labelled('exported', options?.exportedAt ?? new Date().toISOString()), '', labelled('messages'))

  if (messages.length === 0) {
    lines.push(t('header.transcript.none'))
    return lines.join('\n')
  }

  messages.forEach((message, index) => {
    if (index > 0) lines.push('')
    // As it reads on the screen: the work between two messages in words, and what Specrails says under its own name.
    const row = turnRowOf(message)
    const isAgent = message.role === 'assistant' || row?.kind === 'turn-work'
    const isPerson = message.role === 'user' && !automaticTurnKey(message)
    const who = isAgent ? t('message.agent') : isPerson ? t('message.you') : 'Specrails'
    const text = !row ? message.content : row.kind === 'turn-work' ? workText(row, t) : [endWords(row, t), row.detail].filter(Boolean).join('\n')
    lines.push(`[${message.created_at}] ${who}`, text)
  })

  return lines.join('\n')
}

export function safeTranscriptFilename(title: string | null | undefined, id: string): string {
  const slug = (title ?? '')
    .normalize('NFKD')
    .replace(/[\u0300-\u036f]/g, '')
    .toLowerCase()
    .replace(/[^a-z0-9]+/g, '-')
    .replace(/^-+|-+$/g, '')
  const fallback = id.trim() || 'mission'
  return `${slug || fallback}.txt`
}

/**
 * The conversation title bar for the Agent-Mode surface — a quiet breadcrumb
 * (`<project path> / <conversation title>`) with a `⋮` overflow menu whose
 * primary action is Rename (inline edit), followed by copy-to-clipboard helpers.
 * Only renders for an ACTIVE conversation; designed to sit flush at the top of
 * the thread, reading as chrome rather than content. Hand-rolled glass menu to
 * match `AgentMissionSelector` (no Radix dep); closes on outside-click / Esc.
 */
export function AgentConversationHeader() {
  const closePane = useMissionPaneClose()
  const { t } = useTranslation('agent')
  const { active, messages, renameConversation, deleteConversation, startNewConversation, favoriteConversationIds, toggleFavoriteConversation, draftPinnedProjectId, materializeDraftConversation } = useAgentChat()
  const streamingConversationIds = useStreamingConversationIds()
  const fork = useForkMission()
  const { projects } = useDesktop()
  const [menuOpen, setMenuOpen] = useState(false)
  const [editing, setEditing] = useState(false)
  const [draft, setDraft] = useState('')
  const [copied, setCopied] = useState<string | null>(null)
  const [confirmingDelete, setConfirmingDelete] = useState(false)
  /** The menu shows the mission's Advanced settings (the plan reminder) in place. */
  const [advanced, setAdvanced] = useState(false)
  const rootRef = useRef<HTMLDivElement>(null)
  /** The controls ride the pane's tab while the panes show as tabs (MissionTabControls). */
  const controlsRef = useRef<HTMLDivElement>(null)
  const inputRef = useRef<HTMLInputElement>(null)
  const tabbed = useMissionPaneTabbed()
  const terminal = useMissionTerminalActions(active?.id, active?.pinned_project_id)
  const paneId = useMissionPaneId() ?? PRIMARY_PANE

  // A new mission (not created yet) has the same header: its chosen project, "New mission".
  const projectId = active ? active.pinned_project_id : draftPinnedProjectId
  const project = projectId ? projects.find((p) => p.id === projectId) ?? null : null
  const title = active ? active.title?.trim() || t('header.untitled') : t('mission.new')
  const isFavorite = active ? favoriteConversationIds.has(active.id) : false

  // Close the menu on outside-click / Esc.
  useEffect(() => {
    if (!menuOpen) return
    const onDown = (e: MouseEvent) => {
      const target = e.target as Node
      if (rootRef.current?.contains(target) || controlsRef.current?.contains(target)) return
      setMenuOpen(false)
    }
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setMenuOpen(false) }
    document.addEventListener('mousedown', onDown)
    document.addEventListener('keydown', onKey)
    return () => {
      document.removeEventListener('mousedown', onDown)
      document.removeEventListener('keydown', onKey)
    }
  }, [menuOpen])

  // A closed menu discards a pending delete confirmation and returns from Advanced.
  useEffect(() => { if (!menuOpen) { setConfirmingDelete(false); setAdvanced(false) } }, [menuOpen])

  // Keyboard menu contract (same as the composer's + menu): focus the first
  // item on open, roving focus with arrows/Home/End, focus back to ⋮ on close.
  const menuTriggerRef = useRef<HTMLButtonElement>(null)
  const menuRef = useRef<HTMLDivElement>(null)
  const focusableMenuItems = () => Array.from(menuRef.current?.querySelectorAll<HTMLElement>('[role="menuitem"]:not([disabled])') ?? [])
  const wasMenuOpen = useRef(false)
  useEffect(() => {
    const hasClosed = wasMenuOpen.current && !menuOpen
    wasMenuOpen.current = menuOpen
    if (menuOpen) {
      // AnimatePresence mounts the menu on the next frame.
      const id = requestAnimationFrame(() => focusableMenuItems()[0]?.focus())
      return () => cancelAnimationFrame(id)
    }
    // Not on mounting: a page that opens has nobody's focus to give back.
    if (!hasClosed) return
    if (document.activeElement === document.body || menuRef.current?.contains(document.activeElement)) menuTriggerRef.current?.focus()
  }, [menuOpen])
  const onMenuKeyDown = (e: React.KeyboardEvent<HTMLDivElement>) => {
    // The Advanced panel is a small form: its fields keep Tab and the arrow keys.
    if (advanced) return
    const items = focusableMenuItems()
    if (items.length === 0) return
    const index = items.indexOf(document.activeElement as HTMLElement)
    const focus = (i: number) => items[((i % items.length) + items.length) % items.length]?.focus()
    if (e.key === 'ArrowDown') { e.preventDefault(); focus(index + 1) }
    else if (e.key === 'ArrowUp') { e.preventDefault(); focus(index - 1) }
    else if (e.key === 'Home') { e.preventDefault(); focus(0) }
    else if (e.key === 'End') { e.preventDefault(); focus(items.length - 1) }
    else if (e.key === 'Tab') { setMenuOpen(false) }
  }

  useEffect(() => {
    if (editing) { inputRef.current?.focus(); inputRef.current?.select() }
  }, [editing])

  const startRename = useCallback(() => {
    setMenuOpen(false)
    // As tabs, the name lives in the tab: it edits there.
    if (tabbed) { requestTabRename(paneId); return }
    setDraft(active?.title ?? '')
    setEditing(true)
  }, [active?.title, tabbed, paneId])

  const commitRename = useCallback(async () => {
    setEditing(false)
    const name = draft.trim()
    if ((active?.title ?? '') === name) return
    try {
      // Naming a new mission creates it, as its first message would.
      const target = active ?? await materializeDraftConversation()
      await renameConversation(target.id, name)
    } catch {
      notifyError(t('header.renameFailed'))
    }
  }, [active, draft, renameConversation, materializeDraftConversation, t])

  const copy = useCallback(async (value: string, key: string) => {
    setMenuOpen(false)
    try {
      await navigator.clipboard.writeText(value)
      setCopied(key)
      setTimeout(() => setCopied((c) => (c === key ? null : c)), 1400)
    } catch {
      notifyError(t('header.copyFailed'))
    }
  }, [t])

  const handleCopyTranscript = useCallback(async () => {
    if (!active) return
    setMenuOpen(false)
    try {
      await navigator.clipboard.writeText(formatMissionTranscript(active, messages, project, t))
      setCopied('transcript')
      toast.success(t('header.copyTranscriptSuccess', { defaultValue: 'Transcript copied' }))
      setTimeout(() => setCopied((c) => (c === 'transcript' ? null : c)), 1400)
    } catch {
      notifyError(t('header.copyTranscriptFailed', { defaultValue: 'Could not copy transcript' }))
    }
  }, [active, messages, project, t])

  const handleExportTranscript = useCallback(() => {
    if (!active) return
    setMenuOpen(false)
    try {
      const transcript = formatMissionTranscript(active, messages, project, t)
      const blob = new Blob([transcript], { type: 'text/plain;charset=utf-8' })
      const objectUrl = URL.createObjectURL(blob)
      const anchor = document.createElement('a')
      anchor.href = objectUrl
      anchor.download = safeTranscriptFilename(active.title, active.id)
      document.body.appendChild(anchor)
      anchor.click()
      anchor.remove()
      URL.revokeObjectURL(objectUrl)
      toast.success(t('header.exportTranscriptSuccess', { defaultValue: 'Transcript export started' }))
    } catch {
      notifyError(t('header.exportTranscriptFailed', { defaultValue: 'Could not export transcript' }))
    }
  }, [active, messages, project, t])

  const doDelete = useCallback(async () => {
    if (!active) return
    setMenuOpen(false)
    setConfirmingDelete(false)
    try {
      // deleteConversation clears the active thread when it's the one deleted,
      // so the Agent-Mode surface falls back to the "+ New Mission" screen.
      await deleteConversation(active.id)
      if (closePane) { closePane(); return }
      startNewConversation(active.pinned_project_id)
    } catch {
      notifyError(t('header.deleteFailed'))
    }
  }, [active, closePane, deleteConversation, startNewConversation, t])

  const toggleFavorite = useCallback(() => {
    setMenuOpen(false)
    if (active) { toggleFavoriteConversation(active.id); return }
    // A new mission becomes one to keep: create it, then pin it to Favorites.
    void materializeDraftConversation().then((created) => toggleFavoriteConversation(created.id)).catch(() => notifyError(t('header.favoriteFailed', { defaultValue: 'Could not add to favorites' })))
  }, [active, toggleFavoriteConversation, materializeDraftConversation, t])

  const menuItems: Array<{ id: string; label: string; value: string } | 'divider'> = [
    ...(active ? [
      { id: 'name', label: t('header.copyName'), value: active.title ?? title },
      { id: 'id', label: t('header.copyId'), value: active.id },
    ] : []),
    ...(project
      ? [
          { id: 'project', label: t('header.copyProject'), value: project.name },
          { id: 'path', label: t('header.copyProjectPath'), value: project.path },
        ]
      : []),
  ]

  return (
    <div
      ref={rootRef}
      data-icon-motion
      data-agent-interactive
      // h-12 matches the sidebar headers so this bar's bottom border aligns with
      // the sidebars' header divider across the whole app width.
      className={cn('relative flex h-12 shrink-0 items-center gap-2 border-b border-border px-4', tabbed && 'hidden')}
    >
      {/* Breadcrumb — muted project path, then the conversation title (or its
          inline editor). Truncates gracefully on narrow widths. */}
      <div className="flex min-w-0 flex-1 items-center gap-1.5 text-sm">
        {project && (
          <>
            <span className="max-w-[42%] shrink-0 truncate text-label text-muted-foreground" title={project.path}>
              {project.name || project.path}
            </span>
            <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" aria-hidden />
          </>
        )}
        {editing ? (
          <input
            ref={inputRef}
            value={draft}
            onChange={(e) => setDraft(e.target.value)}
            onBlur={() => void commitRename()}
            onKeyDown={(e) => {
              if (e.key === 'Enter') { e.preventDefault(); void commitRename() }
              else if (e.key === 'Escape') { e.preventDefault(); setEditing(false) }
            }}
            placeholder={t('header.renamePlaceholder')}
            className="min-w-0 flex-1 rounded-md border border-accent-primary/40 bg-surface/60 px-2 py-0.5 text-sm text-foreground outline-none focus:border-accent-primary/70"
            maxLength={200}
          />
        ) : (
          <button
            type="button"
            onClick={startRename}
            aria-label={`${title} — ${t('header.rename')}`}
            title={t('header.renameHint')}
            className="min-w-0 truncate rounded-sm text-left font-medium text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50"
          >
            {title}
          </button>
        )}
        <span className="flex-1" aria-hidden />
      </div>

      <MissionTabControls>
      <div ref={controlsRef} data-icon-motion className="relative flex shrink-0 items-center gap-2">
      {terminal.enabled && (
        <button type="button" data-testid="mission-terminal-button" onClick={() => void terminal.openTerminal()} title={t('terminalTabs.open')} aria-label={t('terminalTabs.open')} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><SquareTerminal className="h-4 w-4" /></button>
      )}
      <MissionWindowAction />
      <MissionPaneLayoutMenu />
      {closePane && <button type="button" onClick={closePane} title={t('split.close')} aria-label={t('split.close')} className="rounded-md p-1.5 text-muted-foreground hover:bg-muted hover:text-foreground"><X className="h-4 w-4" /></button>}
      {/* ⋮ overflow menu */}
      <button
        type="button"
        ref={menuTriggerRef}
        data-testid="agent-conv-menu-trigger"
        aria-label={t('header.menu')}
        aria-haspopup="menu"
        aria-expanded={menuOpen}
        onClick={() => setMenuOpen((o) => !o)}
        className={cn(
          'flex h-7 w-7 shrink-0 items-center justify-center rounded-md text-muted-foreground transition-colors hover:bg-surface hover:text-foreground',
          menuOpen && 'bg-surface text-foreground',
        )}
      >
        <MoreVertical className="h-4 w-4" />
      </button>

      <AnimatePresence>
        {menuOpen && (
          <motion.div
            role="menu"
            ref={menuRef}
            onKeyDown={onMenuKeyDown}
            data-testid="agent-conv-menu"
            initial={{ opacity: 0, y: -4, scale: 0.98 }}
            animate={{ opacity: 1, y: 0, scale: 1 }}
            exit={{ opacity: 0, y: -4, scale: 0.98 }}
            transition={{ duration: 0.14, ease: 'easeOut' }}
            className="absolute -right-1 top-full z-50 mt-1.5 min-w-[220px] overflow-hidden rounded-xl border border-border/50 bg-popover p-1 shadow-2xl"
          >
            {advanced && active ? (
              <MissionPlanReminderPanel conversationId={active.id} onBack={() => setAdvanced(false)} />
            ) : confirmingDelete ? (
              // Inline confirm — stays in the menu; confirm deletes + returns to
              // the "+ New Mission" screen, cancel drops back to the menu.
              <div className="p-2" data-testid="agent-conv-delete-confirm">
                <p className="px-1 pb-2.5 text-xs leading-relaxed text-muted-foreground">
                  {t('mission.deleteLiveConfirm')}
                </p>
                <div className="flex gap-1.5">
                  <button
                    type="button"
                    data-testid="agent-conv-delete-confirm-btn"
                    onClick={() => void doDelete()}
                    className="flex-1 rounded-lg bg-destructive px-2.5 py-1.5 text-label text-destructive-foreground transition-colors hover:bg-destructive/90"
                  >
                    {t('header.delete')}
                  </button>
                  <button
                    type="button"
                    onClick={() => setConfirmingDelete(false)}
                    className="flex-1 rounded-lg border border-border/60 px-2.5 py-1.5 text-xs text-foreground transition-colors hover:bg-surface/80"
                  >
                    {t('common:actions.cancel')}
                  </button>
                </div>
              </div>
            ) : (
              <>
            <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-rename"
              onClick={startRename}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
            >
              <Pencil className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              {t('header.rename')}
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-favorite"
              onClick={toggleFavorite}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
            >
              <Heart
                className={cn(
                  'h-3.5 w-3.5 shrink-0',
                  isFavorite ? 'text-accent-primary' : 'text-muted-foreground',
                )}
                fill={isFavorite ? 'currentColor' : 'none'}
              />
              {isFavorite ? t('header.removeFavorite') : t('header.addFavorite')}
            </button>
            {/* Delete and the transcript wait for a mission that exists. */}
            {active && <>
            <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-delete"
              // Idle missions delete at once (Undo restores them); a mission with a
              // turn in flight still asks first, because stopping that turn can't be undone.
              onClick={() => { if (active && !active.elsewhere && streamingConversationIds.has(active.id)) setConfirmingDelete(true); else void doDelete() }}
              className="group/del flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-destructive/10 hover:text-destructive"
            >
              <Trash2 className="h-3.5 w-3.5 shrink-0 text-muted-foreground group-hover/del:text-destructive" />
              {t('header.delete')}
            </button>

            {active.elsewhere && (
              <button
                type="button"
                role="menuitem"
                data-testid="agent-conv-fork"
                onClick={() => { setMenuOpen(false); void fork(active.id) }}
                className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
              >
                <GitFork className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                {t('header.fork')}
              </button>
            )}

            <div className="my-1 h-px bg-border/50" />

            <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-copy-transcript"
              onClick={() => void handleCopyTranscript()}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
            >
              {copied === 'transcript' ? (
                <Check className="h-3.5 w-3.5 shrink-0 text-accent-success" />
              ) : (
                <Copy className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              )}
              <span className="min-w-0 flex-1 truncate text-left">{t('header.copyTranscript', { defaultValue: 'Copy transcript' })}</span>
            </button>
            <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-export-transcript"
              onClick={handleExportTranscript}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
            >
              <Download className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">{t('header.exportTranscript', { defaultValue: 'Export transcript (.txt)' })}</span>
            </button>
            {/* Power users only: nothing here is needed for the defaults to work. The computer that has the mission sets it. */}
            {!active.elsewhere && <button
              type="button"
              role="menuitem"
              data-testid="agent-conv-advanced"
              onClick={() => setAdvanced(true)}
              className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
            >
              <SlidersHorizontal className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
              <span className="min-w-0 flex-1 truncate text-left">{t('autonomy.menu')}</span>
              <ChevronRight className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
            </button>}
            </>}

            {menuItems.map((item) =>
              item === 'divider' ? null : (
                <button
                  key={item.id}
                  type="button"
                  role="menuitem"
                  data-testid={`agent-conv-copy-${item.id}`}
                  onClick={() => void copy(item.value, item.id)}
                  className="flex w-full items-center gap-2.5 rounded-lg px-2.5 py-1.5 text-sm text-foreground transition-colors hover:bg-surface/80"
                >
                  {copied === item.id ? (
                    <Check className="h-3.5 w-3.5 shrink-0 text-accent-success" />
                  ) : (
                    <Copy className="h-3.5 w-3.5 shrink-0 text-muted-foreground" />
                  )}
                  <span className="min-w-0 flex-1 truncate text-left">{item.label}</span>
                </button>
              ),
            )}
              </>
            )}
          </motion.div>
        )}
      </AnimatePresence>
      </div>
      </MissionTabControls>
    </div>
  )
}

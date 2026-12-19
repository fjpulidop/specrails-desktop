import type { AddSpecMode } from './ProposeSpecModal'
import { useSpecSummaries } from '../hooks/useSpecSummaries'
import { cardBoardStatus } from './SpecStateBadge'
import { getActiveProjectId } from '../../../lib/api'
import { useState, useRef, useCallback, useEffect, useMemo } from 'react'
import { useTranslation } from 'react-i18next'
import { useSearchParams } from 'react-router-dom'
import { toast } from 'sonner'
import { useDroppable } from '@dnd-kit/core'
import { SortableContext, verticalListSortingStrategy } from '@dnd-kit/sortable'
import { FileText, Plus, CheckCircle2, AlertTriangle } from 'lucide-react'
import { Button } from '../../../components/ui/button'
import { SpecCard } from './SpecCard'
import { TicketPostitCard } from './TicketPostitCard'
import { TicketContextMenu } from './TicketContextMenu'
import type { TicketStatus, TicketPriority } from '../../../types'
import type { RailState } from '../../rails/components/RailsBoard'
import { useSpecExtensions } from '../context/SpecExtensionsContext'
import { SpecStatusFilter } from './SpecStatusFilter'
import { SpecSearchField } from './SpecSearchField'
import { SpecFiltersPopover, countActiveSpecFilters, type SpecFiltersPopoverHandle } from './SpecFiltersPopover'
import { SpecActiveFilters, type ActiveFilterChip } from './SpecActiveFilters'
import { SpecsDisplayControls } from './SpecsDisplayControls'
import { SpecsViewsMenu, type SpecsViewsMenuHandle } from './SpecsViewsMenu'
import { SpecsBulkBar } from './SpecsBulkBar'
import { SpecMovePicker } from './SpecMovePicker'
import type { CardSelection } from './SpecSelectCheckbox'
import { epicNameFor } from './SpecEpicFilterOptions'
import { sprintNameFor } from './SpecSprintFilterOptions'
import {
  BoardToolbar,
  BoardToolbarRow,
  BoardToolbarSpacer,
  BoardToolbarTitle,
} from '../../../components/ui/board-toolbar'
import { useElementWidth } from '../../../hooks/useElementWidth'
import { normalizeSpecQuery, specMatchesQuery } from '../lib/spec-search'
import {
  isSpecStatusFilterValue,
  loadSpecStatusFilter,
  saveSpecStatusFilter,
  statusMatchesFilter,
  type SpecStatusFilterValue,
} from '../lib/spec-status-filter'
import type { SpecsViewTier } from '../lib/specs-view-tier'
import { applySpecSort } from '../lib/spec-sort'
import { loadSpecFilters, saveSpecFilters } from '../lib/spec-filters'
import {
  EMPTY_SELECTION,
  applyGesture,
  isTypingTarget,
  pruneSelection,
  selectColumn,
  toggleSelection,
  type BoardSelection,
  type SelectGesture,
} from '../lib/board-selection'
import {
  addSpecView,
  buildViewLink,
  decodeViewState,
  deleteSpecView,
  loadSpecViews,
  renameSpecView,
  saveSpecViews,
  updateSpecView,
  VIEW_PARAM,
  type SpecView,
  type SpecViewState,
} from '../lib/spec-views'
import { MANUAL_STATUS_TARGETS, STATUS_LABEL_KEY, isJiraBackedTicket } from '../lib/ticket-status-moves'
import { BULK_PRIORITIES, type SpecBulkHandlers } from '../lib/bulk-actions'
import { PROJECT_PARAM } from '../../../lib/places'
import type { SpecSortMode, SpecSortDir } from '../types/spec-sort'
import { useRegisterPaletteSurface, type PaletteStatusOption } from '../../../lib/palette-bridge'
import { ProposeSpecModal, type ExploreLaunchPayload } from './ProposeSpecModal'
import { ExploreSpecShell } from './explore-spec/ExploreSpecShell'
import { ShellErrorBoundary } from '../../../components/ShellErrorBoundary'
import { useMinimizedChats, usePendingRestore } from '../../missions/context/MinimizedChatsContext'
import { useAgentChat } from '../../missions/context/AgentChatContext'
import { useDesktop } from '../../../hooks/useDesktop'
import i18n from '../../../lib/i18n'
import { deleteAllAttachments } from '../../chat/lib/attachments'
import {
  loadActiveExploreSpec,
  saveActiveExploreSpec,
  clearActiveExploreSpec,
} from '../lib/active-explore-spec'
import type { LocalTicket } from '../../../types'
import { HelpHint } from '../../../components/HelpHint'

import { notifyError } from '../../../lib/notify-error'
interface SpecsBoardProps {
  /** Pre-ordered, pre-filtered active tickets (ordering + filtering owned by parent). */
  tickets: LocalTicket[]
  /** Full unfiltered ticket list (for new-ticket detection in ProposeSpec modal). */
  allTickets?: LocalTicket[]
  /** Tickets that have been implemented (status=done). */
  doneTickets?: LocalTicket[]
  isLoading: boolean
  error?: string | null
  onRetry?: () => void
  onTicketClick: (ticket: LocalTicket) => void
  onTicketCreated?: (ticket: LocalTicket) => void
  /** Delete handler — when provided, long-press on cards enters jiggle mode
   *  and reveals a per-card delete button. */
  onTicketDelete?: (ticketId: number) => void
  contractRefiningIds?: Set<number>
  sortMode?: SpecSortMode
  sortDir?: SpecSortDir
  onSortChange?: (mode: SpecSortMode, dir: SpecSortDir) => void
  /**
   * Current view: `'postit'` renders a grid of square `TicketPostitCard`s;
   * `'row'` renders the compact list. User-controlled via the in-toolbar
   * toggle; persisted per project by the parent.
   */
  viewTier?: SpecsViewTier
  /** Called when the user clicks the row/post-it toggle in the toolbar. */
  onViewTierChange?: (tier: SpecsViewTier) => void
  /** Rails available in the project — required for the postit Move-to-Rail popover. */
  rails?: RailState[]
  /** Handler invoked when the user picks a rail from the Move-to-Rail popover. */
  onMoveToRail?: (ticketId: number, railId: string) => void
  /** on_review specs that have an open PR branch and can be re-launched on a rail. */
  continuableReviewTicketIds?: ReadonlySet<number>
  /** Right-click context menu — status change. */
  onTicketStatusChange?: (ticketId: number, status: TicketStatus) => void
  /** Right-click context menu — priority change. */
  onTicketPriorityChange?: (ticketId: number, priority: TicketPriority) => void
  /** Bulk handlers: when present the board is multi-select (x, ⌘/Shift-click, ⌘A) with a floating bulk bar. */
  bulk?: SpecBulkHandlers
}

const NO_VIEWS: SpecView[] = []

interface DraftOverrides {
  title?: string
  description?: string
  priority?: 'low' | 'medium' | 'high' | 'critical'
  labels?: string[]
  acceptanceCriteria?: string[]
  repositoryIds?: string[]
}

interface ExploreState {
  /** Project this session belongs to. Captured at open/restore time so that
   *  parking it (e.g. when the user switches to another minimized session in a
   *  different project) always tags the chip with the CORRECT project, never
   *  the live `activeProjectId` which may already have switched. */
  projectId: string
  idea: string
  pendingSpecId: string
  initialAttachmentIds: string[]
  /** Model picked at Add Spec — only carried for fresh sessions. Restored
   *  sessions read the model off the persisted conversation row. */
  initialModel?: string
  /** AI engine picked at Add Spec — only carried for fresh sessions. */
  initialProvider?: string
  resumeConversationId?: string
  /** Last-known draft title, surfaced as the shell's initial header label
   *  on restore so the title doesn't blank out across minimize/maximize
   *  cycles before WS catches up with a fresh `spec_draft.update`. */
  seedDraftTitle?: string
  /** Composer text the user was mid-typing before minimize. */
  seedComposerText?: string
  /** Manual draft field overrides (title/description/labels/etc) the user
   *  applied before minimize — replayed on remount so edits survive. */
  seedDraftOverrides?: DraftOverrides
  /** Edit-existing-ticket payload. When present the shell runs in edit mode
   *  (PATCH commit, ticket as Review baseline, edit-mode header). */
  editTicket?: {
    id: number
    title: string
    description: string
    labels: string[]
    priority: 'low' | 'medium' | 'high' | 'critical' | null
    acceptanceCriteria: string[]
    repositoryIds?: string[]
    /** Current ticket status. `'draft'` makes the shell PUBLISH on commit
     *  (flip draft → real spec) instead of PATCHing in place. Optional for
     *  backward-compat; absent ⇒ treated as a real-spec edit. */
    status?: 'draft' | 'todo' | 'in_progress' | 'on_review' | 'done' | 'cancelled'
  }
  contextScope?: import('../../chat/types/context-scope').ContextScope
}

/** Returns true when at least one draft field carries a meaningful value. */
function hasOverrides(o: DraftOverrides): boolean {
  if (o.title?.trim()) return true
  if (o.description?.trim()) return true
  if (o.priority && o.priority !== 'medium') return true
  if (o.labels && o.labels.length > 0) return true
  if (o.repositoryIds?.length) return true
  if (o.acceptanceCriteria && o.acceptanceCriteria.some((c) => c.trim())) return true
  return false
}

/** Compose a stable, human-readable label for the chip from the most
 *  meaningful source available. The `Untitled spec` fallback is reserved
 *  for true empty cases (no idea, no draft yet). */
function deriveExploreLabel(
  draftTitle: string | undefined | null,
  seedDraftTitle: string | undefined | null,
  ideaText: string,
): string {
  const live = draftTitle?.trim()
  if (live) return live
  const seed = seedDraftTitle?.trim()
  if (seed) return seed
  const idea = ideaText.trim()
  if (idea) return idea.length > 60 ? idea.slice(0, 57) + '…' : idea
  return i18n.t('specs:board.untitledSpec')
}

export function SpecsBoard({
  tickets,
  allTickets,
  doneTickets = [],
  isLoading,
  error,
  onRetry,
  onTicketClick,
  onTicketCreated,
  onTicketDelete,
  contractRefiningIds = new Set(),
  sortMode = 'default',
  sortDir = 'desc',
  onSortChange = () => {},
  viewTier = 'postit',
  onViewTierChange,
  rails = [],
  onMoveToRail,
  continuableReviewTicketIds,
  onTicketStatusChange,
  onTicketPriorityChange,
  bulk,
}: SpecsBoardProps) {
  const { t } = useTranslation('specs')
  const { t: tTickets } = useTranslation('tickets')
  // "In Intent" label → the Intent's mission conversation.
  const { selectConversation, open: openAgentPanel } = useAgentChat()
  const openFlowConversation = useCallback((conversationId: string) => {
    void selectConversation(conversationId).then(() => openAgentPanel(), () => undefined)
  }, [selectConversation, openAgentPanel])
  const [jiggleMode, setJiggleMode] = useState(false)
  // Exit jiggle mode when clicking outside any card or pressing Escape.
  useEffect(() => {
    if (!jiggleMode) return
    const onKey = (e: KeyboardEvent) => { if (e.key === 'Escape') setJiggleMode(false) }
    window.addEventListener('keydown', onKey)
    return () => window.removeEventListener('keydown', onKey)
  }, [jiggleMode])
  const handleBackgroundClick = useCallback(() => {
    if (jiggleMode) setJiggleMode(false)
  }, [jiggleMode])
  const enterJiggle = useCallback(() => setJiggleMode(true), [])
  // Jiggle-mode delete applies at once; the Undo toast (and the Recently deleted
  // list) is the safety net, so there is no confirm step.
  const handleCardDelete = useCallback((ticket: LocalTicket) => {
    onTicketDelete?.(ticket.id)
  }, [onTicketDelete])
  const [proposeOpen, setProposeOpen] = useState(false)
  const [proposeMode, setProposeMode] = useState<AddSpecMode>('intent')
  const [explore, setExplore] = useState<ExploreState | null>(null)
  const { activeProjectId, projects, setActiveProjectId } = useDesktop()
  const [searchParams, setSearchParams] = useSearchParams()
  // Filters persist per-project (and across app restarts) — restored from
  // localStorage on mount and on every project switch (see the effect below).
  const [activeLabels, setActiveLabels] = useState<Set<string>>(() => loadSpecFilters(activeProjectId).labels)
  const [activeEpic, setActiveEpic] = useState<string | null>(() => loadSpecFilters(activeProjectId).epic)
  const [activeSprint, setActiveSprint] = useState<string | null>(() => loadSpecFilters(activeProjectId).sprint)
  // Status dimensions are URL-synced (`?status=…&jiraStatus=…`) so a refresh /
  // shared link restores the exact view. On mount the URL wins over the
  // per-project persisted selection; on project switch the persisted one wins
  // (any lingering params belonged to the previous project).
  const [statusFilter, setStatusFilter] = useState<SpecStatusFilterValue>(() => {
    const fromUrl = searchParams.get('status')
    return isSpecStatusFilterValue(fromUrl) ? fromUrl : loadSpecStatusFilter(activeProjectId)
  })
  const [activeJiraStatus, setActiveJiraStatus] = useState<string | null>(
    () => searchParams.get('jiraStatus') ?? loadSpecFilters(activeProjectId).jiraStatus,
  )
  // Ephemeral search (never persisted; cleared on project switch).
  const [search, setSearch] = useState('')
  const searchRef = useRef<HTMLInputElement>(null)
  const filtersPopoverRef = useRef<SpecFiltersPopoverHandle>(null)
  const q = normalizeSpecQuery(search)
  const handleStatusFilterChange = useCallback((v: SpecStatusFilterValue) => {
    setStatusFilter(v)
    saveSpecStatusFilter(activeProjectId, v)
  }, [activeProjectId])

  // Mirror the two status dimensions into the URL. Default values are DELETED
  // (a pristine `/` stays pristine); foreign params (e.g. `?compare=…`) are
  // preserved via the functional form.
  // A just-applied `?view=` link is dropped by the same write (two functional writes in one
  // tick would each start from the stale params and undo the other).
  const dropViewParamRef = useRef(false)
  useEffect(() => {
    const dropView = dropViewParamRef.current
    dropViewParamRef.current = false
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      if (statusFilter === 'active') next.delete('status')
      else next.set('status', statusFilter)
      if (activeJiraStatus === null) next.delete('jiraStatus')
      else next.set('jiraStatus', activeJiraStatus)
      if (dropView) next.delete(VIEW_PARAM)
      return next.toString() === prev.toString() ? prev : next
    }, { replace: true })
  }, [statusFilter, activeJiraStatus, setSearchParams])
  const { minimize } = useMinimizedChats()
  // SMASH: build lookup maps so each SpecCard renders the épica badge / child
  // pill without re-scanning the full ticket list per render.
  const epicChildCounts = useMemo(() => {
    const m = new Map<number, number>()
    for (const t of allTickets ?? []) {
      if (t.parent_epic_id != null) m.set(t.parent_epic_id, (m.get(t.parent_epic_id) ?? 0) + 1)
    }
    return m
  }, [allTickets])
  const epicTitles = useMemo(() => {
    const m = new Map<number, string>()
    for (const t of allTickets ?? []) if (t.is_epic) m.set(t.id, t.title)
    return m
  }, [allTickets])
  const ticketsById = useMemo(() => {
    const m = new Map<number, LocalTicket>()
    for (const t of allTickets ?? []) m.set(t.id, t)
    return m
  }, [allTickets])
  const handleOpenParentEpic = useCallback((parentEpicId: number) => {
    const parent = ticketsById.get(parentEpicId)
    if (parent) onTicketClick(parent)
  }, [ticketsById, onTicketClick])

  // On project switch, restore THIS project's saved filters (not a reset) so
  // the bug where switching projects wiped the filter bar is gone — and the
  // same restore runs on mount, so a close/reopen lands on the same filters.
  // The status dimensions are skipped on FIRST run only: their useState
  // initializers already applied URL-else-persisted, and a deep link
  // (`?status=done`) must not be clobbered by the persisted value.
  const didRestoreStatusRef = useRef(false)
  useEffect(() => {
    const f = loadSpecFilters(activeProjectId)
    setSearch('')
    setActiveLabels(f.labels)
    setActiveEpic(f.epic)
    setActiveSprint(f.sprint)
    if (didRestoreStatusRef.current) {
      setStatusFilter(loadSpecStatusFilter(activeProjectId))
      setActiveJiraStatus(f.jiraStatus)
    }
    didRestoreStatusRef.current = true
  }, [activeProjectId])

  const handleLabelsChange = useCallback((next: Set<string>) => {
    setActiveLabels(next)
    saveSpecFilters(activeProjectId, { labels: next, epic: activeEpic, sprint: activeSprint, jiraStatus: activeJiraStatus })
  }, [activeProjectId, activeEpic, activeSprint, activeJiraStatus])

  const handleEpicChange = useCallback((next: string | null) => {
    setActiveEpic(next)
    saveSpecFilters(activeProjectId, { labels: activeLabels, epic: next, sprint: activeSprint, jiraStatus: activeJiraStatus })
  }, [activeProjectId, activeLabels, activeSprint, activeJiraStatus])

  const handleSprintChange = useCallback((next: string | null) => {
    setActiveSprint(next)
    saveSpecFilters(activeProjectId, { labels: activeLabels, epic: activeEpic, sprint: next, jiraStatus: activeJiraStatus })
  }, [activeProjectId, activeLabels, activeEpic, activeJiraStatus])

  const handleJiraStatusChange = useCallback((next: string | null) => {
    setActiveJiraStatus(next)
    saveSpecFilters(activeProjectId, { labels: activeLabels, epic: activeEpic, sprint: activeSprint, jiraStatus: next })
  }, [activeProjectId, activeLabels, activeEpic, activeSprint])

  // Filtered-empty escape hatch: drop every narrowing dimension at once and
  // persist the pristine view (status back to its `active` default).
  const handleClearFilters = useCallback(() => {
    const none = new Set<string>()
    setActiveLabels(none)
    setActiveEpic(null)
    setActiveSprint(null)
    setActiveJiraStatus(null)
    setStatusFilter('active')
    setSearch('')
    saveSpecFilters(activeProjectId, { labels: none, epic: null, sprint: null, jiraStatus: null })
    saveSpecStatusFilter(activeProjectId, 'active')
  }, [activeProjectId])

  // Toolbar "Clear all" (chips row + Filters popover): drops search and every
  // filter beyond status, but KEEPS the status selection (row 2 owns it).
  const handleClearToolbarFilters = useCallback(() => {
    const none = new Set<string>()
    setActiveLabels(none)
    setActiveEpic(null)
    setActiveSprint(null)
    setActiveJiraStatus(null)
    setSearch('')
    saveSpecFilters(activeProjectId, { labels: none, epic: null, sprint: null, jiraStatus: null })
  }, [activeProjectId])

  const matchesFilters = useCallback(
    (t: LocalTicket): boolean => {
      if (activeEpic !== null && t.jira_epic_key !== activeEpic) return false
      if (activeSprint !== null && t.jira_sprint_id !== activeSprint) return false
      if (activeLabels.size > 0 && !(t.labels ?? []).some((l) => activeLabels.has(l))) return false
      return specMatchesQuery(t, q)
    },
    [activeLabels, activeEpic, activeSprint, q],
  )

  const noFilters = activeLabels.size === 0 && activeEpic === null && activeSprint === null && q === ''
  const filteredTickets = useMemo(() => {
    if (noFilters) return tickets
    return tickets.filter(matchesFilters)
  }, [tickets, noFilters, matchesFilters])

  const filteredDoneTickets = useMemo(() => {
    if (noFilters) return doneTickets
    return doneTickets.filter(matchesFilters)
  }, [doneTickets, noFilters, matchesFilters])

  // Epics / sprints are only present on Jira-backed specs → these filters are
  // implicitly Jira-only (hidden when no spec carries that data).
  const hasEpics = useMemo(
    () => tickets.some((t) => t.jira_epic_key) || doneTickets.some((t) => t.jira_epic_key),
    [tickets, doneTickets],
  )
  const hasSprints = useMemo(
    () => tickets.some((t) => t.jira_sprint_id) || doneTickets.some((t) => t.jira_sprint_id),
    [tickets, doneTickets],
  )
  // The "Jira Ticket #" sort is offered only when at least one spec carries a
  // Jira key (i.e. the project is Jira-connected and has synced issues).
  const hasJiraKeys = useMemo(
    () => tickets.some((t) => t.jira_key) || doneTickets.some((t) => t.jira_key),
    [tickets, doneTickets],
  )
  // The Jira-status dimension appears only when the inbound sync has
  // materialized at least one RAW workflow status name (implicitly Jira-only,
  // same as the epic/sprint filters).
  const hasJiraStatuses = useMemo(
    () => tickets.some((t) => t.jira_status) || doneTickets.some((t) => t.jira_status),
    [tickets, doneTickets],
  )

  // Live per-status counts for the selector — computed AFTER the label/epic/
  // sprint filters (they narrow what the board can show at all) but BEFORE the
  // status dimensions themselves (a chip must keep announcing what selecting
  // it would reveal). Recomputes on every ticket prop change, so WS
  // `ticket_updated` events keep the counts live.
  const specSummaries = useSpecSummaries(getActiveProjectId())
  const statusCounts = useMemo(() => {
    const c: Record<TicketStatus, number> = {
      draft: 0, todo: 0, in_progress: 0, on_review: 0, done: 0, cancelled: 0,
    }
    for (const t of filteredTickets) c[cardBoardStatus(t.status, specSummaries.get(t.id))] += 1
    for (const t of filteredDoneTickets) c[t.status] += 1
    return c
  }, [filteredTickets, filteredDoneTickets, specSummaries])

  const matchesJiraStatus = useCallback(
    (t: LocalTicket): boolean => activeJiraStatus === null || t.jira_status === activeJiraStatus,
    [activeJiraStatus],
  )

  // The active (non-done) bucket after BOTH status dimensions. Order comes
  // from the parent (drag order / sort) — filtering preserves it.
  const visibleActiveTickets = useMemo(
    // A card stands where its Spec does (one from before Specs had criteria reads as an Intent).
    () => filteredTickets.filter((t) => statusMatchesFilter(cardBoardStatus(t.status, specSummaries.get(t.id)), statusFilter) && matchesJiraStatus(t)),
    [filteredTickets, statusFilter, matchesJiraStatus, specSummaries],
  )

  // Done specs follow the SAME general sort as the active board (the Done
  // bucket has no controls of its own — see the toolbar above).
  const visibleDoneTickets = useMemo(() => {
    const base = filteredDoneTickets.filter(matchesJiraStatus)
    return sortMode === 'default' ? base : applySpecSort(base, sortMode, sortDir)
  }, [filteredDoneTickets, matchesJiraStatus, sortMode, sortDir])

  // Snapshot of the live shell so we can auto-minimize the current session
  // before restoring another (mutual-exclusion: only one shell visible at
  // a time per project). ExploreSpecShell calls onStateChange to keep this
  // up to date with its conversationId, draft title, in-progress composer
  // text, and manual draft overrides. We mirror it as state too (not just
  // a ref) so the persistence effect can re-fire when these change.
  interface LiveShellSnapshot {
    conversationId: string | null
    draftTitle: string
    composerText: string
    draftOverrides: DraftOverrides
  }
  const [liveShell, setLiveShell] = useState<LiveShellSnapshot>({
    conversationId: null,
    draftTitle: '',
    composerText: '',
    draftOverrides: {},
  })
  const liveShellRef = useRef(liveShell)
  liveShellRef.current = liveShell
  const exploreRef = useRef(explore)
  exploreRef.current = explore

  const parkCurrentExplore = useCallback(() => {
    const cur = exploreRef.current
    if (!cur || !cur.projectId) return
    minimize({
      kind: 'explore-spec',
      projectId: cur.projectId,
      label: deriveExploreLabel(
        liveShellRef.current.draftTitle,
        cur.seedDraftTitle,
        cur.idea,
      ),
      restoreRoute: '/',
      params: {
        initialIdea: cur.idea,
        pendingSpecId: cur.pendingSpecId,
        initialAttachmentIds: cur.initialAttachmentIds,
        resumeConversationId:
          liveShellRef.current.conversationId ?? cur.resumeConversationId,
        composerText: liveShellRef.current.composerText || undefined,
        draftOverrides: hasOverrides(liveShellRef.current.draftOverrides)
          ? liveShellRef.current.draftOverrides
          : undefined,
        editTicket: cur.editTicket,
      },
    })
    // The chip's persistence takes over from here.
    clearActiveExploreSpec()
  }, [minimize])

  // Restore live session on mount if one was open at refresh time. Scoped
  // to the active project so refreshing while on a different project
  // doesn't bring back the wrong session.
  useEffect(() => {
    if (!activeProjectId) return
    const persisted = loadActiveExploreSpec()
    if (!persisted || persisted.projectId !== activeProjectId) return
    setLiveShell({
      conversationId: persisted.resumeConversationId ?? null,
      draftTitle: persisted.seedDraftTitle ?? '',
      composerText: persisted.composerText ?? '',
      draftOverrides: persisted.draftOverrides ?? {},
    })
    setExplore({
      projectId: persisted.projectId,
      idea: persisted.idea,
      pendingSpecId: persisted.pendingSpecId,
      initialAttachmentIds: persisted.initialAttachmentIds,
      resumeConversationId: persisted.resumeConversationId,
      seedDraftTitle: persisted.seedDraftTitle,
      seedComposerText: persisted.composerText,
      seedDraftOverrides: persisted.draftOverrides,
    })
    // Eslint: only run on activeProjectId change. We deliberately don't
    // depend on `explore` — this is a one-shot restore on (re)mount.
    // eslint-disable-next-line react-hooks/exhaustive-deps
  }, [activeProjectId])

  // Mirror the live session to localStorage so a refresh-while-open lands
  // the user back in the same conversation, with composer + draft edits.
  useEffect(() => {
    if (!explore || !activeProjectId) return
    saveActiveExploreSpec({
      projectId: activeProjectId,
      idea: explore.idea,
      pendingSpecId: explore.pendingSpecId,
      initialAttachmentIds: explore.initialAttachmentIds,
      resumeConversationId:
        liveShell.conversationId ?? explore.resumeConversationId,
      seedDraftTitle:
        liveShell.draftTitle || explore.seedDraftTitle,
      composerText: liveShell.composerText || undefined,
      draftOverrides: hasOverrides(liveShell.draftOverrides)
        ? liveShell.draftOverrides
        : undefined,
    })
  }, [explore, activeProjectId, liveShell])

  const handleExploreLaunch = useCallback((payload: ExploreLaunchPayload) => {
    // Mutual exclusion — opening a new explore session parks any current one.
    parkCurrentExplore()
    setLiveShell({ conversationId: null, draftTitle: '', composerText: '', draftOverrides: {} })
    if (!activeProjectId) return
    setExplore({
      projectId: activeProjectId,
      idea: payload.idea,
      seedDraftOverrides: payload.repositoryIds ? { repositoryIds: payload.repositoryIds } : undefined,
      pendingSpecId: payload.pendingSpecId,
      initialAttachmentIds: payload.initialAttachmentIds,
      initialModel: payload.model,
      initialProvider: payload.provider,
      contextScope: payload.contextScope,
    })
  }, [parkCurrentExplore, activeProjectId])

  // Restore from a chip click → re-open the shell with the resumed
  // conversation. Carry forward the chip's label as `seedDraftTitle` so the
  // shell renders a meaningful header immediately, even before the
  // `spec_draft.update` WS event refreshes the draft. If a different
  // session is currently visible, park it as a chip first.
  usePendingRestore('explore-spec', activeProjectId, (chat) => {
    if (chat.kind !== 'explore-spec') return
    parkCurrentExplore()
    setLiveShell({
      conversationId: chat.params.resumeConversationId ?? null,
      draftTitle: chat.label,
      composerText: chat.params.composerText ?? '',
      draftOverrides: chat.params.draftOverrides ?? {},
    })
    setExplore({
      projectId: chat.projectId,
      idea: chat.params.initialIdea,
      pendingSpecId: chat.params.pendingSpecId,
      initialAttachmentIds: chat.params.initialAttachmentIds,
      resumeConversationId: chat.params.resumeConversationId,
      seedDraftTitle: chat.label,
      seedComposerText: chat.params.composerText,
      seedDraftOverrides: chat.params.draftOverrides,
      editTicket: chat.params.editTicket,
    })
  })

  // ⌘K "New spec" / "New spec (Explore)" open the same modal the button opens.
  useRegisterPaletteSurface('specs', {
    openNewSpec: (mode) => { setProposeMode(mode); setProposeOpen(true) },
    canMoveFocused: () => !!bulk && lastFocusedCardRef.current !== null && moveTargetsFor(lastFocusedCardRef.current).length > 0,
    openMovePicker: () => {
      const id = lastFocusedCardRef.current
      const ids = bulk && id !== null ? moveTargetsFor(id) : []
      if (ids.length > 0) setMovePickerIds(ids)
    },
  })

  useEffect(() => {
    function handleKeyDown(e: KeyboardEvent) {
      if (!(e.metaKey || e.ctrlKey) || e.key !== 'Enter') return
      const tag = (e.target as HTMLElement)?.tagName
      if (tag === 'INPUT' || tag === 'TEXTAREA' || (e.target as HTMLElement)?.isContentEditable) return
      e.preventDefault()
      setProposeOpen(true)
    }
    window.addEventListener('keydown', handleKeyDown)
    return () => window.removeEventListener('keydown', handleKeyDown)
  }, [])

  // `/` focuses the spec search — never while typing elsewhere, with a
  // modifier held, while a dialog is open, or while the explore shell covers
  // the board.
  useEffect(() => {
    if (explore) return
    function handleSlash(e: KeyboardEvent) {
      if (e.key !== '/' || e.metaKey || e.ctrlKey || e.altKey) return
      const el = e.target as HTMLElement | null
      if (el && (el.tagName === 'INPUT' || el.tagName === 'TEXTAREA' || el.tagName === 'SELECT' || el.isContentEditable)) return
      if (document.querySelector('[role="dialog"][data-state="open"], dialog[open], [role="dialog"][aria-modal="true"]')) return
      e.preventDefault()
      searchRef.current?.focus()
    }
    window.addEventListener('keydown', handleSlash)
    return () => window.removeEventListener('keydown', handleSlash)
  }, [explore])

  // Width tiers for the command row (measured on the row, not the viewport).
  const [row1Ref, row1W] = useElementWidth<HTMLDivElement>()
  const compactControls = row1W !== null && row1W < 560
  const iconOnlyNew = row1W !== null && row1W < 420
  const hideTitleIcon = row1W !== null && row1W < 400

  const filterCount = countActiveSpecFilters({ labels: activeLabels, epic: activeEpic, sprint: activeSprint, jiraStatus: activeJiraStatus })
  const narrowed = filterCount > 0 || q !== ''
  const { isOver, setNodeRef } = useDroppable({ id: 'specs' })
  const { isOver: isDoneOver, setNodeRef: setDoneNodeRef } = useDroppable({ id: 'done-specs' })

  // Status filter ⇒ which buckets render. In `all`, active specs first, done
  // pinned at the bottom (always). `done` shows only the Done bucket; every
  // other value filters within the active bucket.
  const showTodoBucket = statusFilter !== 'done'
  const showDoneBucket = statusFilter === 'all' || statusFilter === 'done'
  // Whether either status dimension is narrowing the view (drives the empty
  // states + header count pill).
  const statusNarrowed = statusFilter !== 'active' || activeJiraStatus !== null
  // Specs on a rail leave this column: an empty column with specs on the rails says where they are.
  const railSpecCount = useMemo(() => new Set(rails.flatMap((rail) => rail.ticketIds)).size, [rails])
  const boardEmpty = tickets.length + doneTickets.length === 0
  const allOnRails = boardEmpty && railSpecCount > 0
  const hasLastGoodData = tickets.length + doneTickets.length > 0
  const totalSpecs = tickets.length + doneTickets.length
  const shownCount = visibleActiveTickets.length + (showDoneBucket ? visibleDoneTickets.length : 0)

  // ── Multi-select (CD4) ─────────────────────────────────────────────────────
  // A selection only ever holds specs the board shows right now: a filter, a
  // delete or a move that hides one drops it, so a bulk action never touches
  // something the person cannot see. Columns are the active and Done buckets.
  const sectionRef = useRef<HTMLElement>(null)
  const [selection, setSelection] = useState<BoardSelection>(EMPTY_SELECTION)
  const activeColumnIds = useMemo(() => (showTodoBucket ? visibleActiveTickets.map((tk) => tk.id) : []), [showTodoBucket, visibleActiveTickets])
  const doneColumnIds = useMemo(() => (showDoneBucket ? visibleDoneTickets.map((tk) => tk.id) : []), [showDoneBucket, visibleDoneTickets])
  const visibleById = useMemo(() => {
    const m = new Map<number, LocalTicket>()
    if (showTodoBucket) for (const tk of visibleActiveTickets) m.set(tk.id, tk)
    if (showDoneBucket) for (const tk of visibleDoneTickets) m.set(tk.id, tk)
    return m
  }, [showTodoBucket, showDoneBucket, visibleActiveTickets, visibleDoneTickets])
  useEffect(() => {
    setSelection((prev) => (prev.ids.size === 0 ? prev : pruneSelection(prev, new Set(visibleById.keys()))))
  }, [visibleById])
  useEffect(() => { setSelection(EMPTY_SELECTION) }, [activeProjectId])
  const selectedTickets = useMemo(
    () => [...selection.ids].map((id) => visibleById.get(id)).filter((tk): tk is LocalTicket => !!tk),
    [selection, visibleById],
  )
  const clearSelection = useCallback(() => setSelection(EMPTY_SELECTION), [])

  // ── Keyboard moves (BB4): `m` on a focused card is the keyboard equivalent of drag and drop ──
  const [movePickerIds, setMovePickerIds] = useState<number[]>([])
  const lastFocusedCardRef = useRef<number | null>(null)
  /** The focused card, or the whole selection when the card belongs to it. */
  const moveTargetsFor = useCallback((cardId: number): number[] => {
    if (selection.ids.has(cardId) && selection.ids.size > 1) return [...selection.ids].filter((id) => visibleById.has(id))
    return visibleById.has(cardId) ? [cardId] : []
  }, [selection, visibleById])
  const movePickerTickets = useMemo(
    () => movePickerIds.map((id) => visibleById.get(id)).filter((tk): tk is LocalTicket => !!tk),
    [movePickerIds, visibleById],
  )
  const columnOf = useCallback((id: number): number[] => (doneColumnIds.includes(id) ? doneColumnIds : activeColumnIds), [activeColumnIds, doneColumnIds])
  const onSelectGesture = useCallback((ticket: LocalTicket, gesture: SelectGesture) => {
    setSelection((prev) => applyGesture(prev, gesture, columnOf(ticket.id), ticket.id))
  }, [columnOf])
  const selectWholeColumn = useCallback((column: 'active' | 'done' | null = null) => {
    const ids = column === 'done' ? doneColumnIds : column === 'active' ? activeColumnIds : (activeColumnIds.length > 0 ? activeColumnIds : doneColumnIds)
    setSelection((prev) => selectColumn(prev, ids))
  }, [activeColumnIds, doneColumnIds])
  const cardSelection = (ticket: LocalTicket): CardSelection | undefined =>
    bulk ? { selected: selection.ids.has(ticket.id), active: selection.ids.size > 0, onSelect: onSelectGesture } : undefined
  const listboxProps = bulk
    ? { role: 'listbox' as const, 'aria-multiselectable': true as const, 'aria-label': t('bulk.listLabel') }
    : {}

  // x toggles the focused card, ⌘/Ctrl+A selects its column, Esc clears. Only
  // for keys that start inside the board (menus and dialogs are portalled out
  // of it) and never while typing.
  const handleBoardKeyDown = (e: React.KeyboardEvent<HTMLElement>) => {
    if (!bulk || e.defaultPrevented) return
    const target = e.target as HTMLElement
    if (isTypingTarget(target) || !e.currentTarget.contains(target)) return
    if (e.key === 'Escape') {
      if (selection.ids.size > 0) { clearSelection(); e.stopPropagation() }
      return
    }
    const columnEl = target.closest<HTMLElement>('[data-board-column]')
    if (!columnEl) return
    if (e.key === 'm' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey && !e.repeat) {
      const id = Number(target.closest<HTMLElement>('[data-ticket-id]')?.dataset.ticketId)
      const ids = Number.isFinite(id) ? moveTargetsFor(id) : []
      if (ids.length > 0) {
        e.preventDefault()
        setMovePickerIds(ids)
      }
      return
    }
    if (e.key === 'x' && !e.metaKey && !e.ctrlKey && !e.altKey && !e.shiftKey) {
      const id = Number(target.closest<HTMLElement>('[data-ticket-id]')?.dataset.ticketId)
      if (Number.isFinite(id) && visibleById.has(id)) {
        e.preventDefault()
        setSelection((prev) => toggleSelection(prev, id))
      }
      return
    }
    if ((e.metaKey || e.ctrlKey) && !e.altKey && !e.shiftKey && e.key.toLowerCase() === 'a') {
      e.preventDefault()
      selectWholeColumn(columnEl.dataset.boardColumn === 'done' ? 'done' : 'active')
    }
  }

  // ── Saved views (CD4) ──────────────────────────────────────────────────────
  const viewsRef = useRef<SpecsViewsMenuHandle>(null)
  const [viewsState, setViewsState] = useState(() => ({ projectId: activeProjectId, list: loadSpecViews(activeProjectId) }))
  useEffect(() => {
    if (viewsState.projectId !== activeProjectId) setViewsState({ projectId: activeProjectId, list: loadSpecViews(activeProjectId) })
  }, [activeProjectId, viewsState.projectId])
  const views = viewsState.projectId === activeProjectId ? viewsState.list : NO_VIEWS
  const commitViews = useCallback((next: SpecView[]) => {
    setViewsState({ projectId: activeProjectId, list: next })
    saveSpecViews(activeProjectId, next)
  }, [activeProjectId])
  const currentViewState: SpecViewState = {
    status: statusFilter,
    labels: [...activeLabels],
    epic: activeEpic,
    sprint: activeSprint,
    jiraStatus: activeJiraStatus,
    sortMode,
    sortDir,
    viewTier,
  }
  const applyView = useCallback((view: SpecViewState) => {
    const labels = new Set(view.labels)
    setActiveLabels(labels)
    setActiveEpic(view.epic)
    setActiveSprint(view.sprint)
    setActiveJiraStatus(view.jiraStatus)
    setStatusFilter(view.status)
    setSearch('')
    saveSpecFilters(activeProjectId, { labels, epic: view.epic, sprint: view.sprint, jiraStatus: view.jiraStatus })
    saveSpecStatusFilter(activeProjectId, view.status)
    onSortChange(view.sortMode, view.sortDir)
    onViewTierChange?.(view.viewTier)
  }, [activeProjectId, onSortChange, onViewTierChange])
  const handleSaveView = (name: string) => {
    const { views: next, created } = addSpecView(views, name, currentViewState)
    if (created) {
      commitViews(next)
      toast.success(t('views.saved', { name: created.name }))
    }
  }
  // Deleting a view offers Undo. It puts THAT view back where it was in the list as it is now,
  // so anything saved or renamed in between survives.
  const latestViews = useRef(views)
  latestViews.current = views
  const handleDeleteView = (id: string) => {
    const index = views.findIndex((v) => v.id === id)
    const removed = views[index]
    if (!removed) return
    commitViews(deleteSpecView(views, id))
    toast(t('views.deleted', { name: removed.name }), {
      action: {
        label: t('undo:action'),
        onClick: () => {
          const current = latestViews.current
          if (current.some((v) => v.id === removed.id)) return
          const restored = [...current]
          restored.splice(Math.min(index, restored.length), 0, removed)
          commitViews(restored)
        },
      },
    })
  }
  const handleCopyViewLink = (id: string) => {
    if (!activeProjectId) return
    const view = views.find((v) => v.id === id)
    if (!view) return
    // The link carries the view's state: a saved view only exists in this machine's storage.
    const link = buildViewLink(activeProjectId, view)
    const done = () => toast.success(t('views.linkCopied'))
    const fail = () => notifyError(t('views.linkCopyFailed'))
    try {
      if (!navigator.clipboard) { fail(); return }
      void navigator.clipboard.writeText(link).then(done, fail)
    } catch {
      fail()
    }
  }
  // `?view=<id>` (a copied link): apply the view, then drop the param in place.
  // A link that names another project waits for the project switch.
  const viewParam = searchParams.get(VIEW_PARAM)
  const viewLinkProject = searchParams.get(PROJECT_PARAM)
  const handledViewParamRef = useRef<string | null>(null)
  const offeredViewSwitchRef = useRef<string | null>(null)
  useEffect(() => {
    if (!viewParam) { handledViewParamRef.current = null; offeredViewSwitchRef.current = null; return }
    if (handledViewParamRef.current === viewParam || !activeProjectId) return
    // A link for another project waits for the switch, unless the view travels inside the link
    // and that project does not exist on this machine (the link came from elsewhere): then it
    // applies to the project that is open instead of never opening.
    if (viewLinkProject && viewLinkProject !== activeProjectId) {
      const target = projects.find((p) => p.id === viewLinkProject)
      const unknownHere = !target
      if (!(unknownHere && decodeViewState(viewParam))) {
        // A known but different project: say so and offer the switch (once per link) instead of
        // waiting silently. After the switch this effect applies the view.
        if (target && offeredViewSwitchRef.current !== viewParam) {
          offeredViewSwitchRef.current = viewParam
          toast.info(t('views.linkOtherProject', { project: target.name }), {
            action: { label: t('views.openInProject', { project: target.name }), onClick: () => setActiveProjectId(target.id) },
          })
        }
        return
      }
    }
    if (viewsState.projectId !== activeProjectId) return
    handledViewParamRef.current = viewParam
    // An id (a link copied by an older build, or a view of this very project) or the view's own state.
    const view = views.find((v) => v.id === viewParam) ?? decodeViewState(viewParam)
    if (view) applyView(view)
    else toast.info(t('views.linkMissing'))
    dropViewParamRef.current = true
    setSearchParams((prev) => {
      const next = new URLSearchParams(prev)
      next.delete(VIEW_PARAM)
      return next
    }, { replace: true })
  }, [viewParam, viewLinkProject, activeProjectId, projects, setActiveProjectId, viewsState.projectId, views, applyView, setSearchParams, t])

  // ⌘K: selection + saved views. Lists are functions so the palette always reads the latest board.
  const selectedIds = () => [...selection.ids]
  useRegisterPaletteSurface('selection', {
    count: () => (bulk ? selection.ids.size : 0),
    selectAllInColumn: () => { if (bulk) selectWholeColumn() },
    clear: clearSelection,
    statusOptions: async () => {
      if (!bulk) return []
      const picked = selectedIds().map((id) => visibleById.get(id)).filter((tk): tk is LocalTicket => !!tk)
      const options: PaletteStatusOption[] = []
      if (picked.some((tk) => !isJiraBackedTicket(tk, bulk.jiraConnected))) {
        for (const st of MANUAL_STATUS_TARGETS) options.push({ id: `local:${st}`, label: tTickets(STATUS_LABEL_KEY[st]), current: false })
      }
      if (picked.some((tk) => isJiraBackedTicket(tk, bulk.jiraConnected))) {
        for (const name of await bulk.loadJiraStatuses()) options.push({ id: `jira:${name}`, label: `${name} (Jira)`, current: false })
      }
      return options
    },
    moveStatus: (optionId) => {
      if (!bulk) return
      const picked = selectedIds().map((id) => visibleById.get(id)).filter((tk): tk is LocalTicket => !!tk)
      if (optionId.startsWith('jira:')) {
        const ids = picked.filter((tk) => isJiraBackedTicket(tk, bulk.jiraConnected)).map((tk) => tk.id)
        void bulk.onStatus(ids, { kind: 'jira', status: optionId.slice(5) })
      } else if (optionId.startsWith('local:')) {
        const ids = picked.filter((tk) => !isJiraBackedTicket(tk, bulk.jiraConnected)).map((tk) => tk.id)
        void bulk.onStatus(ids, { kind: 'local', status: optionId.slice(6) as TicketStatus })
      }
    },
    priorityOptions: () => BULK_PRIORITIES.map((p) => ({ id: p, label: t(`priority.${p}`) })),
    setPriority: (priority) => { void bulk?.onPriority(selectedIds(), priority as TicketPriority) },
    labelOptions: () => (bulk ? bulk.allLabels.filter((l) => !selectedTickets.every((tk) => (tk.labels ?? []).includes(l))) : []),
    addLabel: (label) => { void bulk?.onLabel(selectedIds(), label, 'add') },
    railOptions: () => rails.map((r) => ({ id: r.id, label: r.label, running: r.status === 'running' })),
    addToRail: (railId) => bulk?.onMoveToRail(selectedIds(), railId),
    launch: () => bulk?.onLaunch(selectedIds()),
    remove: () => { void bulk?.onDelete(selectedIds()) },
    views: () => views.map((v) => ({ id: v.id, name: v.name })),
    switchView: (id) => { const v = views.find((x) => x.id === id); if (v) applyView(v) },
    saveCurrentView: () => viewsRef.current?.promptSave(),
  })

  // One removable chip per active narrowing value (status is not a chip).
  const filterSourceTickets = useMemo(() => [...tickets, ...doneTickets], [tickets, doneTickets])
  const activeChips: ActiveFilterChip[] = []
  if (q !== '') {
    activeChips.push({ key: 'search', label: t('filters.chip.search', { query: search.trim() }), onRemove: () => setSearch('') })
  }
  for (const label of activeLabels) {
    activeChips.push({
      key: `label-${label}`,
      label: t('filters.chip.label', { label }),
      onRemove: () => {
        const next = new Set(activeLabels)
        next.delete(label)
        handleLabelsChange(next)
      },
    })
  }
  if (activeEpic !== null) {
    activeChips.push({ key: 'epic', label: t('filters.chip.epic', { name: epicNameFor(filterSourceTickets, activeEpic) }), onRemove: () => handleEpicChange(null) })
  }
  if (activeSprint !== null) {
    activeChips.push({ key: 'sprint', label: t('filters.chip.sprint', { name: sprintNameFor(filterSourceTickets, activeSprint) }), onRemove: () => handleSprintChange(null) })
  }
  if (activeJiraStatus !== null) {
    activeChips.push({ key: 'jira-status', label: t('filters.chip.jiraStatus', { status: activeJiraStatus }), onRemove: () => handleJiraStatusChange(null) })
  }

  return (
    <section
      ref={sectionRef}
      aria-labelledby="specs-board-title"
      className="relative flex flex-col h-full"
      onClick={handleBackgroundClick}
      onKeyDown={handleBoardKeyDown}
      onFocusCapture={(e) => {
        const id = Number((e.target as HTMLElement).closest<HTMLElement>('[data-ticket-id]')?.dataset.ticketId)
        if (Number.isFinite(id)) lastFocusedCardRef.current = id
      }}
    >
      {/* Toolbar — rows 1 and 2 line up with the Rails toolbar across the
          splitter. Row 1: title, search, Filters, display, New spec. Row 2:
          the status selector. Row 3 (only while narrowed): active chips. */}
      <BoardToolbar data-testid="specs-toolbar">
        <BoardToolbarRow size="primary" ref={row1Ref}>
          <BoardToolbarTitle id="specs-board-title" icon={FileText} hideIconBelow={hideTitleIcon}>
            {t('board.title')}
          </BoardToolbarTitle>
          <SpecSearchField ref={searchRef} value={search} onChange={setSearch} />
          <BoardToolbarSpacer />
          <SpecFiltersPopover
            ref={filtersPopoverRef}
            tickets={filterSourceTickets}
            jiraStatusTickets={[...filteredTickets, ...filteredDoneTickets]}
            labels={activeLabels}
            onLabelsChange={handleLabelsChange}
            epic={activeEpic}
            onEpicChange={handleEpicChange}
            sprint={activeSprint}
            onSprintChange={handleSprintChange}
            jiraStatus={activeJiraStatus}
            onJiraStatusChange={handleJiraStatusChange}
            showEpic={hasEpics}
            showSprint={hasSprints}
            showJiraStatus={hasJiraStatuses}
            onClearAll={handleClearToolbarFilters}
            compact={compactControls}
          />
          <SpecsViewsMenu
            ref={viewsRef}
            views={views}
            current={currentViewState}
            onApply={applyView}
            onSave={handleSaveView}
            onRename={(id, name) => commitViews(renameSpecView(views, id, name))}
            onUpdate={(id) => { commitViews(updateSpecView(views, id, currentViewState)); toast.success(t('views.updated')) }}
            onDelete={handleDeleteView}
            onCopyLink={handleCopyViewLink}
            compact={compactControls}
          />
          <SpecsDisplayControls
            compact={compactControls}
            sortMode={sortMode}
            sortDir={sortDir}
            onSortChange={onSortChange}
            showJiraSort={hasJiraKeys}
            viewTier={viewTier}
            onViewTierChange={onViewTierChange}
          />
          <Button
            size="sm"
            variant="default"
            onClick={(e) => { e.stopPropagation(); setProposeOpen(true) }}
            data-tour="add-spec-btn"
            data-testid="specs-new-spec"
            aria-label={iconOnlyNew ? t('toolbar.newSpec') : undefined}
            title={t('toolbar.newSpecTooltip')}
            className="h-8 gap-1.5 px-3 text-xs font-semibold shrink-0 bg-accent-primary text-background hover:bg-accent-primary/90 focus-visible:ring-offset-1"
          >
            <Plus className="w-3.5 h-3.5" aria-hidden />
            {!iconOnlyNew && t('toolbar.newSpec')}
          </Button>
        </BoardToolbarRow>
        <BoardToolbarRow size="secondary">
          <SpecStatusFilter
            value={statusFilter}
            onChange={handleStatusFilterChange}
            counts={statusCounts}
            loading={isLoading && !hasLastGoodData}
          />
        </BoardToolbarRow>
        {narrowed && (
          <SpecActiveFilters
            chips={activeChips}
            shown={shownCount}
            total={totalSpecs}
            onClearAll={handleClearToolbarFilters}
            onOverflowClick={() => filtersPopoverRef.current?.open()}
          />
        )}
      </BoardToolbar>

      {/* Content area — single scrollable list. Status filter decides which
          buckets render; in `all` mode todo specs come first and the done
          bucket is always pinned to the bottom of the scroller. */}
      <div className={`flex-1 overflow-y-auto min-h-0 ${bulk && selection.ids.size > 0 ? 'pb-20' : ''}`}>
        {error && (
          <div role="alert" data-testid="specs-load-error" className="mx-4 mt-3 flex items-center gap-2 rounded-md border border-destructive/30 bg-destructive/10 px-3 py-2 text-xs text-destructive">
            <AlertTriangle className="h-4 w-4 shrink-0" />
            <span className="flex-1">{t('errors.loadFailed')}</span>
            {onRetry && (
              <Button type="button" variant="outline" size="sm" className="h-7" onClick={onRetry} disabled={isLoading}>
                {t('common:actions.retry')}
              </Button>
            )}
          </div>
        )}
        {/* Active specs bucket (todo) — droppable zone */}
        {(!error || hasLastGoodData) && showTodoBucket && (
          <div
            ref={setNodeRef}
            data-tour="specs-list"
            data-board-column="active"
            className={`px-4 pt-3 pb-2 space-y-1.5 transition-colors duration-150 ${isOver ? 'bg-primary/[0.04]' : ''}`}
          >
            {isLoading && !hasLastGoodData ? (
              <div className="space-y-1.5">
                {[0, 1, 2].map((i) => (
                  <div key={i} className="h-10 rounded-lg border border-border/40 bg-card/50 motion-safe:animate-pulse" />
                ))}
              </div>
            ) : visibleActiveTickets.length === 0 ? (
              <div
                className={`flex flex-col items-center justify-center py-12 text-center transition-colors ${
                  isOver ? 'text-accent-primary' : 'text-muted-foreground'
                }`}
              >
                <FileText className="w-8 h-8 mb-3 opacity-20" />
                <p className="text-sm">
                  {isOver
                    ? t('board.dropHere')
                    : allOnRails
                      ? t('board.emptyAllOnRails')
                    : boardEmpty
                      ? t('board.emptyNoSpecs')
                      : q !== ''
                        ? t('board.emptyNoSearchMatch', { query: search.trim() })
                      : filteredTickets.length === 0 && activeLabels.size > 0
                        ? t('board.emptyNoLabelMatch')
                        : statusNarrowed
                          ? t('board.emptyNoStatusMatch')
                          : t('board.emptyNoActiveSpecs')}
                </p>
                {!isOver && allOnRails && (
                  <p className="text-xs mt-1" data-testid="specs-board-all-on-rails">{t('board.emptyAllOnRailsHint', { count: railSpecCount })}</p>
                )}
                {!isOver && boardEmpty && !allOnRails && (
                  <>
                    <p className="text-xs mt-1">{t('board.emptyHint')}</p>
                    <HelpHint topic="specsBoard" variant="link" className="mt-2" />
                  </>
                )}
                {!isOver && !boardEmpty && (!noFilters || statusNarrowed) && (
                  <Button
                    variant="ghost"
                    size="sm"
                    className="mt-3"
                    onClick={(e) => { e.stopPropagation(); handleClearFilters() }}
                    data-testid="specs-board-clear-filters"
                  >
                    {t('board.clearFilters')}
                  </Button>
                )}
              </div>
            ) : viewTier === 'postit' && onMoveToRail ? (
              <SortableContext items={visibleActiveTickets.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                <div
                  data-testid="specs-board-postit-grid"
                  {...listboxProps}
                  className="grid gap-3"
                  style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
                >
                  {visibleActiveTickets.map((ticket) => (
                    <MaybeContextMenu
                      key={ticket.id}
                      ticket={ticket}
                      onTicketDelete={onTicketDelete}
                      onTicketStatusChange={onTicketStatusChange}
                      onTicketPriorityChange={onTicketPriorityChange}
                      rails={rails}
                    >
                      <TicketPostitCard
                        ticket={ticket}
                        selection={cardSelection(ticket)}
                        rails={rails}
                        onClick={onTicketClick}
                        onMoveToRail={onMoveToRail}
                        onOpenFlow={openFlowConversation}
                        contractRefining={contractRefiningIds.has(ticket.id)}
                        epicChildrenCount={ticket.is_epic ? epicChildCounts.get(ticket.id) ?? 0 : undefined}
                        parentEpicTitle={ticket.parent_epic_id != null ? (epicTitles.get(ticket.parent_epic_id) ?? null) : null}
                        onOpenParentEpic={handleOpenParentEpic}
                        jiggleMode={jiggleMode}
                        onLongPress={onTicketDelete ? enterJiggle : undefined}
                        onDelete={onTicketDelete ? handleCardDelete : undefined}
                        allowOnReviewRailMove={continuableReviewTicketIds?.has(ticket.id) ?? false}
                      />
                    </MaybeContextMenu>
                  ))}
                </div>
              </SortableContext>
            ) : (
              <SortableContext items={visibleActiveTickets.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                <div
                  data-testid="specs-board-list"
                  data-tier="row"
                  {...listboxProps}
                  className="space-y-1.5"
                >
                  {visibleActiveTickets.map((ticket) => (
                    <MaybeContextMenu
                      key={ticket.id}
                      ticket={ticket}
                      onTicketDelete={onTicketDelete}
                      onTicketStatusChange={onTicketStatusChange}
                      onTicketPriorityChange={onTicketPriorityChange}
                      rails={rails}
                    >
                      <SpecCard
                        ticket={ticket}
                        selection={cardSelection(ticket)}
                        onClick={onTicketClick}
                        contractRefining={contractRefiningIds.has(ticket.id)}
                        epicChildrenCount={ticket.is_epic ? epicChildCounts.get(ticket.id) ?? 0 : undefined}
                        parentEpicTitle={ticket.parent_epic_id != null ? (epicTitles.get(ticket.parent_epic_id) ?? null) : null}
                        onOpenParentEpic={handleOpenParentEpic}
                        jiggleMode={jiggleMode}
                        onLongPress={onTicketDelete ? enterJiggle : undefined}
                        onDelete={onTicketDelete ? handleCardDelete : undefined}
                        allowOnReviewDrag={continuableReviewTicketIds?.has(ticket.id) ?? false}
                        onOpenFlow={openFlowConversation}
                      />
                    </MaybeContextMenu>
                  ))}
                </div>
              </SortableContext>
            )}
          </div>
        )}

        {/* Done bucket — droppable, always pinned to the bottom of the scroller. */}
        {(!error || hasLastGoodData) && showDoneBucket && (
          <div
            ref={setDoneNodeRef}
            data-testid="specs-board-done-bucket"
            data-board-column="done"
            className={`px-4 pt-2 pb-3 space-y-1.5 transition-colors duration-150 ${
              isDoneOver ? 'bg-accent-success/10' : ''
            } ${showTodoBucket ? 'border-t border-border/30 mt-1' : ''}`}
          >
            {/* In the All view the Done bucket sits under the active list, so
                it carries a small count header; the Done-only view is labelled
                by its chip. */}
            {statusFilter === 'all' && (
              <p className="text-label text-muted-foreground px-1 pb-1">
                {t('board.doneHeading', { count: visibleDoneTickets.length })}
              </p>
            )}
            {visibleDoneTickets.length === 0 ? (
              <div className="flex flex-col items-center justify-center py-6 text-center text-muted-foreground">
                <CheckCircle2 className="w-6 h-6 mb-2 opacity-15" />
                <p className="text-xs">
                  {isDoneOver
                    ? t('board.dropToMarkDone')
                    : activeLabels.size > 0 && doneTickets.length > 0
                      ? t('board.emptyNoDoneLabelMatch')
                      : activeJiraStatus !== null && filteredDoneTickets.length > 0
                        ? t('board.emptyNoStatusMatch')
                        : t('board.emptyNoCompleted')}
                </p>
              </div>
            ) : viewTier === 'postit' && onMoveToRail ? (
              <SortableContext items={visibleDoneTickets.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                <div
                  data-testid="specs-board-done-postit-grid"
                  {...listboxProps}
                  className="grid gap-3"
                  style={{ gridTemplateColumns: 'repeat(auto-fill, minmax(240px, 1fr))' }}
                >
                  {visibleDoneTickets.map((ticket) => (
                    <MaybeContextMenu
                      key={ticket.id}
                      ticket={ticket}
                      onTicketDelete={onTicketDelete}
                      onTicketStatusChange={onTicketStatusChange}
                      onTicketPriorityChange={onTicketPriorityChange}
                      rails={rails}
                    >
                      <TicketPostitCard
                        ticket={ticket}
                        selection={cardSelection(ticket)}
                        rails={rails}
                        onClick={onTicketClick}
                        onMoveToRail={onMoveToRail}
                        onOpenFlow={openFlowConversation}
                        contractRefining={contractRefiningIds.has(ticket.id)}
                        epicChildrenCount={ticket.is_epic ? epicChildCounts.get(ticket.id) ?? 0 : undefined}
                        parentEpicTitle={ticket.parent_epic_id != null ? (epicTitles.get(ticket.parent_epic_id) ?? null) : null}
                        onOpenParentEpic={handleOpenParentEpic}
                        jiggleMode={jiggleMode}
                        onLongPress={onTicketDelete ? enterJiggle : undefined}
                        onDelete={onTicketDelete ? handleCardDelete : undefined}
                      />
                    </MaybeContextMenu>
                  ))}
                </div>
              </SortableContext>
            ) : (
              <SortableContext items={visibleDoneTickets.map((t) => t.id)} strategy={verticalListSortingStrategy}>
                <div data-testid="specs-board-done-list" className="space-y-1.5" {...listboxProps}>
                {visibleDoneTickets.map((ticket) => (
                  <MaybeContextMenu
                    key={ticket.id}
                    ticket={ticket}
                    onTicketDelete={onTicketDelete}
                    onTicketStatusChange={onTicketStatusChange}
                    onTicketPriorityChange={onTicketPriorityChange}
                    rails={rails}
                  >
                    <SpecCard
                      ticket={ticket}
                      selection={cardSelection(ticket)}
                      onClick={onTicketClick}
                      contractRefining={contractRefiningIds.has(ticket.id)}
                      epicChildrenCount={ticket.is_epic ? epicChildCounts.get(ticket.id) ?? 0 : undefined}
                      parentEpicTitle={ticket.parent_epic_id != null ? (epicTitles.get(ticket.parent_epic_id) ?? null) : null}
                      onOpenParentEpic={handleOpenParentEpic}
                      jiggleMode={jiggleMode}
                      onLongPress={onTicketDelete ? enterJiggle : undefined}
                      onDelete={onTicketDelete ? handleCardDelete : undefined}
                      onOpenFlow={openFlowConversation}
                    />
                  </MaybeContextMenu>
                ))}
                </div>
              </SortableContext>
            )}
          </div>
        )}
      </div>

      {bulk && (
        <SpecMovePicker tickets={movePickerTickets} rails={rails} handlers={bulk} onClose={() => setMovePickerIds([])} />
      )}

      {bulk && selectedTickets.length > 0 && (
        <SpecsBulkBar selected={selectedTickets} handlers={bulk} rails={rails} onClear={clearSelection} />
      )}

      <ProposeSpecModal
        open={proposeOpen}
        initialMode={proposeMode}
        onClose={() => { setProposeOpen(false); setProposeMode('intent') }}
        tickets={allTickets ?? tickets}
        onExploreLaunch={handleExploreLaunch}
      />

      {explore && activeProjectId && (
        <ShellErrorBoundary onClose={() => setExplore(null)}>
        <ExploreSpecShell
          // Bind component identity to the session so restoring a different
          // chip remounts the shell from scratch — without this, internal
          // state (conversationId, useSpecDraftStream subscription, composer
          // refs) leaks across sessions.
          key={`${explore.pendingSpecId}:${explore.resumeConversationId ?? 'fresh'}`}
          initialIdea={explore.idea}
          pendingSpecId={explore.pendingSpecId}
          initialAttachmentIds={explore.initialAttachmentIds}
          initialModel={explore.initialModel}
          initialProvider={explore.initialProvider}
          resumeConversationId={explore.resumeConversationId}
          seedDraftTitle={explore.seedDraftTitle}
          seedComposerText={explore.seedComposerText}
          seedDraftOverrides={explore.seedDraftOverrides}
          editTicket={explore.editTicket}
          contextScope={explore.contextScope}
          onStateChange={(s) => setLiveShell(s)}
          onClose={() => {
            // Discarding the overlay → wipe any attachments uploaded during
            // the session (matches Quick path's close-without-submit behaviour).
            deleteAllAttachments(explore.pendingSpecId).catch(() => {})
            setExplore(null)
            clearActiveExploreSpec()
          }}
          onMinimize={(conversationId, draftTitle) => {
            const live = liveShellRef.current
            minimize({
              kind: 'explore-spec',
              projectId: explore.projectId,
              label: deriveExploreLabel(draftTitle, explore.seedDraftTitle, explore.idea),
              restoreRoute: '/',
              params: {
                initialIdea: explore.idea,
                pendingSpecId: explore.pendingSpecId,
                initialAttachmentIds: explore.initialAttachmentIds,
                resumeConversationId: conversationId ?? undefined,
                composerText: live.composerText || undefined,
                draftOverrides: hasOverrides(live.draftOverrides) ? live.draftOverrides : undefined,
              },
            })
            setExplore(null)
            // Chip persistence takes over from here.
            clearActiveExploreSpec()
          }}
          onTicketCreated={(ticket) => {
            setExplore(null)
            clearActiveExploreSpec()
            onTicketCreated?.(ticket)
          }}
        />
        </ShellErrorBoundary>
      )}
    </section>
  )
}

interface MaybeContextMenuProps {
  ticket: LocalTicket
  onTicketDelete?: (ticketId: number) => void
  onTicketStatusChange?: (ticketId: number, status: TicketStatus) => void
  onTicketPriorityChange?: (ticketId: number, priority: TicketPriority) => void
  /** The project's rails: a spec on one cannot start in Intent (the item says why). */
  rails?: RailState[]
  children: React.ReactNode
}

function MaybeContextMenu({
  ticket,
  onTicketDelete,
  onTicketStatusChange,
  onTicketPriorityChange,
  rails = [],
  children,
}: MaybeContextMenuProps) {
  const { StartAlternative } = useSpecExtensions()
  if (!onTicketDelete || !onTicketStatusChange || !onTicketPriorityChange) {
    return <>{children}</>
  }
  return (
    <TicketContextMenu
      ticket={ticket}
      onDelete={onTicketDelete}
      onStatusChange={onTicketStatusChange}
      onPriorityChange={onTicketPriorityChange}
      // Another way to work on the spec (Intent: "Start in Intent"), equal to the
      // rails (drag / Move to Rail); provided by the composition root.
      extraItems={StartAlternative ? (close) => {
        const rail = rails.find((candidate) => candidate.ticketIds.includes(ticket.id))
        return <StartAlternative variant="menu" spec={ticket} rail={rail ? { running: rail.status === 'running' } : null} onDone={close} />
      } : undefined}
    >
      {children}
    </TicketContextMenu>
  )
}

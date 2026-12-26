/**
 * The project Board: the Specs (left) and the rails (right). A card stands where its
 * Spec does (Intent, saved, being built, stopped, delivered, closed, discarded) and
 * opens as that Spec's document. The rails are the Specs the agent is building alone.
 */
import { useCallback, useMemo, useRef } from 'react'
import { DndContext } from '@dnd-kit/core'
import { useTranslation } from 'react-i18next'
import { notifyError } from '../../../lib/notify-error'
import { useTickets } from '../../specs/hooks/useTickets'
import type { CardMove } from '../../specs/lib/ticket-status-moves'
import { SpecsBoard } from '../../specs/components/SpecsBoard'
import { JiraDiscardProvider } from '../../integrations/context/JiraDiscardContext'
import { SpecRailsList } from '../../rails/components/SpecRailsList'
import { ConceptHint } from '../../../components/ConceptHint'
import { DashboardSplitter } from '../components/DashboardSplitter'
import { BoardDragOverlay } from '../components/BoardDragOverlay'
import { BoardSpecDetailModal } from '../components/BoardSpecDetailModal'
import { useDashboardSplit } from '../hooks/useDashboardSplit'
import { useSpecBulkActions } from '../hooks/useSpecBulkActions'
import { useSpecDetailPlace } from '../hooks/useSpecDetailPlace'
import { useBoardViewPrefs } from '../hooks/useBoardViewPrefs'
import { useSpecOrder } from '../hooks/useSpecOrder'
import { useBoardSpecColumns } from '../hooks/useBoardSpecColumns'
import { useBoardDnd } from '../hooks/useBoardDnd'
import { useBoardPalette } from '../hooks/useBoardPalette'
import { useDesktop } from '../../../hooks/useDesktop'
import { useJiraConnection } from '../../integrations/hooks/useJiraConnection'
import { useActiveTheme } from '../../settings/context/ThemeContext'
import { Starfield } from '../../settings/components/theme-effects/Starfield'

export default function DashboardPage() {
  const { t } = useTranslation('dashboard')
  const { t: tSpec } = useTranslation('specPanel')
  const jira = useJiraConnection()
  const { activeProjectId, projects } = useDesktop()
  const isGalaxy = useActiveTheme().id === 'galaxy'
  const { tickets, isLoading, error: ticketsError, updateTicket, updateTicketStatus, updateTicketPriority, deleteTicket, refetch, bulkDelete, bulkUpdateStatus, bulkUpdatePriority, bulkUpdateLabels } = useTickets()
  const { detailTicket, setDetailTicket } = useSpecDetailPlace(tickets)

  // ── Board state ─────────────────────────────────────────────────────────────
  const { specOrderIds, updateSpecOrder } = useSpecOrder(activeProjectId)
  const { sortMode, sortDir, viewTier, handleSortChange, handleViewTierChange, resetSortAfterManualReorder } = useBoardViewPrefs(activeProjectId)

  // ── Derived columns and drag order ──────────────────────────────────────────
  const { ticketMap, allTicketLabels, specTickets, doneSpecTickets } = useBoardSpecColumns({
    tickets, isLoading, specOrderIds, sortMode, sortDir, handleSortChange,
  })
  // One card moved by hand (its menu, a drag, ⌘K "Move spec…"): what does not go through is said.
  const moveCard = useCallback((id: number, move: CardMove): void => {
    let refused = false
    void updateTicketStatus(id, move, { refused: () => { refused = true } }).then((ok) => { if (!ok && !refused) notifyError(t('specs:bulk.failedAll', { count: 1 })) })
  }, [updateTicketStatus, t])
  const dnd = useBoardDnd({ projectId: activeProjectId, ticketMap, specTickets, doneSpecTickets, updateSpecOrder, moveCard, resetSortAfterManualReorder })
  useBoardPalette({ projectId: activeProjectId, tickets, jiraConnected: jira.connected, moveCard })

  const dashboardContainerRef = useRef<HTMLDivElement | null>(null)

  // Board multi-select: status, priority, labels and delete for several specs at once.
  const bulkStore = useMemo(() => ({ bulkDelete, bulkUpdateStatus, bulkUpdatePriority, bulkUpdateLabels }), [bulkDelete, bulkUpdateStatus, bulkUpdatePriority, bulkUpdateLabels])
  const bulkActions = useSpecBulkActions({ jiraConnected: jira.connected, allLabels: allTicketLabels, store: bulkStore })

  const { leftWidth, enabled: splitterEnabled, beginDrag, resetToDefault, nudge: nudgeSplit } = useDashboardSplit(activeProjectId, dashboardContainerRef)
  const viewportWidth = typeof window !== 'undefined' ? window.innerWidth : 1200

  return (
    <JiraDiscardProvider>
    <DndContext sensors={dnd.sensors} collisionDetection={dnd.collisionDetection} onDragStart={dnd.handleDragStart} onDragEnd={dnd.handleDragEnd}>
      <div ref={dashboardContainerRef} className="relative z-0 flex h-full overflow-hidden">
        {isGalaxy && <Starfield />}
        <h1 className="sr-only">{(() => {
          const projectName = projects.find((pr) => pr.id === activeProjectId)?.name
          return projectName ? t('board.pageTitle', { project: projectName }) : t('board.pageTitleBare')
        })()}</h1>
        {/* Left panel: Specs board */}
        <div
          className="relative z-10 min-w-0 flex flex-col overflow-hidden"
          style={splitterEnabled && leftWidth !== null
            ? { width: `${leftWidth}px`, flex: '0 0 auto' }
            : { flex: '1 1 0%' }}
        >
          {/* First contact with specs and rails on the Board: their CLI equivalences, once each. */}
          <ConceptHint id="spec" className="mx-3 mt-3 shrink-0" />
          <SpecsBoard
            tickets={specTickets}
            allTickets={tickets}
            doneTickets={doneSpecTickets}
            isLoading={isLoading}
            error={ticketsError}
            onRetry={() => { void refetch() }}
            onTicketClick={setDetailTicket}
            onTicketDelete={(id) => {
              const attemptDelete = (): void => {
                let refused = false
                void Promise.resolve(deleteTicket(id, { refused: () => { refused = true } })).then((ok) => { if (!ok && !refused) notifyError(t('errors.deleteFailed'), { retry: attemptDelete }) })
              }
              attemptDelete()
            }}
            onTicketStatusChange={moveCard}
            onTicketPriorityChange={(id, priority) => { void updateTicketPriority(id, priority) }}
            sortMode={sortMode}
            sortDir={sortDir}
            onSortChange={handleSortChange}
            viewTier={viewTier}
            onViewTierChange={handleViewTierChange}
            bulk={bulkActions.handlers}
          />
        </div>

        {/* Splitter — only mounted when the viewport is wide enough. */}
        {splitterEnabled && leftWidth !== null && (
          <DashboardSplitter
            leftWidth={leftWidth}
            viewport={viewportWidth}
            onPointerDown={beginDrag}
            onReset={resetToDefault}
            onNudge={nudgeSplit}
          />
        )}

        {/* Right panel: the rails. The visual separator is rendered by
            `DashboardSplitter` (a centered 1px rule inside its 6px hit area);
            adding a `border-l` here would duplicate the line. */}
        <section aria-labelledby="board-rails-heading" data-area="jobs" data-tour="spec-rails" className="relative z-10 flex min-w-0 flex-1 flex-col overflow-hidden">
          <ConceptHint id="rail" className="mx-3 mt-3 shrink-0" />
          <header className="shrink-0 px-3 pb-2 pt-3">
            <h2 id="board-rails-heading" className="text-title text-foreground">{tSpec('rails.title')}</h2>
            <p className="text-caption text-muted-foreground">{tSpec('rails.subtitle')}</p>
          </header>
          {activeProjectId && (
            <SpecRailsList projectId={activeProjectId} className="min-h-0 flex-1" onOpenSpec={(specId) => { const ticket = ticketMap.get(specId); if (ticket) setDetailTicket(ticket) }} />
          )}
        </section>
      </div>

      {/* Drag overlay — renders a floating ghost while dragging. Matches the
          active view tier so a postit dragged from the postit grid keeps
          looking like a postit instead of collapsing back to a compact row. */}

      <BoardDragOverlay activeTicket={dnd.activeTicket} viewTier={viewTier} />

      {/* Modals */}
      {detailTicket && (
        <BoardSpecDetailModal
          detailTicket={detailTicket}
          setDetailTicket={setDetailTicket}
          tickets={tickets}
          allTicketLabels={allTicketLabels}
          updateTicket={updateTicket}
          deleteTicket={deleteTicket}
        />
      )}
    </DndContext>
    </JiraDiscardProvider>
  )
}

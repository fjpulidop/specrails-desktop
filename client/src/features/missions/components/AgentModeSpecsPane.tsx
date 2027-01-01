import { motion } from 'motion/react'
import { SIDE_PANE_FIT } from '../lib/mission-side-pane'
import { useReducedMotion } from '../../../hooks/useReducedMotion'
import { composerReferenceDrafts, useComposerDraftRevision } from '../lib/agent-composer-drafts'
import { ticketChip } from '../lib/agent-context-palette'
import { SPEC_DRAG_TYPE } from '../lib/agent-spec-drag'
import { useCallback, useEffect, useRef, useState } from 'react'
import { useTranslation } from 'react-i18next'
import { ArrowUpRight, ChevronRight, ListChecks, Maximize2, Minimize2, X } from 'lucide-react'
import { runStateLook, type RunState } from '../../../components/ui/run-state/run-state'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { useHasLeft, useLastSeen } from '../../cloud-profiles/hooks/useLastSeen'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import { useAgentChat } from '../context/AgentChatContext'
import { useOpenMission } from '../hooks/useOpenMission'
import { RailTrack } from '../../../components/brand/RailTrack'
import { cn } from '../../../lib/utils'
import type { LocalTicket, TicketStatus } from '../../../types'
import { cardBoardStatus, cardSpecState, SpecStateBadge } from '../../specs/components/SpecStateBadge'
import { ScheduledMark } from '../../schedule/components/ScheduledMark'
import { ChainChip } from '../../specs/components/spec-chain/ChainChip'
import { SpecElsewhereMark } from '../../specs/components/SpecElsewhereMark'
import { useTicketDetailModal } from '../../specs/context/TicketDetailModalContext'
import { useSpecRails } from '../../specs/hooks/useSpecRails'
import { useSpecSummaries } from '../../specs/hooks/useSpecSummaries'
import { useTickets } from '../../specs/hooks/useTickets'
import { specRunState, summaryNeedsPerson, type RailStanding, type SpecState, type SpecSummary } from '../../specs/lib/spec-record'
import { useAgentWorkspace } from '../context/AgentWorkspaceContext'
import { ConceptHint } from '../../../components/ConceptHint'

const MIN_PANE = 320
const DEFAULT_PANE = 420

/** Open work first, most advanced on top; closed Specs fold away below. */
const OPEN_ORDER: TicketStatus[] = ['in_progress', 'on_review', 'todo', 'draft']
const CLOSED: ReadonlySet<TicketStatus> = new Set<TicketStatus>(['done', 'cancelled'])
const NO_SUMMARIES: ReadonlyMap<number, Pick<SpecSummary, 'state'>> = new Map()

/** Groups by where each card's Spec stands (its board column), not by the card's stored status. */
export function groupSpecs(tickets: readonly LocalTicket[], summaries: ReadonlyMap<number, Pick<SpecSummary, 'state'>> = NO_SUMMARIES): { open: LocalTicket[]; closed: LocalTicket[] } {
  const column = (ticket: LocalTicket): TicketStatus => cardBoardStatus(ticket.status, summaries.get(ticket.id))
  const rank = (ticket: LocalTicket): number => {
    const index = OPEN_ORDER.indexOf(column(ticket))
    return index === -1 ? OPEN_ORDER.length : index
  }
  const open = tickets.filter((ticket) => !CLOSED.has(column(ticket))).sort((a, b) => rank(a) - rank(b) || b.id - a.id)
  const closed = tickets.filter((ticket) => CLOSED.has(column(ticket))).sort((a, b) => b.id - a.id)
  return { open, closed }
}

/** States whose Spec still has work in its conversation: the row offers the way there. */
const HAS_WORK: ReadonlySet<SpecState> = new Set<SpecState>(['intent', 'saved', 'building', 'stopped', 'delivered'])

/**
 * The tone a row is outlined in, when its Spec is being built (alone: as its rail stands) or waits for the person;
 * null for one at rest (its badge already says where it stands). One that another computer builds (`there`) waits for
 * the person there, and is being built for as long as that computer is seen (`useLastSeen`). Once that one is not in the
 * account any more (`left`) it waits here, also when it is only half built: nobody goes on with it.
 */
export function specRowTone(state: SpecState, summary: Pick<SpecSummary, 'state' | 'amendments' | 'starting'> | undefined, there: { seen: string | null; left?: boolean } | null = null, standing?: RailStanding): RunState | null {
  if (there && !there.left) return state === 'building' && there.seen === null ? specRunState(state, standing) : null
  if (summary && summaryNeedsPerson(summary)) return state === 'stopped' ? 'blocked' : 'needs-input'
  if (state === 'saved' && summary?.starting) return 'working'
  return state !== 'building' ? null : there ? 'blocked' : specRunState(state, standing)
}

function SpecRow({ ticket, summary, onOpen, projectId, draftKey, fresh, currentConversationId, onOpenMission, onPrefetchMission }: {
  ticket: LocalTicket; summary?: SpecSummary; onOpen: (id: number) => void; projectId: string; draftKey: string; fresh: boolean
  currentConversationId: string | null
  onOpenMission: (conversationId: string) => void; onPrefetchMission?: (conversationId: string) => void
}) {
  const { t } = useTranslation('agent')
  const reduceMotion = useReducedMotion()
  const dragged = useRef(false)
  const state = cardSpecState(ticket.status, summary)
  const there = useCloud((cloud) => builtElsewhere(cloud, projectId, { spec: ticket.id })), seen = useLastSeen(there), hasLeft = useHasLeft()
  const rail = useSpecRails(state === 'building' && summary?.mode === 'alone' ? projectId : null).rails.find(({ id }) => id === ticket.id)
  const tone = specRowTone(state, summary, there && { seen, left: hasLeft(there.computer.id) }, rail?.standing)
  // Its conversation, when that is another one than the one being looked at.
  const elsewhere = summary?.conversationId && summary.conversationId !== currentConversationId && HAS_WORK.has(state) ? summary.conversationId : null
  return (
    <motion.li
      initial={false}
      data-spec-arriving={fresh || undefined}
      data-spec-state={state}
      data-spec-lit={tone ?? undefined}
      className={cn(
        'relative flex items-center overflow-hidden rounded-lg border transition-colors',
        // A Spec being built, or one that waits for the person, is outlined in its state's tone (status vocabulary).
        tone ? cn(runStateLook(tone).border, 'bg-surface/30') : 'border-border/50 bg-surface/30',
        'hover:border-accent-primary/40 hover:bg-surface/60',
      )}
      animate={fresh && !reduceMotion ? {
        opacity: [0, 1, 1], x: [16, 0, 0],
        boxShadow: ['0 0 0 1px var(--color-accent-primary)', '0 0 18px 2px var(--color-accent-primary)', '0 0 0 0 transparent'],
      } : { opacity: 1, x: 0, boxShadow: '0 0 0 0 transparent' }}
      transition={{ duration: reduceMotion ? 0 : 0.9, times: [0, 0.35, 1] }}
    >
      <button
        type="button"
        draggable
        onDragStart={(event) => {
          dragged.current = true
          event.dataTransfer.effectAllowed = 'move'
          event.dataTransfer.setData(SPEC_DRAG_TYPE, JSON.stringify({ draftKey, chip: ticketChip(ticket, projectId, null) }))
        }}
        onPointerDown={() => { dragged.current = false }}
        onClick={(event) => { if (!dragged.current || event.detail === 0) onOpen(ticket.id) }}
        className="flex min-w-0 flex-1 cursor-grab flex-wrap items-center gap-x-2 gap-y-1 px-2.5 py-2 text-left focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-inset focus-visible:ring-accent-primary active:cursor-grabbing"
      >
        <span className="shrink-0 font-mono text-caption text-muted-foreground">#{ticket.id}</span>
        {/* What says how it stands goes under the title before the title is cut to nothing. */}
        <span className="min-w-0 flex-1 basis-24 truncate text-xs text-foreground" title={ticket.title}>{ticket.title}</span>
        <ChainChip projectId={projectId} specId={ticket.id} compact className="shrink-0" />
        <SpecElsewhereMark projectId={projectId} specId={ticket.id} narrow="hidden" className="shrink-0" />
        <SpecStateBadge ticketId={ticket.id} status={ticket.status} className="shrink-0" />
        <ScheduledMark projectId={projectId ?? undefined} specId={ticket.id} />
      </button>
      {elsewhere && (
        <button
          type="button"
          onClick={() => onOpenMission(elsewhere)}
          onPointerEnter={() => onPrefetchMission?.(elsewhere)}
          aria-label={t('workspace.openSpecMission', { id: ticket.id })}
          title={t('workspace.openSpecMission', { id: ticket.id })}
          data-spec-mission-link
          className="mr-1.5 shrink-0 rounded-md p-1 text-muted-foreground hover:bg-surface hover:text-foreground focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary"
        >
          <ArrowUpRight className="h-3.5 w-3.5" />
        </button>
      )}
    </motion.li>
  )
}

/**
 * Agent-Mode inline Specs pane (same split chrome as the other side panes): every
 * Spec of the mission's project with where it stands, live beside the conversation.
 * Clicking opens its document; dragging references it in the draft. `useTickets`
 * is bound to the active project (which follows the mission) and applies ticket
 * WS events, so the list never shows another project's Specs; each one's state
 * comes from the shared Spec summaries.
 */
export function AgentModeSpecsPane({ projectId, draftKey }: { projectId: string; draftKey: string }) {
  const { t } = useTranslation('agent')
  const { closeSpecsPane } = useAgentWorkspace()
  const { tickets, isLoading, newTicketIds } = useTickets()
  const { openTicketDetail } = useTicketDetailModal()
  const [width, setWidth] = useState(DEFAULT_PANE)
  const [maximized, setMaximized] = useState(false)
  const resizeCleanup = useRef<(() => void) | null>(null)
  useEffect(() => () => { resizeCleanup.current?.() }, [maximized])
  const [closedExpanded, setClosedExpanded] = useState(false)
  useComposerDraftRevision(draftKey)
  const attachedIds = new Set((composerReferenceDrafts.get(draftKey) ?? [])
    .filter(ref => ref.chip.kind === 'spec' && ref.chip.projectId === projectId).map(ref => ref.chip.id))
  const summaries = useSpecSummaries(projectId)
  const grouped = groupSpecs(tickets, summaries)
  const open = grouped.open.filter(ticket => !attachedIds.has(String(ticket.id)))
  const closed = grouped.closed.filter(ticket => !attachedIds.has(String(ticket.id)))
  const { active, prefetchConversation } = useAgentChat()
  const openMission = useOpenMission()
  const rowProps = (ticket: LocalTicket) => ({
    ticket, summary: summaries.get(ticket.id), onOpen: openTicketDetail, projectId, draftKey, fresh: newTicketIds.has(ticket.id),
    currentConversationId: active?.id ?? null,
    onOpenMission: openMission, onPrefetchMission: prefetchConversation,
  })

  const beginResize = useCallback((e: React.PointerEvent) => {
    if (e.button !== 0) return
    e.preventDefault()
    resizeCleanup.current?.()
    const startX = e.clientX
    const startWidth = width
    const maxWidth = window.innerWidth - 360
    const pointerId = e.pointerId
    const target = e.currentTarget
    const previousSelect = document.body.style.userSelect
    const previousCursor = document.body.style.cursor
    document.body.style.userSelect = 'none'
    document.body.style.cursor = 'col-resize'
    const preventSelection = (event: Event) => event.preventDefault()
    document.addEventListener('selectstart', preventSelection)
    try { target.setPointerCapture(pointerId) } catch { /* optional in webviews */ }
    const onMove = (ev: PointerEvent) => {
      if (ev.pointerId !== pointerId) return
      setWidth(Math.min(Math.max(startWidth + startX - ev.clientX, MIN_PANE), maxWidth))
    }
    const finish = () => {
      window.removeEventListener('pointermove', onMove)
      window.removeEventListener('pointerup', onUp)
      window.removeEventListener('pointercancel', onUp)
      window.removeEventListener('blur', finish)
      target.removeEventListener('lostpointercapture', finish)
      document.removeEventListener('selectstart', preventSelection)
      document.body.style.userSelect = previousSelect
      document.body.style.cursor = previousCursor
      try { if (target.hasPointerCapture(pointerId)) target.releasePointerCapture(pointerId) } catch { /* already released */ }
      resizeCleanup.current = null
    }
    const onUp = (ev: PointerEvent) => { if (ev.pointerId === pointerId) finish() }
    resizeCleanup.current = finish
    window.addEventListener('pointermove', onMove)
    window.addEventListener('pointerup', onUp)
    window.addEventListener('pointercancel', onUp)
    window.addEventListener('blur', finish)
    target.addEventListener('lostpointercapture', finish)
  }, [width])

  return (
    <div data-area="specs"
      data-agent-specs-pane
      className={cn(
        'area-surface flex h-full flex-col overflow-hidden border-l border-border bg-background',
        maximized ? 'absolute inset-0 z-30 border-l-0' : cn('relative', SIDE_PANE_FIT),
      )}
      style={maximized ? undefined : { width, flexShrink: 0 }}
    >
      {!maximized && (
        <div
          role="separator"
          aria-orientation="vertical"
          onPointerDown={beginResize}
          className="absolute inset-y-0 left-0 z-20 w-1.5 cursor-col-resize select-none touch-none hover:bg-accent-primary/20"
          title={t('workspace.resizeSpecs')}
        />
      )}
      <div className="area-header flex h-12 shrink-0 items-center gap-2 border-b border-border bg-surface/40 px-3">
        <span className="text-label text-muted-foreground">{t('workspace.specs')}</span>
        {tickets.length > 0 && (
          <span className="text-caption text-muted-foreground">{grouped.open.length}/{tickets.length}</span>
        )}
        <div className="ml-auto flex items-center gap-1">
          <button
            type="button"
            onClick={() => setMaximized((m) => !m)}
            aria-label={maximized ? t('restore') : t('maximize')}
            title={maximized ? t('restore') : t('maximize')}
            className="rounded-md p-1 text-muted-foreground hover:bg-surface hover:text-foreground"
          >
            {maximized ? <Minimize2 className="h-4 w-4" /> : <Maximize2 className="h-4 w-4" />}
          </button>
          <button
            type="button"
            onClick={closeSpecsPane}
            aria-label={t('workspace.closeSpecs')}
            title={t('workspace.closeSpecs')}
            className="rounded-md p-1 text-muted-foreground hover:bg-surface hover:text-foreground"
          >
            <X className="h-4 w-4" />
          </button>
        </div>
      </div>

      <div className="min-h-0 flex-1 overflow-y-auto p-2">
        {/* First contact with specs from a mission: their CLI equivalence, once. */}
        <ConceptHint id="spec" className="mb-2" />
        {tickets.length === 0 && isLoading ? (
          <div className="flex h-24 items-center justify-center text-muted-foreground">
            <RailTrack running className="w-16 shrink-0" />
          </div>
        ) : tickets.length === 0 ? (
          <div className="flex h-full flex-col items-center justify-center gap-2 text-center text-muted-foreground">
            <ListChecks className="h-6 w-6 opacity-40" />
            <p className="text-xs">{t('workspace.noSpecs')}</p>
          </div>
        ) : (
          <>
            {open.length > 0 && (
              <ul className="space-y-1">
                {open.map((ticket) => <SpecRow key={ticket.id} {...rowProps(ticket)} />)}
              </ul>
            )}
            {closed.length > 0 && (
              <div className={cn(open.length > 0 && 'mt-3')}>
                <button
                  type="button"
                  aria-expanded={closedExpanded}
                  onClick={() => setClosedExpanded((v) => !v)}
                  className="flex w-full items-center gap-1 rounded-md px-1.5 py-1 text-caption text-muted-foreground hover:bg-surface hover:text-foreground"
                >
                  <ChevronRight className={cn('h-3.5 w-3.5 transition-transform', closedExpanded && 'rotate-90')} />
                  {t('workspace.specsClosed')}
                  <span className="text-muted-foreground">{closed.length}</span>
                </button>
                {closedExpanded && (
                  <ul className="mt-1 space-y-1">
                    {closed.map((ticket) => <SpecRow key={ticket.id} {...rowProps(ticket)} />)}
                  </ul>
                )}
              </div>
            )}
          </>
        )}
      </div>
    </div>
  )
}

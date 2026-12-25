import { useCallback, useRef } from 'react'
import { useTranslation } from 'react-i18next'
import { useSortable } from '@dnd-kit/sortable'
import { CSS } from '@dnd-kit/utilities'
import { Link2, ArrowUp, Crown, Trash2 } from 'lucide-react'
import { Badge } from '../../../components/ui/badge'
import { getActiveProjectId } from '../../../lib/api'
import type { LocalTicket } from '../../../types'
import { useSpecBuiltElsewhere } from '../hooks/useBuiltElsewhere'
import { PriorityBadge } from './PriorityBadge'
import { SpecElsewhereMark } from './SpecElsewhereMark'
import { SpecStateBadge } from './SpecStateBadge'
import { ScheduledMark } from '../../schedule/components/ScheduledMark'
import { ChainChip } from './spec-chain/ChainChip'
import { SpecSelectCheckbox, SELECTED_CARD_CLASS, type CardSelection } from './SpecSelectCheckbox'
import { gestureOfClick } from '../lib/board-selection'

interface TicketPostitCardProps {
  ticket: LocalTicket
  onClick: (ticket: LocalTicket) => void
  /** Number of children when this ticket is an épica (drives the crown badge). */
  epicChildrenCount?: number
  /** Resolved épica title when this ticket is a child of an épica. */
  parentEpicTitle?: string | null
  /** Click handler for the parent-epic chip (opens the parent spec modal). */
  onOpenParentEpic?: (parentEpicId: number) => void
  jiggleMode?: boolean
  /** Fires after a sustained press on the card body — used to enter jiggle / delete mode. */
  onLongPress?: () => void
  onDelete?: (ticket: LocalTicket) => void
  /** Multi-select state from the specs board. */
  selection?: CardSelection
}

const LONG_PRESS_MS = 700

/**
 * Square-ish postit card variant of `SpecCard`. Renders the ticket's id,
 * title (up to 2 lines), priority pill, where its Spec stands, the dependency
 * indicator and the `short_summary` field when present.
 *
 * Used by `SpecsBoard` in the `postit` tier (wide left panel).
 */
export function TicketPostitCard({
  ticket,
  onClick,
  epicChildrenCount,
  parentEpicTitle,
  onOpenParentEpic,
  jiggleMode = false,
  onLongPress,
  onDelete,
  selection,
}: TicketPostitCardProps) {
  const { t } = useTranslation('specs')
  // One that another computer builds is only read here.
  const elsewhere = useSpecBuiltElsewhere(getActiveProjectId(), ticket.id)
  // A delivered Spec waits for its pull request: its card does not move by hand.
  const dragFrozen = jiggleMode || ticket.status === 'on_review' || !!elsewhere
  const { attributes, listeners, setNodeRef, transform, transition, isDragging } = useSortable({
    id: ticket.id,
    disabled: dragFrozen,
  })

  const longPressTimerRef = useRef<ReturnType<typeof setTimeout> | null>(null)
  const longPressFiredRef = useRef(false)

  const clearLongPress = useCallback(() => {
    if (longPressTimerRef.current) {
      clearTimeout(longPressTimerRef.current)
      longPressTimerRef.current = null
    }
  }, [])

  const startLongPress = useCallback(() => {
    if (!onLongPress) return
    longPressFiredRef.current = false
    longPressTimerRef.current = setTimeout(() => {
      longPressFiredRef.current = true
      onLongPress()
      longPressTimerRef.current = null
    }, LONG_PRESS_MS)
  }, [onLongPress])

  const handlePointerDown = useCallback((e: React.PointerEvent) => {
    // Ignore presses that originated inside child interactive controls
    // (parent-epic chip, delete chip…).
    if ((e.target as HTMLElement).closest('button')) return
    startLongPress()
  }, [startLongPress])

  const handlePointerUpOrLeave = useCallback(() => {
    clearLongPress()
  }, [clearLongPress])

  const handleCardClick = useCallback((e: React.MouseEvent) => {
    // ⌘/Ctrl-click toggles the spec in the board selection, Shift-click extends a range.
    const gesture = selection && !jiggleMode ? gestureOfClick(e) : null
    if (selection && gesture) {
      e.preventDefault()
      e.stopPropagation()
      selection.onSelect(ticket, gesture)
      return
    }
    if (longPressFiredRef.current) {
      // Suppress the click that follows a long-press so the modal doesn't
      // open the moment we enter jiggle mode.
      e.stopPropagation()
      longPressFiredRef.current = false
      return
    }
    if (jiggleMode) return
    onClick(ticket)
  }, [jiggleMode, onClick, ticket, selection])

  const isDraft = ticket.status === 'draft'
  const isOnReview = ticket.status === 'on_review'
  const isEpic = ticket.is_epic === true
  const isChildOfEpic = ticket.parent_epic_id != null
  const hasDependencies = (ticket.prerequisites?.length ?? 0) > 0
  const summary = ticket.short_summary && ticket.short_summary.trim().length > 0 ? ticket.short_summary : null

  // Stable per-ticket jiggle phase offset (0..−399 ms over the 400 ms
  // animation) so each card wobbles out of phase with its neighbours
  // instead of all dancing in lockstep.
  const jigglePhaseMs = jiggleMode ? -((ticket.id * 73) % 400) : undefined

  const style: React.CSSProperties = {
    transform: CSS.Translate.toString(transform),
    transition,
    opacity: isDragging ? 0.4 : undefined,
    ...(jigglePhaseMs !== undefined ? { animationDelay: `${jigglePhaseMs}ms` } : {}),
  }

  const tone = isDraft
    ? 'bg-accent-secondary/10 border-accent-secondary/40'
    : isOnReview
      ? 'bg-card border-border/40'
      : isEpic
        ? 'bg-card border-accent-highlight/40'
        : 'bg-card border-border/40'

  return (
    <div
      ref={setNodeRef}
      {...attributes}
      {...listeners}
      style={style}
      onClick={handleCardClick}
      // Use the capture phase so dnd-kit's bubble-phase onPointerDown
      // (spread via `...listeners`) still fires and starts the drag.
      onPointerDownCapture={handlePointerDown}
      onPointerUp={handlePointerUpOrLeave}
      onPointerLeave={handlePointerUpOrLeave}
      onPointerCancel={handlePointerUpOrLeave}
      role={selection ? 'option' : 'button'}
      aria-selected={selection ? selection.selected : undefined}
      tabIndex={0}
      // Enter opens the spec; every other key (Space to lift, arrows to
      // move) goes to dnd-kit's keyboard sensor, which the explicit
      // onKeyDown would otherwise shadow.
      onKeyDown={(e) => {
        if (e.key === 'Enter') {
          e.preventDefault()
          if (!jiggleMode) onClick(ticket)
          return
        }
        listeners?.onKeyDown?.(e)
      }}
      data-ticket-id={ticket.id}
      data-tier="postit"
      className={`group relative flex flex-col gap-2 rounded-xl border ${selection?.selected ? SELECTED_CARD_CLASS : tone} p-(--density-postit-pad) cursor-pointer transition-[transform,box-shadow,border-color] duration-150 ease-out hover:border-accent-info/40 hover:shadow-md hover:-translate-y-0.5 focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-info/60 min-h-(--density-postit-min) ${jiggleMode ? 'motion-safe:animate-jiggle' : ''}`}
    >
      {selection && !jiggleMode && (
        <SpecSelectCheckbox
          ticket={ticket}
          selection={selection}
          className="absolute -left-1.5 -top-1.5 z-10"
          onToggle={() => selection.onSelect(ticket, 'toggle')}
        />
      )}
      {/* Header: id + parent-epic chip (left) · priority pills (right) */}
      <div className="flex flex-wrap items-start justify-between gap-x-2 gap-y-1">
        {/* The number always shows whole; only the name of a parent epic gives way. */}
        <div className={`flex items-center gap-1.5 ${isChildOfEpic && parentEpicTitle ? 'min-w-0' : 'shrink-0'}`}>
          <span className="text-caption font-mono num text-muted-foreground shrink-0">#{ticket.id}</span>
          {isChildOfEpic && parentEpicTitle && ticket.parent_epic_id != null && (
            <button
              type="button"
              onClick={(e) => {
                e.stopPropagation()
                onOpenParentEpic?.(ticket.parent_epic_id as number)
              }}
              onPointerDown={(e) => e.stopPropagation()}
              onKeyDown={(e) => {
                if (e.key === 'Enter' || e.key === ' ') {
                  e.stopPropagation()
                  e.preventDefault()
                  onOpenParentEpic?.(ticket.parent_epic_id as number)
                }
              }}
              disabled={!onOpenParentEpic}
              title={t('badges.openParentEpicTitle', { id: ticket.parent_epic_id, title: parentEpicTitle })}
              data-testid={`postit-epic-child-pill-${ticket.id}`}
              className="inline-flex items-center gap-1 rounded-md border border-accent-secondary/40 text-accent-secondary bg-accent-secondary/5 hover:bg-accent-secondary/15 hover:border-accent-secondary/60 disabled:hover:bg-accent-secondary/5 disabled:hover:border-accent-secondary/40 disabled:cursor-default px-1.5 py-0.5 text-caption font-medium max-w-[160px] truncate transition-colors"
            >
              <Crown className="w-2.5 h-2.5 shrink-0" aria-hidden />
              <ArrowUp className="w-2.5 h-2.5 shrink-0" aria-hidden />
              <span className="truncate">#{ticket.parent_epic_id} {parentEpicTitle}</span>
            </button>
          )}
        </div>
        {/* What does not fit beside the number goes under it; what does not fit there either is cut by the state's words, never by leaving the card. */}
        <div className="ml-auto flex min-w-0 max-w-full items-center justify-end gap-1.5">
          {isEpic && (
            <Badge variant="outline" className="h-5 gap-1 px-1.5 text-caption border-accent-highlight/40 text-accent-highlight">
              <Crown className="w-2.5 h-2.5" aria-hidden />
              {epicChildrenCount
                ? t('badges.epicWithCount', { count: epicChildrenCount })
                : t('badges.epic')}
            </Badge>
          )}
          {ticket.source === 'free-prompt' && (
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-caption border-accent-info/50 text-accent-info"
              title={t('badges.rawTitle')}
              data-testid={`raw-badge-${ticket.id}`}
            >
              {t('badges.raw')}
            <span className="sr-only"> ({t('badges.rawTitle')})</span></Badge>
          )}
          {ticket.jira_key && (
            <Badge
              variant="outline"
              className="h-5 px-1.5 text-caption font-mono border-accent-info/50 text-accent-info"
              title={ticket.jira_key}
              data-testid={`jira-badge-${ticket.id}`}
            >
              {ticket.jira_key}
            </Badge>
          )}
          {ticket.priority && !isDraft && !isOnReview && (
            <PriorityBadge priority={ticket.priority} />
          )}
          {/* Where its Spec stands (Intent, saved, being built, stopped and by which rule, delivered…). */}
          <SpecStateBadge ticketId={ticket.id} status={ticket.status} className="h-5" />
          <ScheduledMark specId={ticket.id} />
          {/* Its place in a chain, when it is in one. */}
          <ChainChip specId={ticket.id} compact className="shrink-0" />
        </div>
      </div>

      {/* Title — up to 2 lines */}
      <h3 className="text-strong leading-snug line-clamp-2 text-foreground">
        {ticket.title}
      </h3>
      <SpecElsewhereMark specId={ticket.id} className="max-w-full" />

      {/* Summary (if present) */}
      {summary && (
        <p
          data-testid="postit-short-summary"
          className="text-xs text-muted-foreground leading-relaxed line-clamp-3"
        >
          {summary}
        </p>
      )}

      {/* Dependency indicator only — parent-epic chip moved up to the header. */}
      {hasDependencies && (
        <div className="flex flex-wrap items-center gap-1.5 text-xs text-muted-foreground">
          <span className="inline-flex items-center gap-1">
            <Link2 className="w-2.5 h-2.5" aria-hidden />
            {t('card.dependsOn', { count: ticket.prerequisites!.length })}
          </span>
        </div>
      )}

      {jiggleMode && onDelete && !elsewhere && (
        <div className="mt-auto flex justify-end pt-1 border-t border-border/30">
          <button
            type="button"
            onClick={(e) => { e.stopPropagation(); onDelete(ticket) }}
            className="p-1 rounded-md text-destructive hover:bg-destructive/10 hover:text-destructive transition-colors"
            aria-label={t('card.deleteSpec', { id: ticket.id })}
          >
            <Trash2 className="w-3 h-3" />
          </button>
        </div>
      )}
    </div>
  )
}

import { useTranslation } from 'react-i18next'
import { RunStatePill } from '../../../components/ui/run-state/run-state-pill'
import { getActiveProjectId } from '../../../lib/api'
import { cn } from '../../../lib/utils'
import type { TicketStatus } from '../../../types'
import { useLastSeen } from '../../cloud-profiles/hooks/useLastSeen'
import { useSpecTurnElsewhere } from '../hooks/useBuiltElsewhere'
import { useSpecSummaries } from '../hooks/useSpecSummaries'
import { specRunState, type SpecState, type SpecSummary } from '../lib/spec-record'

/**
 * The state of a card's Spec. A card with no record is a spec from before Specs had
 * criteria: it reads as an Intent to complete, unless the card is already done or cancelled.
 */
export function cardSpecState(status: TicketStatus, summary: Pick<SpecSummary, 'state'> | undefined): SpecState {
  return summary?.state ?? (status === 'done' ? 'closed' : status === 'cancelled' ? 'discarded' : 'intent')
}

/** The board column a card belongs to by its Spec (server: `boardStatus`). */
export function cardBoardStatus(status: TicketStatus, summary: Pick<SpecSummary, 'state'> | undefined): TicketStatus {
  const state = cardSpecState(status, summary)
  return state === 'intent' ? 'draft' : state === 'saved' ? 'todo' : state === 'building' || state === 'stopped' ? 'in_progress' : state === 'delivered' ? 'on_review' : state === 'closed' ? 'done' : 'cancelled'
}

/** Where a card's Spec stands, as a state lamp with its words: a stopped one names the rule that stopped it. */
export function SpecStateBadge({ ticketId, status, className }: { ticketId: number; status: TicketStatus; className?: string }) {
  const { t } = useTranslation('specPanel')
  const projectId = getActiveProjectId(), summary = useSpecSummaries(projectId).get(ticketId)
  const seen = useLastSeen(useSpecTurnElsewhere(projectId, ticketId))
  const state = cardSpecState(status, summary)
  const isStarting = state === 'saved' && !!summary?.starting
  const label = isStarting ? t('standing.starting') : state === 'stopped' && summary?.stop ? t('board.stoppedBy', { rule: t(`rules.name.${summary.stop.rule}`) }) : state === 'building' && summary?.mode === 'alone' ? t('board.onRail') : t(`state.${state}`)
  // It is lit only while the computer that builds it is seen.
  return <RunStatePill state={isStarting ? 'working' : state === 'building' && seen !== null ? 'queued' : specRunState(state)} label={<span className="truncate">{label}</span>} title={label} quiet className={cn('min-w-0 max-w-full shrink', className)} data-testid={`spec-state-badge-${ticketId}`} data-spec-state={state} />
}

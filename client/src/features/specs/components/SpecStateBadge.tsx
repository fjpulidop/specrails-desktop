import { useTranslation } from 'react-i18next'
import { RunStatePill } from '../../../components/ui/run-state/run-state-pill'
import { getActiveProjectId } from '../../../lib/api'
import { cn } from '../../../lib/utils'
import type { TicketStatus } from '../../../types'
import { useLastSeen } from '../../cloud-profiles/hooks/useLastSeen'
import { useSpecTurnElsewhere } from '../hooks/useBuiltElsewhere'
import { useSpecRails } from '../hooks/useSpecRails'
import { useSpecSummaries } from '../hooks/useSpecSummaries'
import type { RailStanding, SpecState, SpecSummary } from '../lib/spec-record'
import { useStandingLook } from './spec-panel/StandingPill'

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

interface BadgeProps { ticketId: number; state: SpecState; /** Words more specific than those of its standing. */ label?: string; /** Saved, and its building is being started. */ isStarting?: boolean; className?: string }

function Badge({ ticketId, state, standing, isStarting, label, className }: BadgeProps & { standing?: RailStanding }) {
  const look = useStandingLook({ state, standing, isStarting, seen: useLastSeen(useSpecTurnElsewhere(getActiveProjectId(), ticketId)) }), words = label ?? look.label
  return <RunStatePill state={look.state} label={<span className="truncate">{words}</span>} title={words} quiet className={cn('min-w-0 max-w-full shrink', className)} data-testid={`spec-state-badge-${ticketId}`} data-spec-state={state} />
}

/** One that is built with nobody present says what Rails says of it; until that is read, that it is on one. */
function OnRail(badge: BadgeProps) {
  const { t } = useTranslation('specPanel'), rail = useSpecRails(getActiveProjectId()).rails.find(({ id }) => id === badge.ticketId)
  return <Badge {...badge} standing={rail?.standing} label={rail || badge.state !== 'building' ? undefined : t('board.onRail')} />
}

/** Where a card's Spec stands, as a state lamp with its words: a stopped one names the rule that stopped it. */
export function SpecStateBadge({ ticketId, status, className }: { ticketId: number; status: TicketStatus; className?: string }) {
  const { t } = useTranslation('specPanel')
  const summary = useSpecSummaries(getActiveProjectId()).get(ticketId), state = cardSpecState(status, summary)
  if (summary?.mode === 'alone' && (state === 'building' || state === 'delivered')) return <OnRail ticketId={ticketId} state={state} className={className} />
  return <Badge ticketId={ticketId} state={state} isStarting={state === 'saved' && !!summary?.starting} label={state === 'stopped' && summary?.stop ? t('board.stoppedBy', { rule: t(`rules.name.${summary.stop.rule}`) }) : undefined} className={className} />
}

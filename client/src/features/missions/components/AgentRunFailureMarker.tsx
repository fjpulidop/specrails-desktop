import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { AlertTriangle, ChevronDown, ChevronRight, CircleStop, MessageSquareWarning, Sparkles } from 'lucide-react'
import { cn } from '../../../lib/utils'
import { focusPrCard, type RunFailureRow } from './agent-run-failure'
import { AgentContextInlineTokens } from './AgentMessage'
import { AgentRunEventLine } from './AgentRunEventLine'
import { useMissionExtensions } from '../context/MissionExtensionsContext'
import type { AgentContextReference, AgentPrDecisionEnvelope } from '../lib/agent-api'

/**
 * The moment a run failed (`run-failure` system row, mission-rail-cards), as
 * ONE history event line in plain words — "Rail 1 failed while writing the
 * spec" — that opens the run (its strip panel while live, its card once
 * settled). The run itself carries the recovery actions; this is only the
 * trace of when it happened.
 */
export function AgentRunFailureMarker({ row, conversationId = null, envelope = null }: {
  row: RunFailureRow
  conversationId?: string | null
  /** The run's delivery, when the conversation has it (names the loop). */
  envelope?: Pick<AgentPrDecisionEnvelope, 'loopId' | 'railName'> | null
}) {
  const { t } = useTranslation('agent')
  const { describeRun } = useMissionExtensions()
  // Intent → Spec still needs changes: a review outcome, not a crash.
  const changes = row.code === 'review_changes_requested'
  // The person stopped the run (`cancelled` for a shared-cwd run card): a stop, not a failure.
  const stopped = row.code === 'cancelled' || row.code === 'run_stopped'
  const rail = envelope?.railName || t('prCard.rail', { index: row.railIndex + 1 })
  const described = changes || stopped ? null : describeRun?.(t, { loopId: envelope?.loopId ?? null, stepId: row.stepId, codes: [row.code] })?.failure ?? null
  const reason = described ?? (t(`runStrip.failed.${row.code}`, { defaultValue: '' }) || t('runStrip.failed.generic'))
  if (stopped) {
    return (
      <AgentRunEventLine
        icon={CircleStop}
        tone="neutral"
        testId="agent-run-failure-marker"
        attributes={{ 'data-code': row.code }}
        actionLabel={t('runStrip.event.openRun')}
        onActivate={() => focusPrCard({ prDeliveryId: row.prDeliveryId ?? null, runIds: [row.runId], conversationId })}
      >
        {t('runStrip.event.stopped', { run: rail })}
      </AgentRunEventLine>
    )
  }
  return (
    <AgentRunEventLine
      icon={changes ? MessageSquareWarning : AlertTriangle}
      tone={changes ? 'warning' : 'failed'}
      testId="agent-run-failure-marker"
      attributes={{ 'data-code': row.code }}
      actionLabel={t('runStrip.event.openRun')}
      onActivate={() => focusPrCard({ prDeliveryId: row.prDeliveryId ?? null, runIds: [row.runId], conversationId })}
    >
      {changes ? t('runStrip.event.changes', { run: rail }) : t('runStrip.event.failed', { run: rail, reason })}
    </AgentRunEventLine>
  )
}

/**
 * The automatic failure briefing the SERVER sent as a user turn: rendered as a
 * muted, collapsible chip instead of a person's speech bubble, so the
 * transcript never reads as if the user typed it.
 */
export function AgentSystemBriefing({ content, contextRefs }: { content: string; contextRefs?: AgentContextReference[] }) {
  const { t } = useTranslation('agent')
  const [open, setOpen] = useState(false)
  // Automatic turns other than a run failure (Back to Intent) name themselves.
  const ref = contextRefs?.[0] as { id?: unknown; metadata?: { automatic?: unknown } } | undefined
  const automatic = ref?.metadata?.automatic === true
  // The seeded first turn of an Intent (the agent starts by itself) names itself too.
  const opening = automatic && typeof ref?.id === 'string' && ref.id.startsWith('flow-opening:')
  // The turn a mission continues with once its provider is reachable again (mission-network-wait.ts).
  const network = automatic && typeof ref?.id === 'string' && ref.id.startsWith('network:')
  // What the supervisor of a rail tells the agent while nobody is there (server/modules/harness).
  const rail = automatic && typeof ref?.id === 'string' && ref.id.startsWith('rail')
  return (
    <div data-testid="agent-system-briefing" className="flex flex-col items-end gap-1">
      <button
        type="button"
        data-agent-interactive
        onClick={() => setOpen((v) => !v)}
        aria-expanded={open}
        className={cn(
          'inline-flex items-center gap-1.5 rounded-full border border-border/50 bg-surface/50 px-2.5 py-1 text-caption text-muted-foreground transition-colors hover:border-accent-primary/40 hover:text-foreground',
        )}
      >
        <Sparkles className="h-3 w-3 text-accent-primary" aria-hidden />
        {opening ? t('flowReturn.openingTurn') : network ? t('flowReturn.networkTurn') : rail ? t('flowReturn.railTurn') : automatic ? t('flowReturn.automaticTurn') : t('runFailure.briefing.title')}
        {open ? <ChevronDown className="h-3 w-3 opacity-60" aria-hidden /> : <ChevronRight className="h-3 w-3 opacity-60" aria-hidden />}
      </button>
      {open && (
        <div className="max-w-[85%] whitespace-pre-wrap rounded-2xl rounded-tr-sm border border-border/40 bg-surface/40 px-3.5 py-2 text-xs text-muted-foreground" data-testid="agent-system-briefing-body">
          <AgentContextInlineTokens content={content} contextRefs={contextRefs} />
        </div>
      )}
    </div>
  )
}

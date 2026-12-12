import { useState } from 'react'
import { useTranslation } from 'react-i18next'
import { cn } from '../../../lib/utils'
import { formatElapsed } from '../../../lib/format-duration'
import { formatUsd } from '../../analytics/lib/format'
import { formatCompactTokens } from './AgentContextUsageRing'
import type { CostBreakdown, CostMetrics } from '../lib/mission-cost'

/** Rows listed before "N more". */
const VISIBLE = 5

const money = (usd: number | null, estimated: boolean): string => usd === null ? '—' : `${estimated ? '≈ ' : ''}${formatUsd(usd)}`

/**
 * Who spent a mission's or an Intent's cost, and how efficiently: the agent's
 * own turns vs its sub-agents (estimated split, marked ≈), the sub-agents and
 * plan steps that cost the most, and the efficiency metrics. Rendered inside an
 * existing cost surface, only once the person opens it.
 */
export function CostBreakdownDetails({ costUsd, breakdown, metrics }: {
  /** The billed total the surface shows. */
  costUsd: number | null
  breakdown: CostBreakdown | null | undefined
  metrics: CostMetrics | null | undefined
}) {
  const { t } = useTranslation('agent')
  const [allSubagents, setAllSubagents] = useState(false)
  const attributed = breakdown?.attributed
  const attribution = breakdown?.attribution
  // Turns recorded before cost attribution existed (or by an older transport) stay unsplit until rebuilt;
  // an older server leaves it to the difference with the billed total.
  const unsplit = attribution ? (attribution.status === 'complete' ? 0 : attribution.unattributedUsd) : attributed && costUsd !== null ? costUsd - attributed.reportedUsd : 0
  const priced = (breakdown?.subagents ?? []).filter((entry) => entry.costUsd !== null)
  const subagents = allSubagents ? priced : priced.slice(0, VISIBLE)
  const steps = (breakdown?.planSteps ?? []).slice(0, VISIBLE)
  const row = 'flex min-w-0 items-baseline gap-2'
  const amount = 'ml-auto shrink-0 tabular-nums text-foreground'
  const heading = 'pt-1 text-caption font-medium uppercase tracking-wide text-muted-foreground'

  return (
    <div className="space-y-1 text-label text-muted-foreground" data-testid="cost-details">
      {attributed && attributed.turns > 0 && (
        <>
          <div className={row} data-testid="cost-details-own">
            <span className="min-w-0 truncate">{t('costDetails.own')}</span>
            <span className={amount}>{money(attributed.ownUsd, attributed.estimated)}</span>
          </div>
          <div className={row} data-testid="cost-details-subagents">
            <span className="min-w-0 truncate">{t('costDetails.subagents')}</span>
            <span className={amount} title={t('costDetails.estimatedHint')}>
              {money(attributed.subagentsUsd + attributed.billedSubagentsUsd, attributed.subagentsUsd > 0)}
              <span className="sr-only"> ({t('costDetails.estimatedHint')})</span>
            </span>
          </div>
          {unsplit > 0.005 && (
            <div className={row} data-testid="cost-details-unsplit">
              <span className="min-w-0 truncate">{t('costDetails.notSplit')}</span>
              <span className={amount}>{formatUsd(unsplit)}</span>
            </div>
          )}
          {attributed.subagentsUsd > 0 && <p className="text-caption leading-4" data-testid="cost-details-hint">{t('costDetails.estimatedHint')}</p>}
        </>
      )}
      {attribution && attribution.status !== 'complete' && (
        <p className="text-caption italic leading-4" role="status" data-testid="cost-details-attribution">
          {attribution.status === 'rebuilding' ? t('costDetails.estimating') : t('costDetails.partial')}
        </p>
      )}
      {priced.length > 0 && (
        <section aria-label={t('costDetails.bySubagent')}>
          <p className={heading}>{t('costDetails.bySubagent')}</p>
          <ul className="space-y-0.5">
            {subagents.map((entry) => (
              <li key={entry.subagentId} className={row} data-testid="cost-details-subagent">
                <span className="min-w-0 truncate" title={entry.planStep ? `${entry.description} — ${entry.planStep}` : entry.description}>{entry.description}</span>
                <span className={amount}>{money(entry.costUsd, entry.estimated)}</span>
              </li>
            ))}
          </ul>
          {priced.length > VISIBLE && (
            <button type="button" onClick={() => setAllSubagents((value) => !value)} data-agent-interactive
              className="rounded text-caption text-accent-primary hover:underline focus-visible:outline-none focus-visible:ring-2 focus-visible:ring-accent-primary/50">
              {allSubagents ? t('costDetails.fewer') : t('costDetails.more', { count: priced.length - VISIBLE })}
            </button>
          )}
        </section>
      )}
      {steps.length > 0 && (
        <section aria-label={t('costDetails.byPlanStep')}>
          <p className={heading}>{t('costDetails.byPlanStep')}</p>
          <ul className="space-y-0.5">
            {steps.map((entry) => (
              <li key={`${entry.title ?? ''}\u0000${entry.step ?? ''}`} className={row} data-testid="cost-details-step">
                <span className={cn('min-w-0 truncate', !entry.step && 'italic')} title={entry.title ?? undefined}>{entry.step ?? t('costDetails.noStep')}</span>
                <span className={amount}>{money(entry.costUsd, entry.estimated)}</span>
              </li>
            ))}
          </ul>
        </section>
      )}
      {metrics && (
        <section aria-label={t('costDetails.metrics')} data-testid="cost-details-metrics">
          <p className={heading}>{t('costDetails.metrics')}</p>
          <dl className="grid grid-cols-[auto_1fr] gap-x-3 gap-y-0.5">
            <dt>{t('costDetails.avgContext')}</dt>
            <dd className="text-right tabular-nums text-foreground">{metrics.avgContextTokensPerCall === null ? '—' : t('costDetails.tokens', { tokens: formatCompactTokens(metrics.avgContextTokensPerCall) })}</dd>
            <dt>{t('costDetails.compactions')}</dt>
            <dd className="text-right tabular-nums text-foreground">{metrics.compactions.estimated ? t('costDetails.compactionsDetected', { count: metrics.compactions.count }) : metrics.compactions.count}</dd>
            <dt>{t('costDetails.perStep')}</dt>
            <dd className="text-right tabular-nums text-foreground">{metrics.costPerCompletedStepUsd === null ? '—' : t('costDetails.perStepValue', { usd: formatUsd(metrics.costPerCompletedStepUsd), count: metrics.completedPlanSteps })}</dd>
            <dt>{t('costDetails.replyTime')}</dt>
            <dd className="text-right tabular-nums text-foreground">{metrics.replyLatency.medianMs === null ? '—' : t('costDetails.replyTimeValue', { median: formatElapsed(metrics.replyLatency.medianMs), p90: formatElapsed(metrics.replyLatency.p90Ms ?? metrics.replyLatency.medianMs) })}</dd>
          </dl>
        </section>
      )}
    </div>
  )
}

// What a rail has done so far, on one line: the step of its plan (or why it stopped, or
// the last thing its supervisor did), how many criteria are shown, the time it has worked
// and what it has spent. The rails list and a chain's rows say it the same way, each once
// per Spec, whichever computer builds it.

import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'
import { formatElapsed } from '../../../../lib/format-duration'
import { localizedRelativeTime } from '../../../../lib/relative-time'
import { CostValue } from '../../../analytics/components/CostValue'
import { useWorkedMs } from '../../hooks/useWorkedMs'
import type { RailRow } from '../../lib/spec-record'
import { limitWords, logLine, stepWords, stopWords } from './spec-words'

/**
 * `lineBelow`: the line of words takes a row of its own, under the numbers, where the row already holds a pill and would cut it short.
 * Elsewhere the numbers go under it, all together, before it is cut to nothing.
 * `unseen`: nobody sees the computer that builds it, so only what it did is said.
 */
export function RailFacts({ rail, lineBelow = false, unseen = false }: { rail: RailRow; lineBelow?: boolean; unseen?: boolean }) {
  const { t } = useTranslation('specPanel')
  const stop = rail.stop ? stopWords(t, rail.stop) : null
  // While it is paused what it waits for says more than its step.
  const line = stop ? `${stop.headline}. ${stop.detail}` : rail.step && !unseen && !rail.standing.startsWith('paused') ? stepWords(t, rail.step) : rail.last ? `${logLine(t, rail.last)} · ${localizedRelativeTime(rail.last.at)}` : t('rails.notStarted')
  // What several computers did in it is told whole: its limits count only what the one that has it did, and its panel says that.
  const { workedMs, spentUsd } = rail.total ?? rail
  const worked = formatElapsed(useWorkedMs(workedMs, !unseen && !!rail.workingSince))
  return (
    <>
      <span className={cn('min-w-0 flex-1 truncate', lineBelow ? 'order-last basis-full' : 'basis-24')} title={line} data-testid="spec-rail-line">{line}</span>
      {stop?.said && <span className="order-last min-w-0 basis-full truncate" title={stop.said} data-testid="spec-rail-said">{stop.said}</span>}
      <span className="flex min-w-0 flex-wrap items-baseline gap-x-3">
        <span className="num">{t('criteria.progress', { proven: rail.criteria.proven, total: rail.criteria.total })}</span>
        <span className="num" data-testid="spec-rail-time">{rail.total || rail.limit.minutes === null || rail.standing === 'delivered' ? worked : t('rules.usage.of', { used: worked, limit: limitWords(t, rail.limit).time })}</span>
        {spentUsd !== null && <CostValue usd={spentUsd} className="num" />}
      </span>
    </>
  )
}

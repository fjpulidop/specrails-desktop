// What a rail has done so far, on one line: the last thing its supervisor did (or why
// it stopped), how many criteria are shown, the time it has worked and what it has
// spent. The rails list and a chain's rows say it the same way, each once per Spec.

import { useTranslation } from 'react-i18next'
import { cn } from '../../../../lib/utils'
import { formatElapsed } from '../../../../lib/format-duration'
import { localizedRelativeTime } from '../../../../lib/relative-time'
import { CostValue } from '../../../analytics/components/CostValue'
import type { RailRow } from '../../lib/spec-record'
import { limitWords, logLine, stopWords } from './spec-words'

/** `lineBelow`: the supervisor's line takes a row of its own, under the numbers, where the row already holds a pill and would cut it short. */
export function RailFacts({ rail, lineBelow = false }: { rail: RailRow; lineBelow?: boolean }) {
  const { t } = useTranslation('specPanel')
  const stop = rail.stop ? stopWords(t, rail.stop) : null
  const limit = limitWords(t, rail.limit)
  return (
    <>
      <span className={cn('min-w-0 flex-1 truncate', lineBelow && 'order-last basis-full')} data-testid="spec-rail-line">
        {stop ? `${stop.headline}. ${stop.detail}` : rail.last ? `${logLine(t, rail.last)} · ${localizedRelativeTime(rail.last.at)}` : t('rails.notStarted')}
      </span>
      <span className="num shrink-0">{t('criteria.progress', { proven: rail.criteria.proven, total: rail.criteria.total })}</span>
      <span className="num shrink-0" data-testid="spec-rail-time">{rail.limit.minutes === null || rail.standing === 'delivered' ? formatElapsed(rail.workedMs) : t('rules.usage.of', { used: formatElapsed(rail.workedMs), limit: limit.time })}</span>
      {rail.spentUsd !== null && <CostValue usd={rail.spentUsd} className="num shrink-0" />}
    </>
  )
}

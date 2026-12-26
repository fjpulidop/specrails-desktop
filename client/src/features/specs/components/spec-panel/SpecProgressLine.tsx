// How the build of a Spec goes, under its state: the step of its plan and, when another
// computer builds it, what it waits for there, the time and the spend. Of one that is
// built here its rules say how much it has used.

import { useTranslation } from 'react-i18next'
import { formatElapsed } from '../../../../lib/format-duration'
import { CostValue } from '../../../analytics/components/CostValue'
import type { BuildView } from '../../../cloud-profiles/lib/types'
import { useWorkedMs } from '../../hooks/useWorkedMs'
import type { SpecStanding } from '../../lib/spec-record'
import { standingLabel, stepWords } from './spec-words'

export function SpecProgressLine({ standing: { usage, record, standing, delivering }, there, seen }: { standing: SpecStanding; there: BuildView | null; seen: string | null }) {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const all = usage?.total ?? usage
  // Of a computer that is not seen nobody knows what it does now: only what it did is said.
  const worked = useWorkedMs(all?.workedMs ?? 0, seen === null && !!usage?.workingSince), step = seen === null ? usage?.step : undefined
  // With somebody at it the end of a turn is theirs; a rail says in its own words why it waits.
  const waits = there && usage && seen === null && record.state === 'building' && !standing && !delivering && !usage.turnLive
    ? usage.held === 'no' ? tc('elsewhere.waitsForYou', { computer: there.computer.name }) : standingLabel(t, `paused-${usage.held}`) : null
  if (!step && !waits && !(there && worked > 0)) return null
  return (
    <p className="mt-1 flex min-w-0 flex-wrap items-baseline gap-x-3 gap-y-0.5 text-caption text-muted-foreground" data-testid="spec-panel-progress">
      {waits && <span>{waits}</span>}
      {step && <span className="min-w-0 break-words" data-testid="spec-panel-step">{stepWords(t, step)}</span>}
      {there && worked > 0 && <span className="num shrink-0">{formatElapsed(worked)}</span>}
      {there && all && all.spentUsd !== null && <CostValue usd={all.spentUsd} className="num shrink-0" />}
    </p>
  )
}

// Where a Spec stands, as its rail or its record says it. Of one that another computer
// builds and that has not been seen for a while nobody knows whether it goes on: then
// when it was last seen takes the place of what it was doing.

import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { RunStatePill } from '../../../../components/ui/run-state/run-state-pill'
import { specRunState, type RailStanding, type SpecState } from '../../lib/spec-record'
import { standingLabel, stateLabel } from './spec-words'

interface StandingPillProps extends Omit<ComponentProps<typeof RunStatePill>, 'state' | 'label' | 'ref'> {
  state: SpecState
  /** How its rail stands, while it is on one: it says more than its state. */
  standing?: RailStanding
  /** Since when the computer that builds it has not been seen (`useLastSeen`). */
  seen?: string | null
}

export function StandingPill({ state, standing, seen, ...pill }: StandingPillProps) {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const underWay = standing ? standing !== 'stopped' && standing !== 'delivered' : state === 'building'
  if (seen && underWay) return <RunStatePill state="queued" label={tc('elsewhere.seen', { when: seen })} {...pill} />
  return <RunStatePill state={specRunState(state, standing)} label={standing ? standingLabel(t, standing) : stateLabel(t, state)} {...pill} />
}

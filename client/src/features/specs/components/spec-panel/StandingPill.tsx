// Where a Spec stands, as its rail or its record says it. Of one that another computer
// builds and that has not been seen for a while nobody knows whether it goes on: then
// when it was last seen, if somebody knows, takes the place of what it was doing.

import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import type { RunState } from '../../../../components/ui/run-state/run-state'
import { RunStatePill } from '../../../../components/ui/run-state/run-state-pill'
import { railRunState, specRunState, type RailStanding, type SpecState } from '../../lib/spec-record'
import { standingLabel, stateLabel } from './spec-words'

/**
 * Its lamp and its words. `standing`: how its rail stands, while it is on one: it says more than its state. `seen`: since when
 * the computer that builds it has not been seen (`useLastSeen`); empty: not known.
 */
export function useStandingLook(state: SpecState, standing: RailStanding | undefined, seen: string | null | undefined): { state: RunState; label: string } {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const underWay = standing ? standing !== 'stopped' && standing !== 'delivered' : state === 'building'
  if (seen && underWay) return { state: 'queued', label: tc('elsewhere.seen', { when: seen }) }
  // What it said last was that it worked, and nobody can say so now.
  if (seen === '' && specRunState(state, standing) === 'working') return standing ? { state: railRunState('paused-network'), label: standingLabel(t, 'paused-network') } : { state: 'queued', label: stateLabel(t, state) }
  return { state: specRunState(state, standing), label: standing ? standingLabel(t, standing) : stateLabel(t, state) }
}

interface StandingPillProps extends Omit<ComponentProps<typeof RunStatePill>, 'state' | 'label' | 'ref'> { state: SpecState; standing?: RailStanding; seen?: string | null }

export function StandingPill({ state, standing, seen, ...pill }: StandingPillProps) {
  return <RunStatePill {...useStandingLook(state, standing, seen)} {...pill} />
}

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
 * the computer that builds it has not been seen (`useLastSeen`); empty: not known. `isReady`: everything passes, and it waits for
 * the person's word to go out. `isStarting`: saved, and its building is being started.
 */
interface Look { state: SpecState; standing?: RailStanding; seen?: string | null; isReady?: boolean; isStarting?: boolean }

export function useStandingLook({ state, standing, seen, isReady = false, isStarting = false }: Look): { state: RunState; label: string } {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const underWay = standing ? standing !== 'stopped' && standing !== 'delivered' : state === 'building'
  if (seen && underWay) return { state: 'queued', label: tc('elsewhere.seen', { when: seen }) }
  // What it said last was that it worked, and nobody can say so now.
  if (seen === '' && specRunState(state, standing) === 'working') return standing ? { state: railRunState('paused-network'), label: standingLabel(t, 'paused-network') } : { state: 'queued', label: stateLabel(t, state) }
  if (isStarting) return { state: 'working', label: t('standing.starting') }
  if (isReady) return { state: 'review', label: t('standing.ready') }
  return { state: specRunState(state, standing), label: standing ? standingLabel(t, standing) : stateLabel(t, state) }
}

type StandingPillProps = Omit<ComponentProps<typeof RunStatePill>, 'state' | 'label' | 'ref'> & Look

export function StandingPill({ state, standing, seen, isReady, isStarting, ...pill }: StandingPillProps) {
  return <RunStatePill {...useStandingLook({ state, standing, seen, isReady, isStarting })} {...pill} />
}

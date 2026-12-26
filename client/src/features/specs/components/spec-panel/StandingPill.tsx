// Where a Spec stands, as its rail or its record says it. Of one that another computer
// builds and that has not been seen for a while nobody knows whether it goes on: then
// when it was last seen, if somebody knows, takes the place of what it was doing.

import type { ComponentProps } from 'react'
import { useTranslation } from 'react-i18next'
import { RunStatePill } from '../../../../components/ui/run-state/run-state-pill'
import { railRunState, specRunState, type RailStanding, type SpecState } from '../../lib/spec-record'
import { standingLabel, stateLabel } from './spec-words'

interface StandingPillProps extends Omit<ComponentProps<typeof RunStatePill>, 'state' | 'label' | 'ref'> {
  state: SpecState
  /** How its rail stands, while it is on one: it says more than its state. */
  standing?: RailStanding
  /** Since when the computer that builds it has not been seen (`useLastSeen`); empty: not known. */
  seen?: string | null
  /** Everything passes, and it waits for the person's word to go out. */
  isReady?: boolean
  /** Saved, and its building is being started. */
  isStarting?: boolean
}

export function StandingPill({ state, standing, seen, isReady = false, isStarting = false, ...pill }: StandingPillProps) {
  const { t } = useTranslation('specPanel')
  const { t: tc } = useTranslation('cloudProfiles')
  const underWay = standing ? standing !== 'stopped' && standing !== 'delivered' : state === 'building'
  if (seen && underWay) return <RunStatePill state="queued" label={tc('elsewhere.seen', { when: seen })} {...pill} />
  // What it said last was that it worked, and nobody can say so now.
  if (seen === '' && specRunState(state, standing) === 'working') return standing ? <RunStatePill state={railRunState('paused-network')} label={standingLabel(t, 'paused-network')} {...pill} /> : <RunStatePill state="queued" label={stateLabel(t, state)} {...pill} />
  if (isStarting) return <RunStatePill state="working" label={t('standing.starting')} {...pill} />
  if (isReady) return <RunStatePill state="review" label={t('standing.ready')} {...pill} />
  return <RunStatePill state={specRunState(state, standing)} label={standing ? standingLabel(t, standing) : stateLabel(t, state)} {...pill} />
}

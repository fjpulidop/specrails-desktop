import { useCallback } from 'react'
import { useNow } from '../../../hooks/useNow'
import { goneSince, sinceWords, type MissionPlace } from '../lib/cloud-words'
import type { BuildView } from '../lib/types'
import { useCloud } from './useCloud'

/**
 * How long ago the computer that builds something was last seen, in words, once that is worth telling; null while it is there.
 * Empty when nobody knows: it is not in the account any more, or this computer has not been able to ask yet. It is not there either.
 */
export function useLastSeen(build: BuildView | null): string | null {
  const at = build?.computer.lastSeenAt, now = useNow(30_000, !!at)
  if (!build) return null
  const gone = goneSince(at, now)
  return gone ? sinceWords(gone) : at ? null : ''
}

/** Where a mission is, as it can be told: that its agent works there is said only while that computer is being seen. */
export function useSeenPlace<Place extends MissionPlace>(place: Place): Place
export function useSeenPlace<Place extends MissionPlace>(place: Place | null | undefined): Place | null | undefined
export function useSeenPlace<Place extends MissionPlace>(place: Place | null | undefined): Place | null | undefined {
  const works = !!place?.workingSince, id = place?.computerId
  const at = useCloud((cloud) => (works ? cloud.computers.find((computer) => computer.id === id)?.lastSeenAt : undefined))
  // A list has one of these for each mission: the clock is only of the ones where somebody works.
  const now = useNow(30_000, works)
  return works ? asSeen(place!, at, now) : place
}
const asSeen = <Place extends MissionPlace>(place: Place, at: string | null | undefined, now?: number): Place => (!at || goneSince(at, now) ? { ...place, workingSince: undefined } : place)

/** The same for who names several at once, as they are when it is drawn. */
export function useSeenPlaces(): <Place extends MissionPlace>(place: Place) => Place {
  const computers = useCloud((cloud) => cloud.computers)
  return (place) => (place.workingSince ? asSeen(place, computers.find((computer) => computer.id === place.computerId)?.lastSeenAt) : place)
}

/** The computers that are not in the account any more, as one text: the same until one leaves. */
export const useComputersLeft = (): string => useCloud((cloud) => cloud.left.join('\n'))

/**
 * Whether a computer is not in the account any more: what it had waits for the person here, as nobody answers there. One that is
 * only asleep has not left, nor one that nobody can name. The answer is the same function until another one leaves.
 */
export function useHasLeft(): (computerId: string) => boolean {
  const left = useComputersLeft()
  return useCallback((computerId) => !!computerId && left.split('\n').includes(computerId), [left])
}

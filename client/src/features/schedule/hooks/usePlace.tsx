// Which computer is being looked at. The page chooses one, and everything inside it reads and changes the schedule of that one.

import { createContext, useContext, useEffect, useMemo, useRef, useSyncExternalStore, type ReactNode } from 'react'
import { useTranslation } from 'react-i18next'
import type { MissionPlaceChoice } from '../../cloud-profiles/components/MissionComputer'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { whyNotAsked } from '../../cloud-profiles/lib/order-words'
import { HERE, placeOf, type SchedulePlace } from '../lib/places'

const Place = createContext<SchedulePlace>(HERE)
export const PlaceProvider = ({ place, children }: { place: SchedulePlace; children: ReactNode }) => <Place.Provider value={place}>{children}</Place.Provider>
/** `of`: for whoever is in no page of a computer, and knows which one it is about. */
export function usePlace(of?: SchedulePlace): SchedulePlace { const around = useContext(Place); return of ?? around }

/** The other computers of the person, each with why nothing can be scheduled on it, if it cannot. None: there is nothing to choose. */
export function usePlaces(): MissionPlaceChoice[] {
  const computers = useCloud((cloud) => cloud.computers), projects = useCloud((cloud) => cloud.projects), isOn = useCloud((cloud) => cloud.session === 'in' && cloud.orders.ready), { t } = useTranslation('cloudProfiles')
  return useMemo(() => {
    const open = projects.filter(({ projectId }) => projectId).map(({ id }) => id)
    return !isOn || !open.length ? [] : computers.filter(({ here, phone, state }) => !here && !phone && state === 'approved').map((computer) => {
      const why = whyNotAsked(computer) ?? (!computer.there!.calls ? 'older' as const : open.some((id) => computer.there!.projects.includes(id)) ? null : 'noProjects' as const)
      return { id: computer.id, name: computer.name || t('mission.other'), why }
    })
  }, [computers, projects, isOn, t])
}

let chosen: string | null = null
const listeners = new Set<() => void>()
/** The computer whose page is open. It begins with this one each time that Specrails is opened. */
export const chosenPlace = {
  get: (): string | null => chosen,
  choose(id: string | null): void { if (id !== chosen) { chosen = id; for (const listener of listeners) listener() } },
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
}
/** The one of the page. One that is not there any more, or does not take orders now, gives way to this one. */
export function useChosenPlace(): { place: SchedulePlace; others: MissionPlaceChoice[]; choose: (id: string | null) => void } {
  const id = useSyncExternalStore(chosenPlace.subscribe, chosenPlace.get, chosenPlace.get), others = usePlaces(), one = others.find((other) => other.id === id && !other.why)
  return { place: placeOf(one ? { id: one.id, name: one.name } : null), others, choose: chosenPlace.choose }
}

/** How old what is shown of another computer may be before it is asked again: nobody says here that something changed there, and each time it is asked it takes some seconds. */
const OLD_MS = 60_000
/** What is about to change there takes some seconds: how soon it is asked how it went, and how many times in a row at most. */
const SETTLED_MS = 4_000, SETTLED_TIMES = 4
/** Keeps what is shown of another computer current while it is looked at. Of this one the window does it all the time (`ScheduleBridge`). */
export function usePlaceReading({ computer, store }: SchedulePlace, { isMoving = false, isSettling = false }: { isMoving?: boolean; isSettling?: boolean } = {}): void {
  const readAt = useSyncExternalStore(store.subscribe, () => store.get().readAt), asked = useRef(0)
  useEffect(() => {
    if (!computer) return
    const read = (): void => { if (document.visibilityState !== 'hidden' && !store.get().isReading && Date.now() - store.get().readAt > OLD_MS) void store.refresh() }
    read()
    window.addEventListener('focus', read)
    return () => window.removeEventListener('focus', read)
  }, [computer, store])
  useEffect(() => {
    if (!computer || !isMoving) return
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') void store.refresh() }, OLD_MS)
    return () => window.clearInterval(timer)
  }, [computer, store, isMoving])
  useEffect(() => {
    if (!isSettling) asked.current = 0
    if (!computer || !isSettling || asked.current >= SETTLED_TIMES) return
    const timer = window.setTimeout(() => { asked.current++; void store.refresh() }, SETTLED_MS)
    return () => window.clearTimeout(timer)
  }, [computer, store, isSettling, readAt])
}

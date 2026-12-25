import { useCallback, useRef, useSyncExternalStore } from 'react'
import { specStandingStore } from '../lib/spec-standing-store'
import type { SpecStanding } from '../lib/spec-record'

/** What this window knows of several Specs at once, by id. It only looks: whoever shows each one keeps it current. */
export function useStandingsOf(projectId: string | null, ids: readonly number[]): ReadonlyMap<number, SpecStanding> {
  const held = useRef<ReadonlyMap<number, SpecStanding>>(new Map())
  const which = ids.join()
  const subscribe = useCallback((listener: () => void) => {
    const stops = which ? which.split(',').map((id) => specStandingStore.subscribe(projectId, Number(id), listener)) : []
    return () => stops.forEach((stop) => stop())
  }, [projectId, which])
  return useSyncExternalStore(subscribe, () => {
    const now = new Map(ids.flatMap((id) => { const { standing } = specStandingStore.read(projectId, id); return standing ? [[id, standing] as const] : [] }))
    if (now.size !== held.current.size || [...now].some(([id, standing]) => held.current.get(id) !== standing)) held.current = now
    return held.current
  })
}

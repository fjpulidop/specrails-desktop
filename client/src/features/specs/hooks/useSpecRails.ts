import { useCallback, useSyncExternalStore } from 'react'
import { specRailsStore, type SpecRails } from '../lib/spec-rails-store'
import { useKeptCurrent } from './useKeptCurrent'
import { isSpecMoved } from './useSpecSummaries'

/** How often the rails are read again while one of them moves: time, spend and the supervisor's last line change without a frame. */
const RAILS_REFRESH_MS = 15_000

/** The Specs of a project that are built with nobody present, kept current. Every surface that asks shares one read. */
export function useSpecRails(projectId: string | null): SpecRails & { refresh: (maxAgeMs?: number) => void } {
  const held = useSyncExternalStore((listener) => specRailsStore.subscribe(projectId, listener), () => specRailsStore.read(projectId))
  const refresh = useCallback((maxAgeMs?: number): void => { if (projectId) void specRailsStore.refresh(projectId, maxAgeMs) }, [projectId])
  const moves = held.rails.some(({ standing }) => standing !== 'stopped' && standing !== 'delivered')
  useKeptCurrent(projectId, { refresh, isChange: (frame) => isSpecMoved(frame) && frame.projectId === projectId, everyMs: moves ? RAILS_REFRESH_MS : null })
  return { ...held, refresh }
}

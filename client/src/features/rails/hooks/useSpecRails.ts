import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { isSpecRecordUpdated } from '../../specs/hooks/useSpecSummaries'
import { specApi } from '../../specs/lib/spec-record-api'
import type { RailRow } from '../../specs/lib/spec-record'

/** How often the rails are read again while one of them works: time, spend and the supervisor's last line move without a frame. */
const RAILS_REFRESH_MS = 15_000

/** `limitSpent`: the text of the spending limit that is used up while rails wait for it; null otherwise. */
interface SpecRailsState { rails: RailRow[]; capacity: number; limitSpent: string | null; loading: boolean; error: unknown; refresh: () => void }

/** The Specs of a project that are built with nobody present, kept current. */
export function useSpecRails(projectId: string | null): SpecRailsState {
  const [rails, setRails] = useState<RailRow[]>([])
  const [capacity, setCapacity] = useState(0)
  const [limitSpent, setLimitSpent] = useState<string | null>(null)
  const [loading, setLoading] = useState(false)
  const [error, setError] = useState<unknown>(null)
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const handlerId = `spec-rails-${useId()}`
  const target = useRef<string | null>(null)
  target.current = projectId

  const refresh = useCallback((): void => {
    if (!projectId) return
    void specApi.rails(projectId).then((read) => {
      if (target.current !== projectId) return
      setRails(read.rails); setCapacity(read.capacity); setLimitSpent(read.limitSpent || null); setError(null); setLoading(false)
    }, (failure) => {
      if (target.current !== projectId) return
      setError(failure); setLoading(false)
    })
  }, [projectId])

  useEffect(() => {
    setRails([]); setLimitSpent(null); setError(null)
    if (!projectId) { setLoading(false); return }
    setLoading(true)
    refresh()
  }, [projectId, refresh])

  useEffect(() => {
    if (!projectId) return
    registerHandler(handlerId, (raw) => { if (isSpecRecordUpdated(raw) && raw.projectId === projectId) refresh() })
    return () => unregisterHandler(handlerId)
  }, [projectId, handlerId, registerHandler, unregisterHandler, refresh])

  const moving = rails.some((rail) => rail.standing !== 'stopped' && rail.standing !== 'delivered')
  useEffect(() => {
    if (!moving) return
    const timer = window.setInterval(() => { if (document.visibilityState !== 'hidden') refresh() }, RAILS_REFRESH_MS)
    return () => window.clearInterval(timer)
  }, [moving, refresh])

  return { rails, capacity, limitSpent, loading, error, refresh }
}

import { useCallback, useEffect, useRef } from 'react'
import { useNavigate } from 'react-router-dom'
import { MISSION_PARAM, PLACE_PUSH_STATE, SPEC_PARAM } from '../lib/places'
import { useUiMode } from '../context/UiModeContext'
import { useDesktop } from './useDesktop'

interface Target { projectId: string; specId: number; conversationId?: string | null }
/**
 * Opens a Spec from a page that is of no project: its panel over the Board, or over its mission in Mission mode. The project
 * is changed first when it is another one; the route memory puts back that project's last page in the same commit, so the
 * Spec is opened one frame later.
 */
export function useOpenSpec(): (target: Target) => void {
  const navigate = useNavigate(), { uiMode } = useUiMode(), { activeProjectId, setActiveProjectId } = useDesktop(), pending = useRef<Target | null>(null)
  const go = ({ specId, conversationId }: Target): void => {
    const params = new URLSearchParams()
    if (uiMode === 'agent' && conversationId) params.set(MISSION_PARAM, conversationId)
    params.set(SPEC_PARAM, String(specId))
    navigate({ pathname: '/', search: `?${params.toString()}` }, { state: { [PLACE_PUSH_STATE]: SPEC_PARAM } })
  }
  const latest = useRef(go)
  latest.current = go
  useEffect(() => {
    const target = pending.current
    if (!target || target.projectId !== activeProjectId) return
    pending.current = null
    const frame = requestAnimationFrame(() => latest.current(target))
    return () => cancelAnimationFrame(frame)
  }, [activeProjectId])
  return useCallback((target: Target) => {
    if (target.projectId === activeProjectId) { latest.current(target); return }
    pending.current = target
    setActiveProjectId(target.projectId)
  }, [activeProjectId, setActiveProjectId])
}

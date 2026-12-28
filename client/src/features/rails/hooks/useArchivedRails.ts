import { useCallback, useEffect, useId, useRef, useState } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { isSpecChainUpdated } from '../../specs/hooks/useSpecChains'
import { isSpecMoved } from '../../specs/hooks/useSpecSummaries'
import { specApi } from '../../specs/lib/spec-record-api'
import type { ArchivedRail } from '../../specs/lib/spec-record'

/** `rails` is null until they are read. */
export interface ArchivedRailsState { rails: ArchivedRail[] | null; error: unknown; refresh: () => void }

/** What is over on the rails of a project, kept current: something ends, or is taken up again, when a Spec or a chain changes. */
export function useArchivedRails(projectId: string): ArchivedRailsState {
  const [state, setState] = useState<{ projectId: string; rails: ArchivedRail[] | null; error: unknown }>({ projectId, rails: null, error: null })
  const { registerHandler, unregisterHandler } = useSharedWebSocket()
  const handlerId = `archived-rails-${useId()}`, asked = useRef(0)

  const refresh = useCallback((): void => {
    // Several changes at once ask several times: only the last answer counts.
    const turn = ++asked.current
    void specApi.archivedRails(projectId).then(
      (rails) => { if (turn === asked.current) setState({ projectId, rails: Array.isArray(rails) ? rails : [], error: null }) },
      (error: unknown) => { if (turn === asked.current) setState((was) => ({ projectId, rails: was.projectId === projectId ? was.rails : null, error })) },
    )
  }, [projectId])

  useEffect(() => {
    refresh()
    return () => { asked.current += 1 }
  }, [refresh])
  useEffect(() => {
    registerHandler(handlerId, (raw) => { if ((isSpecMoved(raw) || isSpecChainUpdated(raw)) && raw.projectId === projectId) refresh() })
    return () => unregisterHandler(handlerId)
  }, [projectId, handlerId, registerHandler, unregisterHandler, refresh])

  return state.projectId === projectId ? { rails: state.rails, error: state.error, refresh } : { rails: null, error: null, refresh }
}

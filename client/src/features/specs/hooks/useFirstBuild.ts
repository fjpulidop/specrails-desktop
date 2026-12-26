import { useEffect, useSyncExternalStore } from 'react'
import { firstBuild } from '../lib/first-build'
import { useSpecSummaries } from './useSpecSummaries'

/** Whether the person has never built anything, as far as this computer knows. A Spec of this project that was built says otherwise, and until they are read nobody knows. */
export function useFirstBuild(projectId: string): boolean {
  const isPending = useSyncExternalStore(firstBuild.subscribe, firstBuild.isPending)
  const summaries = useSpecSummaries(projectId), hasBuilt = [...summaries.values()].some(({ mode }) => mode !== undefined)
  useEffect(() => { if (hasBuilt) firstBuild.done() }, [hasBuilt])
  return isPending && summaries.size > 0 && !hasBuilt
}

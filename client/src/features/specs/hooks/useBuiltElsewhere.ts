import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere, specBuiltElsewhere } from '../../cloud-profiles/lib/profile-projects'
import type { BuildView } from '../../cloud-profiles/lib/types'
import { useChainOfSpec } from './useSpecChains'

/** The other computer that builds a Spec, by itself or with its whole chain: here it is only read. Null in a local project. */
export function useSpecBuiltElsewhere(projectId: string | null, specId: number): BuildView | null {
  // Its chain matters only when that computer has the Spec.
  const there = useCloud((cloud) => builtElsewhere(cloud, projectId, { spec: specId }) !== null)
  const chainId = useChainOfSpec(there ? projectId : null, specId)?.chain.id
  return useCloud((cloud) => specBuiltElsewhere(cloud, projectId, specId, chainId))
}
/** The turn of the Spec itself, which says how it goes there, also when it is taken with its whole chain. */
export function useSpecTurnElsewhere(projectId: string | null, specId: number): BuildView | null {
  return useCloud((cloud) => builtElsewhere(cloud, projectId, { spec: specId }))
}
export function useChainBuiltElsewhere(projectId: string, chainId: string): BuildView | null {
  return useCloud((cloud) => builtElsewhere(cloud, projectId, { chain: chainId }))
}

import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { builtElsewhere } from '../../cloud-profiles/lib/profile-projects'
import type { BuildView } from '../../cloud-profiles/lib/types'
import { useChainOfSpec } from './useSpecChains'

/** The other computer that builds a Spec, by itself or in its chain: here it is only read. Null in a local project. */
export function useSpecBuiltElsewhere(projectId: string | null, specId: number): BuildView | null {
  // Its chain matters only when something is being built on another computer.
  const building = useCloud((cloud) => cloud.builds.length > 0)
  const chainId = useChainOfSpec(building ? projectId : null, specId)?.chain.id
  return useCloud((cloud) => builtElsewhere(cloud, projectId, chainId ? [{ spec: specId }, { chain: chainId }] : [{ spec: specId }]))
}
export function useChainBuiltElsewhere(projectId: string, chainId: string): BuildView | null {
  return useCloud((cloud) => builtElsewhere(cloud, projectId, [{ chain: chainId }]))
}

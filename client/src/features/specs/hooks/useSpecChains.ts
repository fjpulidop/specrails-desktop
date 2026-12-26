import { useEffect, useRef, useSyncExternalStore } from 'react'
import { useSharedWebSocket } from '../../../hooks/useSharedWebSocket'
import { useCloud } from '../../cloud-profiles/hooks/useCloud'
import { specChainsStore } from '../lib/spec-chains-store'
import { chainOfSpec, type SpecChain } from '../lib/spec-record'
import { isSpecRecordUpdated } from './useSpecSummaries'

export interface SpecChainUpdatedMessage { type: 'spec_chain_updated'; projectId: string; chainId: string; chain: SpecChain | null }
export function isSpecChainUpdated(raw: unknown): raw is SpecChainUpdatedMessage {
  const msg = raw as Partial<SpecChainUpdatedMessage> | null
  return !!msg && msg.type === 'spec_chain_updated' && typeof msg.projectId === 'string' && typeof msg.chainId === 'string' && msg.chain !== undefined
}

/** The chains of a project. Empty until loaded. */
export function useSpecChains(projectId: string | null): readonly SpecChain[] {
  useEffect(() => { void specChainsStore.ensure(projectId) }, [projectId])
  return useSyncExternalStore((listener) => specChainsStore.subscribe(projectId, listener), () => specChainsStore.read(projectId))
}

/** The chain a Spec is in, with its place in it; undefined when it is in none. */
export function useChainOfSpec(projectId: string | null, specId: number) {
  return chainOfSpec(useSpecChains(projectId), specId)
}

/** The plan a conversation holds: its newest chain that is not finished, else its newest one. */
export function useConversationPlan(projectId: string | null, conversationId: string | null | undefined): SpecChain | undefined {
  const own = useSpecChains(conversationId ? projectId : null).filter((chain) => chain.conversationId === conversationId)
  const open = own.filter((chain) => chain.state !== 'done')
  return open[open.length - 1] ?? own[own.length - 1]
}

/**
 * Keeps the chains current: mount it once per window. A chain says how each of its Specs
 * stands, so a change to a Spec of a project that has chains reads them again. How one that
 * another computer builds stands depends on whether that computer is seen, which is no change
 * of the Spec: it is read again when what the cloud says of who builds what changes.
 */
export function useSpecChainsSync(): void {
  const { registerHandler, unregisterHandler, connectionStatus } = useSharedWebSocket()
  useEffect(() => {
    registerHandler('spec-chains', (raw) => {
      if (isSpecChainUpdated(raw)) specChainsStore.apply(raw.projectId, raw.chainId, raw.chain)
      else if (isSpecRecordUpdated(raw) && specChainsStore.any(raw.projectId)) void specChainsStore.reload(raw.projectId)
    })
    return () => unregisterHandler('spec-chains')
  }, [registerHandler, unregisterHandler])
  const builds = useCloud((cloud) => cloud.builds)
  useEffect(() => {
    for (const projectId of new Set(builds.filter(({ computer }) => !computer.here).map((build) => build.projectId))) {
      if (specChainsStore.any(projectId) || specChainsStore.loading(projectId)) void specChainsStore.reload(projectId)
    }
  }, [builds])
  // Frames sent while the connection was down are gone: read again what is held.
  const wasDown = useRef(false)
  useEffect(() => {
    if (connectionStatus !== 'connected') { wasDown.current = true; return }
    if (!wasDown.current) return
    wasDown.current = false
    for (const projectId of specChainsStore.loadedProjects()) void specChainsStore.reload(projectId)
  }, [connectionStatus])
}

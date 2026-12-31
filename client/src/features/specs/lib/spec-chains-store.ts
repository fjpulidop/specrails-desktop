// The chains of a project, shared by every surface that shows one (the rails list, a
// card's place in its chain, the plan of a conversation). Loaded once per project on
// first use and kept current by `spec_chain_updated` frames; a change to any Spec of the
// project reads them again, because a chain says how each of its Specs stands
// (see hooks/useSpecChains.ts). No React here.

import { specApi } from './spec-record-api'
import type { SpecChain } from './spec-record'

interface Entry { chains: readonly SpecChain[]; loaded: boolean; loading: Promise<boolean> | null; again: boolean; listeners: Set<() => void> }

const EMPTY: readonly SpecChain[] = []
const entries = new Map<string, Entry>()

function entry(projectId: string): Entry {
  let found = entries.get(projectId)
  if (!found) { found = { chains: EMPTY, loaded: false, loading: null, again: false, listeners: new Set() }; entries.set(projectId, found) }
  return found
}
function publish(target: Entry, chains: readonly SpecChain[]): void {
  target.chains = chains
  for (const listener of target.listeners) listener()
}

export const specChainsStore = {
  read(projectId: string | null): readonly SpecChain[] { return projectId ? entry(projectId).chains : EMPTY },
  subscribe(projectId: string | null, listener: () => void): () => void {
    if (!projectId) return () => undefined
    const target = entry(projectId)
    target.listeners.add(listener)
    return () => { target.listeners.delete(listener) }
  },
  /** Loads a project's chains unless they are loaded or loading. A failure leaves them as they were and is retried by the next call. */
  async ensure(projectId: string | null): Promise<void> {
    if (!projectId) return
    const target = entry(projectId)
    if (!target.loaded) await (target.loading ?? specChainsStore.reload(projectId))
  },
  /**
   * Reads them again. Asked while a read is running, it runs once more when that one ends: many Specs changing at once
   * cost two reads, not one each. Whoever asked waits for the last one. False: it could not be read, and what was known stays.
   */
  reload(projectId: string): Promise<boolean> {
    const target = entry(projectId)
    if (target.loading) { target.again = true; return target.loading }
    const run = (async () => {
      for (;;) {
        target.again = false
        let isRead = false
        try {
          const chains = await specApi.chains(projectId)
          target.loaded = isRead = true
          // An answer that is not a list (a server from before chains) reads as no chains.
          publish(target, Array.isArray(chains) ? chains : EMPTY)
        } catch { /* What was read before stays, and the next call reads it. */ }
        if (!target.again) { target.loading = null; return isRead }
      }
    })()
    target.loading = run
    return run
  },
  /** A chain changed, or was dissolved (`chain` null). */
  apply(projectId: string, chainId: string, chain: SpecChain | null): void {
    const target = entry(projectId)
    // The read under way may have left before this change, and would bring back what it replaces: read once more after it.
    if (target.loading) target.again = true
    if (!target.loaded) return
    const rest = target.chains.filter((item) => item.id !== chainId)
    if (!chain) { publish(target, rest); return }
    const at = target.chains.findIndex((item) => item.id === chainId)
    publish(target, at === -1 ? [...target.chains, chain] : target.chains.map((item) => (item.id === chainId ? chain : item)))
  },
  /** Whether a project has any chain: a project with none is not asked again for every Spec that changes. */
  any(projectId: string): boolean { return entry(projectId).chains.length > 0 },
  /** A read of them is on its way: what it brings may be from before what has just changed. */
  loading(projectId: string): boolean { return entry(projectId).loading !== null },
  loadedProjects(): string[] { return [...entries].filter(([, value]) => value.loaded).map(([projectId]) => projectId) },
  /** Tests start from nothing. */
  reset(): void { entries.clear() },
}

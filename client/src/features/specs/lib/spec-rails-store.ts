// The rails of a project (its Specs that are built with nobody present), shared by every surface
// that says how one stands: the rails list, a card of the board. One read serves all of them
// (see hooks/useSpecRails.ts). No React here.

import { specApi } from './spec-record-api'
import type { RailRow } from './spec-record'

export interface SpecRails {
  rails: readonly RailRow[]
  capacity: number
  /** The text of the spending limit that is used up while rails wait for it. */
  limitSpent: string | null
  /** Nothing has been read yet. */
  loading: boolean
  /** The last read failed; what was read before stays. */
  error: unknown
}
interface Entry { held: SpecRails; readAt: number; flight: Promise<void> | null; again: boolean; listeners: Set<() => void> }

const NONE: SpecRails = { rails: [], capacity: 0, limitSpent: null, loading: false, error: null }
const entries = new Map<string, Entry>()

function entry(projectId: string): Entry {
  let found = entries.get(projectId)
  if (!found) { found = { held: { ...NONE, loading: true }, readAt: 0, flight: null, again: false, listeners: new Set() }; entries.set(projectId, found) }
  return found
}
function publish(target: Entry, held: SpecRails): void {
  target.held = held
  for (const listener of target.listeners) listener()
}

export const specRailsStore = {
  read(projectId: string | null): SpecRails { return projectId ? entry(projectId).held : NONE },
  subscribe(projectId: string | null, listener: () => void): () => void {
    if (!projectId) return () => undefined
    const { listeners } = entry(projectId)
    listeners.add(listener)
    return () => { listeners.delete(listener) }
  },
  /**
   * Reads them again. One read at a time: whoever asks in the same moment shares it, and what changes while it is on its
   * way is read once more when it ends. `maxAgeMs`: skip it when what is held was read more recently than that.
   */
  refresh(projectId: string, maxAgeMs = 0): Promise<void> {
    const target = entry(projectId)
    if (target.flight) { if (!maxAgeMs) target.again = true; return target.flight }
    if (maxAgeMs && Date.now() - target.readAt < maxAgeMs) return Promise.resolve()
    target.flight = (async () => {
      do {
        await null
        target.again = false
        try {
          const { rails = [], capacity = 0, limitSpent } = await specApi.rails(projectId)
          publish(target, { rails, capacity, limitSpent: limitSpent || null, loading: false, error: null })
        } catch (error) { publish(target, { ...target.held, loading: false, error }) }
        target.readAt = Date.now()
      } while (target.again)
      target.flight = null
    })()
    return target.flight
  },
  /** Tests start from nothing. */
  reset(): void { entries.clear() },
}

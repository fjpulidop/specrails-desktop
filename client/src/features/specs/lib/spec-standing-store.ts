// What is known of each Spec that is on screen, shared by every surface that shows it
// (the row above the composer, its panel, the conversation's mode): one read serves all
// of them, and what was read stays while it is read again. No React here.

import { specApi } from './spec-record-api'
import type { SpecStanding, SpecState } from './spec-record'

interface StandingCell { standing: SpecStanding | null; error: unknown; loading: boolean }
interface Entry extends StandingCell { listeners: Set<() => void>; flight: Promise<void> | null; again: boolean; /** What is being read may be from before what was shown since. */ isBehind: boolean; readAt: number; snapshot: StandingCell }

const EMPTY: StandingCell = Object.freeze({ standing: null, error: null, loading: false })
const entries = new Map<string, Entry>()
const keyOf = (projectId: string, specId: number): string => `${projectId}:${specId}`

function entry(key: string): Entry {
  let found = entries.get(key)
  if (!found) { found = { standing: null, error: null, loading: false, listeners: new Set(), flight: null, again: false, isBehind: false, readAt: 0, snapshot: EMPTY }; entries.set(key, found) }
  return found
}
function publish(target: Entry, patch: Partial<StandingCell>): void {
  Object.assign(target, patch)
  target.snapshot = { standing: target.standing, error: target.error, loading: target.loading }
  for (const listener of target.listeners) listener()
}

export const specStandingStore = {
  read(projectId: string | null, specId: number | null): StandingCell { return projectId && specId !== null ? entry(keyOf(projectId, specId)).snapshot : EMPTY },
  subscribe(projectId: string | null, specId: number | null, listener: () => void): () => void {
    if (!projectId || specId === null) return () => undefined
    const target = entry(keyOf(projectId, specId))
    target.listeners.add(listener)
    return () => { target.listeners.delete(listener) }
  },
  /**
   * Reads the Spec again. One read at a time per Spec: a call that arrives while one is in
   * flight asks for exactly one more when it ends, so nothing that changed meanwhile is missed.
   * `maxAgeMs`: skip it when what is held was read more recently than that (a clock, not a change).
   */
  refresh(projectId: string, specId: number, maxAgeMs = 0): Promise<void> {
    const target = entry(keyOf(projectId, specId))
    if (target.flight) { if (!maxAgeMs) target.again = true; return target.flight }
    if (maxAgeMs && Date.now() - target.readAt < maxAgeMs) return Promise.resolve()
    if (!target.standing) publish(target, { loading: true })
    const run = (async () => {
      for (;;) {
        target.again = false
        target.isBehind = false
        try {
          const standing = await specApi.standing(projectId, specId)
          if (!target.isBehind) publish(target, { standing, error: null, loading: false })
        }
        catch (error) { publish(target, { error, loading: false }) }
        target.readAt = Date.now()
        // It ends here, and not a moment later: whoever asks from now on has it read again.
        if (!target.again) { target.flight = null; return }
      }
    })()
    target.flight = run
    return run
  },
  /** News of a change: how it stood before is not said any more, however long it takes to read it again. */
  moved(projectId: string, specId: number, state: SpecState): void {
    const target = entry(keyOf(projectId, specId))
    if (target.standing && (target.standing.now ?? target.standing.record.state) !== state) publish(target, { standing: { ...target.standing, now: state } })
  },
  /** What something they did answered: it is on the screen at once, and a read that left before it does not take it away. */
  apply(projectId: string, specId: number, { record, summary, ...rest }: Pick<SpecStanding, 'record' | 'summary'> & Partial<Pick<SpecStanding, 'kept' | 'lapsed'>>): void {
    const target = entry(keyOf(projectId, specId))
    if (!target.standing) return
    if (target.flight) { target.again = true; target.isBehind = true }
    publish(target, { standing: { ...target.standing, now: undefined, record, summary, ...('kept' in rest ? { kept: rest.kept } : {}), ...('lapsed' in rest ? { lapsed: rest.lapsed } : {}) } })
  },
  /** Tests start from nothing. */
  reset(): void { entries.clear() },
}

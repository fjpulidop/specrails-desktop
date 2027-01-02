// What the person said, in this window, that is there again, and when: the row of a Spec in
// Rails, its panel and the inbox tell the same of it. No React here.

import { SpecRefusal, specApi } from './spec-record-api'

const asked = new Map<string, number>(), listeners = new Set<() => void>()
const keyOf = (projectId: string, specId: number): string => `${projectId}:${specId}`

function note(key: string, at: number | undefined): void {
  if (at === undefined) asked.delete(key)
  else asked.set(key, at)
  for (const listener of listeners) listener()
}

export const specRetries = {
  /** When it was asked of the wait that began at `since`. Null: it was not, or it was another wait. */
  read(projectId: string, specId: number, since: string): number | null {
    const at = asked.get(keyOf(projectId, specId))
    return at !== undefined && at >= Date.parse(since) ? at : null
  },
  subscribe(listener: () => void): () => void { listeners.add(listener); return () => { listeners.delete(listener) } },
  /** Everything that waits for the same as this Spec is tried now. It throws when it could not be asked. */
  async ask(projectId: string, specId: number): Promise<void> {
    const key = keyOf(projectId, specId), before = asked.get(key)
    note(key, Date.now())
    try { await specApi.retry(projectId, specId) }
    catch (error) {
      // It waits for nothing any more: it goes on already.
      if (error instanceof SpecRefusal && error.code === 'invalid-state') return
      note(key, before)
      throw error
    }
  },
  /** Tests start from nothing. */
  reset(): void { asked.clear() },
}

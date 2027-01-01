import { useSyncExternalStore } from 'react'
import { useNow } from '../../../hooks/useNow'
import { specRetries } from '../lib/spec-retries'

/** For how long it says that it is being tried: it is within seconds, and when it works the wait is gone. */
const TRYING_MS = 60_000

/** What the person asked of a wait that began at `since` and goes on: whether it is being tried now, and when they asked. */
export function useRetry(projectId: string, specId: number | null | undefined, since: string): { isTrying: boolean; askedAt: number | null } {
  const askedAt = useSyncExternalStore(specRetries.subscribe, () => typeof specId === 'number' ? specRetries.read(projectId, specId, since) : null)
  const isTrying = askedAt !== null && Date.now() - askedAt < TRYING_MS
  // Nobody announces that the minute is over.
  useNow(5_000, isTrying)
  return { isTrying, askedAt }
}

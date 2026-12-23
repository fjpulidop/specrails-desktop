import { useNow } from '../../../hooks/useNow'
import { sinceWords } from '../lib/cloud-words'
import type { BuildView } from '../lib/types'

/** A computer that has said nothing for this long may be closed: what it was doing then is not what it does now (`GONE_AFTER_MS` of the server). */
const GONE_AFTER_MS = 10 * 60_000

/** How long ago the computer that builds something was last seen, in words, once that is worth telling; null while it is there. */
export function useLastSeen(build: BuildView | null): string | null {
  const at = build?.computer.lastSeenAt
  const now = useNow(30_000, !!at)
  return at && now - Date.parse(at) > GONE_AFTER_MS ? sinceWords(at) : null
}

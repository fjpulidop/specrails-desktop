import { useNow } from '../../../hooks/useNow'
import { goneSince, sinceWords } from '../lib/cloud-words'
import type { BuildView } from '../lib/types'

/** How long ago the computer that builds something was last seen, in words, once that is worth telling; null while it is there. */
export function useLastSeen(build: BuildView | null): string | null {
  const at = build?.computer.lastSeenAt
  const gone = goneSince(at, useNow(30_000, !!at))
  return gone ? sinceWords(gone) : null
}

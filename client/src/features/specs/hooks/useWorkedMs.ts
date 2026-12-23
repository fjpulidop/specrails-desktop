import { useRef } from 'react'
import { useNow } from '../../../hooks/useNow'

/** How long an agent has worked: `ms` is of the moment it was read, and it goes on by itself while the agent works. */
export function useWorkedMs(ms: number, live: boolean): number {
  const read = useRef({ ms, live, at: Date.now() })
  if (read.current.ms !== ms || read.current.live !== live) read.current = { ms, live, at: Date.now() }
  const now = useNow(1000, live)
  return live ? ms + Math.max(0, now - read.current.at) : ms
}

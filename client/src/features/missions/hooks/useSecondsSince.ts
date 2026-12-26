import { useEffect, useState } from 'react'
import { parseTimestampMs } from '../../../lib/relative-time'

/** The whole seconds since a moment, told as each one passes. Nothing ticks while nobody sees the page. */
export function useSecondsSince(startedAt: string | null | undefined): number {
  const start = startedAt ? parseTimestampMs(startedAt) : NaN
  const elapsed = (): number => Math.max(0, Date.now() - start) || 0
  const [seconds, setSeconds] = useState(() => Math.floor(elapsed() / 1_000))
  useEffect(() => {
    if (Number.isNaN(start)) return
    let timer: ReturnType<typeof setTimeout>
    const tick = (): void => {
      setSeconds(Math.floor(elapsed() / 1_000))
      timer = setTimeout(tick, 1_000 - (elapsed() % 1_000))
    }
    const onVisibility = (): void => {
      clearTimeout(timer)
      if (!document.hidden) tick()
    }
    onVisibility()
    document.addEventListener('visibilitychange', onVisibility)
    return () => {
      clearTimeout(timer)
      document.removeEventListener('visibilitychange', onVisibility)
    }
    // eslint-disable-next-line react-hooks/exhaustive-deps -- `elapsed` only reads `start` and the clock
  }, [start])
  return seconds
}

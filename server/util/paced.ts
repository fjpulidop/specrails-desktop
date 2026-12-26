/**
 * Does something at once and then, however often it is asked, at most every `ms`. The last time it is asked is never lost:
 * it is done when its turn comes. Each key has its own pace.
 */
export function paced(act: (key: string) => void, ms: number): (key: string) => void {
  /** The keys that were done less than `ms` ago, and whether they have been asked for since. */
  const resting = new Map<string, boolean>()
  function go(key: string): void {
    resting.set(key, false)
    setTimeout(() => { if (resting.get(key)) go(key); else resting.delete(key) }, ms).unref()
    act(key)
  }
  return key => { if (resting.has(key)) resting.set(key, true); else go(key) }
}

/**
 * When this computer slept, and when Specrails was closed, read from a mark written every minute: a mark that comes late says
 * that nothing ran in between. It is what tells the hours of work from the hours of the clock.
 */
export interface Gap { from: string; to: string; /** The app was closed: the marks are of two of its runs. */ closed?: true }
interface Stored { last: string; gaps: Gap[] }
const EVERY = 60_000
/** A mark this late is a gap: more than one that the machine was too busy to write. */
const LATE = 150_000
/** Awake for less than this between two of them, a closed computer only looked at itself: it is one sleep. */
const ONE_SLEEP = 2 * 60_000
const KEPT = 30 * 24 * 60 * 60_000
/** After a sleep, how long the computer has to stay awake before anything begins by itself. */
const SETTLED = 2 * 60_000

export function createAwakeLog(store: { load: () => string | undefined; save: (value: string) => void }, now: () => number = Date.now) {
  const read = (): Stored | null => { try { return JSON.parse(store.load() ?? '') as Stored } catch { return null } }
  const before = read()
  let last = now(), gaps = before?.gaps ?? []
  const save = (): void => store.save(JSON.stringify({ last: new Date(last).toISOString(), gaps } satisfies Stored))
  const add = (from: number, to: number, closed?: true): void => {
    const before = gaps.at(-1), isSame = !!before && !before.closed && !closed && from - Date.parse(before.to) < ONE_SLEEP
    gaps = [...isSame ? gaps.slice(0, -1) : gaps, { from: isSame ? before.from : new Date(from).toISOString(), to: new Date(to).toISOString(), ...(closed ? { closed } : {}) }].filter(gap => to - Date.parse(gap.to) < KEPT)
  }
  if (before && last - Date.parse(before.last) > LATE) add(Date.parse(before.last), last, true)
  save()
  /** Looked at by whoever asks, too: a sleep is known as soon as anything runs again. */
  const look = (): void => {
    const at = now()
    if (at - last > LATE) { add(last, at); last = at; save() }
    else if (at - last >= EVERY || at < last) { last = at; save() }
  }
  const timer = setInterval(look, EVERY)
  timer.unref?.()
  return {
    /** How long nothing ran between two moments. */
    lost(from: number, to: number): number {
      look()
      let sum = 0
      for (let last = gaps.length - 1; last >= 0; last--) {
        const gap = gaps[last]!, ended = Date.parse(gap.to)
        // They are in order, and a month of them may be kept: the ones before that say nothing of it.
        if (ended <= from) break
        sum += Math.max(0, Math.min(to, ended) - Math.max(from, Date.parse(gap.from)))
      }
      return sum
    },
    /** Awake for long enough to begin something nobody is waiting for. Only a sleep is waited after, never the opening of the app. */
    isSettled(): boolean { look(); const slept = gaps.filter(gap => !gap.closed).at(-1); return !slept || now() - Date.parse(slept.to) >= SETTLED },
    gaps: (): readonly Gap[] => gaps,
    stop: () => clearInterval(timer),
  }
}
export type AwakeLog = ReturnType<typeof createAwakeLog>

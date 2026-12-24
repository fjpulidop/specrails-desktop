/**
 * How long the server is left alone when it does not attend. A failure on its own changes nothing: it is asked again when it
 * was going to be. From the second one in a row each rest is up to twice as long as the one before, never over a minute, and
 * not the same for every computer: a server that comes back does not find all of them at the door.
 */
const FIRST_MS = 20_000, LONGEST_MS = 60_000
/** What it asks for itself is followed up to here: it could say a year, and it would never be asked again. */
const LONGEST_ASKED_MS = 60 * 60_000
/** For how long it asks to be left alone, from what comes with `slow_down`. `retryAfter`: its header, in seconds. When it says nothing that can be read, a minute. */
export function restAsked({ retryInMs }: Readonly<Record<string, unknown>>, retryAfter: string | null = null): number {
  const said = [retryInMs, Number(retryAfter ?? NaN) * 1000].find((ms): ms is number => typeof ms === 'number' && ms > 0)
  return Math.min(LONGEST_ASKED_MS, Math.max(1000, said ?? LONGEST_MS))
}

export type Rests = ReturnType<typeof createRests>
/** One for each thing that can fail by itself (`of`). */
export function createRests(now: () => number) {
  const rests = new Map<string, { failures: number; since: number; ms: number }>(), asked = new Map<string, { since: number; ms: number }>()
  const left = (of: string): number => { const rest = asked.get(of), gone = rest ? Math.abs(now() - rest.since) : 0; return rest && gone < rest.ms ? rest.ms - gone : 0 }
  return {
    /** Whatever way the clock jumps, it is not waited for. */
    isOn(of: string): boolean { const rest = rests.get(of); return !!rest && Math.abs(now() - rest.since) < rest.ms },
    failed(of: string): void {
      const failures = (rests.get(of)?.failures ?? 0) + 1
      rests.set(of, { failures, since: now(), ms: failures === 1 ? 0 : Math.min(LONGEST_MS, FIRST_MS * 2 ** (failures - 2)) * (3 + Math.random()) / 4 })
    },
    /** It attends. */
    over(of: string): void { rests.delete(of) },
    /** Another cloud: what failed with the one before says nothing of it. */
    forget(): void { rests.clear() },
    /** Somebody is waiting: it is asked now. If it fails again, the rest that follows is as long as it was going to be. */
    interrupt(): void { for (const rest of rests.values()) rest.ms = 0 },
    /** It asked for it (`restAsked`). It is not a failure, nobody cuts it short, however much they wait, and of two answers the one that ends later counts. */
    leave(of: string, ms: number): void { if (ms > left(of)) asked.set(of, { since: now(), ms }) },
    /** How much is left of that, in ms. */
    left,
    /** Something failed the last time that it was asked. */
    areAny: (): boolean => rests.size > 0,
  }
}

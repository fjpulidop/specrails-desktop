/**
 * Feeds the controller from what is running: a periodic read of the holder keys
 * (runs executing, mission turns in flight, resumes that are scheduled). A read is
 * a few indexed counts per loaded project; a failed read keeps the last holders,
 * so a transient database error never drops the assertion mid-run.
 */
import type { PowerController } from './application'

export const ACTIVITY_SCOPE = 'work'
const ACTIVITY_INTERVAL_MS = 5_000
/**
 * What ran last goes on holding for this long. Seconds go by with nothing at work between a turn and the next one of its
 * rail, and between two Specs of a chain: asleep in them, nobody would look at the rails again until somebody came.
 */
const LINGER_MS = 60_000

export interface ActivityObserver {
  /** Read now (also what the interval calls). */
  tick(): void
  stop(): void
}

export function startActivityObserver(deps: {
  power: PowerController
  /** Holder keys of everything active right now. May throw: the previous holders are kept. */
  read: () => string[]
  intervalMs?: number
  setInterval?: (fn: () => void, ms: number) => unknown
  clearInterval?: (handle: unknown) => void
  now?: () => number
  log?: (line: string) => void
}): ActivityObserver {
  // A clock that nobody puts back or forward.
  const now = deps.now ?? (() => performance.now())
  let failed = false, held: string[] = [], heldAt = 0
  const tick = (): void => {
    let keys: string[]
    try { keys = deps.read(); failed = false }
    catch (error) {
      if (!failed) { failed = true; try { deps.log?.(`[power] could not read what is running; keeping the current state: ${error instanceof Error ? error.message : String(error)}`) } catch { /* logging never fails the tick */ } }
      return
    }
    if (keys.length) { held = keys; heldAt = now() }
    else if (now() - heldAt >= LINGER_MS) held = []
    deps.power.setScope(ACTIVITY_SCOPE, held)
  }
  const set = deps.setInterval ?? ((fn, ms) => { const timer = setInterval(fn, ms); timer.unref?.(); return timer })
  const clear = deps.clearInterval ?? ((handle) => clearInterval(handle as NodeJS.Timeout))
  const handle = set(tick, deps.intervalMs ?? ACTIVITY_INTERVAL_MS)
  tick()
  return { tick, stop: () => clear(handle) }
}

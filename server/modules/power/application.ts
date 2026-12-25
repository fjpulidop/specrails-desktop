/**
 * The server-owned sleep assertion: reference counted by holder key, held by one
 * child process while any holder exists and the setting allows it.
 *
 * Every method is synchronous and never throws: failing to keep the machine
 * awake must never fail the work that asked for it.
 */
import {
  guaranteeOf, inhibitorCommand, parseKeepAwakeMode, powerPlatformOf, restartDecision, wakeNote,
  type AssertionState, type KeepAwakeMode, type PowerSource, type PowerStatus,
} from './domain'
import type { InhibitorProcess, PowerControllerDeps, PowerTimers } from './ports'

const realTimers: PowerTimers = {
  now: () => Date.now(),
  setTimeout: (fn, ms) => { const timer = setTimeout(fn, ms); timer.unref?.(); return timer },
  clearTimeout: (handle) => clearTimeout(handle as NodeJS.Timeout),
}

/** Wait before starting a child again after it died while still wanted. */
export const INHIBITOR_RESTART_DELAY_MS = 2_000
/** After it has fallen too often in a row, how long until it is tried again. */
const TRY_AGAIN_MS = 5 * 60_000
/** The holder key of the `always` mode. */
export const ALWAYS_HOLDER = 'always'

export interface PowerController {
  /** Ask for the assertion under `key`; the returned function releases it (idempotent). */
  hold(key: string): () => void
  release(key: string): void
  /** Replace every holder of one scope (`<scope>:` prefixed keys) with `keys`: what a periodic observer calls. */
  setScope(scope: string, keys: readonly string[]): void
  /** Re-read the setting and act on it (called after the setting changes). */
  refresh(): void
  status(): PowerStatus
  /** Release everything and end the child. The controller holds nothing afterwards. */
  dispose(): void
}

export function createPowerController(deps: PowerControllerDeps): PowerController {
  const timers = deps.timers ?? realTimers
  const platform = powerPlatformOf(deps.platform)
  const log = (line: string): void => { try { deps.log?.(line) } catch { /* logging never fails the caller */ } }
  const holders = new Set<string>()
  let child: InhibitorProcess | null = null
  let startedAt = 0
  let since: string | null = null
  let restarts = 0
  let restartTimer: unknown = null
  let failure: { state: Extract<AssertionState, 'unsupported' | 'failed'>; reason: string } | null = null
  let disposed = false
  let lastLogged = ''

  const readMode = (): KeepAwakeMode => { try { return parseKeepAwakeMode(deps.mode()) } catch { return parseKeepAwakeMode(undefined) } }
  const readSource = (): PowerSource => { try { return deps.powerSource?.() ?? 'unknown' } catch { return 'unknown' } }
  const wanted = (mode: KeepAwakeMode): boolean => !disposed && mode !== 'off' && (mode === 'always' || holders.size > 0)

  const stopChild = (): void => {
    if (restartTimer !== null) { timers.clearTimeout(restartTimer); restartTimer = null }
    const current = child
    child = null
    since = null
    if (current) { try { current.stop() } catch { /* already gone */ } }
  }

  const fail = (state: 'unsupported' | 'failed', reason: string): void => {
    failure = { state, reason }
    const line = `[power] cannot keep the machine awake: ${reason}`
    if (line !== lastLogged) { lastLogged = line; log(line) }
  }

  const start = (): void => {
    if (child || restartTimer !== null) return
    let available = false
    if (platform === 'linux') { try { available = deps.systemdInhibitAvailable?.() ?? false } catch { available = false } }
    const command = inhibitorCommand({ platform, serverPid: deps.serverPid, systemdInhibit: available, ...(deps.systemRoot ? { systemRoot: deps.systemRoot } : {}) })
    if ('unsupported' in command) { fail('unsupported', command.unsupported); return }
    let started: InhibitorProcess
    try { started = deps.spawn(command) }
    catch (error) { fail('failed', `the keep-awake helper did not start (${error instanceof Error ? error.message : String(error)})`); return }
    child = started
    startedAt = timers.now()
    since = new Date(startedAt).toISOString()
    failure = null
    lastLogged = ''
    log(`[power] keeping the machine awake (${command.prevents}); pid ${started.pid ?? 'unknown'}`)
    started.onExit((detail) => {
      // A child this controller stopped (or replaced) is not a failure.
      if (child !== started) return
      child = null
      since = null
      if (!wanted(readMode())) return
      const decision = restartDecision({ restarts, livedMs: timers.now() - startedAt })
      const why = detail.error ?? (detail.signal ? `signal ${detail.signal}` : `exit code ${detail.code ?? 'unknown'}`)
      if (!decision.restart) {
        fail('failed', `the keep-awake helper keeps stopping (${why})`)
        restartTimer = timers.setTimeout(() => { restartTimer = null; failure = null; restarts = 0; sync() }, TRY_AGAIN_MS)
        return
      }
      restarts = decision.restarts
      restartTimer = timers.setTimeout(() => { restartTimer = null; sync() }, INHIBITOR_RESTART_DELAY_MS)
    })
  }

  function sync(): void {
    const mode = readMode()
    if (!wanted(mode)) {
      stopChild()
      // Nothing asks any more: the next request starts with a clean slate.
      failure = null
      restarts = 0
      return
    }
    // A failure is final for this stretch of work: it is not retried on every tick.
    if (!child && !failure) start()
  }

  const release = (key: string): void => { if (holders.delete(key)) sync() }

  return {
    hold(key) {
      if (disposed || !key) return () => {}
      holders.add(key)
      sync()
      let released = false
      return () => { if (!released) { released = true; release(key) } }
    },
    release,
    setScope(scope, keys) {
      if (disposed) return
      const prefix = `${scope}:`
      const next = new Set(keys.map((key) => prefix + key))
      for (const key of [...holders]) if (key.startsWith(prefix) && !next.has(key)) holders.delete(key)
      for (const key of next) holders.add(key)
      // Also without a change: a setting flipped since the last observation is applied here.
      sync()
    },
    refresh: sync,
    status() {
      const mode = readMode()
      const state: AssertionState = mode === 'off' ? 'disabled' : child ? 'held' : failure && wanted(mode) ? failure.state : 'idle'
      const reason = state === 'unsupported' || state === 'failed' ? failure?.reason ?? null : null
      const powerSource = readSource()
      return {
        mode, platform, state, guarantee: guaranteeOf(state),
        holders: [...(mode === 'always' ? [ALWAYS_HOLDER] : []), ...holders].sort(),
        powerSource, reason, note: wakeNote({ mode, state, powerSource, reason }), since,
      }
    },
    dispose() {
      if (disposed) return
      disposed = true
      holders.clear()
      stopChild()
    },
  }
}

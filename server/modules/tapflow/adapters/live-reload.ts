/**
 * Live reload (OpenSpec change `add-mobile-live-reload`): an edit reaches the app already running on a device without
 * a new Test in Mobile Device run.
 *
 * Followed per device from the moment a run launches the app there:
 * - React Native / Expo: Metro serves the working copy, so Fast Refresh applies a saved file by itself; a reload asks
 *   Metro to reload the app (its `/message` socket, what pressing "r" in Metro does).
 * - Flutter: `flutter attach` to the debug app through the VM service URL the app logged, kept attached; every saved
 *   `.dart` file under `lib/` is hot reloaded (debounced), and a reload can be asked for (hot restart with `full`).
 *   When the app is relaunched it logs a new URL and the next reload attaches to it.
 * - Native: a reload is an incremental build, then the app reinstalled and relaunched on the same device (its log
 *   session follows the new process).
 */
import { spawn, execFile, type ChildProcess } from 'node:child_process'
import fs from 'node:fs'
import path from 'node:path'
import { dartVmServiceUrl, hotReloadErrors, hotReloadSummary, isHotReloadSource, liveReloadModeFor, reloadRuntimeError, type LiveReloadMode } from '../live-reload'
import type { MobilePlatform, MobileStack } from '../mobile-project'
import { aapt2Path, adbPath } from './android-toolchain'
import { runningEmulators } from './delivery'

export interface LiveReloadTarget {
  projectId: string
  runId: string
  platform: MobilePlatform
  deviceId: string
  deviceName: string
  stack: MobileStack
  /** The working copy the run built. */
  targetPath: string
  /** The app's own directory in it (where `pubspec.yaml` or `package.json` is). */
  appRoot: string
  artifactPath: string
}

export type ReloadKind = 'fast-refresh' | 'hot-reload' | 'hot-restart' | 'rebuild'

export interface ReloadOutcome {
  ok: boolean
  kind: ReloadKind
  trigger: 'save' | 'request'
  at: number
  ms: number
  summary: string
  /** Compile errors (file:line: message), the first few. */
  errors: string[]
}

export interface LiveReloadView {
  projectId: string
  runId: string
  platform: MobilePlatform
  deviceId: string
  deviceName: string
  mode: LiveReloadMode
  /** `starting`: attaching (Flutter); `ready`; `reloading`; `unavailable` (detail says why). */
  state: 'starting' | 'ready' | 'reloading' | 'unavailable'
  /** Saved files are applied by themselves (Fast Refresh, Flutter's watcher). */
  onSave: boolean
  detail: string | null
  last: ReloadOutcome | null
}

export type RebuildResult = { ok: true; artifactPath: string } | { ok: false; detail: string; errors?: string[] }

export interface LiveReloadDeps {
  /** The text of the newest entries of the device's live app log (Flutter's VM service URL is there). */
  logMessages: (deviceId: string) => string[] | null
  /** A marker in the device's live app log. */
  mark?: (deviceId: string, text: string) => void
  /** Metro answers for this working copy. */
  metroServes: (root: string) => boolean
  /** Asks Metro to reload the apps connected to it; false when it could not. */
  metroReload: () => Promise<boolean>
  /** An incremental build of one platform of the working copy. */
  rebuild: (target: LiveReloadTarget, log: (line: string) => void) => Promise<RebuildResult>
  spawn?: (command: string, args: string[], options: { cwd: string }) => ChildProcess
  exec?: (command: string, args: string[], timeoutMs: number) => Promise<{ code: number; stdout: string; stderr: string }>
  watch?: (dir: string, onChange: (relative: string) => void) => (() => void) | null
  onChanged?: (view: LiveReloadView) => void
  /** A line for the run's log (and the device's app log markers). */
  log?: (deviceId: string, line: string) => void
  now?: () => number
  debounceMs?: number
  attachTimeoutMs?: number
  requestTimeoutMs?: number
  /** The SDK's aapt2 (reads an APK's package). */
  aapt2?: () => string | null
  /** How often a Flutter app's log is checked for its VM service (first attach, relaunches). */
  pollMs?: number
  /** How long after a reload an exception it caused is waited for. */
  settleMs?: number
}

interface FlutterAttach {
  child: ChildProcess
  url: string
  appId: string | null
  ready: boolean
  nextId: number
  pending: Map<number, (result: { code: number; message: string } | null) => void>
  /** What `flutter attach` printed lately (raw lines, app.log, daemon.logMessage): compile errors are there. */
  output: string[]
}

interface Followed {
  target: LiveReloadTarget
  /** Android: the emulator's adb serial (the device id is its AVD name). */
  serial: string | null
  view: LiveReloadView
  attach: FlutterAttach | null
  /** A VM service URL that could not be attached to (not tried again until the app logs another). */
  failedUrl: string | null
  unwatch: (() => void) | null
  timer: ReturnType<typeof setInterval> | null
  debounce: ReturnType<typeof setTimeout> | null
  busy: Promise<ReloadOutcome> | null
  /** A save arrived during a reload: one more reload after it. */
  again: boolean
}

const execText = (command: string, args: string[], timeoutMs: number) => new Promise<{ code: number; stdout: string; stderr: string }>((resolve) => {
  execFile(command, args, { timeout: timeoutMs, maxBuffer: 8 * 1024 * 1024 }, (error, stdout, stderr) => {
    const code = error ? (typeof (error as { code?: unknown }).code === 'number' ? (error as { code: number }).code : 1) : 0
    resolve({ code, stdout: String(stdout), stderr: String(stderr) })
  })
})

function watchTree(dir: string, onChange: (relative: string) => void): (() => void) | null {
  try {
    const watcher = fs.watch(dir, { recursive: true }, (_event, name) => { if (name) onChange(String(name)) })
    watcher.on('error', () => undefined)
    return () => watcher.close()
  } catch { return null }
}

export function createLiveReload(deps: LiveReloadDeps) {
  const now = deps.now ?? Date.now
  const spawnImpl = deps.spawn ?? ((command, args, options) => spawn(command, args, { cwd: options.cwd, stdio: ['pipe', 'pipe', 'pipe'] }))
  const exec = deps.exec ?? execText
  const watch = deps.watch ?? watchTree
  const followed = new Map<string, Followed>()

  const publish = (entry: Followed, patch: Partial<LiveReloadView>) => {
    entry.view = { ...entry.view, ...patch }
    try { deps.onChanged?.(entry.view) } catch { /* observers cannot stop a reload */ }
  }
  const say = (entry: Followed, line: string) => deps.log?.(entry.target.deviceId, line)

  // ── Flutter: one `flutter attach` per device ───────────────────────────────

  const detach = (entry: Followed) => {
    const attach = entry.attach
    entry.attach = null
    if (!attach) return
    for (const resolve of attach.pending.values()) resolve(null)
    attach.pending.clear()
    try { attach.child.kill('SIGTERM') } catch { /* gone */ }
  }

  /** Attached and ready, or why not. Attaches to the newest URL the app logged when it is not attached to it yet. */
  const ensureAttached = (entry: Followed): Promise<FlutterAttach | string> => {
    const url = dartVmServiceUrl(deps.logMessages(entry.target.deviceId) ?? [])
    if (!url) return Promise.resolve('The app has not said where its Dart VM service is yet (is it a debug build, and running?).')
    if (entry.attach?.url === url && entry.attach.child.exitCode === null) {
      if (entry.attach.ready) return Promise.resolve(entry.attach)
    } else {
      if (url === entry.failedUrl) return Promise.resolve('Specrails could not attach to the running app; relaunch it to try again.')
      detach(entry)
      entry.attach = startAttach(entry, url)
    }
    const attach = entry.attach!
    return new Promise((resolve) => {
      const started = now()
      const check = setInterval(() => {
        if (attach.ready) { clearInterval(check); resolve(attach); return }
        if (entry.attach !== attach || attach.child.exitCode !== null || now() - started > (deps.attachTimeoutMs ?? 120_000)) {
          clearInterval(check)
          if (entry.attach === attach) { entry.failedUrl = url; detach(entry) }
          resolve(`flutter attach did not connect to the app${attach.output.length ? `: ${attach.output.slice(-1)[0]}` : ''}.`)
        }
      }, 100)
    })
  }

  const startAttach = (entry: Followed, url: string): FlutterAttach => {
    const { target } = entry
    say(entry, `Attaching to the Flutter app on ${target.deviceName} for hot reload…`)
    publish(entry, { state: 'starting', detail: null })
    // `flutter build` compiles without widget-creation tracking and `flutter attach` tracks by default: a reload compiled
    // the other way changes every widget constructor's signature ("No constructor … with matching arguments").
    const child = spawnImpl('flutter', ['attach', '--machine', '--no-track-widget-creation', '-d', entry.serial ?? target.deviceId, '--debug-url', url], { cwd: target.appRoot })
    const attach: FlutterAttach = { child, url, appId: null, ready: false, nextId: 1, pending: new Map(), output: [] }
    const remember = (text: string) => {
      for (const line of text.split('\n')) if (line.trim()) attach.output.push(line)
      if (attach.output.length > 400) attach.output.splice(0, attach.output.length - 400)
    }
    let buffer = ''
    child.stdout?.on('data', (chunk: Buffer) => {
      buffer += chunk.toString()
      let index: number
      while ((index = buffer.indexOf('\n')) >= 0) {
        const line = buffer.slice(0, index)
        buffer = buffer.slice(index + 1)
        if (!line.startsWith('[{')) { remember(line); continue }
        let message: Record<string, unknown>
        try { message = (JSON.parse(line) as Array<Record<string, unknown>>)[0] ?? {} } catch { continue }
        const params = (message.params ?? {}) as Record<string, unknown>
        if (message.event === 'app.start') attach.appId = String(params.appId ?? '')
        else if (message.event === 'app.started') {
          attach.ready = true
          if (entry.attach === attach) { publish(entry, { state: 'ready', detail: null }); say(entry, `Hot reload is ready on ${target.deviceName}: saved Dart files apply by themselves.`) }
        } else if (message.event === 'app.log' || message.event === 'daemon.logMessage') remember(String(params.log ?? params.message ?? ''))
        else if (message.event === 'app.stop' && entry.attach === attach) detach(entry)
        else if (typeof message.id === 'number' && attach.pending.has(message.id)) {
          const resolve = attach.pending.get(message.id)!
          attach.pending.delete(message.id)
          const result = message.result as { code?: number; message?: string } | undefined
          resolve(message.error ? { code: 1, message: String(message.error) } : { code: result?.code ?? 0, message: result?.message ?? '' })
        }
      }
    })
    child.stderr?.on('data', (chunk: Buffer) => remember(chunk.toString()))
    child.on('exit', () => {
      for (const resolve of attach.pending.values()) resolve(null)
      attach.pending.clear()
      if (entry.attach === attach) {
        entry.attach = null
        // The app went away (closed, relaunched): the next reload attaches to the URL it logs.
        if (followed.get(target.deviceId) === entry) publish(entry, { state: 'starting', detail: 'Waiting for the app to run again.' })
      }
    })
    child.on('error', () => remember('flutter could not be started (is the Flutter SDK on the PATH?)'))
    return attach
  }

  const flutterReload = async (entry: Followed, full: boolean, trigger: ReloadOutcome['trigger']): Promise<ReloadOutcome> => {
    const kind: ReloadKind = full ? 'hot-restart' : 'hot-reload'
    const started = now()
    const attach = await ensureAttached(entry)
    if (typeof attach === 'string') return { ok: false, kind, trigger, at: started, ms: now() - started, summary: attach, errors: [] }
    const from = attach.output.length
    const id = attach.nextId++
    const result = await new Promise<{ code: number; message: string } | null>((resolve) => {
      attach.pending.set(id, resolve)
      attach.child.stdin?.write(`${JSON.stringify([{ id, method: 'app.restart', params: { appId: attach.appId, fullRestart: full, pause: false, reason: trigger === 'save' ? 'save' : 'manual' } }])}\n`)
      const timeout = setTimeout(() => { if (attach.pending.delete(id)) resolve(null) }, deps.requestTimeoutMs ?? 120_000)
      timeout.unref?.()
    })
    const ms = now() - started
    if (!result) return { ok: false, kind, trigger, at: started, ms, summary: 'The app was closed or relaunched during the reload: apply the changes again.', errors: [] }
    const errors = hotReloadErrors(attach.output.slice(from))
    if (result.code !== 0 || errors.length) {
      return { ok: false, kind, trigger, at: started, ms, summary: errors.length ? `The edit does not compile (${errors.length === 1 ? '1 error' : `${errors.length} errors`}); the app keeps running the previous code.` : (result.message || 'The reload failed.'), errors }
    }
    // The new code runs at once: an exception it throws while the screen rebuilds shows up within a moment.
    await new Promise((resolve) => setTimeout(resolve, deps.settleMs ?? 600))
    const thrown = reloadRuntimeError(attach.output.slice(from))
    if (thrown) return { ok: false, kind, trigger, at: started, ms, summary: `${full ? 'Restarted' : 'Reloaded'}, but the app threw while rebuilding the screen: ${thrown.split('\n')[0]}`, errors: [thrown] }
    return { ok: true, kind, trigger, at: started, ms, summary: hotReloadSummary(result.message) || (full ? 'Restarted' : 'Reloaded'), errors: [] }
  }

  // ── Native: rebuild, reinstall, relaunch ───────────────────────────────────

  /** A device as adb and `flutter attach` name it: an emulator's serial for its AVD name, a simulator's UDID. */
  const serialOf = async (target: LiveReloadTarget): Promise<string | null> => {
    if (target.platform === 'ios') return target.deviceId
    const avd = target.deviceId.replace(/^avd:/, '')
    if (avd.startsWith('emulator-')) return avd
    const emulators = await runningEmulators(async (args, timeoutMs) => (await exec(adbPath(), args, timeoutMs)).stdout).catch(() => [])
    return emulators.find((emulator) => emulator.name === avd)?.serial ?? null
  }

  const relaunch = async (target: LiveReloadTarget, artifactPath: string): Promise<string | null> => {
    if (target.platform === 'ios') {
      const plist = await exec('/usr/bin/plutil', ['-extract', 'CFBundleIdentifier', 'raw', path.join(artifactPath, 'Info.plist')], 10_000)
      const bundleId = plist.stdout.trim()
      if (plist.code !== 0 || !bundleId) return 'The build has no bundle identifier.'
      const installed = await exec('/usr/bin/xcrun', ['simctl', 'install', target.deviceId, artifactPath], 180_000)
      if (installed.code !== 0) return `Installing on ${target.deviceName} failed: ${(installed.stderr || installed.stdout).trim().split('\n')[0]}`
      const launched = await exec('/usr/bin/xcrun', ['simctl', 'launch', '--terminate-running-process', target.deviceId, bundleId], 60_000)
      return launched.code === 0 ? null : `Launching on ${target.deviceName} failed: ${(launched.stderr || launched.stdout).trim().split('\n')[0]}`
    }
    const aapt2 = (deps.aapt2 ?? aapt2Path)()
    const pkg = aapt2 ? (await exec(aapt2, ['dump', 'packagename', artifactPath], 15_000)).stdout.trim() : ''
    if (!pkg) return 'The APK\'s package could not be read (Android build-tools missing?).'
    const adb = adbPath()
    const serial = await serialOf(target)
    if (!serial) return `The emulator ${target.deviceName} is not running.`
    const installed = await exec(adb, ['-s', serial, 'install', '-r', '-t', artifactPath], 180_000)
    if (installed.code !== 0 || /Failure/.test(installed.stdout)) return `Installing on ${target.deviceName} failed: ${(installed.stdout + installed.stderr).trim().split('\n').slice(-1)[0]}`
    await exec(adb, ['-s', serial, 'shell', 'am', 'force-stop', pkg], 15_000)
    // The launcher activity, as the system resolves it (`monkey` fails on emulators without hardware keys).
    const resolved = await exec(adb, ['-s', serial, 'shell', 'cmd', 'package', 'resolve-activity', '--brief', '-c', 'android.intent.category.LAUNCHER', pkg], 15_000)
    const component = resolved.stdout.trim().split('\n').map((line) => line.trim()).reverse().find((line) => line.startsWith(`${pkg}/`))
    if (!component) return `The app on ${target.deviceName} has no launcher activity.`
    const launched = await exec(adb, ['-s', serial, 'shell', 'am', 'start', '-n', component], 30_000)
    return launched.code === 0 && !/Error:/.test(launched.stdout + launched.stderr) ? null : `Launching on ${target.deviceName} failed: ${(launched.stdout + launched.stderr).trim().split('\n').slice(-1)[0]}`
  }

  const nativeReload = async (entry: Followed, trigger: ReloadOutcome['trigger']): Promise<ReloadOutcome> => {
    const started = now()
    say(entry, `Rebuilding for ${entry.target.deviceName} (incremental)…`)
    const built = await deps.rebuild(entry.target, (line) => say(entry, line))
    if (!built.ok) return { ok: false, kind: 'rebuild', trigger, at: started, ms: now() - started, summary: built.detail, errors: built.errors ?? [] }
    const failed = await relaunch(entry.target, built.artifactPath)
    if (failed) return { ok: false, kind: 'rebuild', trigger, at: started, ms: now() - started, summary: failed, errors: [] }
    entry.target = { ...entry.target, artifactPath: built.artifactPath }
    return { ok: true, kind: 'rebuild', trigger, at: started, ms: now() - started, summary: 'Rebuilt and relaunched', errors: [] }
  }

  // ── React Native / Expo ────────────────────────────────────────────────────

  const metroReload = async (entry: Followed, trigger: ReloadOutcome['trigger']): Promise<ReloadOutcome> => {
    const started = now()
    if (!deps.metroServes(entry.target.targetPath)) {
      return { ok: false, kind: 'fast-refresh', trigger, at: started, ms: 0, summary: 'Metro is not running for this working copy: run Test in Mobile Device again to start it.', errors: [] }
    }
    const ok = await deps.metroReload()
    return { ok, kind: 'fast-refresh', trigger, at: started, ms: now() - started, summary: ok ? 'Reloaded from Metro' : 'Metro did not accept the reload.', errors: [] }
  }

  const reloadNow = (entry: Followed, full: boolean, trigger: ReloadOutcome['trigger']): Promise<ReloadOutcome> => {
    if (entry.busy) {
      if (trigger === 'save') entry.again = true
      return entry.busy
    }
    const previous = entry.view.state
    publish(entry, { state: 'reloading' })
    const work = entry.view.mode === 'hot-reload' ? flutterReload(entry, full, trigger) : entry.view.mode === 'rebuild' ? nativeReload(entry, trigger) : metroReload(entry, trigger)
    entry.busy = work.then((outcome) => {
      entry.busy = null
      if (followed.get(entry.target.deviceId) !== entry) return outcome
      const seconds = outcome.ms >= 1000 ? `${(outcome.ms / 1000).toFixed(1)} s` : `${outcome.ms} ms`
      deps.mark?.(entry.target.deviceId, outcome.ok ? `${label(outcome.kind)}: ${outcome.summary} (${seconds})` : `${label(outcome.kind)} failed: ${outcome.summary}`)
      say(entry, outcome.ok ? `${label(outcome.kind)} on ${entry.target.deviceName}: ${outcome.summary} (${seconds}).` : `${label(outcome.kind)} failed on ${entry.target.deviceName}: ${outcome.summary}${outcome.errors.length ? `\n${outcome.errors.join('\n')}` : ''}`)
      const state = entry.view.mode === 'hot-reload' && !entry.attach?.ready ? 'starting' : outcome.ok || previous !== 'unavailable' ? 'ready' : 'unavailable'
      publish(entry, { state, last: outcome, detail: state === 'starting' && !outcome.ok ? outcome.summary : null })
      if (entry.again) { entry.again = false; void reloadNow(entry, false, 'save') }
      return outcome
    })
    return entry.busy
  }

  const stop = (deviceId: string) => {
    const entry = followed.get(deviceId)
    if (!entry) return
    followed.delete(deviceId)
    detach(entry)
    entry.unwatch?.()
    if (entry.timer) clearInterval(entry.timer)
    if (entry.debounce) clearTimeout(entry.debounce)
  }
  process.once('exit', () => { for (const deviceId of [...followed.keys()]) stop(deviceId) })

  return {
    /** Follows the app a run just launched on a device (a previous app followed there is let go). */
    follow(target: LiveReloadTarget): LiveReloadView {
      stop(target.deviceId)
      const mode = liveReloadModeFor(target.stack)
      const metro = mode === 'fast-refresh' && deps.metroServes(target.targetPath)
      const view: LiveReloadView = {
        projectId: target.projectId, runId: target.runId, platform: target.platform, deviceId: target.deviceId, deviceName: target.deviceName, mode,
        state: mode === 'hot-reload' ? 'starting' : mode === 'fast-refresh' && !metro ? 'unavailable' : 'ready',
        onSave: mode === 'hot-reload' || metro,
        detail: mode === 'fast-refresh' && !metro ? 'Metro is not running for this working copy.' : null,
        last: null,
      }
      const entry: Followed = { target, serial: target.platform === 'ios' ? target.deviceId : null, view, attach: null, failedUrl: null, unwatch: null, timer: null, debounce: null, busy: null, again: false }
      followed.set(target.deviceId, entry)
      if (mode === 'hot-reload') {
        if (!entry.serial) void serialOf(target).then((serial) => { entry.serial = serial })
        const lib = path.join(target.appRoot, 'lib')
        entry.unwatch = watch(lib, (relative) => {
          if (!isHotReloadSource(relative)) return
          if (entry.debounce) clearTimeout(entry.debounce)
          entry.debounce = setTimeout(() => { entry.debounce = null; if (entry.attach?.ready || entry.view.state === 'ready') void reloadNow(entry, false, 'save') }, deps.debounceMs ?? 300)
        })
        if (!entry.unwatch) publish(entry, { onSave: false })
        // Attach as soon as the app has logged its VM service (the first attach syncs the sources: ~25 s), so the
        // first save is already a hot reload. A relaunched app logs a new URL: attach again.
        entry.timer = setInterval(() => {
          const url = dartVmServiceUrl(deps.logMessages(target.deviceId) ?? [])
          if (!url || !entry.serial) return
          // The app was relaunched (a device window, a flow, the person): `flutter attach` to its old process may never
          // notice. Let it go (a reload waiting on it fails) and attach to the new one.
          if (entry.attach && entry.attach.url !== url) detach(entry)
          if (entry.busy || (entry.attach && entry.attach.child.exitCode === null) || url === entry.failedUrl) return
          void ensureAttached(entry).then((result) => { if (typeof result === 'string' && followed.get(target.deviceId) === entry) publish(entry, { state: 'unavailable', detail: result }) })
        }, deps.pollMs ?? 2_000)
        entry.timer.unref?.()
      }
      deps.onChanged?.(view)
      return view
    },
    /** Applies the working copy's current code to the app on the device. `full`: Flutter hot restart. */
    reload(deviceId: string, options: { full?: boolean } = {}): Promise<ReloadOutcome> | null {
      const entry = followed.get(deviceId)
      return entry ? reloadNow(entry, Boolean(options.full), 'request') : null
    },
    view: (deviceId: string): LiveReloadView | null => followed.get(deviceId)?.view ?? null,
    views: (runId: string): LiveReloadView[] => [...followed.values()].filter((entry) => entry.target.runId === runId).map((entry) => entry.view),
    target: (deviceId: string): LiveReloadTarget | null => followed.get(deviceId)?.target ?? null,
    stop,
  }
}
export type LiveReload = ReturnType<typeof createLiveReload>

function label(kind: ReloadKind): string {
  return kind === 'hot-reload' ? 'Hot reload' : kind === 'hot-restart' ? 'Hot restart' : kind === 'rebuild' ? 'Rebuild' : 'Reload'
}

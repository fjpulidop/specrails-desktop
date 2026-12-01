/**
 * Host-task handlers of Test in Mobile Device (`factory:mobile-test`), registered per project with the
 * Core host-task dispatcher. Both read the run's target from `mobile_test_runs` (the interrupt carries only
 * the run id) and record what happened there, so the offer card can show it. Idempotent: a restart that
 * re-runs a handler rebuilds (incremental) or redelivers (a new build id) without harm.
 */
import type { HostTaskHandler } from '../../agent-runtime/runtime/host-task-dispatcher'
import type { MobilePlatform } from '../mobile-project'
import type { AppLogCapture } from './app-log-capture'
import type { JsDevServers } from './js-dev-server'
import type { LiveReload } from './live-reload'
import type { AppPerf } from './app-perf'
import type { BuildOptions, BuildOutcome } from './mobile-build'
import type { DeliveryOutcome } from './delivery'
import type { MobileRunsStore } from './mobile-runs-store'

export interface MobileTestHandlerDeps {
  store: MobileRunsStore
  build: (targetPath: string, platforms: readonly MobilePlatform[], log: (line: string) => void, onProcess?: (pid: number) => void, options?: BuildOptions) => Promise<BuildOutcome>
  deliver: (request: { artifactPath: string; platform: MobilePlatform; deviceId?: string; log: (line: string) => void; signal?: AbortSignal }) => Promise<DeliveryOutcome>
  /** Starts the run's iOS simulator / Android emulator while the build runs (the chosen device, if any). */
  prewarmIos?: (preferredId?: string) => Promise<unknown>
  prewarmAndroid?: (preferredId?: string) => Promise<unknown>
  /** Metro for React Native and Expo apps (`createJsDevServers`); absent: their bundled JavaScript only. */
  jsDevServers?: Pick<JsDevServers, 'ensure'>
  /** Records the launched app's log (`createAppLogCapture`); absent: no app logs. */
  appLogs?: Pick<AppLogCapture, 'start'>
  /** Follows each launched app for live reload (`createLiveReload`); absent: a new run is the only way to update it. */
  liveReload?: Pick<LiveReload, 'follow'>
  /** Samples each launched app's CPU and memory (`createAppPerf`). */
  appPerf?: Pick<AppPerf, 'follow'>
  /** The project's setting for the properties file an Android Gradle build gets (default: automatic). */
  gradleProperties?: () => BuildOptions['gradleProperties']
  /** Called after a run ends in a handler (the offer card follows it). */
  onFinished?: (runId: string) => void
  /** A mission watching the run (its Processes entry): each log line, and the PID at work. */
  watch?: { line(runId: string, line: string): void; pid(runId: string, pid: number): void }
}

const platformName = (platform: MobilePlatform) => (platform === 'ios' ? 'iOS' : 'Android')

export function createMobileTestHandlers(deps: MobileTestHandlerDeps): Record<'mobile.build' | 'tapflow.deliver', HostTaskHandler> {
  const buildProperties = (): BuildOptions => {
    try { const choice = deps.gradleProperties?.(); return choice ? { gradleProperties: choice } : {} } catch { return {} }
  }
  const { store } = deps
  /** Device boots started with a build; the delivery waits for them (never two boots of one device at once). */
  const prewarms = new Map<string, Promise<unknown>>()
  /** Phase times of each run (build, then delivery per platform), recorded with its result. */
  const timings = new Map<string, Record<string, number>>()
  /** Runs whose Android build was signed with the temporary key: their summary says so. */
  const temporarilySigned = new Set<string>()
  const addTimings = (runId: string, prefix: string, phases: Record<string, number> | undefined) => {
    if (!phases) return
    const all = timings.get(runId) ?? {}
    for (const [phase, ms] of Object.entries(phases)) all[`${prefix}${phase}`] = (all[`${prefix}${phase}`] ?? 0) + ms
    timings.set(runId, all)
  }
  const finish = (runId: string, state: 'launched' | 'failed', result: Record<string, unknown>) => {
    const recorded = timings.get(runId)
    timings.delete(runId)
    store.finish(runId, state, recorded ? { ...result, timings: recorded } : result)
    try { deps.onFinished?.(runId) } catch { /* the card is advisory */ }
  }

  /** The run's log, also to the mission that watches it. */
  const tee = (runId: string, log: (line: string) => void) => (line: string) => { log(line); try { deps.watch?.line(runId, line) } catch { /* advisory */ } }

  return {
    'mobile.build': async ({ runId, log: runLog }) => {
      const log = tee(runId, runLog)
      const run = store.get(runId)
      if (!run) return { outcome: 'error', output: { detail: 'This run has no mobile test target; start it from the Test in Mobile Device offer or Loops.' } }
      const boots: Array<Promise<unknown>> = []
      if (run.platforms.includes('ios') && deps.prewarmIos) boots.push(deps.prewarmIos(run.devices.ios).catch(() => undefined))
      if (run.platforms.includes('android') && deps.prewarmAndroid) boots.push(deps.prewarmAndroid(run.devices.android).catch(() => undefined))
      if (boots.length) prewarms.set(runId, Promise.all(boots))
      const outcome = await deps.build(run.targetPath, run.platforms, log, (pid) => deps.watch?.pid(runId, pid), { ...(run.options.temporarySigning ? { temporarySigning: true } : {}), ...buildProperties() })
      deps.watch?.pid(runId, 0)
      addTimings(runId, 'build.', outcome.timings)
      if (outcome.outcome === 'built') {
        store.setArtifacts(runId, outcome.artifacts)
        if (outcome.temporarySigning) temporarilySigned.add(runId)
        return { outcome: 'built', output: { artifacts: outcome.artifacts.map((artifact) => ({ platform: artifact.platform, file: artifact.path.split('/').pop() })) } }
      }
      if (outcome.outcome === 'none') {
        finish(runId, 'failed', { detail: outcome.detail })
        return { outcome: 'none', output: { detail: outcome.detail } }
      }
      const output = { detail: outcome.detail, ...(outcome.command ? { command: outcome.command } : {}), ...(outcome.tail ? { tail: outcome.tail.slice(-8_000) } : {}) }
      // What the project reads for its signing (no value of it): the card offers to set it up or to use a temporary key.
      finish(runId, 'failed', outcome.signing ? { ...output, signing: outcome.signing } : output)
      return { outcome: 'error', output }
    },

    'tapflow.deliver': async ({ runId, log: runLog, signal }) => {
      const log = tee(runId, runLog)
      const run = store.get(runId)
      if (!run || !run.artifacts.length) return { outcome: 'error', output: { detail: 'Nothing was built for this run.' } }
      // A device still booting from the build's prewarm: wait for it rather than booting it twice.
      const booting = prewarms.get(runId)
      prewarms.delete(runId)
      if (booting) {
        const start = Date.now()
        await booting
        addTimings(runId, 'deliver.', { prewarm_wait: Date.now() - start })
      }
      const devices: Array<{ platform: MobilePlatform; name: string; id: string; buildId: number; sessionId: string; watchUrl: string | null; logSessionId?: string }> = []
      for (const artifact of run.artifacts) {
        let outcome: DeliveryOutcome
        // A React Native or Expo app: its Metro answers before the app asks it for its JavaScript.
        if (artifact.js && deps.jsDevServers) await deps.jsDevServers.ensure(artifact.js.root, artifact.js.stack, log).catch(() => null)
        try {
          const appLogs = deps.appLogs
          outcome = await deps.deliver({
            artifactPath: artifact.path, platform: artifact.platform, ...(run.devices[artifact.platform] ? { deviceId: run.devices[artifact.platform] } : {}), log, signal,
            ...(run.options.uninstall?.length ? { uninstall: run.options.uninstall } : {}),
            ...(appLogs ? { beforeLaunch: async (device: { id: string; name: string }) => (await appLogs.start({ projectId: run.projectId, runId, platform: artifact.platform, deviceId: device.id, deviceName: device.name, artifactPath: artifact.path, log }))?.sessionId ?? null } : {}),
          })
        } catch (err) {
          outcome = { outcome: 'failed', detail: (err as Error).message }
        }
        addTimings(runId, `deliver.${artifact.platform}.`, outcome.timings)
        if (outcome.outcome !== 'launched') {
          // An installed app in the way: the card offers to remove it and run again.
          const output = { detail: `${platformName(artifact.platform)}: ${outcome.detail}`, devices, ...(outcome.outcome === 'failed' && outcome.conflict ? { installConflict: outcome.conflict } : {}), ...(outcome.outcome === 'failed' && outcome.locked ? { lockedDevice: outcome.locked } : {}) }
          temporarilySigned.delete(runId)
          finish(runId, 'failed', output)
          return { outcome: outcome.outcome === 'unavailable' ? 'unavailable' : 'error', output }
        }
        devices.push({ platform: artifact.platform, name: outcome.device.name, id: outcome.device.id, buildId: outcome.buildId, sessionId: outcome.sessionId, watchUrl: outcome.watchUrl, ...(outcome.logSessionId ? { logSessionId: outcome.logSessionId } : {}) })
        log(`Running on ${outcome.device.name}.`)
        if (deps.liveReload && artifact.source) {
          try {
            deps.liveReload.follow({ projectId: run.projectId, runId, platform: artifact.platform, deviceId: outcome.device.id, deviceName: outcome.device.name, stack: artifact.source.stack, targetPath: run.targetPath, appRoot: artifact.source.root, artifactPath: artifact.path })
          } catch { /* live reload is a convenience: never fails a delivery */ }
        }
        try { deps.appPerf?.follow(outcome.device.id, runId) } catch { /* measuring never fails a delivery */ }
      }
      const temporary = temporarilySigned.delete(runId)
      const summary = devices.map((device) => `${platformName(device.platform)} on ${device.name}`).join(', ') + (temporary ? ' (temporary signing key)' : '')
      finish(runId, 'launched', { summary, devices, ...(temporary ? { temporarySigning: true } : {}) })
      return { outcome: 'launched', output: { summary, devices } }
    },
  }
}

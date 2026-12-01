/**
 * Composition of the Tapflow plugin for the server: real adapters bound to the app database, the
 * bundled Node, the terminal manager and the WS broadcast.
 */
import crypto from 'node:crypto'
import { getProjectSettings, type DbInstance } from '../../db'
import type { WsMessage } from '../../types'
import { resolveBundledNodeExe } from '../../path-resolver'
import { getTerminalManager } from '../terminals/runtime/terminal-manager'
import { createTapflowPlugin, type TapflowPlugin } from './application'
import type { ProcessRow, TapflowResourceRoot, TapflowStatus } from './domain'
import { createInstallation, createInstallerTerminal, createTapflowService, tapflowPaths } from './adapters/process'
import { createTapflowRelay } from './adapters/relay'
import { createTapflowStore } from './adapters/store'
import { createFootprintReader } from './adapters/footprint'
import { createEmulatorPrewarm, createSimulatorPrewarm, createTapflowDelivery, createTapflowDeviceList, ensureSimulatorBooted, runningEmulators, type ChoosableDevice } from './adapters/delivery'
import { createMobileBuilder, projectFilesAt } from './adapters/mobile-build'
import { createAndroidSigningService } from './adapters/android-signing-service'
import { createMobileTestHandlers } from './adapters/mobile-handlers'
import { createAppLogCapture, type AppLogCapture } from './adapters/app-log-capture'
import { createAppLogsService, type AppLogsService } from './adapters/app-logs-service'
import { createJsDevServers, type JsDevServers } from './adapters/js-dev-server'
import { createLiveReload, type LiveReload } from './adapters/live-reload'
import { createLiveReloadService } from './adapters/live-reload-service'
import { createDeviceControls, type DeviceControls } from './adapters/device-controls'
import { createDeviceControlsService } from './adapters/device-controls-service'
import { createAppPerf, type AppPerf } from './adapters/app-perf'
import { createAppDebugService } from './adapters/app-debug-service'
import { createMobileTests, createMobileTestSuitesStore, type MobileTests } from './adapters/mobile-tests'
import { createMobileTestsService } from './adapters/mobile-tests-service'
import { adbPath } from './adapters/android-toolchain'
/** Reading app logs from MCP tools (through the module's entry). */
export { appLogPageRequest } from './adapters/app-logs-service'
export { formatAppLogEntry, formatAppCrash, type AppLogEntry, type AppLogLevel } from './app-logs'
import { refreshMobileTestOffer, type MobileOfferEnv } from './adapters/mobile-offer'
/** Starting a mobile test and reading a run, for the in-app agent's MCP tool. */
export { mobileTestRunView, refreshMissionRunCard, startMobileTest } from './adapters/mobile-offer'
import { createMobileRunsStore, type MobileTestRun } from './adapters/mobile-runs-store'
import { mobileRunActivePid, mobileRunActivePids, mobileRunLine, mobileRunPid } from './adapters/mobile-run-process'
import { createSimulatorNames } from './adapters/simulator-names'
import { managedFlowParser } from './adapters/flows'
import { createFlowsService } from './adapters/flows-service'
import { observeDeliveries } from '../delivery/runtime/delivery-observers'
import { createDeviceWindows } from './adapters/device-window'
import { createTapflowSecrets } from './adapters/relay'
import { tapflowMcpServer } from './domain'
import { registerManagedMcpServer } from '../../external-mcp'
import { deviceTreePids, tapflowResourceRoots } from './domain'

/** Tapflow's own default port: a Tapflow the person runs themselves answers there. */
const TAPFLOW_OWN_PORT = 4000

let current: TapflowPlugin | null = null
let currentStore: ReturnType<typeof createTapflowStore> | null = null
let currentRelay: ReturnType<typeof createTapflowRelay> | null = null

const footprints = createFootprintReader()
const simulatorNames = createSimulatorNames()

/** The `tapflow` resource roots now: the service and each device, simulators by name. */
export function tapflowRoots(table: readonly ProcessRow[]): TapflowResourceRoot[] {
  return tapflowResourceRoots(table, tapflowServicePid(), simulatorNames.current())
}

/**
 * What a mission's Resources shows of Tapflow: the devices its mobile tests launched (matched by Tapflow
 * id, while they run), the build of a run in progress, and the Tapflow service while either is there.
 */
export function missionTapflowRoots(db: DbInstance, conversationId: string, table: readonly ProcessRow[]): Array<{ id: string; kind: 'mobile-device' | 'mobile-build' | 'tapflow-service'; label: string; pid: number; deviceId?: string; openRunId?: string }> {
  const runs = createMobileRunsStore(db).listForConversation(conversationId)
  if (!runs.length) return []
  const wanted = new Set<string>()
  const roots: Array<{ id: string; kind: 'mobile-device' | 'mobile-build' | 'tapflow-service'; label: string; pid: number; deviceId?: string; openRunId?: string }> = []
  for (const run of runs) {
    for (const device of Array.isArray(run.result?.devices) ? run.result.devices as Array<{ id?: unknown }> : []) if (typeof device.id === 'string') wanted.add(device.id.toUpperCase())
    if (run.state !== 'running') continue
    for (const id of Object.values(run.devices)) if (id) wanted.add(id.toUpperCase())
    const pid = mobileRunActivePid(run.runId)
    if (pid) roots.push({ id: `mobile-build:${run.runId}`, kind: 'mobile-build', label: 'Mobile build', pid })
  }
  const live = tapflowRoots(table)
  const devices = live.filter((root) => root.kind === 'device' && root.deviceId && wanted.has(root.deviceId.toUpperCase()))
  // The mission's latest launched run on each device (runs are newest first): Open shows that app.
  const launchedOn = (deviceId: string) => runs.find((run) => run.state === 'launched' && (Array.isArray(run.result?.devices) ? run.result.devices as Array<{ id?: unknown }> : []).some((d) => typeof d.id === 'string' && d.id.toUpperCase() === deviceId.toUpperCase()))?.runId
  for (const device of devices) {
    const openRunId = launchedOn(device.deviceId!)
    roots.unshift({ id: `mobile-device:${device.deviceId}`, kind: 'mobile-device', label: device.label, pid: device.pid, deviceId: device.deviceId, ...(openRunId ? { openRunId } : {}) })
  }
  const service = live.find((root) => root.kind === 'service')
  if (service && roots.length) roots.push({ id: 'tapflow-service', kind: 'tapflow-service', label: service.label, pid: service.pid })
  return roots
}

/** App flows (`.tapflow/flows/`): validated with the installed Tapflow's parser, run with its CLI. */
export const mobileFlows = createFlowsService({
  holdDevice: (deviceId) => tapflowDeviceWindows().hold(deviceId),
  appLogs: { mark: (deviceId, text) => appLogCapture().mark(deviceId, text), liveOn: (deviceId) => appLogCapture().liveOn(deviceId), read: (sessionId) => appLogCapture().read(sessionId) },
  loadParser: (() => { let parser: ReturnType<typeof managedFlowParser> | null = null; return () => (parser ??= managedFlowParser(tapflowPaths().toolsDir))() })(),
  runTarget: async () => {
    const target = managedTarget()
    if (!target || !(await managedAnswering(target.port))) return null
    const token = createTapflowSecrets(tapflowPaths().secretsDir).token()
    return token ? { nodePath: target.nodePath, tapflowCli: tapflowPaths().tapflowCli, port: target.port, token } : null
  },
})

/** Mobile test builds in progress (the app-wide Resources' Tapflow category). */
export function mobileBuildRoots(): Array<{ runId: string; pid: number }> {
  return mobileRunActivePids()
}

/** Conversations with a mobile test building or installing (the mission resource recorder samples them). */
export function missionsWithRunningMobileTests(db: DbInstance): string[] {
  try { return createMobileRunsStore(db).runningConversations() } catch { return [] }
}

/**
 * The process table with each Tapflow device's processes measured by physical footprint instead of RSS
 * (RSS counts a simulator's shared memory once per process): `rssBytes` becomes the part in RAM and
 * `swappedBytes` the part compressed or swapped out. Unchanged when no device runs.
 */
export function withDeviceFootprints<Row extends { pid: number; ppid: number; command: string; rssBytes: number; swappedBytes?: number }>(table: Row[]): Row[] {
  const pids = deviceTreePids(table, tapflowRoots(table))
  if (!pids.length) return table
  const known = footprints.current(pids)
  if (!known.size) return table
  return table.map((row) => {
    const memory = known.get(row.pid)
    return memory ? { ...row, rssBytes: Math.max(0, memory.footprint - memory.compressed), swappedBytes: memory.compressed } : row
  })
}

/** The supervised Tapflow service pid, or null (resource metering and the worktree reaper's protected roots). */
export function tapflowServicePid(): number | null {
  return current?.servicePid() ?? null
}

export function createTapflowRuntime(deps: { db: DbInstance; broadcast: (message: { type: 'plugin.tapflow_status'; status: TapflowStatus }) => void }): TapflowPlugin {
  const paths = tapflowPaths()
  const relay = createTapflowRelay({ secretsDir: paths.secretsDir })
  const store = createTapflowStore(deps.db)
  currentStore = store
  currentRelay = relay
  current = createTapflowPlugin({
    host: { platform: process.platform, arch: process.arch },
    store,
    installation: createInstallation({ paths, bundledNode: resolveBundledNodeExe }),
    installer: createInstallerTerminal({ paths, terminals: getTerminalManager }),
    service: createTapflowService({ paths }),
    relay,
    externalRelayAnswering: () => relay.answering(TAPFLOW_OWN_PORT),
    onChange: (status) => deps.broadcast({ type: 'plugin.tapflow_status', status }),
  })
  // Mission agents get Tapflow's MCP (devices, screenshots, UI tree, taps) while Specrails runs Tapflow.
  registerManagedMcpServer(() => {
    const state = store.read()
    const token = createTapflowSecrets(paths.secretsDir).token()
    if (!current?.servicePid() || !state.nodePath || !token) return null
    return tapflowMcpServer({ nodePath: state.nodePath, toolsDir: paths.toolsDir, port: state.port, token })
  })
  // "Test in Mobile Device" follows every delivery change (an offer card in the mission).
  observeDeliveries((ctx, deliveryId) => { void refreshMobileTestOffer(ctx, deliveryId, mobileOfferEnv) })
  return current
}

/** Tapflow is installed on a supported machine (a mobile test can run, or be started once it is on). */
export async function tapflowReady(): Promise<boolean> {
  const phase = current ? (await current.status()).phase : 'not-installed'
  return phase !== 'unsupported' && phase !== 'not-installed' && phase !== 'installing'
}

export const mobileOfferEnv: MobileOfferEnv = {
  tapflowReady,
  devices: () => tapflowDevices(),
  // Followed in a mission's Processes only while Specrails runs the service (it writes this log).
  serviceLog: () => (currentStore?.read()?.installedVersion ? tapflowPaths().serviceLog : null),
  releaseDevice: (target, now) => (now ? tapflowDeviceWindows().shutdownNow(target) : tapflowDeviceWindows().release(target)),
  signing: createAndroidSigningService({ files: projectFilesAt }),
  gradleProperties: (targetPath) => createMobileBuilder().gradleProperties(targetPath),
}

let deviceWindowsInstance: ReturnType<typeof createDeviceWindows> | null = null
/** Device windows (tickets, the signed-in redirect, release on close), bound to the managed install. */
/** The Test in Mobile Device that last launched an app on a device, to open it again (Resources ▸ Open). */
export interface DeviceOpenRun { projectId: string; runId: string; platform: 'ios' | 'android' }

/**
 * The latest launched run, among the given projects, that put an app on `deviceId` (simulator UDID or
 * `avd:<name>`), or null when no mobile test of Specrails used that device.
 */
export function latestRunOnDevice(projects: ReadonlyArray<{ projectId: string; db: DbInstance }>, deviceId: string): DeviceOpenRun | null {
  const wanted = deviceId.toUpperCase()
  let best: (DeviceOpenRun & { at: string }) | null = null
  for (const { projectId, db } of projects) {
    let rows: Array<{ run_id: string; result: string | null; updated_at: string }> = []
    try { rows = db.prepare("SELECT run_id, result, updated_at FROM mobile_test_runs WHERE state = 'launched' ORDER BY updated_at DESC LIMIT 50").all() as typeof rows } catch { continue }
    for (const row of rows) {
      let devices: Array<{ id?: unknown; platform?: unknown }> = []
      try { devices = (JSON.parse(row.result ?? '{}') as { devices?: typeof devices }).devices ?? [] } catch { continue }
      const device = devices.find((d) => typeof d.id === 'string' && d.id.toUpperCase() === wanted && (d.platform === 'ios' || d.platform === 'android'))
      if (!device) continue
      if (!best || row.updated_at > best.at) best = { projectId, runId: row.run_id, platform: device.platform as 'ios' | 'android', at: row.updated_at }
      break
    }
  }
  return best ? { projectId: best.projectId, runId: best.runId, platform: best.platform } : null
}

/**
 * Shuts down a simulator/emulator Tapflow runs now (Resources ▸ Shut down, e.g. one with a leaking process).
 * Only a device among the live Tapflow roots of `table`; Tapflow boots it again on the next mobile test.
 */
export async function shutdownTapflowDevice(table: readonly ProcessRow[], deviceId: string): Promise<{ ok: true; name: string } | { ok: false; status: number; error: string }> {
  const device = tapflowRoots(table).find((root) => root.kind === 'device' && root.deviceId?.toUpperCase() === deviceId.toUpperCase())
  if (!device?.deviceId) return { ok: false, status: 404, error: 'No simulator or emulator with that id is running under Tapflow.' }
  const platform = device.deviceId.startsWith('avd:') ? 'android' as const : 'ios' as const
  await tapflowDeviceWindows().shutdownNow({ deviceId: device.deviceId, platform, name: device.label, sessionId: '', buildId: 0 })
  return { ok: true, name: device.label }
}

export function tapflowDeviceWindows(): ReturnType<typeof createDeviceWindows> {
  deviceWindowsInstance ??= createDeviceWindows({
    secretsDir: tapflowPaths().secretsDir,
    port: () => { const state = currentStore?.read(); return state?.installedVersion ? state.port : null },
  })
  return deviceWindowsInstance
}

/** Where the managed Tapflow answers, for delivery and the device list. */
const managedTarget = () => {
  const state = currentStore?.read()
  return state?.installedVersion && state.nodePath ? { port: state.port, nodePath: state.nodePath } : null
}
const managedAnswering = (port: number) => currentRelay?.answering(port) ?? Promise.resolve(false)

/** Host-task handlers of `factory:mobile-test` for one project database. */
/** Each project's WS broadcast, for its app log sessions (a session names its project). */
const appLogBroadcasts = new Map<string, (message: WsMessage) => void>()
let appLogCaptureInstance: AppLogCapture | null = null
/** The app log recorder (one per server: sessions are per device, each names its project). */
export function appLogCapture(): AppLogCapture {
  appLogCaptureInstance ??= createAppLogCapture({
    onEvent: ({ type, meta }) => {
      try {
        appLogBroadcasts.get(meta.projectId)?.({ type: `mobile_logs.${type}`, projectId: meta.projectId, sessionId: meta.sessionId, runId: meta.runId, ...(meta.crash ? { crashed: true } : {}) } as unknown as WsMessage)
      } catch { /* advisory */ }
    },
  })
  return appLogCaptureInstance
}

/**
 * The app log session an agent or a card means: the one named, the run's (its device on `platform`, else the first
 * with a log), or the newest run of the mission that has one.
 */
export function mobileLogSession(db: DbInstance, input: { sessionId?: string; runId?: string; platform?: 'ios' | 'android'; conversationId?: string | null }): { ok: true; sessionId: string; runId: string | null } | { ok: false; error: string } {
  if (input.sessionId) return { ok: true, sessionId: input.sessionId, runId: input.runId ?? null }
  const store = createMobileRunsStore(db)
  const sessionOf = (run: MobileTestRun | null) => {
    const devices = Array.isArray(run?.result?.devices) ? run!.result!.devices as Array<{ platform?: string; logSessionId?: unknown }> : []
    const device = devices.find((candidate) => typeof candidate.logSessionId === 'string' && (!input.platform || candidate.platform === input.platform))
    return typeof device?.logSessionId === 'string' ? device.logSessionId : null
  }
  if (input.runId) {
    const run = store.get(input.runId)
    if (!run) return { ok: false, error: 'No mobile test run with that id in this project.' }
    const sessionId = sessionOf(run)
    return sessionId ? { ok: true, sessionId, runId: run.runId } : { ok: false, error: run.state === 'running' ? 'The app is not running yet: wait for the run to launch it.' : 'This run recorded no app log (it did not launch the app).' }
  }
  for (const run of input.conversationId ? store.listForConversation(input.conversationId) : []) {
    const sessionId = sessionOf(run)
    if (sessionId) return { ok: true, sessionId, runId: run.runId }
  }
  return { ok: false, error: 'No app log yet: run the app with mobile_test first.' }
}

/** A booted iPhone simulator for device tests (a booted one first, else the newest available iPhone, booted now). */
async function iosTestDevice(): Promise<string | null> {
  const { execFile } = await import('node:child_process')
  const listed = await new Promise<string>((resolve, reject) => execFile('xcrun', ['simctl', 'list', 'devices', 'available', '-j'], { timeout: 20_000, maxBuffer: 16 * 1024 * 1024 }, (err, stdout) => (err ? reject(err) : resolve(stdout))))
  const runtimes = (JSON.parse(listed) as { devices?: Record<string, Array<{ udid: string; name: string; state: string }>> }).devices ?? {}
  const phones = Object.entries(runtimes).filter(([runtime]) => /iOS/.test(runtime)).sort(([a], [b]) => b.localeCompare(a, undefined, { numeric: true }))
    .flatMap(([, devices]) => devices.filter((device) => /^iPhone/.test(device.name)))
  const device = phones.find((candidate) => candidate.state === 'Booted') ?? phones[0]
  if (!device) return null
  await ensureSimulatorBooted(device.udid)
  return device.udid
}

/** A running Android emulator's adb serial for device tests (one started through Tapflow when none runs). */
async function androidTestDevice(): Promise<string | null> {
  const running = await runningEmulators().catch(() => [])
  if (running[0]) return running[0].serial
  await createEmulatorPrewarm({ paths: tapflowPaths(), target: managedTarget, answering: managedAnswering })().catch(() => null)
  const { execFile } = await import('node:child_process')
  for (let waited = 0; waited < 180_000; waited += 3_000) {
    const serial = (await runningEmulators().catch(() => []))[0]?.serial
    if (serial) {
      const booted = await new Promise<string>((resolve) => execFile(adbPath(), ['-s', serial, 'shell', 'getprop', 'sys.boot_completed'], { timeout: 10_000 }, (_err, stdout) => resolve(String(stdout ?? '').trim())))
      if (booted === '1') return serial
    }
    await new Promise((resolve) => setTimeout(resolve, 3_000))
  }
  return null
}

let mobileTestsInstance: MobileTests | null = null
function mobileTestsRunner(): MobileTests {
  mobileTestsInstance ??= createMobileTests({ builder: createMobileBuilder(), device: { ios: iosTestDevice, android: androidTestDevice }, holdDevice: (deviceId) => tapflowDeviceWindows().hold(deviceId) })
  return mobileTestsInstance
}
/** The app's own tests (XCTest, Gradle, Flutter, Jest): routes and MCP. */
export const mobileTests = createMobileTestsService(mobileTestsRunner)

let jsDevServersInstance: JsDevServers | null = null
/** Metro for React Native and Expo apps (one per server: it owns the devices' port). */
export function jsDevServers(): JsDevServers {
  jsDevServersInstance ??= createJsDevServers()
  return jsDevServersInstance
}

let liveReloadInstance: LiveReload | null = null
/** Live reload of the apps runs launched (Fast Refresh, Flutter hot reload, native rebuild and relaunch). */
export function liveReload(): LiveReload {
  liveReloadInstance ??= createLiveReload({
    logMessages: (deviceId) => {
      const live = appLogCapture().liveOn(deviceId)
      const session = live ? appLogCapture().read(live.sessionId) : null
      // Only what a reload looks for (the app's VM service), newest last.
      return session ? session.entries.filter((entry) => entry.m.includes('Dart VM service')).map((entry) => entry.m) : null
    },
    mark: (deviceId, text) => { appLogCapture().mark(deviceId, text) },
    consoleLaunch: (deviceId) => appLogCapture().consoleLaunch(deviceId),
    metroServes: (root) => jsDevServers().running()?.root === root,
    metroReload: () => jsDevServers().reload(),
    rebuild: async (target, log) => {
      const outcome = await createMobileBuilder()(target.targetPath, [target.platform], log)
      if (outcome.outcome !== 'built') return { ok: false, detail: outcome.detail }
      const artifact = outcome.artifacts.find((candidate) => candidate.platform === target.platform)
      return artifact ? { ok: true, artifactPath: artifact.path } : { ok: false, detail: 'The build produced no app for this device.' }
    },
    log: (deviceId, line) => {
      const runId = liveReloadInstance?.target(deviceId)?.runId
      if (runId) mobileRunLine(runId, line)
    },
    onChanged: (view) => {
      try { appLogBroadcasts.get(view.projectId)?.({ type: 'mobile_reload.changed', projectId: view.projectId, runId: view.runId, deviceId: view.deviceId, view } as unknown as WsMessage) } catch { /* advisory */ }
    },
  })
  return liveReloadInstance
}

/** Live reload for routes and MCP. */
export const liveReloadService = createLiveReloadService(liveReload)

let appPerfInstance: AppPerf | null = null
/** CPU and memory of each launched app, sampled from the process its log capture follows. */
export function appPerf(): AppPerf {
  appPerfInstance ??= createAppPerf({ appOn: (deviceId) => appLogCapture().appOn(deviceId) })
  return appPerfInstance
}
/** The app's performance and (iOS) network requests, for routes and MCP. */
export const appDebugService = createAppDebugService({ perf: appPerf, logs: appLogCapture })

let deviceControlsInstance: DeviceControls | null = null
/** Location, deep links, push, permissions, appearance, biometrics and network of a run's device. */
export const deviceControlsService = createDeviceControlsService(() => {
  deviceControlsInstance ??= createDeviceControls({ mark: (deviceId, text) => { appLogCapture().mark(deviceId, text) }, captureConsole: (deviceId) => appLogCapture().captureConsole(deviceId) })
  return deviceControlsInstance
})

let appLogsServiceInstance: AppLogsService | null = null
/** Reading app log sessions (routes, MCP). */
export function appLogsService(): AppLogsService {
  appLogsServiceInstance ??= createAppLogsService(appLogCapture())
  return appLogsServiceInstance
}

export function createMobileTestHandlersFor(db: DbInstance, onFinished?: (runId: string) => void, project?: { id: string; broadcast: (message: WsMessage) => void }) {
  if (project) appLogBroadcasts.set(project.id, project.broadcast)
  // A test run the last server left running never finishes: say so instead of waiting on it.
  try { createMobileTestSuitesStore(db).settleInterrupted() } catch { /* a database without the table yet */ }
  return createMobileTestHandlers({
    appLogs: appLogCapture(),
    jsDevServers: jsDevServers(),
    liveReload: liveReload(),
    appPerf: appPerf(),
    store: createMobileRunsStore(db),
    build: createMobileBuilder(),
    gradleProperties: () => getProjectSettings(db).mobileGradleProperties,
    deliver: createTapflowDelivery({
      paths: tapflowPaths(), target: managedTarget, answering: managedAnswering, holdDevice: (deviceId) => tapflowDeviceWindows().hold(deviceId),
      // The device's window in the app holds its only Tapflow session: the app closes it (the launched run opens it again).
      ...(project ? { freeDevice: (deviceId: string) => project.broadcast({ type: 'mobile_test.device_busy', projectId: project.id, deviceId, holdId: crypto.randomUUID() } as never) } : {}),
    }),
    prewarmIos: createSimulatorPrewarm({ paths: tapflowPaths(), target: managedTarget, answering: managedAnswering }),
    prewarmAndroid: createEmulatorPrewarm({ paths: tapflowPaths(), target: managedTarget, answering: managedAnswering }),
    onFinished,
    watch: { line: mobileRunLine, pid: mobileRunPid },
  })
}

/** The devices a run can be pointed at, while Tapflow is on (null otherwise). */
export function tapflowDevices(): Promise<ChoosableDevice[] | null> {
  return createTapflowDeviceList({ paths: tapflowPaths(), target: managedTarget, answering: managedAnswering })()
}

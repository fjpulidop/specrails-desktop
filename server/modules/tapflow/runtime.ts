/**
 * Composition of the Tapflow plugin for the server: real adapters bound to the app database, the
 * bundled Node, the terminal manager and the WS broadcast.
 */
import type { DbInstance } from '../../db'
import { resolveBundledNodeExe } from '../../path-resolver'
import { getTerminalManager } from '../terminals/runtime/terminal-manager'
import { createTapflowPlugin, type TapflowPlugin } from './application'
import type { ProcessRow, TapflowResourceRoot, TapflowStatus } from './domain'
import { createInstallation, createInstallerTerminal, createTapflowService, tapflowPaths } from './adapters/process'
import { createTapflowRelay } from './adapters/relay'
import { createTapflowStore } from './adapters/store'
import { createFootprintReader } from './adapters/footprint'
import { createEmulatorBoot, ensureSimulatorBooted, runningEmulators } from './adapters/devices'
import { createMobileBuilder } from './adapters/mobile-build'
import { createMobileTests, type MobileTests } from './adapters/mobile-tests'
import { createMobileTestsService } from './adapters/mobile-tests-service'
import { adbPath } from './adapters/android-toolchain'
import { createSimulatorNames } from './adapters/simulator-names'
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
function tapflowServicePid(): number | null {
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
  return current
}

let deviceWindowsInstance: ReturnType<typeof createDeviceWindows> | null = null

/**
 * Shuts down a simulator/emulator Tapflow runs now (Resources ▸ Shut down, e.g. one with a leaking process).
 * Only a device among the live Tapflow roots of `table`; Tapflow boots it again when something needs it.
 */
export async function shutdownTapflowDevice(table: readonly ProcessRow[], deviceId: string): Promise<{ ok: true; name: string } | { ok: false; status: number; error: string }> {
  const device = tapflowRoots(table).find((root) => root.kind === 'device' && root.deviceId?.toUpperCase() === deviceId.toUpperCase())
  if (!device?.deviceId) return { ok: false, status: 404, error: 'No simulator or emulator with that id is running under Tapflow.' }
  const platform = device.deviceId.startsWith('avd:') ? 'android' as const : 'ios' as const
  await tapflowDeviceWindows().shutdownNow({ deviceId: device.deviceId, platform, name: device.label, sessionId: '', buildId: 0 })
  return { ok: true, name: device.label }
}

/** Device windows (tickets, the signed-in redirect, release on close), bound to the managed install. */
export function tapflowDeviceWindows(): ReturnType<typeof createDeviceWindows> {
  deviceWindowsInstance ??= createDeviceWindows({
    secretsDir: tapflowPaths().secretsDir,
    port: () => { const state = currentStore?.read(); return state?.installedVersion ? state.port : null },
  })
  return deviceWindowsInstance
}

/** Where the managed Tapflow answers, to start an emulator through it. */
const managedTarget = () => {
  const state = currentStore?.read()
  return state?.installedVersion && state.nodePath ? { port: state.port, nodePath: state.nodePath } : null
}
const managedAnswering = (port: number) => currentRelay?.answering(port) ?? Promise.resolve(false)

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
  await createEmulatorBoot({ paths: tapflowPaths(), target: managedTarget, answering: managedAnswering })().catch(() => null)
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

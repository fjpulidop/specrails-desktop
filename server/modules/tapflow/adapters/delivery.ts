/**
 * Puts a built app on a Tapflow device: upload the build to the relay (REST, the PAT Specrails created),
 * then one MCP session (`tapflow-mcp`, stdio) to pick a device, boot it if needed, install and launch.
 * The session is ALWAYS disconnected: Tapflow never releases a session left connected (spike, 2026-11-28).
 */
import { execFile } from 'node:child_process'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { buildRefusalMessage, formatBytes, pickDevice, simulatorAppZipArgs, zipLevelFor, type MobilePlatform, type TapflowDevice } from '../mobile-project'
import { adbPath } from './android-toolchain'
import { installConflict, installConflictMessage, isPackageName, lockedDeviceMessage, noLaunchableActivity, userLocked, type InstallConflict } from '../android-install'
import { createTapflowSecrets } from './relay'
import type { TapflowPaths } from './process'

/** Milliseconds per delivery phase (zip, upload, connect, boot, install, launch…), for the run's record. */
export type PhaseTimings = Record<string, number>

export type DeliveryOutcome = (
  | { outcome: 'launched'; device: { id: string; name: string; platform: MobilePlatform }; buildId: number; sessionId: string; watchUrl: string | null; logSessionId?: string }
  | { outcome: 'unavailable'; detail: string }
  | { outcome: 'failed'; detail: string; /** An installed app is in the way: the person can have it removed. */ conflict?: InstallConflict & { device: string }; /** The app is installed on a locked device: the person opens it, unlocks it and runs again. */ locked?: { id: string; name: string; platform: MobilePlatform; sessionId: string; buildId: number } }
) & { timings?: PhaseTimings }

export interface DeliveryRequest {
  artifactPath: string
  platform: MobilePlatform
  /** The Tapflow device the person chose; otherwise (or when it is gone) the usual pick. */
  deviceId?: string
  log: (line: string) => void
  signal?: AbortSignal
  /** Installed packages the person agreed to remove from the device when they are in the way of the install. */
  uninstall?: readonly string[]
  /** Right before launch, on the device the app is installed on: start recording its log; the session id, or null. */
  beforeLaunch?: (device: { id: string; name: string }) => Promise<string | null>
}

/** The MCP calls delivery needs, so the flow is testable without Tapflow. */
export interface TapflowTools {
  call(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<{ text: string; isError: boolean }>
  close(): Promise<void>
}

/**
 * Tapflow listed the device as booted but it is going down (its window's grace shutdown, another tool) or gone:
 * `simctl` "current state: Shutting Down" / "Shutdown" / "Invalid device state" (CoreSimulator died while the
 * device came up), `adb` "device 'emulator-5554' not found" / offline.
 */
const DEVICE_GONE = /current state: Shut|Shutting Down|Unable to lookup in current state|Invalid device state|server died|device '[^']*' not found|device offline|no devices\/emulators found/i

/**
 * An iOS simulator is Booted before Specrails installs on it: Tapflow's own view can be stale after the device
 * was shut down outside it (its window's grace shutdown, another tool), and its `boot_device` then returns at
 * once without booting. Waits out "Shutting Down", boots, and waits until the simulator finished booting.
 */
export async function ensureSimulatorBooted(udid: string, run: (args: string[], timeoutMs: number) => Promise<string> = xcrun): Promise<'booted' | 'started'> {
  const state = async () => {
    const listed = JSON.parse(await run(['simctl', 'list', 'devices', '-j'], 20_000)) as { devices?: Record<string, Array<{ udid: string; state: string }>> }
    for (const devices of Object.values(listed.devices ?? {})) for (const device of devices) if (device.udid.toUpperCase() === udid.toUpperCase()) return device.state
    return null
  }
  let current = await state()
  if (current === 'Booted') return 'booted'
  for (let waited = 0; current === 'Shutting Down' && waited < 30_000; waited += 1_000) {
    await new Promise((resolve) => setTimeout(resolve, 1_000))
    current = await state()
  }
  if (current !== 'Booted') await run(['simctl', 'boot', udid], 60_000).catch((err: Error) => { if (!/current state: Booted/i.test(err.message)) throw err })
  await run(['simctl', 'bootstatus', udid, '-b'], 180_000)
  return 'started'
}

function xcrun(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile('xcrun', args, { timeout: timeoutMs, maxBuffer: 16 * 1024 * 1024 }, (err, stdout, stderr) => (err ? reject(new Error(`${err.message}\n${stderr}`)) : resolve(stdout)))
  })
}

/**
 * The first install after a simulator boots costs 8–30 s (its installer services starting), every later one under
 * 1 s, whichever app it is. Measured on iOS 26.4: an install of an empty bundle, which the simulator refuses, starts
 * them as well, and leaves a placeholder icon that the uninstall right after removes. So the prewarm, while the app
 * still compiles, makes that first request with a stub (`sh.specrails.warmup`) and the delivery's install is fast.
 */
const WARMUP_BUNDLE_ID = 'sh.specrails.warmup'
export async function warmSimulatorInstaller(udid: string, run: (args: string[], timeoutMs: number) => Promise<string> = xcrun): Promise<void> {
  const dir = fs.mkdtempSync(path.join(os.tmpdir(), 'specrails-warmup-'))
  try {
    const app = path.join(dir, 'SpecrailsWarmup.app')
    fs.mkdirSync(app)
    fs.writeFileSync(path.join(app, 'Info.plist'), `<?xml version="1.0" encoding="UTF-8"?>
<!DOCTYPE plist PUBLIC "-//Apple//DTD PLIST 1.0//EN" "http://www.apple.com/DTDs/PropertyList-1.0.dtd">
<plist version="1.0"><dict>
<key>CFBundleIdentifier</key><string>${WARMUP_BUNDLE_ID}</string>
<key>CFBundleExecutable</key><string>SpecrailsWarmup</string>
<key>CFBundleName</key><string>SpecrailsWarmup</string>
<key>CFBundlePackageType</key><string>APPL</string>
<key>CFBundleVersion</key><string>1</string>
<key>CFBundleShortVersionString</key><string>1.0</string>
<key>CFBundleSupportedPlatforms</key><array><string>iPhoneSimulator</string></array>
</dict></plist>
`)
    await run(['simctl', 'install', udid, app], 120_000).catch(() => undefined)
  } finally {
    await run(['simctl', 'uninstall', udid, WARMUP_BUNDLE_ID], 30_000).catch(() => undefined)
    fs.rmSync(dir, { recursive: true, force: true })
  }
}

/** Tapflow allows one session per device: `connect_device` answers this while another one has it. */
const SESSION_BUSY = /session-busy|Session busy/i

export interface DeliveryDeps {
  /** An iOS simulator is booted before installing (`ensureSimulatorBooted`; tests replace it). */
  ensureBooted?: (deviceId: string) => Promise<'booted' | 'started'>
  /** iOS prewarm: start the simulator's installer services after booting it (`warmSimulatorInstaller`). */
  warmInstaller?: (udid: string) => Promise<void>
  /** Keeps the device booted while a delivery uses it (cancels a pending shutdown of its closed window). */
  holdDevice?: (deviceId: string) => { release: () => void }
  /**
   * Whether an Android emulator (its AVD name) is really running, from adb; null when adb cannot tell. Tapflow's
   * view stays "booted" after an emulator was shut down outside a session (its window, Resources).
   */
  emulatorRunning?: (avdName: string) => Promise<boolean | null>
  /** Removes an app from an Android emulator (its AVD name), through adb; an error's text, or null when removed. */
  uninstallApp?: (avdName: string, packageName: string) => Promise<string | null>
  /** Whether an Android emulator (its AVD name) is still locked since it booted, from adb; null when adb cannot tell. */
  deviceLocked?: (avdName: string) => Promise<boolean | null>
  /** Asks the app to close its window of a device (Tapflow allows one session per device, and the window is one). */
  freeDevice?: (deviceId: string) => void
  /** How long a device held by another session is waited for after asking for it (tests shorten it). */
  busyTimeoutMs?: number
  /** Tests: the wait before booting a device that was going down. */
  recoverDelayMs?: number
  paths: TapflowPaths
  /** The relay port and the Node that runs Tapflow, from the plugin state; null when Tapflow is not ready. */
  target: () => { port: number; nodePath: string } | null
  answering: (port: number) => Promise<boolean>
  upload?: (port: number, token: string, file: string) => Promise<number>
  openTools?: (opts: { nodePath: string; mcpServer: string; port: number; token: string }) => Promise<TapflowTools>
  zipApp?: (appDir: string, zipFile: string, level: number) => Promise<void>
  /** The size of an app's files, to decide whether its zip is compressed (tests give a size). */
  appBytes?: (appDir: string) => Promise<number>
  /** Waiting out a busy Mac (tests shorten it). */
  sleep?: (ms: number) => Promise<void>
  now?: () => number
  admissionTimeoutMs?: number
}

/**
 * Tapflow's relay refuses a session while the Mac is busy rather than broken: CPU or memory over its limit
 * (Specrails runs it at 90 %; right after a build, with a simulator still settling, the CPU often is), another boot in progress, every automation device in
 * use, or critical memory pressure. Its own runner waits those out (flow-runner `retryAdmission`: 5 s doubling
 * to 30 s), letting go of the session before each wait; so does Specrails.
 */
const ADMISSION_REFUSAL = /agent-resources-exhausted|agent resources exhausted|host-booting|host-at-capacity|host-memory-critical/i
const ADMISSION_TIMEOUT_MS = 4 * 60_000
const busyReason = (text: string) => /exhausted/i.test(text) ? 'your Mac is over Tapflow\'s CPU or memory limit (90 % unless set otherwise), usual right after a build while the simulator settles'
  : /booting/i.test(text) ? 'another device is booting'
  : /capacity/i.test(text) ? 'every automation device is in use'
  : 'memory pressure is critical'

export const zipWithDitto = (appDir: string, zipFile: string, level = 0) => new Promise<void>((resolve, reject) => {
  // Compressing a large app takes longer than storing it (13 s for 525 MB at level 6): more room than a stored zip.
  execFile('ditto', simulatorAppZipArgs(appDir, zipFile, level), { timeout: level ? 300_000 : 120_000 }, (err) => (err ? reject(err) : resolve()))
})

/** The bytes of the files under a folder (symlinks counted as links, not followed); 0 for what cannot be read. */
export async function directoryBytes(dir: string): Promise<number> {
  let total = 0
  let entries: fs.Dirent[] = []
  try { entries = await fs.promises.readdir(dir, { withFileTypes: true }) } catch { return 0 }
  for (const entry of entries) {
    const full = path.join(dir, entry.name)
    if (entry.isDirectory()) total += await directoryBytes(full)
    else { try { total += (await fs.promises.lstat(full)).size } catch { /* gone */ } }
  }
  return total
}

async function uploadBuild(port: number, token: string, file: string): Promise<number> {
  const form = new FormData()
  form.append('file', await fs.openAsBlob(file), path.basename(file))
  const res = await fetch(`http://127.0.0.1:${port}/api/v1/builds`, { method: 'POST', headers: { authorization: `Bearer ${token}` }, body: form, signal: AbortSignal.timeout(300_000) })
  const body = await res.json().catch(() => ({})) as { id?: unknown; error?: unknown }
  if (res.status !== 201 || typeof body.id !== 'number') {
    let bytes: number | null = null
    try { bytes = fs.statSync(file).size } catch { /* the message says "too large" */ }
    throw new Error(buildRefusalMessage(path.basename(file), bytes, res.status, typeof body.error === 'string' ? body.error : null))
  }
  return body.id
}

async function openTapflowTools(opts: { nodePath: string; mcpServer: string; port: number; token: string }): Promise<TapflowTools> {
  // Loaded on first use, never at server start: a static import of the SDK client at module load changed
  // the bundle's init order and zod's `custom()` ran before its classes existed (the sidecar crashed).
  const [{ Client }, { StdioClientTransport }] = await Promise.all([
    import('@modelcontextprotocol/sdk/client/index.js'),
    import('@modelcontextprotocol/sdk/client/stdio.js'),
  ])
  const client = new Client({ name: 'specrails', version: '1' })
  await client.connect(new StdioClientTransport({
    command: opts.nodePath, args: [opts.mcpServer], stderr: 'ignore',
    env: { PATH: process.env.PATH ?? '/usr/bin:/bin', HOME: process.env.HOME ?? '', TAPFLOW_RELAY_URL: `ws://127.0.0.1:${opts.port}`, TAPFLOW_TOKEN: opts.token },
  }))
  return {
    call: async (name, args, timeoutMs = 300_000) => {
      const result = await client.callTool({ name, arguments: args }, undefined, { timeout: timeoutMs })
      const text = ((result.content ?? []) as Array<{ type: string; text?: string }>).filter((part) => part.type === 'text').map((part) => part.text ?? '').join('\n')
      return { text, isError: result.isError === true }
    },
    close: () => client.close(),
  }
}

/** A device the person can choose for a run (Loops ▸ Test in Mobile Device). */
export interface ChoosableDevice { id: string; name: string; platform: MobilePlatform; booted: boolean }

/**
 * The devices Tapflow offers, while it is on: one `list_devices` call (it connects to nothing, so no
 * device is held). Null when Tapflow is off or does not answer: the run then lets Tapflow pick.
 */
export function createTapflowDeviceList(deps: Pick<DeliveryDeps, 'paths' | 'target' | 'answering' | 'openTools'>) {
  const openTools = deps.openTools ?? openTapflowTools
  return async function listDevices(): Promise<ChoosableDevice[] | null> {
    const target = deps.target()
    if (!target || !(await deps.answering(target.port))) return null
    const token = createTapflowSecrets(deps.paths.secretsDir).token()
    if (!token) return null
    const tools = await openTools({ nodePath: target.nodePath, mcpServer: path.join(deps.paths.toolsDir, 'node_modules', '@tapflowio', 'mcp-server', 'dist', 'index.js'), port: target.port, token })
    try {
      const listed = await tools.call('list_devices', {}, 30_000)
      if (listed.isError) return null
      const agents = JSON.parse(listed.text) as Array<{ devices?: TapflowDevice[] }>
      return agents.flatMap((agent) => agent.devices ?? [])
        .filter((device): device is TapflowDevice & { platform: MobilePlatform } => device.platform === 'ios' || device.platform === 'android')
        .map((device) => ({ id: device.id, name: device.name, platform: device.platform, booted: /booted/i.test(device.status) }))
    } catch {
      return null
    } finally {
      void tools.close().catch(() => undefined)
    }
  }
}

/**
 * Starts the iOS simulator a delivery will use while the app still builds, so booting and the simulator settling
 * and its installer warming up (`warmSimulatorInstaller`) overlap the compile. The same pick as the delivery; never fails.
 */
export function createSimulatorPrewarm(deps: Pick<DeliveryDeps, 'paths' | 'target' | 'answering' | 'openTools' | 'ensureBooted' | 'warmInstaller'>) {
  const list = createTapflowDeviceList(deps)
  return async function prewarm(preferredId?: string): Promise<string | null> {
    try {
      const devices = await list()
      if (!devices) return null
      const device = pickDevice(devices.map((d) => ({ id: d.id, name: d.name, platform: d.platform, status: d.booted ? 'Booted' : 'Shutdown', sessionId: '' })), 'ios', preferredId)
      if (!device) return null
      // Only a boot of ours: an installer already serving (a running simulator) has nothing to warm.
      if (await (deps.ensureBooted ?? ensureSimulatorBooted)(device.id) === 'started') await (deps.warmInstaller ?? warmSimulatorInstaller)(device.id).catch(() => undefined)
      return device.id
    } catch { return null }
  }
}

/**
 * Boots the Android emulator a delivery will use while the app builds (an emulator takes ~17 s; a Gradle build
 * of a known app a few). Through Tapflow (it owns emulators): join, boot, leave. Never fails a run: a refusal
 * (a busy Mac during the build) leaves the boot to the delivery.
 */
/** The AVD names of the emulators adb sees running (`adb devices`, then `emu avd name` for each). */
export async function runningEmulators(run: (args: string[], timeoutMs: number) => Promise<string> = adb): Promise<Array<{ serial: string; name: string }>> {
  const serials = (await run(['devices'], 10_000)).split('\n').map((line) => line.trim().split(/\s+/)).filter(([serial, state]) => serial?.startsWith('emulator-') && state === 'device').map(([serial]) => serial!)
  const named = await Promise.all(serials.map(async (serial) => ({ serial, name: await run(['-s', serial, 'emu', 'avd', 'name'], 10_000).then((out) => out.split('\n')[0]?.trim() ?? '').catch(() => '') })))
  return named.filter((emulator) => emulator.name)
}

/** The AVD names of the emulators adb sees running. */
export async function runningAvdNames(run: (args: string[], timeoutMs: number) => Promise<string> = adb): Promise<string[]> {
  return (await runningEmulators(run)).map((emulator) => emulator.name)
}

function adb(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(adbPath(), args, { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

/** Default `uninstallApp`: `adb -s <serial> uninstall <package>` on the running emulator of that AVD. */
export async function uninstallByAdb(avdName: string, packageName: string, run: (args: string[], timeoutMs: number) => Promise<string> = adb): Promise<string | null> {
  if (!isPackageName(packageName)) return 'not a package name'
  try {
    const serial = (await runningEmulators(run)).find((emulator) => emulator.name === avdName)?.serial
    if (!serial) return 'the emulator is not running'
    const out = await run(['-s', serial, 'uninstall', packageName], 60_000)
    return /Success/.test(out) ? null : (out.trim().split('\n').pop() || 'adb did not confirm it')
  } catch (err) {
    return (err as Error).message.split('\n')[0] ?? 'adb failed'
  }
}

/** Default `deviceLocked`: `adb -s <serial> shell dumpsys user` on the running emulator of that AVD. */
export async function lockedByAdb(avdName: string, run: (args: string[], timeoutMs: number) => Promise<string> = adb): Promise<boolean | null> {
  try {
    const serial = (await runningEmulators(run)).find((emulator) => emulator.name === avdName)?.serial
    return serial ? userLocked(await run(['-s', serial, 'shell', 'dumpsys', 'user'], 15_000)) : null
  } catch { return null }
}

/** Default `emulatorRunning`: adb's view; null when adb is missing or fails (Tapflow's view stands). */
export async function emulatorRunningByAdb(avdName: string): Promise<boolean | null> {
  try { return (await runningAvdNames()).includes(avdName) } catch { return null }
}

/** Tapflow's status of an Android device, corrected by adb: "booted" for an emulator no longer running is stale. */
async function realAndroidStatus(device: TapflowDevice, running: DeliveryDeps['emulatorRunning']): Promise<string> {
  if (!/booted/i.test(device.status) || !device.id.startsWith('avd:')) return device.status
  return (await (running ?? emulatorRunningByAdb)(device.id.slice(4))) === false ? 'shutdown' : device.status
}

export function createEmulatorPrewarm(deps: Pick<DeliveryDeps, 'paths' | 'target' | 'answering' | 'openTools' | 'emulatorRunning'>) {
  const openTools = deps.openTools ?? openTapflowTools
  return async function prewarm(preferredId?: string): Promise<string | null> {
    const target = deps.target()
    if (!target || !(await deps.answering(target.port).catch(() => false))) return null
    const token = createTapflowSecrets(deps.paths.secretsDir).token()
    if (!token) return null
    const tools = await openTools({ nodePath: target.nodePath, mcpServer: path.join(deps.paths.toolsDir, 'node_modules', '@tapflowio', 'mcp-server', 'dist', 'index.js'), port: target.port, token }).catch(() => null)
    if (!tools) return null
    try {
      const listed = await tools.call('list_devices', {}, 30_000)
      if (listed.isError) return null
      const device = pickDevice((JSON.parse(listed.text) as Array<{ devices?: TapflowDevice[] }>).flatMap((agent) => agent.devices ?? []), 'android', preferredId)
      if (device) device.status = await realAndroidStatus(device, deps.emulatorRunning)
      if (!device || /booted/i.test(device.status)) return device?.id ?? null
      const joined = await tools.call('connect_device', { sessionId: device.sessionId })
      if (joined.isError) return null
      try {
        const booted = await tools.call('boot_device', { sessionId: device.sessionId, deviceId: device.id })
        return booted.isError ? null : device.id
      } finally {
        await tools.call('disconnect_device', { sessionId: device.sessionId }, 30_000).catch(() => undefined)
      }
    } catch { return null } finally {
      void tools.close().catch(() => undefined)
    }
  }
}

export function createTapflowDelivery(deps: DeliveryDeps) {
  const upload = deps.upload ?? uploadBuild
  const openTools = deps.openTools ?? openTapflowTools
  const zipApp = deps.zipApp ?? zipWithDitto
  const appBytes = deps.appBytes ?? directoryBytes
  const sleep = deps.sleep ?? ((ms: number) => new Promise<void>((resolve) => { setTimeout(resolve, ms).unref?.() }))
  const now = deps.now ?? Date.now

  return async function deliver(request: DeliveryRequest): Promise<DeliveryOutcome> {
    const timings: PhaseTimings = {}
    const started = now()
    const outcome = await deliverTimed(request, timings)
    // The whole delivery, to see what the phases do not cover.
    timings.total = now() - started
    return { ...outcome, timings }
  }

  async function deliverTimed(request: DeliveryRequest, timings: PhaseTimings): Promise<DeliveryOutcome> {
    /** Runs one phase and adds its time (a phase can run more than once: admission retries). */
    const timed = async <T>(phase: string, work: () => Promise<T>): Promise<T> => {
      const start = now()
      try { return await work() } finally { timings[phase] = (timings[phase] ?? 0) + (now() - start) }
    }
    const { log, platform } = request
    const target = deps.target()
    if (!target) return { outcome: 'unavailable', detail: 'Tapflow is not installed by Specrails. Install it in Plugins ▸ Tapflow.' }
    if (!(await deps.answering(target.port))) return { outcome: 'unavailable', detail: 'Tapflow is off. Turn it on in Plugins ▸ Tapflow and run the test again (the build is kept).' }
    const token = createTapflowSecrets(deps.paths.secretsDir).token()
    if (!token) return { outcome: 'unavailable', detail: 'Tapflow has no Specrails token yet. Turn it off and on again in Plugins ▸ Tapflow.' }

    let file = request.artifactPath
    if (file.endsWith('.app')) {
      file = `${request.artifactPath}.zip`
      await timed('zip', async () => {
        await fs.promises.rm(file, { force: true })
        // Stored, the zip of a large app is over Tapflow's upload limit: such an app is compressed.
        const bytes = await appBytes(request.artifactPath)
        const level = zipLevelFor(bytes)
        if (level) log(`Compressing ${path.basename(request.artifactPath)} (${formatBytes(bytes)}) for Tapflow…`)
        await zipApp(request.artifactPath, file, level)
      })
    }
    log(`Uploading ${path.basename(file)} to Tapflow…`)
    const buildId = await timed('upload', () => upload(target.port, token, file))

    const tools = await timed('tools', () => openTools({ nodePath: target.nodePath, mcpServer: path.join(deps.paths.toolsDir, 'node_modules', '@tapflowio', 'mcp-server', 'dist', 'index.js'), port: target.port, token }))
    try {
      const listed = await timed('list', () => tools.call('list_devices', {}))
      if (listed.isError) return { outcome: 'failed', detail: `Tapflow could not list its devices: ${listed.text}` }
      const agents = JSON.parse(listed.text) as Array<{ devices?: TapflowDevice[] }>
      const device = pickDevice(agents.flatMap((agent) => agent.devices ?? []), platform, request.deviceId)
      if (!device) {
        return { outcome: 'unavailable', detail: platform === 'android' ? 'Tapflow has no Android emulator. Run its setup for Android in Plugins ▸ Tapflow.' : 'Tapflow has no iOS simulator. Install an iOS Simulator runtime in Xcode.' }
      }
      // A stale "booted" would skip the boot and fail the install on a stopped emulator.
      if (platform === 'android') device.status = await realAndroidStatus(device, deps.emulatorRunning)
      // iOS: boot (simctl) and warm the first install now, alongside Tapflow's admission and join below.
      const ensureBooted = deps.ensureBooted ?? ensureSimulatorBooted
      const booting = platform === 'ios' ? ensureBooted(device.id) : null
      booting?.catch(() => undefined)
      // Join (and boot) the device, waiting out a busy Mac; the session is let go before each wait.
      const deadline = now() + (deps.admissionTimeoutMs ?? ADMISSION_TIMEOUT_MS)
      const started = now()
      // Short steps: a refusal right after a build lasts seconds (the CPU settling), and each wait is lost time.
      let delay = 2_000
      let watchUrl: string | null = null
      const waitOrFail = async (text: string): Promise<DeliveryOutcome | null> => {
        if (!ADMISSION_REFUSAL.test(text) || now() >= deadline) {
          return ADMISSION_REFUSAL.test(text)
            ? { outcome: 'failed', detail: `Tapflow kept refusing ${device.name} for ${Math.round((now() - started) / 1000)} s: ${busyReason(text)}. Close something heavy (another emulator, Xcode, Android Studio) and run it again.` }
            : null
        }
        const wait = Math.min(delay, Math.max(0, deadline - now()))
        log(`Tapflow is waiting: ${busyReason(text)}. Trying ${device.name} again in ${Math.round(wait / 1000)} s…`)
        await timed('admission_wait', () => sleep(wait))
        // Tapflow re-reads the Mac's load every 5 s: 2 s steps meet the first reading under its limit, for the first
        // half minute (a settling boot or build); then longer steps.
        if (now() - started >= 30_000) delay = Math.min(delay * 2, 8_000)
        return null
      }
      let busySince: number | null = null
      for (;;) {
        const connected = await timed('connect', () => tools.call('connect_device', { sessionId: device.sessionId }))
        if (connected.isError && SESSION_BUSY.test(connected.text)) {
          // Another session has the device, usually its window in Specrails: asked to close, then waited for.
          const patience = deps.busyTimeoutMs ?? 20_000
          if (busySince === null) {
            busySince = now()
            log(`${device.name} is in use by another Tapflow session; closing its window in Specrails and waiting for it…`)
            try { deps.freeDevice?.(device.id) } catch { /* advisory */ }
          }
          if (now() - busySince < patience) { await timed('busy_wait', () => sleep(Math.min(2_000, Math.max(1, patience / 4)))); continue }
          return { outcome: 'failed', detail: `${device.name} is in use by another Tapflow session (its device window, Tapflow's dashboard or another run). Close it and run the test again.` }
        }
        if (connected.isError) {
          const verdict = await waitOrFail(connected.text)
          if (verdict) return verdict
          if (ADMISSION_REFUSAL.test(connected.text)) continue
          return { outcome: 'failed', detail: `${device.name} is busy in Tapflow: ${connected.text}` }
        }
        watchUrl = (() => { try { return (JSON.parse(connected.text) as { watchUrl?: string }).watchUrl ?? null } catch { return null } })()
        // iOS boots through simctl below (Tapflow's boot_device fails on a simulator already started, e.g. by the
        // prewarm during the build); Android emulators boot through Tapflow.
        if (/booted/i.test(device.status) || platform === 'ios') break
        log(`Booting ${device.name}…`)
        const booted = await timed('boot', () => tools.call('boot_device', { sessionId: device.sessionId, deviceId: device.id }))
        if (!booted.isError) { device.status = 'Booted'; break }
        await tools.call('disconnect_device', { sessionId: device.sessionId }, 30_000).catch(() => undefined)
        const verdict = await waitOrFail(booted.text)
        if (verdict) return verdict
        if (!ADMISSION_REFUSAL.test(booted.text)) return { outcome: 'failed', detail: `${device.name} did not boot: ${booted.text}` }
      }
      const hold = deps.holdDevice?.(device.id)
      // iOS: the simulator itself, not Tapflow's last view of it (stale after an outside shutdown).
      if (platform === 'ios') {
        try {
          if (await timed('boot', () => booting!) === 'started') log(`${device.name} was not running; started it.`)
        } catch (err) {
          hold?.release()
          return { outcome: 'failed', detail: `${device.name} could not be started: ${(err as Error).message.split('\n')[0]}` }
        }
      }
      /** The device went down under Tapflow: boot it again (once) and repeat the step. */
      let rebooted = false
      const recover = async (text: string): Promise<boolean> => {
        if (rebooted || !DEVICE_GONE.test(text)) return false
        rebooted = true
        log(`${device.name} was shutting down; starting it again…`)
        await sleep(deps.recoverDelayMs ?? 5_000)
        if (platform === 'ios') {
          try { await timed('boot', () => (deps.ensureBooted ?? ensureSimulatorBooted)(device.id)); return true } catch { return false }
        }
        const booted = await timed('boot', () => tools.call('boot_device', { sessionId: device.sessionId, deviceId: device.id }))
        return !booted.isError
      }
      try {
        log(`Installing on ${device.name}…`)
        let installed = await timed('install', () => tools.call('install_app', { sessionId: device.sessionId, buildId }))
        if (installed.isError && await recover(installed.text)) installed = await timed('install', () => tools.call('install_app', { sessionId: device.sessionId, buildId }))
        // An app the device already has is in the way: removed when the person agreed to it, else explained.
        for (let removed = 0; installed.isError && platform === 'android'; removed++) {
          const conflict = installConflict(installed.text)
          if (!conflict) break
          const refusal: DeliveryOutcome = { outcome: 'failed', detail: installConflictMessage(conflict, device.name), conflict: { ...conflict, device: device.name } }
          if (removed >= 3 || !request.uninstall?.includes(conflict.package)) return refusal
          if (!device.id.startsWith('avd:')) return { ...refusal, detail: `${refusal.detail} Specrails removes apps only from emulators: uninstall it on the device.` }
          log(`Uninstalling ${conflict.package} from ${device.name} (you agreed to it)…`)
          const failed = await timed('uninstall', () => (deps.uninstallApp ?? uninstallByAdb)(device.id.slice(4), conflict.package))
          if (failed) return { ...refusal, detail: `${conflict.package} could not be uninstalled from ${device.name}: ${failed}.` }
          installed = await timed('install', () => tools.call('install_app', { sessionId: device.sessionId, buildId }))
        }
        if (installed.isError) return { outcome: 'failed', detail: `Tapflow could not install the build: ${installed.text}` }
        // The app's log from its very first line (a capture that cannot start never stops the launch).
        const logSessionId = request.beforeLaunch ? await timed('log_start', () => request.beforeLaunch!({ id: device.id, name: device.name }).catch(() => null)) : null
        log('Launching the app…')
        let launched = await timed('launch', () => tools.call('launch_app', { sessionId: device.sessionId, buildId }))
        // The first launch on a device can outlast Tapflow's 15 s while it builds its UI-tree runner once.
        if (launched.isError && /timed out/i.test(launched.text)) launched = await timed('launch', () => tools.call('launch_app', { sessionId: device.sessionId, buildId }))
        if (launched.isError && await recover(launched.text)) {
          const reinstalled = await timed('install', () => tools.call('install_app', { sessionId: device.sessionId, buildId }))
          if (!reinstalled.isError) launched = await timed('launch', () => tools.call('launch_app', { sessionId: device.sessionId, buildId }))
        }
        // "No launchable activity" for an installed app: a device nobody unlocked since it booted resolves none.
        if (launched.isError && platform === 'android' && device.id.startsWith('avd:') && noLaunchableActivity(launched.text)
          && await timed('lock_check', () => (deps.deviceLocked ?? lockedByAdb)(device.id.slice(4)))) {
          return { outcome: 'failed', detail: lockedDeviceMessage(device.name), locked: { id: device.id, name: device.name, platform, sessionId: device.sessionId, buildId } }
        }
        if (launched.isError) return { outcome: 'failed', detail: `The app did not launch: ${launched.text}` }
        return { outcome: 'launched', device: { id: device.id, name: device.name, platform }, buildId, sessionId: device.sessionId, watchUrl, ...(logSessionId ? { logSessionId } : {}) }
      } finally {
        hold?.release()
        await timed('disconnect', () => tools.call('disconnect_device', { sessionId: device.sessionId }, 30_000).catch(() => undefined))
      }
    } finally {
      // In the background: the MCP client waits ~2 s for Tapflow's tool process to exit, and the app is already
      // running (the client ends that process itself).
      void tools.close().catch(() => undefined)
    }
  }
}

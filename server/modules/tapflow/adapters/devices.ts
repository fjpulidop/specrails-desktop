/**
 * The simulator or emulator the app's device tests run on: an iOS simulator booted with `simctl`, and an
 * Android emulator found through adb or started through Tapflow (it owns emulators), in one MCP session
 * (`tapflow-mcp`, stdio). The session is ALWAYS disconnected: Tapflow never releases a session left connected.
 */
import { execFile } from 'node:child_process'
import path from 'node:path'
import { pickDevice, type TapflowDevice } from '../mobile-project'
import { adbPath } from './android-toolchain'
import { createTapflowSecrets } from './relay'
import type { TapflowPaths } from './process'

/** The MCP calls starting an emulator needs, so it is testable without Tapflow. */
export interface TapflowTools {
  call(name: string, args: Record<string, unknown>, timeoutMs?: number): Promise<{ text: string; isError: boolean }>
  close(): Promise<void>
}

/**
 * An iOS simulator is Booted before tests run on it: it can be going down (another tool shut it down) or
 * off. Waits out "Shutting Down", boots, and waits until the simulator finished booting.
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

interface EmulatorBootDeps {
  /**
   * Whether an Android emulator (its AVD name) is really running, from adb; null when adb cannot tell. Tapflow's
   * view stays "booted" after an emulator was shut down outside a session (its window, Resources).
   */
  emulatorRunning?: (avdName: string) => Promise<boolean | null>
  paths: TapflowPaths
  /** The relay port and the Node that runs Tapflow, from the plugin state; null when Tapflow is not ready. */
  target: () => { port: number; nodePath: string } | null
  answering: (port: number) => Promise<boolean>
  openTools?: (opts: { nodePath: string; mcpServer: string; port: number; token: string }) => Promise<TapflowTools>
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

/** The emulators adb sees running, with their AVD names (`adb devices`, then `emu avd name` for each). */
export async function runningEmulators(run: (args: string[], timeoutMs: number) => Promise<string> = adb): Promise<Array<{ serial: string; name: string }>> {
  const serials = (await run(['devices'], 10_000)).split('\n').map((line) => line.trim().split(/\s+/)).filter(([serial, state]) => serial?.startsWith('emulator-') && state === 'device').map(([serial]) => serial!)
  const named = await Promise.all(serials.map(async (serial) => ({ serial, name: await run(['-s', serial, 'emu', 'avd', 'name'], 10_000).then((out) => out.split('\n')[0]?.trim() ?? '').catch(() => '') })))
  return named.filter((emulator) => emulator.name)
}

function adb(args: string[], timeoutMs: number): Promise<string> {
  return new Promise((resolve, reject) => {
    execFile(adbPath(), args, { timeout: timeoutMs, encoding: 'utf8' }, (err, stdout) => (err ? reject(err) : resolve(stdout)))
  })
}

/** Default `emulatorRunning`: adb's view; null when adb is missing or fails (Tapflow's view stands). */
async function emulatorRunningByAdb(avdName: string): Promise<boolean | null> {
  try { return (await runningEmulators()).some((emulator) => emulator.name === avdName) } catch { return null }
}

/** Tapflow's status of an Android device, corrected by adb: "booted" for an emulator no longer running is stale. */
async function realAndroidStatus(device: TapflowDevice, running: EmulatorBootDeps['emulatorRunning']): Promise<string> {
  if (!/booted/i.test(device.status) || !device.id.startsWith('avd:')) return device.status
  return (await (running ?? emulatorRunningByAdb)(device.id.slice(4))) === false ? 'shutdown' : device.status
}

/**
 * Boots an Android emulator through Tapflow: join, boot, leave. The device Tapflow would pick (or the one
 * named), left alone when it already runs. Never throws: null when Tapflow is off, refuses or has no device.
 */
export function createEmulatorBoot(deps: EmulatorBootDeps) {
  const openTools = deps.openTools ?? openTapflowTools
  return async function boot(preferredId?: string): Promise<string | null> {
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

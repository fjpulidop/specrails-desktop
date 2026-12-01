import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmulatorPrewarm, createTapflowDelivery, directoryBytes, runningAvdNames, warmSimulatorInstaller, type TapflowTools } from '../adapters/delivery'
import { tapflowPaths } from '../adapters/process'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

function setup(over: { devices?: unknown[]; failOn?: Record<string, string>; token?: boolean; answering?: boolean; emulatorRunning?: boolean; appBytes?: number } = {}) {
  const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-delivery-')); dirs.push(root)
  const paths = tapflowPaths(root)
  if (over.token !== false) { fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 'tflw_pat_x' })) }
  const calls: Array<[string, Record<string, unknown>]> = []
  const devices = over.devices ?? [{ id: 'U1', name: 'iPhone 17', platform: 'ios', status: 'shutdown', formFactor: 'phone', sessionId: 'S1' }]
  const tools: TapflowTools = {
    call: vi.fn(async (name: string, args: Record<string, unknown>) => {
      calls.push([name, args])
      if (over.failOn?.[name]) return { text: over.failOn[name]!, isError: true }
      if (name === 'list_devices') return { text: JSON.stringify([{ devices }]), isError: false }
      if (name === 'connect_device') return { text: JSON.stringify({ connected: true, watchUrl: 'http://127.0.0.1:4310/automation/sessions/S1' }), isError: false }
      return { text: '{}', isError: false }
    }),
    close: vi.fn(async () => {}),
  }
  const zipApp = vi.fn(async (_app: string, zip: string) => { fs.writeFileSync(zip, 'zip') })
  const upload = vi.fn(async () => 7)
  const deliver = createTapflowDelivery({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => over.answering !== false, upload, openTools: async () => tools, zipApp, ensureBooted: async () => 'booted', emulatorRunning: async () => over.emulatorRunning ?? true, ...(over.appBytes !== undefined ? { appBytes: async () => over.appBytes! } : {}) })
  const app = path.join(root, 'Shop.app'); fs.mkdirSync(app)
  return { deliver, calls, tools, upload, zipApp, app }
}

const log = () => {}

describe('tapflow delivery', () => {
  it('[spec:tapflow-large-builds/large-app-delivery] compresses the zip of an app too large to upload stored, and says so', async () => {
    const MIB = 1024 * 1024
    const lines: string[] = []
    const large = setup({ appBytes: 525 * MIB })
    expect((await large.deliver({ artifactPath: large.app, platform: 'ios', log: (line) => lines.push(line) })).outcome).toBe('launched')
    expect(large.zipApp).toHaveBeenCalledWith(large.app, `${large.app}.zip`, 1)
    expect(lines).toContain('Compressing Shop.app (525 MB) for Tapflow…')
    // At the threshold it compresses; just under, the zip stays stored and nothing is said.
    const edge = setup({ appBytes: 400 * MIB })
    await edge.deliver({ artifactPath: edge.app, platform: 'ios', log })
    expect(edge.zipApp).toHaveBeenCalledWith(edge.app, `${edge.app}.zip`, 1)
    const quiet: string[] = []
    const small = setup({ appBytes: 400 * MIB - 1 })
    await small.deliver({ artifactPath: small.app, platform: 'ios', log: (line) => quiet.push(line) })
    expect(small.zipApp).toHaveBeenCalledWith(small.app, `${small.app}.zip`, 0)
    expect(quiet.some((line) => line.startsWith('Compressing'))).toBe(false)
    // The real measure: files under the app, a symlink counted as a link.
    const real = setup()
    fs.mkdirSync(path.join(real.app, 'Frameworks'))
    fs.writeFileSync(path.join(real.app, 'Info.plist'), 'x'.repeat(10))
    fs.writeFileSync(path.join(real.app, 'Frameworks', 'Kit'), 'y'.repeat(30))
    fs.symlinkSync('Frameworks/Kit', path.join(real.app, 'Kit'))
    expect(await directoryBytes(real.app)).toBe(40 + 'Frameworks/Kit'.length)
    expect(await directoryBytes(path.join(real.app, 'missing'))).toBe(0)
  })

  it('zips the .app, uploads it, boots a stock phone, installs, launches and disconnects', async () => {
    const h = setup()
    const result = await h.deliver({ artifactPath: h.app, platform: 'ios', log })
    expect(result).toEqual({ outcome: 'launched', device: { id: 'U1', name: 'iPhone 17', platform: 'ios' }, buildId: 7, sessionId: 'S1', watchUrl: 'http://127.0.0.1:4310/automation/sessions/S1', timings: expect.any(Object) })
    // Each phase is timed for the run's record (a benchmark reads them).
    expect(Object.keys(result.timings!).sort()).toEqual(['boot', 'connect', 'disconnect', 'install', 'launch', 'list', 'tools', 'total', 'upload', 'zip'])
    expect(h.zipApp).toHaveBeenCalledWith(h.app, `${h.app}.zip`, 0)
    expect(h.upload).toHaveBeenCalledWith(4310, 'tflw_pat_x', `${h.app}.zip`)
    // iOS boots through simctl (ensureBooted), not Tapflow's boot_device.
    expect(h.calls.map(([name]) => name)).toEqual(['list_devices', 'connect_device', 'install_app', 'launch_app', 'disconnect_device'])
    expect(h.tools.close).toHaveBeenCalled()
  })

  it('skips the boot on a booted device and retries a first launch that timed out once', async () => {
    const h = setup({ devices: [{ id: 'U1', name: 'iPhone 17', platform: 'ios', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] })
    let launches = 0
    ;(h.tools.call as ReturnType<typeof vi.fn>).mockImplementation(async (name: string) => {
      h.calls.push([name, {}])
      if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'U1', name: 'iPhone 17', platform: 'ios', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
      if (name === 'launch_app' && launches++ === 0) return { text: 'launch_app failed: Request timed out', isError: true }
      return { text: '{}', isError: false }
    })
    expect((await h.deliver({ artifactPath: h.app, platform: 'ios', log })).outcome).toBe('launched')
    expect(h.calls.map(([name]) => name)).toEqual(['list_devices', 'connect_device', 'install_app', 'launch_app', 'launch_app', 'disconnect_device'])
  })

  it('boots an emulator Tapflow still calls booted but adb no longer sees, before installing', async () => {
    const h = setup({ devices: [{ id: 'avd:tapflow-compact', name: 'tapflow-compact', platform: 'android', status: 'booted', formFactor: 'phone', sessionId: 'S1' }], emulatorRunning: false })
    const apk = path.join(path.dirname(h.app), 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    expect((await h.deliver({ artifactPath: apk, platform: 'android', log })).outcome).toBe('launched')
    expect(h.calls.map(([name]) => name)).toEqual(['list_devices', 'connect_device', 'boot_device', 'install_app', 'launch_app', 'disconnect_device'])
  })

  it('[spec:mobile-app-logs/app-log-capture] starts recording the app\'s log on the device right before launching it', async () => {
    const h = setup()
    const order: string[] = []
    ;(h.tools.call as ReturnType<typeof vi.fn>).mockImplementation(async (name: string) => {
      order.push(name)
      if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'U1', name: 'iPhone 17', platform: 'ios', status: 'shutdown', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
      return { text: '{}', isError: false }
    })
    const result = await h.deliver({ artifactPath: h.app, platform: 'ios', log, beforeLaunch: async (device) => { order.push(`logs:${device.id}`); return 'session-1' } })
    expect(result).toMatchObject({ outcome: 'launched', logSessionId: 'session-1' })
    expect(order).toEqual(['list_devices', 'connect_device', 'install_app', 'logs:U1', 'launch_app', 'disconnect_device'])
    // A capture that cannot start never stops the launch.
    const failing = await setup().deliver({ artifactPath: h.app, platform: 'ios', log, beforeLaunch: async () => { throw new Error('no plutil') } })
    expect(failing.outcome).toBe('launched')
    expect(failing).not.toHaveProperty('logSessionId')
  })

  it('always disconnects, also when the install fails', async () => {
    const h = setup({ failOn: { install_app: 'install_app failed: bad bundle' } })
    expect(await h.deliver({ artifactPath: h.app, platform: 'ios', log })).toMatchObject({ outcome: 'failed', detail: 'Tapflow could not install the build: install_app failed: bad bundle' })
    expect(h.calls.at(-1)?.[0]).toBe('disconnect_device')
  })

  it('says what to do when Tapflow is off, has no token or no device of the platform', async () => {
    expect(await setup({ answering: false }).deliver({ artifactPath: '/x.apk', platform: 'android', log })).toMatchObject({ outcome: 'unavailable', detail: expect.stringContaining('Turn it on') })
    expect(await setup({ token: false }).deliver({ artifactPath: '/x.apk', platform: 'android', log })).toMatchObject({ outcome: 'unavailable', detail: expect.stringContaining('token') })
    const noAndroid = setup()
    const apk = path.join(path.dirname(noAndroid.app), 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    expect(await noAndroid.deliver({ artifactPath: apk, platform: 'android', log })).toMatchObject({ outcome: 'unavailable', detail: expect.stringContaining('setup for Android') })
    expect(noAndroid.zipApp).not.toHaveBeenCalled()
  })
})

describe('server bundle safety', () => {
  it('never imports the MCP SDK client statically (it broke the sidecar bundle\'s init order at start)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'adapters', 'delivery.ts'), 'utf8')
    expect(source).not.toMatch(/^import [^\n]*@modelcontextprotocol\/sdk\/client/m)
    expect(source).toContain("import('@modelcontextprotocol/sdk/client/index.js')")
  })
})

describe('a busy Mac (Tapflow admission refusals)', () => {
  function busy(script: Record<string, string[]>, timeoutMs = 240_000) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-busy-')); dirs.push(root)
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 'tflw_pat_x' }))
    const calls: string[] = []
    const devices = [{ id: 'avd:tapflow-compact', name: 'tapflow-compact', platform: 'android', status: 'shutdown', formFactor: 'phone', sessionId: 'S1' }]
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        calls.push(name)
        const refusal = script[name]?.shift()
        if (refusal) return { text: refusal, isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    let clock = 0
    const waits: number[] = []
    const deliver = createTapflowDelivery({
      paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => true, upload: async () => 11, openTools: async () => tools,
      zipApp: async () => {}, emulatorRunning: async () => true, now: () => clock, sleep: async (ms) => { waits.push(ms); clock += ms }, admissionTimeoutMs: timeoutMs,
    })
    const apk = path.join(root, 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    return { deliver, calls, waits, apk }
  }

  it('[spec:mobile-device-testing/run-on-device] waits out a Mac over the limit after a build, letting the session go before each wait', async () => {
    const h = busy({
      connect_device: ['connect_device failed: Agent resources exhausted (agent-resources-exhausted)', 'connect_device failed: Agent resources exhausted (agent-resources-exhausted)'],
      boot_device: ['boot refused (host-booting)'],
    })
    const lines: string[] = []
    const result = await h.deliver({ artifactPath: h.apk, platform: 'android', log: (line) => lines.push(line) })
    expect(result).toMatchObject({ outcome: 'launched', device: { name: 'tapflow-compact' } })
    // Short steps (a refusal right after a build lasts seconds), capped at 8 s.
    expect(h.waits).toEqual([2_000, 2_000, 2_000])
    expect(lines.filter((line) => line.startsWith('Tapflow is waiting'))[0]).toContain('CPU or memory limit')
    // The boot refusal let the session go before waiting, then joined again.
    expect(h.calls.join(' ')).toContain('boot_device disconnect_device connect_device boot_device install_app')
  })

  it('gives up with the reason and what to do once the wait runs out', async () => {
    const h = busy({ connect_device: Array(60).fill('connect_device failed: Agent resources exhausted (agent-resources-exhausted)') }, 60_000)
    const result = await h.deliver({ artifactPath: h.apk, platform: 'android', log: () => {} })
    expect(result).toMatchObject({ outcome: 'failed', detail: expect.stringMatching(/kept refusing tapflow-compact for 60 s: .*CPU or memory.*Close something heavy/) })
  })

  it('fails at once for a refusal that is not about load', async () => {
    // (A device another session has is waited for: android-install.test.ts, "a device another Tapflow session has".)
    const h = busy({ connect_device: ['Session not found (unknown-session)'] })
    expect(await h.deliver({ artifactPath: h.apk, platform: 'android', log: () => {} })).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('is busy in Tapflow: Session not found') })
    expect(h.waits).toEqual([])
  })
})

describe('emulator prewarm', () => {
  function prewarmWith(status: string, failOn: Record<string, string> = {}, running: boolean | null = true) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-prewarm-')); dirs.push(root)
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 'tflw_pat_x' }))
    const calls: string[] = []
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        calls.push(name)
        if (failOn[name]) return { text: failOn[name]!, isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'avd:p', name: 'p', platform: 'android', status, formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    const prewarm = createEmulatorPrewarm({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => true, openTools: async () => tools, emulatorRunning: async () => running })
    return { prewarm, calls }
  }

  it('boots a shut-down emulator through Tapflow while the app builds, then lets the session go', async () => {
    const h = prewarmWith('shutdown')
    expect(await h.prewarm()).toBe('avd:p')
    expect(h.calls).toEqual(['list_devices', 'connect_device', 'boot_device', 'disconnect_device'])
  })

  it('leaves a booted emulator alone and never fails on a refusal', async () => {
    const booted = prewarmWith('booted')
    expect(await booted.prewarm()).toBe('avd:p')
    expect(booted.calls).toEqual(['list_devices'])
    // Tapflow still says "booted" for an emulator adb no longer sees (shut down outside a session): boot it.
    const stale = prewarmWith('booted', {}, false)
    expect(await stale.prewarm()).toBe('avd:p')
    expect(stale.calls).toEqual(['list_devices', 'connect_device', 'boot_device', 'disconnect_device'])
    // adb cannot tell: Tapflow's view stands.
    expect((await prewarmWith('booted', {}, null).prewarm())).toBe('avd:p')
    const refused = prewarmWith('shutdown', { connect_device: 'Agent resources exhausted (agent-resources-exhausted)' })
    expect(await refused.prewarm()).toBeNull()
  })
})

describe('running emulators (adb)', () => {
  it('names the AVD of each emulator adb sees online, skipping offline ones and real phones', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'devices') return 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M123\tdevice\n\n'
      return 'tapflow-compact\nOK\n'
    })
    expect(await runningAvdNames(run)).toEqual(['tapflow-compact'])
    expect(run).toHaveBeenCalledWith(['-s', 'emulator-5554', 'emu', 'avd', 'name'], 10_000)
  })
})

describe('simulator installer warm-up', () => {
  it('asks the simulator to install a stub, then always removes it', async () => {
    const run = vi.fn(async (args: string[]) => { if (args[1] === 'install') throw new Error('Unable to Install'); return '' })
    await warmSimulatorInstaller('U1', run)
    expect(run.mock.calls.map(([args]) => args.slice(0, 2).concat(args[1] === 'uninstall' ? [args[3]!] : []))).toEqual([['simctl', 'install'], ['simctl', 'uninstall', 'sh.specrails.warmup']])
    const stub = run.mock.calls[0]![0][3]!
    expect(stub).toMatch(/SpecrailsWarmup\.app$/)
    // The stub's folder is gone afterwards.
    expect(fs.existsSync(stub)).toBe(false)
  })
})

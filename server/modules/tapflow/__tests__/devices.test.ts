import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createEmulatorBoot, ensureSimulatorBooted, runningEmulators, type TapflowTools } from '../adapters/devices'
import { tapflowPaths } from '../adapters/process'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

describe('server bundle safety', () => {
  it('never imports the MCP SDK client statically (it broke the sidecar bundle\'s init order at start)', () => {
    const source = fs.readFileSync(path.join(__dirname, '..', 'adapters', 'devices.ts'), 'utf8')
    expect(source).not.toMatch(/^import [^\n]*@modelcontextprotocol\/sdk\/client/m)
    expect(source).toContain("import('@modelcontextprotocol/sdk/client/index.js')")
  })
})

describe('an iOS simulator for the app\'s device tests', () => {
  it('waits out one that is shutting down, boots it and waits until it finished booting; leaves a booted one alone', async () => {
    const states = ['Shutting Down', 'Shutdown']
    const calls: string[] = []
    const run = async (args: string[]) => {
      calls.push(args.slice(0, 2).join(' '))
      if (args[1] === 'list') return JSON.stringify({ devices: { 'iOS-26-4': [{ udid: 'U1', state: states.shift() ?? 'Booted' }] } })
      return ''
    }
    expect(await ensureSimulatorBooted('u1', run)).toBe('started')
    expect(calls).toEqual(['simctl list', 'simctl list', 'simctl boot', 'simctl bootstatus'])
    expect(await ensureSimulatorBooted('U1', async () => JSON.stringify({ devices: { x: [{ udid: 'U1', state: 'Booted' }] } }))).toBe('booted')
  })
})

describe('an Android emulator started through Tapflow', () => {
  function bootWith(status: string, failOn: Record<string, string> = {}, running: boolean | null = true, answering = true) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-emulator-')); dirs.push(root)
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
    const boot = createEmulatorBoot({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => answering, openTools: async () => tools, emulatorRunning: async () => running })
    return { boot, calls, tools }
  }

  it('boots a shut-down emulator, then lets the session go', async () => {
    const h = bootWith('shutdown')
    expect(await h.boot()).toBe('avd:p')
    expect(h.calls).toEqual(['list_devices', 'connect_device', 'boot_device', 'disconnect_device'])
    expect(h.tools.close).toHaveBeenCalled()
  })

  it('leaves a booted emulator alone and never fails on a refusal or with Tapflow off', async () => {
    const booted = bootWith('booted')
    expect(await booted.boot()).toBe('avd:p')
    expect(booted.calls).toEqual(['list_devices'])
    // Tapflow still says "booted" for an emulator adb no longer sees (shut down outside a session): boot it.
    const stale = bootWith('booted', {}, false)
    expect(await stale.boot()).toBe('avd:p')
    expect(stale.calls).toEqual(['list_devices', 'connect_device', 'boot_device', 'disconnect_device'])
    // adb cannot tell: Tapflow's view stands.
    expect((await bootWith('booted', {}, null).boot())).toBe('avd:p')
    const refused = bootWith('shutdown', { connect_device: 'Agent resources exhausted (agent-resources-exhausted)' })
    expect(await refused.boot()).toBeNull()
    const off = bootWith('shutdown', {}, true, false)
    expect(await off.boot()).toBeNull()
    expect(off.calls).toEqual([])
  })
})

describe('running emulators (adb)', () => {
  it('names the AVD of each emulator adb sees online, skipping offline ones and real phones', async () => {
    const run = vi.fn(async (args: string[]) => {
      if (args[0] === 'devices') return 'List of devices attached\nemulator-5554\tdevice\nemulator-5556\toffline\nR58M123\tdevice\n\n'
      return 'tapflow-compact\nOK\n'
    })
    expect(await runningEmulators(run)).toEqual([{ serial: 'emulator-5554', name: 'tapflow-compact' }])
    expect(run).toHaveBeenCalledWith(['-s', 'emulator-5554', 'emu', 'avd', 'name'], 10_000)
  })
})

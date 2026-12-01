import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { installConflict, installConflictMessage, isPackageName, lockedDeviceMessage, noLaunchableActivity, userLocked } from '../android-install'
import { createTapflowDelivery, lockedByAdb, uninstallByAdb, type TapflowTools } from '../adapters/delivery'
import { tapflowPaths } from '../adapters/process'

const DUPLICATE = 'install_app failed: INSTALL_FAILED_DUPLICATE_PERMISSION: Package com.example.shop attempting to redeclare permission com.example.shop.PAYMENT_BROADCAST_PERMISSION already owned by com.example.shop.beta'
const SIGNATURE = 'install_app failed: adb: failed to install app.apk: Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Existing package com.example.shop signatures do not match newer version; ignoring!]'

describe('an install refused because of an installed app', () => {
  it('[spec:mobile-device-testing/installed-app-in-the-way] reads the package in the way and says what removing it costs', () => {
    expect(installConflict(DUPLICATE)).toEqual({ kind: 'duplicate-permission', installing: 'com.example.shop', permission: 'com.example.shop.PAYMENT_BROADCAST_PERMISSION', package: 'com.example.shop.beta' })
    expect(installConflict(SIGNATURE)).toEqual({ kind: 'signature', installing: 'com.example.shop', permission: null, package: 'com.example.shop' })
    expect(installConflict('Failure [INSTALL_FAILED_UPDATE_INCOMPATIBLE: Package com.x.app signatures do not match previously installed version; ignoring!]')?.package).toBe('com.x.app')
    expect(installConflict('install_app failed: INSTALL_FAILED_INSUFFICIENT_STORAGE')).toBeNull()
    expect(installConflictMessage(installConflict(DUPLICATE)!, 'Pixel 9'))
      .toBe('Pixel 9 already has another app, com.example.shop.beta, that owns the permission com.example.shop.PAYMENT_BROADCAST_PERMISSION this app declares, and Android lets only one app declare it. Uninstall com.example.shop.beta from Pixel 9 (its data on that device is lost) and run the test again.')
    expect(installConflictMessage(installConflict(SIGNATURE)!, 'Pixel 9')).toContain('signed with another key')
    expect([isPackageName('com.example.shop.beta'), isPackageName('com.x; rm -rf /'), isPackageName('single'), isPackageName('-r.x')]).toEqual([true, false, false, false])
  })

  it('uninstalls through adb on the running emulator of that AVD only', async () => {
    const ran: string[][] = []
    const adb = (out: string) => async (args: string[]) => { ran.push(args); return args[0] === 'devices' ? 'List of devices attached\nemulator-5554\tdevice\n' : args.includes('avd') ? 'Pixel_9\nOK\n' : out }
    expect(await uninstallByAdb('Pixel_9', 'com.example.shop.beta', adb('Success\n'))).toBeNull()
    expect(ran.at(-1)).toEqual(['-s', 'emulator-5554', 'uninstall', 'com.example.shop.beta'])
    expect(await uninstallByAdb('Pixel_9', 'com.example.shop.beta', adb('Failure [DELETE_FAILED_INTERNAL_ERROR]\n'))).toBe('Failure [DELETE_FAILED_INTERNAL_ERROR]')
    expect(await uninstallByAdb('Other', 'com.example.shop.beta', adb('Success'))).toBe('the emulator is not running')
    expect(await uninstallByAdb('Pixel_9', 'x; reboot', adb('Success'))).toBe('not a package name')
    expect(await uninstallByAdb('Pixel_9', 'com.x.app', async () => { throw new Error('spawn adb ENOENT\nmore') })).toBe('spawn adb ENOENT')
  })
})

describe('delivery to an emulator with an app in the way', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

  function setup(refusals: string[], uninstall: (avd: string, name: string) => Promise<string | null> = async () => null, deviceId = 'avd:Pixel_9') {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-conflict-')); dirs.push(root)
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 't' }))
    const calls: string[] = []
    const left = [...refusals]
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        calls.push(name)
        if (name === 'install_app' && left.length) return { text: left.shift()!, isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: deviceId, name: 'Pixel 9', platform: 'android', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    const removed = vi.fn(uninstall)
    const apk = path.join(root, 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    const deliver = createTapflowDelivery({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => true, upload: async () => 7, openTools: async () => tools, emulatorRunning: async () => true, uninstallApp: removed })
    return { deliver, calls, removed, apk }
  }

  it('[spec:mobile-device-testing/installed-app-in-the-way] explains the refusal and removes nothing the person did not approve', async () => {
    const h = setup([DUPLICATE])
    const outcome = await h.deliver({ artifactPath: h.apk, platform: 'android', log: () => {} })
    expect(outcome).toMatchObject({ outcome: 'failed', conflict: { kind: 'duplicate-permission', package: 'com.example.shop.beta', device: 'Pixel 9' } })
    expect((outcome as { detail: string }).detail).toContain('Uninstall com.example.shop.beta from Pixel 9')
    expect(h.removed).not.toHaveBeenCalled()
    // Approval of another package does not cover this one.
    const other = setup([DUPLICATE])
    expect(await other.deliver({ artifactPath: other.apk, platform: 'android', log: () => {}, uninstall: ['com.other.app'] })).toMatchObject({ outcome: 'failed' })
    expect(other.removed).not.toHaveBeenCalled()
    // Another refusal keeps its own text.
    const plain = setup(['install_app failed: INSTALL_FAILED_INSUFFICIENT_STORAGE'])
    expect(await plain.deliver({ artifactPath: plain.apk, platform: 'android', log: () => {}, uninstall: ['com.example.shop.beta'] })).toMatchObject({ outcome: 'failed', detail: 'Tapflow could not install the build: install_app failed: INSTALL_FAILED_INSUFFICIENT_STORAGE' })
  })

  it('[spec:mobile-device-testing/installed-app-in-the-way] removes the approved package and installs again', async () => {
    const lines: string[] = []
    const h = setup([DUPLICATE])
    expect(await h.deliver({ artifactPath: h.apk, platform: 'android', log: (line) => lines.push(line), uninstall: ['com.example.shop.beta'] })).toMatchObject({ outcome: 'launched' })
    expect(h.removed).toHaveBeenCalledWith('Pixel_9', 'com.example.shop.beta')
    expect(h.calls.filter((name) => name === 'install_app')).toHaveLength(2)
    expect(lines).toContain('Uninstalling com.example.shop.beta from Pixel 9 (you agreed to it)…')
    // adb could not remove it; a device that is not an emulator.
    const stuck = setup([DUPLICATE], async () => 'Failure [DELETE_FAILED_DEVICE_POLICY_MANAGER]')
    expect(await stuck.deliver({ artifactPath: stuck.apk, platform: 'android', log: () => {}, uninstall: ['com.example.shop.beta'] })).toMatchObject({ outcome: 'failed', detail: 'com.example.shop.beta could not be uninstalled from Pixel 9: Failure [DELETE_FAILED_DEVICE_POLICY_MANAGER].' })
    const phone = setup([DUPLICATE], async () => null, 'usb:R58M')
    expect((await phone.deliver({ artifactPath: phone.apk, platform: 'android', log: () => {}, uninstall: ['com.example.shop.beta'] }) as { detail: string }).detail).toContain('only from emulators')
    expect(phone.removed).not.toHaveBeenCalled()
  })
})

describe('a launch on a device nobody unlocked', () => {
  const LOCKED = 'Users:\n  UserInfo{0:Owner:c13} serialNo=0\n    State: RUNNING_LOCKED\n  Started users state: [0=RUNNING_LOCKED]\n'
  const UNLOCKED = 'Users:\n  UserInfo{0:Owner:c13} serialNo=0\n    State: RUNNING_UNLOCKED\n  Started users state: [0=RUNNING_UNLOCKED]\n'
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

  it('[spec:mobile-device-testing/locked-android-device] reads the lock from dumpsys user, through adb on that emulator', async () => {
    expect([userLocked(LOCKED), userLocked(UNLOCKED), userLocked('    State: RUNNING_LOCKED'), userLocked('')]).toEqual([true, false, true, false])
    expect([noLaunchableActivity('launch_app failed: No launchable activity found for com.example.shop'), noLaunchableActivity('launch_app failed: timed out')]).toEqual([true, false])
    const adb = (out: string) => async (args: string[]) => (args[0] === 'devices' ? 'List of devices attached\nemulator-5554\tdevice\n' : args.includes('avd') ? 'Pixel_9\nOK\n' : out)
    expect(await lockedByAdb('Pixel_9', adb(LOCKED))).toBe(true)
    expect(await lockedByAdb('Pixel_9', adb(UNLOCKED))).toBe(false)
    expect(await lockedByAdb('Other', adb(LOCKED))).toBeNull()
    expect(await lockedByAdb('Pixel_9', async () => { throw new Error('no adb') })).toBeNull()
  })

  function setup(launchError: string, locked: boolean | null) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-locked-')); dirs.push(root)
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 't' }))
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        if (name === 'launch_app') return { text: launchError, isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    const deviceLocked = vi.fn(async () => locked)
    const apk = path.join(root, 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    const deliver = createTapflowDelivery({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => true, upload: async () => 7, openTools: async () => tools, emulatorRunning: async () => true, deviceLocked })
    return { deliver, apk, deviceLocked }
  }

  it('[spec:mobile-device-testing/locked-android-device] says the device is locked instead of "no launchable activity"', async () => {
    const NONE = 'launch_app failed: No launchable activity found for com.example.shop'
    const h = setup(NONE, true)
    expect(await h.deliver({ artifactPath: h.apk, platform: 'android', log: () => {} })).toMatchObject({ outcome: 'failed', detail: lockedDeviceMessage('Pixel 9'), locked: { id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', sessionId: 'S1', buildId: 7 } })
    expect(h.deviceLocked).toHaveBeenCalledWith('Pixel_9')
    expect(lockedDeviceMessage('Pixel 9')).toContain('Unlock Pixel 9 in its window and run the test again.')
    // Unlocked, or adb cannot tell: the launcher's own answer stays.
    for (const state of [false, null]) {
      const open = setup(NONE, state)
      expect(await open.deliver({ artifactPath: open.apk, platform: 'android', log: () => {} })).toMatchObject({ outcome: 'failed', detail: `The app did not launch: ${NONE}` })
    }
    // Another launch failure asks nothing of adb.
    const crash = setup('launch_app failed: process crashed', true)
    expect(await crash.deliver({ artifactPath: crash.apk, platform: 'android', log: () => {} })).toMatchObject({ detail: 'The app did not launch: launch_app failed: process crashed' })
    expect(crash.deviceLocked).not.toHaveBeenCalled()
  })
})

describe('a device another Tapflow session has', () => {
  const dirs: string[] = []
  afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })

  function setup(busyFor: number) {
    const root = fs.mkdtempSync(path.join(os.tmpdir(), 'tapflow-busy-')); dirs.push(root)
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 't' }))
    let refusals = busyFor
    const calls: string[] = []
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        calls.push(name)
        if (name === 'connect_device' && refusals-- > 0) return { text: 'connect_device failed: Session busy (session-busy)', isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'avd:Pixel_9', name: 'Pixel 9', platform: 'android', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    const freeDevice = vi.fn()
    const apk = path.join(root, 'app-debug.apk'); fs.writeFileSync(apk, 'apk')
    const deliver = createTapflowDelivery({ paths, target: () => ({ port: 4310, nodePath: '/n/node' }), answering: async () => true, upload: async () => 7, openTools: async () => tools, emulatorRunning: async () => true, freeDevice, busyTimeoutMs: 60, sleep: (ms) => new Promise((resolve) => setTimeout(resolve, ms)) })
    return { deliver, apk, freeDevice, calls }
  }

  it('[spec:mobile-device-testing/device-held-by-its-window] asks the app to close the device window once, waits, and goes on', async () => {
    const lines: string[] = []
    const h = setup(2)
    expect(await h.deliver({ artifactPath: h.apk, platform: 'android', log: (line) => lines.push(line) })).toMatchObject({ outcome: 'launched' })
    expect(h.freeDevice).toHaveBeenCalledTimes(1)
    expect(h.freeDevice).toHaveBeenCalledWith('avd:Pixel_9')
    expect(lines).toContain('Pixel 9 is in use by another Tapflow session; closing its window in Specrails and waiting for it…')
  })

  it('[spec:mobile-device-testing/device-held-by-its-window] says what holds the device when it stays busy', async () => {
    const h = setup(Number.POSITIVE_INFINITY)
    expect(await h.deliver({ artifactPath: h.apk, platform: 'android', log: () => {} })).toMatchObject({ outcome: 'failed', detail: "Pixel 9 is in use by another Tapflow session (its device window, Tapflow's dashboard or another run). Close it and run the test again." })
    expect(h.freeDevice).toHaveBeenCalledTimes(1)
    expect(h.calls).not.toContain('install_app')
  })
})

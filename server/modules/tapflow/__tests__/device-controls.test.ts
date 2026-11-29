import { describe, expect, it, vi } from 'vitest'
import { deviceControlPlan, deviceControlSupport, distanceMetres, parseDeviceCommand, requestedPermissions, routeFixes, shellQuote, type DeviceCommand } from '../device-controls'
import { createDeviceControls } from '../adapters/device-controls'

const command = (input: Record<string, unknown>): DeviceCommand => {
  const parsed = parseDeviceCommand(input)
  if (!parsed.ok) throw new Error(parsed.error)
  return parsed.command
}

describe('[spec:mobile-device-controls/device-controls] what can be done to a run\'s device', () => {
  it('validates commands before anything runs', () => {
    expect(parseDeviceCommand({ action: 'location', latitude: 91, longitude: 0 })).toMatchObject({ ok: false })
    expect(parseDeviceCommand({ action: 'location', lat: '40.4', lon: '-3.7' })).toMatchObject({ ok: true, command: { point: { latitude: 40.4, longitude: -3.7 } } })
    expect(parseDeviceCommand({ action: 'location_route', points: [{ latitude: 1, longitude: 1 }] })).toMatchObject({ ok: false })
    expect(parseDeviceCommand({ action: 'open_url', url: 'not a url' })).toMatchObject({ ok: false })
    expect(parseDeviceCommand({ action: 'open_url', url: 'shop://cart/42' })).toMatchObject({ ok: true })
    expect(parseDeviceCommand({ action: 'push' })).toMatchObject({ ok: false })
    expect(parseDeviceCommand({ action: 'permission', service: 'telepathy' })).toMatchObject({ ok: false })
    expect(parseDeviceCommand({ action: 'permission', service: 'camera' })).toMatchObject({ ok: true, command: { change: 'grant' } })
    expect(parseDeviceCommand({ action: 'reboot' })).toMatchObject({ ok: false, error: expect.stringMatching(/action is one of/) })
  })

  it('iOS: simctl for location, links, push, privacy, appearance; BiometricKit for Face ID / Touch ID', () => {
    const ios = (input: Record<string, unknown>) => deviceControlPlan('ios', command(input), { id: 'U1', appId: 'com.shop' })
    expect(ios({ action: 'location', latitude: 40.4168, longitude: -3.7038 })).toMatchObject({ ok: true, steps: [{ tool: 'simctl', args: ['location', 'U1', 'set', '40.4168,-3.7038'] }] })
    expect(ios({ action: 'location_route', points: [{ latitude: 1, longitude: 2 }, { latitude: 3, longitude: 4 }], speed: 5 })).toMatchObject({ steps: [{ args: ['location', 'U1', 'start', '--speed=5', '1,2', '3,4'] }] })
    expect(ios({ action: 'open_url', url: 'shop://cart' })).toMatchObject({ steps: [{ args: ['openurl', 'U1', 'shop://cart'] }] })
    const push = ios({ action: 'push', title: 'Hi', body: 'Order shipped', data: { orderId: 7 } })
    expect(push).toMatchObject({ ok: true, steps: [{ args: ['push', 'U1', 'com.shop', '-'] }] })
    expect(JSON.parse((push as { steps: Array<{ stdin: string }> }).steps[0]!.stdin)).toEqual({ orderId: 7, aps: { alert: { title: 'Hi', body: 'Order shipped' }, sound: 'default' } })
    expect(ios({ action: 'permission', service: 'location', change: 'revoke' })).toMatchObject({ steps: [{ args: ['privacy', 'U1', 'revoke', 'location', 'com.shop'] }] })
    expect(ios({ action: 'permission', service: 'camera' })).toMatchObject({ ok: false, unsupported: expect.stringMatching(/camera/) })
    expect(ios({ action: 'biometric', result: 'no_match' })).toMatchObject({ steps: [{ args: ['spawn', 'U1', 'notifyutil', '-p', 'com.apple.BiometricKit_Sim.pearl.nomatch'] }, { args: expect.arrayContaining(['com.apple.BiometricKit_Sim.fingerTouch.nomatch']) }] })
    expect(ios({ action: 'network', offline: true })).toMatchObject({ ok: false, unsupported: expect.stringMatching(/device window/) })
  })

  it('Android: adb, with every shell argument quoted', () => {
    const android = (input: Record<string, unknown>) => deviceControlPlan('android', command(input), { id: 'emulator-5554', appId: 'com.shop' })
    // The emulator takes longitude first.
    expect(android({ action: 'location', latitude: 40.4168, longitude: -3.7038 })).toMatchObject({ steps: [{ tool: 'adb', args: ['-s', 'emulator-5554', 'emu', 'geo', 'fix', '-3.7038', '40.4168'] }] })
    expect(android({ action: 'open_url', url: "https://shop.example/x?a=1&b=it's" })).toMatchObject({ steps: [{ args: ['-s', 'emulator-5554', 'shell', "am start -W -a android.intent.action.VIEW -d 'https://shop.example/x?a=1&b=it'\\''s' com.shop"] }] })
    expect(android({ action: 'permission', service: 'location' })).toMatchObject({ steps: [{ permission: 'android.permission.ACCESS_FINE_LOCATION' }, { permission: 'android.permission.ACCESS_COARSE_LOCATION' }] })
    expect(android({ action: 'network', offline: true })).toMatchObject({ steps: [{ args: ['-s', 'emulator-5554', 'shell', 'cmd connectivity airplane-mode enable'] }] })
    expect(android({ action: 'push', title: 'x' })).toMatchObject({ ok: false, unsupported: expect.stringMatching(/Firebase/) })
    expect(shellQuote('$(rm -rf /)')).toBe("'$(rm -rf /)'")
    expect([...requestedPermissions('    requested permissions:\n      android.permission.CAMERA\n      android.permission.WRITE_CONTACTS: restricted=true\n    install permissions:\n')]).toEqual(['android.permission.CAMERA', 'android.permission.WRITE_CONTACTS'])
    expect(deviceControlSupport('android')).toMatchObject({ actions: { network: null, push: expect.any(String) }, permissions: expect.arrayContaining(['camera', 'notifications']) })
    expect(deviceControlSupport('ios').permissions).not.toContain('camera')
  })

  it('walks a route as one fix per second at the given speed', () => {
    const from = { latitude: 40.4168, longitude: -3.7038 }, to = { latitude: 40.4168, longitude: -3.6938 }
    const metres = distanceMetres(from, to)
    expect(metres).toBeGreaterThan(800)
    expect(metres).toBeLessThan(900)
    const fixes = routeFixes([from, to], metres / 10)
    expect(fixes).toHaveLength(11)
    expect(fixes.at(-1)).toEqual(to)
  })
})

describe('[spec:mobile-device-controls/device-controls] running them', () => {
  it('grants the Android permissions the app declares and says which it does not', async () => {
    const DUMPSYS = 'Packages:\n  Package [com.shop]:\n    requested permissions:\n      android.permission.INTERNET\n      android.permission.ACCESS_FINE_LOCATION\n    install permissions:\n      android.permission.INTERNET: granted=true\n'
    const granted: string[] = []
    const exec = vi.fn(async (_command: string, args: string[]) => {
      const line = args.join(' ')
      if (args[0] === 'devices') return { code: 0, stdout: 'emulator-5554\tdevice\n', stderr: '' }
      if (line.includes('avd name')) return { code: 0, stdout: 'Pixel_8\nOK\n', stderr: '' }
      // API 35 says nothing about an undeclared permission: the manifest's list is what counts.
      if (line.includes('dumpsys package')) return { code: 0, stdout: `${DUMPSYS}`, stderr: '' }
      if (line.includes('pm grant')) granted.push(line.split(' ').pop()!)
      return { code: 0, stdout: 'com.shop\n', stderr: '' }
    })
    const marks: string[] = []
    const controls = createDeviceControls({ exec, aapt2: () => '/sdk/aapt2', mark: (_device, text) => { marks.push(text) } })
    const target = { platform: 'android' as const, deviceId: 'Pixel_8', deviceName: 'Pixel 8', artifactPath: '/b/app.apk' }
    expect(await controls.run(target, command({ action: 'permission', service: 'location' }))).toEqual({ ok: true, summary: 'location: granted (ACCESS_FINE_LOCATION; not declared: ACCESS_COARSE_LOCATION)', notDeclared: ['ACCESS_COARSE_LOCATION'] })
    expect(marks).toEqual(['Device: location: granted (ACCESS_FINE_LOCATION; not declared: ACCESS_COARSE_LOCATION)'])
    expect(granted).toEqual(['android.permission.ACCESS_FINE_LOCATION'])
    expect(await controls.run(target, command({ action: 'permission', service: 'camera' }))).toMatchObject({ ok: false, error: expect.stringMatching(/does not declare the camera permission \(CAMERA\)/) })
  })

  it('says why when the platform cannot, and when a command fails', async () => {
    const exec = vi.fn(async () => ({ code: 1, stdout: '', stderr: 'Invalid device: U1' }))
    const controls = createDeviceControls({ exec })
    const target = { platform: 'ios' as const, deviceId: 'U1', deviceName: 'iPhone', artifactPath: '/b/App.app' }
    expect(await controls.run(target, command({ action: 'network', offline: true }))).toMatchObject({ ok: false, unsupported: 'ios_network' })
    expect(await controls.run(target, command({ action: 'appearance', mode: 'dark' }))).toEqual({ ok: false, error: 'appearance failed: Invalid device: U1' })
  })

  it('Android routes: one geo fix per step until the last point, stopped by the next location', async () => {
    const fixes: string[] = []
    const exec = vi.fn(async (_command: string, args: string[]) => {
      if (args.includes('geo')) fixes.push(args.slice(-2).join(','))
      return { code: 0, stdout: '', stderr: '' }
    })
    const controls = createDeviceControls({ exec, routeStepMs: 5 })
    const target = { platform: 'android' as const, deviceId: 'emulator-5554', deviceName: 'Pixel', artifactPath: '/b/app.apk' }
    await controls.run(target, command({ action: 'location_route', points: [{ latitude: 0, longitude: 0 }, { latitude: 0, longitude: 0.001 }], speed: 50 }))
    await vi.waitFor(() => expect(fixes.at(-1)).toBe('0.001,0'))
    expect(fixes.length).toBeGreaterThan(2)
    controls.stopRoute(target.deviceId)
  })
})

// Failures the mobile benchmark found on real apps (docs/internals/mobile-test-performance.md), one test each.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createTapflowDelivery, type TapflowTools } from '../adapters/delivery'
import { createMobileBuilder, provideConfigFromTemplates, sharedSchemes, xcodeFailureHint, type StepRunner } from '../adapters/mobile-build'
import { tapflowPaths } from '../adapters/process'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-rel-'))); dirs.push(dir); return dir }
const write = (root: string, file: string, content = '') => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content) }

describe('Xcode projects', () => {
  it('[spec:mobile-device-testing/build] reads shared schemes from the project, without xcodebuild -list (Dime: -list timed out resolving packages)', () => {
    const root = temp()
    write(root, 'app/dime.xcodeproj/xcshareddata/xcschemes/dime.xcscheme')
    write(root, 'app/dime.xcodeproj/xcshareddata/xcschemes/ExpenditureWidgetExtension.xcscheme')
    expect(sharedSchemes(path.join(root, 'app'), 'dime.xcodeproj').sort()).toEqual(['ExpenditureWidgetExtension', 'dime'])
    // A workspace lists the schemes of the projects it references.
    write(root, 'ios/App.xcworkspace/contents.xcworkspacedata', '<Workspace><FileRef location = "group:App.xcodeproj"></FileRef></Workspace>')
    write(root, 'ios/App.xcodeproj/xcshareddata/xcschemes/App.xcscheme')
    expect(sharedSchemes(path.join(root, 'ios'), 'App.xcworkspace')).toEqual(['App'])
    expect(sharedSchemes(root, undefined)).toEqual([])
  })

  it('[spec:mobile-device-testing/build] creates a git-ignored xcconfig from its template, never a tracked one (Ice Cubes)', () => {
    const root = temp()
    write(root, 'IceCubesApp.xcconfig.template', 'DEVELOPMENT_TEAM = Z6P74P6T99')
    write(root, 'Tracked.xcconfig.example', 'X = 1')
    write(root, 'Present.xcconfig.template', 'new'); write(root, 'Present.xcconfig', 'mine')
    const ignored = (file: string) => !file.endsWith('Tracked.xcconfig')
    expect(provideConfigFromTemplates(root, ignored)).toEqual(['IceCubesApp.xcconfig'])
    expect(fs.readFileSync(path.join(root, 'IceCubesApp.xcconfig'), 'utf8')).toBe('DEVELOPMENT_TEAM = Z6P74P6T99')
    expect(fs.existsSync(path.join(root, 'Tracked.xcconfig'))).toBe(false)
    expect(fs.readFileSync(path.join(root, 'Present.xcconfig'), 'utf8')).toBe('mine')
  })

  it('says how to fix a missing platform (Open GPX Tracker embeds a Watch app)', () => {
    expect(xcodeFailureHint('xcodebuild: error: Failed to build project OpenGpxTracker with scheme OpenGpxTracker.: This scheme builds an embedded Apple Watch app. watchOS 26.4 must be installed in order to run the scheme'))
      .toMatch(/watchOS 26\.4.*xcodebuild -downloadPlatform watchOS/)
    expect(xcodeFailureHint('error: something else')).toBeNull()
  })
})

describe('Android variants', () => {
  it('[spec:mobile-device-testing/build] finds a flavored APK, remembers the flavor and then builds only that variant (Now in Android)', async () => {
    const repo = temp()
    write(repo, 'settings.gradle.kts'); write(repo, 'app/build.gradle.kts', 'plugins { id("com.android.application") }')
    const buildRoot = temp()
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      const task = step[1]!
      const out = path.join(repo, 'app/build/outputs/apk')
      if (task === ':app:assembleDebug') { write(out, 'demo/debug/app-demo-debug.apk'); write(out, 'prod/debug/app-prod-debug.apk') }
      if (task === ':app:assembleDemoDebug') write(out, 'demo/debug/app-demo-debug.apk')
      return { code: 0, tail: '' }
    } }
    const builder = createMobileBuilder({ runner, android: () => ({ sdk: '/sdk', jdk: null }), buildRoot })
    const first = await builder(repo, ['android'], () => {})
    expect(first).toMatchObject({ outcome: 'built', artifacts: [{ platform: 'android', path: path.join(repo, 'app/build/outputs/apk/demo/debug/app-demo-debug.apk') }] })
    await builder(repo, ['android'], () => {})
    expect(argv.map((step) => step[1])).toEqual([':app:assembleDebug', ':app:assembleDemoDebug'])
  })
})

describe('a device going down under Tapflow', () => {
  function setup(fail: Array<[string, string]>) {
    const root = temp()
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 't' }))
    const calls: string[] = []
    const failures = [...fail]
    const tools: TapflowTools = {
      call: vi.fn(async (name: string) => {
        calls.push(name)
        const index = failures.findIndex(([tool]) => tool === name)
        if (index >= 0) return { text: failures.splice(index, 1)[0]![1], isError: true }
        if (name === 'list_devices') return { text: JSON.stringify([{ devices: [{ id: 'U1', name: 'iPhone 17 Pro', platform: 'ios', status: 'booted', formFactor: 'phone', sessionId: 'S1' }] }]), isError: false }
        return { text: '{}', isError: false }
      }),
      close: vi.fn(async () => {}),
    }
    const held: string[] = []
    const deliver = createTapflowDelivery({
      paths, target: () => ({ port: 4310, nodePath: '/n' }), answering: async () => true, upload: async () => 9, openTools: async () => tools,
      zipApp: async (_a, zip) => { fs.writeFileSync(zip, 'z') }, recoverDelayMs: 0,
      holdDevice: (id) => { held.push(id); return { release: () => { held.push(`-${id}`) } } },
    })
    const app = path.join(root, 'Shop.app'); fs.mkdirSync(app)
    return { deliver, calls, held, app }
  }

  it('[spec:mobile-device-testing/run-on-device] boots a device Tapflow found shutting down and installs again, holding it meanwhile', async () => {
    const h = setup([['install_app', 'install_app failed: Command failed: xcrun simctl install U1 x.app\nUnable to lookup in current state: Shutdown']])
    expect(await h.deliver({ artifactPath: h.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'launched' })
    expect(h.calls).toEqual(['list_devices', 'connect_device', 'install_app', 'boot_device', 'install_app', 'launch_app', 'disconnect_device'])
    expect(h.held).toEqual(['U1', '-U1'])
  })

  it('recovers an emulator adb lost at launch, but only once', async () => {
    const ok = setup([['launch_app', "launch_app failed: adb: device 'emulator-5554' not found"]])
    expect(await ok.deliver({ artifactPath: ok.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'launched' })
    expect(ok.calls).toEqual(['list_devices', 'connect_device', 'install_app', 'launch_app', 'boot_device', 'install_app', 'launch_app', 'disconnect_device'])
    const gone = setup([['install_app', 'Unable to lookup in current state: Shutting Down'], ['install_app', 'Unable to lookup in current state: Shutting Down']])
    expect(await gone.deliver({ artifactPath: gone.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('Shutting Down') })
    expect(gone.calls.filter((call) => call === 'boot_device')).toHaveLength(1)
  })
})

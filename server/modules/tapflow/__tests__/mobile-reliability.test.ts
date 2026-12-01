// Failures the mobile benchmark found on real apps (docs/internals/mobile-test-performance.md), one test each.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it, vi } from 'vitest'
import { createSimulatorPrewarm, createTapflowDelivery, ensureSimulatorBooted, type TapflowTools } from '../adapters/delivery'
import { applicationTargets, createMobileBuilder, isBuildErrorLine, provideConfigFromTemplates, sharedSchemes, summarizeBuildErrors, xcodeFailureHint, type StepRunner } from '../adapters/mobile-build'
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

  it('[spec:mobile-device-testing/build] remembers the scheme per project, and falls back to the app target Xcode would make one of (KMP shares none)', async () => {
    const pbx = `/* Begin PBXNativeTarget section */
      7555FF7A = { isa = PBXNativeTarget; buildConfigurationList = 1; name = iosApp; productName = iosApp; productType = "com.apple.product-type.application"; };
      7555FF8B = { isa = PBXNativeTarget; name = iosAppTests; productType = "com.apple.product-type.bundle.unit-test"; };`
    expect(applicationTargets(pbx)).toEqual(['iosApp'])
    const repo = temp()
    write(repo, 'iosApp/iosApp.xcodeproj/project.pbxproj', `productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n${pbx}`)
    const buildRoot = temp()
    let lists = 0
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      fs.mkdirSync(path.join(step[step.indexOf('-derivedDataPath') + 1]!, 'Build/Products/Debug-iphonesimulator/KMP.app'), { recursive: true })
      return { code: 0, tail: '' }
    } }
    const builder = createMobileBuilder({ runner, schemes: async () => { lists++; return [] }, buildRoot, ignored: () => false })
    await builder(repo, ['ios'], () => {})
    expect(argv[0]).toEqual(expect.arrayContaining(['-scheme', 'iosApp']))
    expect(lists).toBe(2)
    // The next build of the unchanged project asks nothing.
    await builder(repo, ['ios'], () => {})
    expect(lists).toBe(2)
  }, 15_000)

  it('[spec:xcode-json-project/json-project-build] takes the scheme from the application target of a project.xcproj, and asks again when that file changes', async () => {
    const repo = temp()
    const json = '{ "targets": [ { "name": "iosAppTests", "product-type": "bundle.unit-test", }, { "name": "iosApp", "product-type": "application", "build-settings": { "SDKROOT": "iphoneos", }, }, ], }'
    write(repo, 'iosApp/iosApp.xcodeproj/project.xcproj', json)
    const buildRoot = temp()
    let lists = 0
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      fs.mkdirSync(path.join(step[step.indexOf('-derivedDataPath') + 1]!, 'Build/Products/Debug-iphonesimulator/KMP.app'), { recursive: true })
      return { code: 0, tail: '' }
    } }
    const builder = createMobileBuilder({ runner, schemes: async () => { lists++; return [] }, buildRoot, ignored: () => false })
    await builder(repo, ['ios'], () => {})
    expect(argv[0]).toEqual(expect.arrayContaining(['-scheme', 'iosApp']))
    expect(lists).toBe(2)
    await builder(repo, ['ios'], () => {})
    expect(lists).toBe(2)
    const file = path.join(repo, 'iosApp/iosApp.xcodeproj/project.xcproj')
    fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000))
    await builder(repo, ['ios'], () => {})
    expect(lists).toBe(4)
  }, 20_000)

  it('says how to fix a missing platform (Open GPX Tracker embeds a Watch app)', () => {
    expect(xcodeFailureHint('xcodebuild: error: Failed to build project OpenGpxTracker with scheme OpenGpxTracker.: This scheme builds an embedded Apple Watch app. watchOS 26.4 must be installed in order to run the scheme'))
      .toMatch(/watchOS 26\.4.*xcodebuild -downloadPlatform watchOS/)
    expect(xcodeFailureHint('error: something else')).toBeNull()
  })
})

describe('build errors', () => {
  it('[spec:mobile-device-testing/build] names the app\'s own compile error instead of an exit code (Ice Cubes needs a newer Xcode)', () => {
    const root = '/x/IceCubesApp'
    const lines = [
      'SwiftDriverJobDiscovery normal arm64 Compiling Tabs.swift',
      `${root}/IceCubesApp/App/Tabs/ToolbarTab.swift:26:16: error: value of type 'some ToolbarContent' has no member 'axisBehavior'`,
      'e: file:///x/shared/src/Main.kt:3:5 Unresolved reference: foo',
      '* What went wrong:',
      'note: Disabling hardened runtime',
    ]
    expect(lines.map(isBuildErrorLine)).toEqual([false, true, true, true, false])
    expect(summarizeBuildErrors('xcodebuild', lines.filter(isBuildErrorLine), root))
      .toBe("xcodebuild failed with 2 errors in the app's code. First: IceCubesApp/App/Tabs/ToolbarTab.swift:26:16: error: value of type 'some ToolbarContent' has no member 'axisBehavior'")
    expect(summarizeBuildErrors('gradlew', ['* What went wrong:'], root)).toBeNull()
    // A packaging failure: Gradle's own reason, from the lines after "What went wrong".
    expect(summarizeBuildErrors('gradlew', ['* What went wrong:', "gradle: Execution failed for task ':app:packageDebug'.", 'gradle: A failure occurred while executing PackageAndroidArtifact'], root))
      .toBe("gradlew failed: Execution failed for task ':app:packageDebug'. — A failure occurred while executing PackageAndroidArtifact")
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

  const flavored = 'plugins { id("com.android.application") }\nandroid {\n  flavorDimensions += "color"\n  productFlavors {\n    create("prod") { dimension = "color" }\n    create("demo") { dimension = "color" }\n  }\n}\n'

  it('[spec:mobile-device-testing/one-android-variant-first] the first build assembles one variant of the flavors the build script declares', async () => {
    const repo = temp()
    write(repo, 'settings.gradle.kts'); write(repo, 'app/build.gradle.kts', flavored)
    const argv: string[][] = []
    const lines: string[] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      if (step[1] === ':app:assembleDemoDebug') write(path.join(repo, 'app/build/outputs/apk'), 'demo/debug/app-demo-debug.apk')
      return { code: 0, tail: '' }
    } }
    const builder = createMobileBuilder({ runner, android: () => ({ sdk: '/sdk', jdk: null }), buildRoot: temp() })
    expect(await builder(repo, ['android'], (line) => lines.push(line))).toMatchObject({ outcome: 'built' })
    await builder(repo, ['android'], () => {})
    expect(argv.map((step) => step[1])).toEqual([':app:assembleDemoDebug', ':app:assembleDemoDebug'])
    expect(lines.join('\n')).toContain('2 product flavors (prod, demo): building demo only')
  })

  it('[spec:mobile-device-testing/flavor-properties-reach-the-build] passes the flavor\'s tracked properties file to Gradle, by the project\'s setting', async () => {
    const repo = temp()
    write(repo, 'settings.gradle.kts'); write(repo, 'app/build.gradle.kts', flavored)
    write(repo, 'properties/demo.properties', 'facebook_app_id=SECRETVALUE\napi.host=https://x\n'); write(repo, 'config/local.properties', 'a=1\n')
    const buildRoot = temp()
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      write(path.join(repo, 'app/build/outputs/apk'), 'demo/debug/app-demo-debug.apk')
      return { code: 0, tail: '' }
    } }
    let isTracked = true
    const builder = createMobileBuilder({ runner, android: () => ({ sdk: '/sdk', jdk: null }), buildRoot, tracked: (_root, file) => isTracked && file === 'properties/demo.properties' })
    const lines: string[] = []
    // Automatic (the default): the flavor's file, tracked by git.
    expect(await builder(repo, ['android'], (line) => lines.push(line))).toMatchObject({ outcome: 'built' })
    expect(argv[0]!.slice(0, 2)).toEqual(['./gradlew', '-I'])
    const init = fs.readFileSync(argv[0]![2]!, 'utf8')
    expect(argv[0]![2]!.startsWith(path.join(buildRoot, 'android-properties') + path.sep)).toBe(true)
    expect(init).toContain(path.join(repo, 'properties/demo.properties'))
    // No value of the file is copied or logged.
    expect(init).not.toContain('SECRETVALUE')
    expect(lines).toContain('Passing properties/demo.properties to Gradle as project properties (2 keys).')
    expect(lines.join('\n')).not.toContain('SECRETVALUE')
    expect(builder.gradleProperties(repo)).toEqual({ gradleApp: true, flavor: 'demo', automatic: 'properties/demo.properties' })
    // Not tracked by git: a person's private file is not Specrails' to pick.
    isTracked = false
    await builder(repo, ['android'], () => {})
    expect(argv[1]).toEqual(['./gradlew', ':app:assembleDemoDebug'])
    expect(builder.gradleProperties(repo)).toEqual({ gradleApp: true, flavor: 'demo', automatic: null })
    isTracked = true
    // None; a named file (tracked or not); a named file that is not there.
    await builder(repo, ['android'], () => {}, undefined, { gradleProperties: { mode: 'none' } })
    expect(argv[2]).toEqual(['./gradlew', ':app:assembleDemoDebug'])
    await builder(repo, ['android'], () => {}, undefined, { gradleProperties: { mode: 'file', file: 'config/local.properties' } })
    expect(fs.readFileSync(argv[3]![2]!, 'utf8')).toContain(path.join(repo, 'config/local.properties'))
    const missing = await builder(repo, ['android'], () => {}, undefined, { gradleProperties: { mode: 'file', file: 'config/gone.properties' } })
    expect(missing).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('config/gone.properties, is not in this working copy') })
    expect(argv).toHaveLength(4)
    // No Gradle Android app: nothing to offer.
    expect(builder.gradleProperties(temp())).toEqual({ gradleApp: false, flavor: null, automatic: null })
  })

  it('[spec:mobile-device-testing/one-android-variant-first] a flavor Gradle does not know builds every variant, and a timeout of that build names the flavors', async () => {
    const repo = temp()
    write(repo, 'settings.gradle.kts'); write(repo, 'app/build.gradle.kts', flavored)
    const argv: string[][] = []
    const runner: StepRunner = { run: async (step) => {
      argv.push([...step])
      return step[1] === ':app:assembleDemoDebug' ? { code: 1, tail: "Cannot locate tasks that match ':app:assembleDemoDebug'" } : { code: null, tail: '[timed out after 30 min]' }
    } }
    const builder = createMobileBuilder({ runner, android: () => ({ sdk: '/sdk', jdk: null }), buildRoot: temp() })
    const outcome = await builder(repo, ['android'], () => {})
    expect(argv.map((step) => step[1])).toEqual([':app:assembleDemoDebug', ':app:assembleDebug'])
    expect(outcome).toMatchObject({ outcome: 'failed', detail: 'gradlew did not finish within 30 min building every debug variant of the android app (prod, demo); one variant could not be chosen.' })
  })
})

describe('a device going down under Tapflow', () => {
  function setup(fail: Array<[string, string]>, booted: (id: string) => Promise<'booted' | 'started'> = async () => 'booted') {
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
      zipApp: async (_a, zip) => { fs.writeFileSync(zip, 'z') }, recoverDelayMs: 0, ensureBooted: booted,
      holdDevice: (id) => { held.push(id); return { release: () => { held.push(`-${id}`) } } },
    })
    const app = path.join(root, 'Shop.app'); fs.mkdirSync(app)
    return { deliver, calls, held, app }
  }

  it('[spec:mobile-device-testing/run-on-device] boots a device Tapflow found shutting down and installs again, holding it meanwhile', async () => {
    const h = setup([['install_app', 'install_app failed: Command failed: xcrun simctl install U1 x.app\nUnable to lookup in current state: Shutdown']])
    expect(await h.deliver({ artifactPath: h.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'launched' })
    // iOS: started with simctl (Tapflow's boot_device trusts its stale view), then installed again.
    expect(h.calls).toEqual(['list_devices', 'connect_device', 'install_app', 'install_app', 'launch_app', 'disconnect_device'])
    expect(h.held).toEqual(['U1', '-U1'])
  })

  it('recovers an emulator adb lost at launch, but only once', async () => {
    const ok = setup([['launch_app', "launch_app failed: adb: device 'emulator-5554' not found"]])
    expect(await ok.deliver({ artifactPath: ok.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'launched' })
    expect(ok.calls).toEqual(['list_devices', 'connect_device', 'install_app', 'launch_app', 'install_app', 'launch_app', 'disconnect_device'])
    const gone = setup([['install_app', 'Unable to lookup in current state: Shutting Down'], ['install_app', 'Unable to lookup in current state: Shutting Down']])
    expect(await gone.deliver({ artifactPath: gone.app, platform: 'ios', log: () => {} })).toMatchObject({ outcome: 'failed', detail: expect.stringContaining('Shutting Down') })
    expect(gone.calls.filter((call) => call === 'boot_device')).toHaveLength(0)
  })

  it('[spec:mobile-device-testing/run-on-device] starts a simulator Tapflow still thinks is booted, before installing (KMP: boot_device returned at once)', async () => {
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
    // In delivery: checked before installing, and a start says so.
    const lines: string[] = []
    const h = setup([], async () => 'started')
    expect(await h.deliver({ artifactPath: h.app, platform: 'ios', log: (line) => lines.push(line) })).toMatchObject({ outcome: 'launched' })
    expect(lines).toContain('iPhone 17 Pro was not running; started it.')
  })
})

describe('simulator prewarm', () => {
  it('[spec:mobile-device-testing/run-on-device] starts the simulator the delivery will pick while the app builds, the chosen one first', async () => {
    const root = temp()
    const paths = tapflowPaths(root)
    fs.mkdirSync(paths.secretsDir, { recursive: true }); fs.writeFileSync(path.join(paths.secretsDir, 'token.json'), JSON.stringify({ token: 't' }))
    const devices = [
      { id: 'A', name: 'iPhone 17 Pro', platform: 'ios', status: 'shutdown', formFactor: 'phone', sessionId: 'S1' },
      { id: 'B', name: 'iPhone Air', platform: 'ios', status: 'shutdown', formFactor: 'phone', sessionId: 'S2' },
      { id: 'avd:x', name: 'x', platform: 'android', status: 'booted', formFactor: 'phone', sessionId: 'S3' },
    ]
    const tools: TapflowTools = { call: vi.fn(async () => ({ text: JSON.stringify([{ devices }]), isError: false })), close: vi.fn(async () => {}) }
    const booted: string[] = []
    const warmed: string[] = []
    const prewarm = createSimulatorPrewarm({ paths, target: () => ({ port: 4310, nodePath: '/n' }), answering: async () => true, openTools: async () => tools, ensureBooted: async (id) => { booted.push(id); return booted.length === 1 ? 'started' : 'booted' }, warmInstaller: async (id) => { warmed.push(id) } })
    expect(await prewarm('B')).toBe('B')
    expect(await prewarm()).not.toBeNull()
    expect(booted[0]).toBe('B')
    // The installer is warmed only after a boot of ours.
    expect(warmed).toEqual(['B'])
    // Never fails a run: Tapflow off is nothing to do.
    const off = createSimulatorPrewarm({ paths, target: () => ({ port: 4310, nodePath: '/n' }), answering: async () => false, openTools: async () => tools })
    expect(await off()).toBeNull()
  })
})

describe('Flutter failures say what to do', () => {
  it('names the Dart SDK a project needs, a workspace member and a path dependency outside the project', async () => {
    const { flutterFailureHint } = await import('../adapters/mobile-build')
    expect(flutterFailureHint('The current Dart SDK version is 3.12.1.\n\nBecause compass_app requires SDK version ^3.14.0-0, version solving failed.'))
      .toBe('compass_app needs Dart ^3.14.0-0, and the Flutter on this Mac has Dart 3.12.1. Update Flutter (`flutter upgrade`, or the channel the project uses) and run the test again.')
    expect(flutterFailureHint('Found a pubspec.yaml at /x. But it has resolution `workspace`.\nBut found no workspace root including it in parent directories.')).toContain('pub workspace')
    expect(flutterFailureHint('Because compass_app depends on analysis_defaults from path which doesn\'t exist (could not find package analysis_defaults at "../../analysis_defaults"), version solving failed.'))
      .toContain('depends on analysis_defaults at ../../analysis_defaults')
    expect(flutterFailureHint('Gradle build failed')).toBeNull()
  })
})

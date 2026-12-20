// What the app's own tests use of a mobile project: its scheme, its DerivedData, its dependencies, its flavor.
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import { afterEach, describe, expect, it } from 'vitest'
import { applicationTargets, chooseScheme, createMobileBuilder, isBuildErrorLine, sharedSchemes, type StepRunner } from '../adapters/mobile-build'

const dirs: string[] = []
afterEach(() => { for (const dir of dirs.splice(0)) fs.rmSync(dir, { recursive: true, force: true }) })
const temp = () => { const dir = fs.realpathSync(fs.mkdtempSync(path.join(os.tmpdir(), 'mobile-build-'))); dirs.push(dir); return dir }
const write = (root: string, file: string, content = '') => { fs.mkdirSync(path.dirname(path.join(root, file)), { recursive: true }); fs.writeFileSync(path.join(root, file), content) }
const quiet: StepRunner = { run: async () => ({ code: 0, tail: '' }) }

describe('chooseScheme', () => {
  it('prefers the scheme named like the container and skips test and pod schemes', () => {
    expect(chooseScheme(['ShopTests', 'Pods-Shop', 'Shop'], 'Shop.xcworkspace')).toBe('Shop')
    expect(chooseScheme(['Pods-App', 'App Dev', 'AppTests'], 'Shop.xcodeproj')).toBe('App Dev')
    expect(chooseScheme(['ShopTests'], 'Shop.xcodeproj')).toBeNull()
  })
})

describe('Xcode projects', () => {
  it('reads shared schemes from the project, without xcodebuild -list (it can take minutes resolving packages)', () => {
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

  it('remembers the scheme per project, and falls back to the app target Xcode would make one of (a project that shares none)', async () => {
    const pbx = `/* Begin PBXNativeTarget section */
      7555FF7A = { isa = PBXNativeTarget; buildConfigurationList = 1; name = iosApp; productName = iosApp; productType = "com.apple.product-type.application"; };
      7555FF8B = { isa = PBXNativeTarget; name = iosAppTests; productType = "com.apple.product-type.bundle.unit-test"; };`
    expect(applicationTargets(pbx)).toEqual(['iosApp'])
    const repo = temp()
    write(repo, 'iosApp/iosApp.xcodeproj/project.pbxproj', `productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n${pbx}`)
    let lists = 0
    const builder = createMobileBuilder({ runner: quiet, schemes: async () => { lists++; return [] }, buildRoot: temp() })
    const [app] = builder.apps(repo)
    expect(app).toMatchObject({ platform: 'ios', root: 'iosApp', xcodeContainer: 'iosApp.xcodeproj' })
    expect(await builder.scheme(repo, app!)).toBe('iosApp')
    expect(lists).toBe(2)
    // The unchanged project is not asked again.
    expect(await builder.scheme(repo, app!)).toBe('iosApp')
    expect(lists).toBe(2)
  }, 15_000)

  it('[spec:xcode-json-project/json-project-build] takes the scheme from the application target of a project.xcproj, and asks again when that file changes', async () => {
    const repo = temp()
    const json = '{ "targets": [ { "name": "iosAppTests", "product-type": "bundle.unit-test", }, { "name": "iosApp", "product-type": "application", "build-settings": { "SDKROOT": "iphoneos", }, }, ], }'
    write(repo, 'iosApp/iosApp.xcodeproj/project.xcproj', json)
    let lists = 0
    const builder = createMobileBuilder({ runner: quiet, schemes: async () => { lists++; return [] }, buildRoot: temp() })
    const [app] = builder.apps(repo)
    expect(await builder.scheme(repo, app!)).toBe('iosApp')
    expect(lists).toBe(2)
    expect(await builder.scheme(repo, app!)).toBe('iosApp')
    expect(lists).toBe(2)
    const file = path.join(repo, 'iosApp/iosApp.xcodeproj/project.xcproj')
    fs.utimesSync(file, new Date(), new Date(Date.now() + 60_000))
    expect(await builder.scheme(repo, app!)).toBe('iosApp')
    expect(lists).toBe(4)
  }, 20_000)

  it('keeps Xcode\'s output outside the working copy, one folder per copy, and prunes what nobody used for weeks', () => {
    const repo = temp()
    write(repo, '.specrails/mobile-build/ios/SourcePackages/checkouts/Pkg/.git/HEAD', 'ref')
    const buildRoot = temp()
    const stale = path.join(buildRoot, 'stale0000000000')
    fs.mkdirSync(stale)
    fs.utimesSync(stale, new Date(Date.now() - 30 * 86_400_000), new Date(Date.now() - 30 * 86_400_000))
    const builder = createMobileBuilder({ runner: quiet, buildRoot })
    const derived = builder.derivedData(repo)
    expect(derived.startsWith(buildRoot)).toBe(true)
    // What an earlier version left inside the working copy is removed, and the stale output of another copy too.
    expect(fs.existsSync(path.join(repo, '.specrails/mobile-build'))).toBe(false)
    expect(fs.existsSync(stale)).toBe(false)
    // The same working copy keeps its folder (incremental).
    expect(builder.derivedData(repo)).toBe(derived)
    expect(builder.derivedData(temp())).not.toBe(derived)
  })
})

describe('build error lines', () => {
  it('tells a compiler\'s or a build tool\'s error line from the rest of the output', () => {
    const lines = [
      'SwiftDriverJobDiscovery normal arm64 Compiling Tabs.swift',
      "/x/App/Tabs/ToolbarTab.swift:26:16: error: value of type 'some ToolbarContent' has no member 'axisBehavior'",
      'e: file:///x/shared/src/Main.kt:3:5 Unresolved reference: foo',
      '* What went wrong:',
      'note: Disabling hardened runtime',
    ]
    expect(lines.map(isBuildErrorLine)).toEqual([false, true, true, true, false])
  })
})

describe('dependencies before the tests', () => {
  it('installs the JavaScript packages of a fresh checkout with the project\'s package manager, and says why when it cannot', async () => {
    const repo = temp()
    write(repo, 'package.json', JSON.stringify({ dependencies: { 'react-native': '0.88.1' } }))
    write(repo, 'package-lock.json', '{}')
    write(repo, 'android/settings.gradle', '')
    write(repo, 'android/app/build.gradle', 'apply plugin: "com.android.application"')
    const ran: string[][] = []
    const lines: string[] = []
    const builder = createMobileBuilder({ runner: { run: async (step) => { ran.push([...step]); return { code: 0, tail: '' } } }, buildRoot: temp() })
    const apps = builder.apps(repo)
    expect(apps.some((app) => app.stack === 'react-native')).toBe(true)
    expect(await builder.prepare(repo, apps, (line) => lines.push(line))).toBeNull()
    expect(ran).toEqual([['npm', 'ci', '--no-audit', '--no-fund']])
    expect(lines[0]).toMatch(/no node_modules yet/)
    const failing = createMobileBuilder({ runner: { run: async () => ({ code: 1, tail: 'npm ERR! code ERESOLVE' }) }, buildRoot: temp() })
    expect(await failing.prepare(repo, apps, () => {})).toMatchObject({ outcome: 'failed', command: 'npm ci --no-audit --no-fund', detail: expect.stringMatching(/could not be installed/) })
  })

  it('runs pod install for a native iOS app whose pods are missing, with CocoaPods\' own reason on failure', async () => {
    const repo = temp()
    write(repo, 'Shop.xcodeproj/project.pbxproj', 'productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n')
    write(repo, 'Podfile', 'pod "X"')
    const ran: string[][] = []
    const builder = createMobileBuilder({ runner: { run: async (step) => { ran.push([...step]); return { code: 0, tail: '' } } }, buildRoot: temp() })
    expect(await builder.prepare(repo, builder.apps(repo), () => {})).toBeNull()
    expect(ran).toEqual([['pod', 'install']])
    const failing = createMobileBuilder({ runner: { run: async () => ({ code: 1, tail: '[!] CocoaPods could not find compatible versions for pod "X"' }) }, buildRoot: temp() })
    expect(await failing.prepare(repo, failing.apps(repo), () => {})).toMatchObject({ outcome: 'failed', command: 'pod install', detail: expect.stringMatching(/could not find compatible versions/) })
  })
})

describe('the Android variant the tests run on', () => {
  it('is the default (else the first) product flavor the module declares, and none when it declares none', () => {
    const flavored = temp()
    write(flavored, 'settings.gradle.kts', '')
    write(flavored, 'app/build.gradle.kts', 'plugins { id("com.android.application") }\nandroid {\n  productFlavors {\n    create("prod") { }\n    create("demo") { }\n  }\n}\n')
    const builder = createMobileBuilder({ runner: quiet, buildRoot: temp() })
    const [app] = builder.apps(flavored)
    expect(app).toMatchObject({ platform: 'android' })
    expect(builder.flavor(flavored, app!)).toBe('demo')
    const plain = temp()
    write(plain, 'settings.gradle.kts', '')
    write(plain, 'app/build.gradle.kts', 'plugins { id("com.android.application") }')
    const [plainApp] = builder.apps(plain)
    expect(builder.flavor(plain, plainApp!)).toBeNull()
  })
})

describe('a project with no app Specrails recognises', () => {
  it('says what its Xcode project lacks, for the message of a test run that found nothing', () => {
    const repo = temp()
    write(repo, 'Mac.xcodeproj/project.pbxproj', 'productType = "com.apple.product-type.application";\nSDKROOT = macosx;\n')
    const builder = createMobileBuilder({ runner: quiet, buildRoot: temp() })
    expect(builder.apps(repo)).toEqual([])
    expect(builder.whyNoIosApp(repo)).toMatch(/macOS app/)
    expect(builder.whyNoIosApp(temp())).toBeNull()
  })
})

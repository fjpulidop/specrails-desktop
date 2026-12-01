import { describe, expect, it } from 'vitest'
import { buildPlan, explainNoIosApp, choosePlatforms, detectMobileApps, jsInstallCommand, pickArtifact, pickDebugApk, podsNeedInstall, type ProjectFiles } from '../mobile-project'

/** An in-memory repository: file path → content ('' for an empty file); directories are implied. */
function repo(tree: Record<string, string>): ProjectFiles {
  const paths = Object.keys(tree)
  return {
    exists: (path) => paths.some((file) => file === path || file.startsWith(path + '/')),
    list: (dir) => [...new Set(paths.filter((file) => dir === '' || file.startsWith(dir + '/')).map((file) => (dir === '' ? file : file.slice(dir.length + 1)).split('/')[0]!))],
    read: (path) => tree[path] ?? null,
  }
}

const IOS_PBX = 'productType = "com.apple.product-type.application";\nSDKROOT = iphoneos;\n'
const MAC_PBX = 'productType = "com.apple.product-type.application";\nSDKROOT = macosx;\n'
const ANDROID_APP = 'plugins {\n  id("com.android.application")\n}\n'

describe('detectMobileApps', () => {
  it('finds a native iOS app and prefers its CocoaPods workspace', () => {
    expect(detectMobileApps(repo({ 'Shop.xcodeproj/project.pbxproj': IOS_PBX, 'Shop.xcworkspace/contents.xcworkspacedata': '', 'Shop/App.swift': '' })))
      .toEqual([{ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcworkspace' }])
  })

  it('ignores a macOS-only Xcode project and a framework', () => {
    expect(detectMobileApps(repo({ 'Mac.xcodeproj/project.pbxproj': MAC_PBX }))).toEqual([])
    expect(detectMobileApps(repo({ 'Kit.xcodeproj/project.pbxproj': 'productType = "com.apple.product-type.framework";\nSDKROOT = iphoneos;\n' }))).toEqual([])
  })

  it('[spec:mobile-cross-platform-builds/ios-detection] finds an iOS app whose SDK is set in .xcconfig files or only by its deployment target', () => {
    const APP = 'productType = "com.apple.product-type.application";\n'
    // A modular workspace (several child projects): the app project names its configs, SDKROOT lives there.
    const modular = repo({
      'Shop.xcworkspace/contents.xcworkspacedata': '',
      'Shop.xcodeproj/project.pbxproj': `${APP}A1 /* Debug.xcconfig */ = {isa = PBXFileReference; path = Debug.xcconfig; sourceTree = "<group>"; };\nbaseConfigurationReference = A1 /* Debug.xcconfig */;\n`,
      'Configurations/Debug.xcconfig': '#include "Base.xcconfig"\nSDKROOT = iphoneos\n',
      'ShopModules/ShopModules.xcodeproj/project.pbxproj': 'productType = "com.apple.product-type.framework";\nSDKROOT = iphoneos;\n',
    })
    expect(detectMobileApps(modular)).toEqual([{ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcworkspace' }])
    expect(detectMobileApps(repo({ 'App.xcodeproj/project.pbxproj': `${APP}IPHONEOS_DEPLOYMENT_TARGET = 16.0;\n` }))).toHaveLength(1)
  })

  it('[spec:xcode-json-project/json-project-detection] finds an iOS app whose project is stored as project.xcproj (Xcode 27)', () => {
    // The shape Xcode 27.2 writes: trailing commas, flat build settings, files by path under their group.
    const project = (target: string, settings: string, top = '') => `{
  "configurations": [
    { "name": "Debug", "file": "id:A1" },
  ],
  "files": [
    { "kind": "group", "path": "Shop", "children": [
      { "path": "App.swift", "target-membership": ["Shop/compile-sources"] },
      { "kind": "group", "path": "../Configurations", "children": [
        { "path": "Debug.xcconfig", "id": "A1", "encoding": "utf8" },
      ] },
    ] },
  ],
  "targets": [
    { "name": "Shop", "product-type": "${target}", "build-settings": { ${settings} "HEADER_SEARCH_PATHS": ["$(inherited)", "a,]"], }, },
    { "name": "ShopTests", "product-type": "bundle.unit-test", "test-host-target": "Shop", "build-settings": { "IPHONEOS_DEPLOYMENT_TARGET": "18.0", }, },
    { "name": "Lint", "kind": "aggregate", "build-settings": {}, },
  ],
  "build-settings": { ${top} "SWIFT_VERSION": "5.0", },
  "last-upgrade": "27.2",
}
`
    const app = { platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcodeproj' }
    const at = (text: string, more: Record<string, string> = {}) => repo({ 'Shop.xcodeproj/project.xcproj': text, ...more })
    expect(detectMobileApps(at(project('application', '', '"SDKROOT": "iphoneos",')))).toEqual([app])
    expect(detectMobileApps(at(project('application', '"IPHONEOS_DEPLOYMENT_TARGET": "18.0",')))).toEqual([app])
    expect(detectMobileApps(at(project('application', '"SDKROOT[arch=arm64]": "iphonesimulator",')))).toEqual([app])
    // The SDK only in an .xcconfig of the file tree; the workspace beside the project is what gets built.
    expect(detectMobileApps(at(project('application', ''), { 'Configurations/Debug.xcconfig': 'SDKROOT = iphoneos\n', 'Shop.xcworkspace/contents.xcworkspacedata': '' })))
      .toEqual([{ ...app, xcodeContainer: 'Shop.xcworkspace' }])
    // Only the application target and the project count: the test bundle's deployment target does not make an app.
    expect(explainNoIosApp(at(project('framework', '')))).toMatch(/Shop\.xcodeproj has no application target/)
    expect(explainNoIosApp(at(project('application', '')))).toMatch(/no build setting says it is for iOS/)
    expect(explainNoIosApp(at(project('application', '', '"SDKROOT": "macosx",')))).toMatch(/builds a macOS app/)
    // Unknown content is a file that could not be read, never "no app" or "restore it from git".
    expect(explainNoIosApp(at('x'))).toBe('Shop.xcodeproj/project.xcproj could not be read (it is not the JSON Xcode writes).')
    expect(explainNoIosApp(at('{ "files": [] }'))).toMatch(/could not be read/)
    // Both files: the property list is the project (what an older Xcode reads).
    expect(explainNoIosApp(at(project('application', '', '"SDKROOT": "iphoneos",'), { 'Shop.xcodeproj/project.pbxproj': MAC_PBX }))).toMatch(/macOS app/)
    // A conflicted file is still the app (its first side), so the build can name the conflict lines.
    const conflicted = project('application', '', '"SDKROOT": "iphoneos",').replace('      { "path": "App.swift", "target-membership": ["Shop/compile-sources"] },\n', '<<<<<<< HEAD\n      { "path": "Cart.swift" },\n=======\n      { "path": "Pay.swift" },\n>>>>>>> feature/pay\n')
    expect(conflicted).toContain('<<<<<<< HEAD')
    expect(detectMobileApps(at(conflicted))).toEqual([app])
    expect(explainNoIosApp(at('{\n<<<<<<< HEAD\n"targets": [\n=======\n>>>>>>> x\n'))).toMatch(/project\.xcproj has an unresolved merge conflict \(line 2\)\. Keep the entries of both sides, delete/)
  })

  it('[spec:mobile-cross-platform-builds/ios-detection] says why an Xcode project is not an iOS app it can build', () => {
    expect(explainNoIosApp(repo({ 'Shop.xcodeproj/project.xcworkspace/x': '', 'Shop.xcodeproj/xcshareddata/x': '' })))
      .toMatch(/Shop\.xcodeproj has no project\.pbxproj or project\.xcproj \(it has project\.xcworkspace, xcshareddata\)\. Xcode cannot open it either/)
    expect(explainNoIosApp(repo({ 'Mac.xcodeproj/project.pbxproj': MAC_PBX }))).toMatch(/macOS app/)
    expect(explainNoIosApp(repo({ 'Kit.xcodeproj/project.pbxproj': 'productType = "com.apple.product-type.framework";\n' }))).toMatch(/no application target/)
    expect(explainNoIosApp(repo({ 'package.json': '{}' }))).toBeNull()
  })

  it('finds a native Android app module, Kotlin or Groovy DSL, including version-catalog plugins', () => {
    expect(detectMobileApps(repo({ 'settings.gradle.kts': '', 'app/build.gradle.kts': ANDROID_APP })))
      .toEqual([{ platform: 'android', stack: 'gradle', root: '', gradleModule: 'app' }])
    expect(detectMobileApps(repo({ 'settings.gradle': '', 'mobile/build.gradle': "apply plugin: 'com.android.application'" }))[0]).toMatchObject({ gradleModule: 'mobile' })
    expect(detectMobileApps(repo({ 'settings.gradle.kts': '', 'app/build.gradle.kts': 'plugins { alias(libs.plugins.android.application) }' }))).toHaveLength(1)
    expect(detectMobileApps(repo({ 'settings.gradle.kts': '', 'lib/build.gradle.kts': 'plugins { id("com.android.library") }' }))).toEqual([])
  })

  it('finds both apps of a Kotlin Multiplatform project one level down', () => {
    const apps = detectMobileApps(repo({ 'iosApp/iosApp.xcodeproj/project.pbxproj': IOS_PBX, 'settings.gradle.kts': '', 'androidApp/build.gradle.kts': ANDROID_APP, 'shared/src/commonMain/a.kt': '' }))
    expect(apps.map((app) => [app.platform, app.root])).toEqual([['android', ''], ['ios', 'iosApp']])
  })

  it('[spec:mobile-device-testing/app-detection] recognises the camelCase plugin alias of the Kotlin Multiplatform wizard (JetBrains\' KMP-App-Template)', () => {
    const apps = detectMobileApps(repo({
      'iosApp/iosApp.xcodeproj/project.pbxproj': IOS_PBX, 'settings.gradle.kts': 'include(":shared")\ninclude(":androidApp")',
      'androidApp/build.gradle.kts': 'plugins {\n    alias(libs.plugins.androidApplication)\n    alias(libs.plugins.composeCompiler)\n}',
      'shared/build.gradle.kts': 'plugins { alias(libs.plugins.androidKotlinMultiplatformLibrary) }',
    }))
    expect(apps.map((app) => [app.platform, app.root, app.gradleModule])).toEqual([['android', '', 'androidApp'], ['ios', 'iosApp', undefined]])
    // The library alias is not an app.
    expect(detectMobileApps(repo({ 'settings.gradle.kts': '', 'lib/build.gradle.kts': 'plugins { alias(libs.plugins.androidLibrary) }' }))).toEqual([])
  })

  it('recognises Flutter once for each platform, not its native folders again', () => {
    const apps = detectMobileApps(repo({ 'pubspec.yaml': 'dependencies:\n  flutter:\n    sdk: flutter\n', 'ios/Runner.xcodeproj/project.pbxproj': IOS_PBX, 'android/settings.gradle': '', 'android/app/build.gradle': ANDROID_APP }))
    expect(apps).toEqual([{ platform: 'ios', stack: 'flutter', root: '' }, { platform: 'android', stack: 'flutter', root: '' }])
  })

  it('recognises React Native with its native folders, and managed Expo without them', () => {
    const rn = detectMobileApps(repo({ 'package.json': JSON.stringify({ dependencies: { 'react-native': '0.80.0' } }), 'ios/App.xcodeproj/project.pbxproj': IOS_PBX, 'ios/App.xcworkspace/x': '', 'android/settings.gradle': '', 'android/app/build.gradle': ANDROID_APP }))
    expect(rn).toEqual([
      { platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: 'App.xcworkspace' },
      { platform: 'android', stack: 'react-native', root: 'android', gradleModule: 'app' },
    ])
    const expo = detectMobileApps(repo({ 'package.json': JSON.stringify({ dependencies: { expo: '^55.0.0', 'react-native': '0.80.0' } }), 'app/index.tsx': '' }))
    expect(expo.map((app) => [app.platform, app.stack])).toEqual([['ios', 'expo'], ['android', 'expo']])
  })

  it('reports nothing for a web project', () => {
    expect(detectMobileApps(repo({ 'package.json': JSON.stringify({ dependencies: { react: '19' } }), 'src/index.tsx': '' }))).toEqual([])
  })
})

describe('choosePlatforms', () => {
  const both = [{ platform: 'ios' as const, stack: 'flutter' as const, root: '' }, { platform: 'android' as const, stack: 'flutter' as const, root: '' }]

  it('uses the only platform there is, without asking', () => {
    expect(choosePlatforms([both[0]!], ['lib/main.dart'])).toEqual({ kind: 'single', platform: 'ios' })
    expect(choosePlatforms([], ['x'])).toEqual({ kind: 'none' })
  })

  it('asks for a multiplatform project, recommending the platform the change touched', () => {
    expect(choosePlatforms(both, ['ios/Runner/AppDelegate.swift'])).toEqual({ kind: 'ask', recommended: 'ios' })
    expect(choosePlatforms(both, ['android/app/src/main/kotlin/Main.kt'])).toEqual({ kind: 'ask', recommended: 'android' })
    expect(choosePlatforms(both, ['lib/main.dart'])).toEqual({ kind: 'ask', recommended: 'both' })
    expect(choosePlatforms(both, ['ios/a.swift', 'android/b.kt'])).toEqual({ kind: 'ask', recommended: 'both' })
  })

  it('recommends the person\'s last choice for the project', () => {
    expect(choosePlatforms(both, ['ios/a.swift'], 'android')).toEqual({ kind: 'ask', recommended: 'android' })
  })
})

describe('buildPlan', () => {
  const DD = '/Users/me/.specrails/mobile-build/0123456789abcdef/ios'
  it('builds a native iOS app for the simulator, unsigned, into Specrails\' build folder outside the repository', () => {
    const plan = buildPlan({ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcworkspace' }, { scheme: 'Shop', derivedDataPath: DD })
    expect(plan.steps).toEqual([['xcodebuild', '-workspace', 'Shop.xcworkspace', '-scheme', 'Shop', '-configuration', 'Debug', '-sdk', 'iphonesimulator',
      '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', DD, '-skipPackagePluginValidation', '-skipMacroValidation',
      'ARCHS=arm64', 'ONLY_ACTIVE_ARCH=YES', 'COMPILER_INDEX_STORE_ENABLE=NO', 'CODE_SIGNING_ALLOWED=NO', 'build']])
    expect(plan).toMatchObject({ cwd: '', artifactDir: `${DD}/Build/Products/Debug-iphonesimulator`, artifactExtension: '.app' })
    // Never a path inside the working copy (it would join a loop's or an Intent's change set).
    expect(() => buildPlan({ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'Shop.xcodeproj' }, { scheme: 'Shop', derivedDataPath: '.specrails/mobile-build/ios' })).toThrow(/outside the working copy/)
  })

  it('uses the same derived data when the build runs in a subfolder', () => {
    const plan = buildPlan({ platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: 'App.xcworkspace' }, { scheme: 'App', derivedDataPath: DD })
    // Pods are installed by the builder only when they are missing or stale (podsNeedInstall), never on every build.
    expect(plan.steps).toHaveLength(1)
    expect(plan.steps[0]).toContain(DD)
    expect(plan.cwd).toBe('ios')
  })

  it('builds Android debug APKs with the module\'s Gradle wrapper, and Flutter with its own CLI', () => {
    expect(buildPlan({ platform: 'android', stack: 'gradle', root: '', gradleModule: 'app' })).toMatchObject({ steps: [['./gradlew', ':app:assembleDebug']], artifactDir: 'app/build/outputs/apk', artifactExtension: '.apk' })
    // A known flavor: only that variant.
    expect(buildPlan({ platform: 'android', stack: 'gradle', root: '', gradleModule: 'app' }, { flavor: 'demo' }).steps[0]).toEqual(['./gradlew', ':app:assembleDemoDebug'])
    expect(buildPlan({ platform: 'android', stack: 'flutter', root: '' }).steps[0]).toEqual(['flutter', 'build', 'apk', '--debug', '--target-platform', 'android-arm64'])
    expect(buildPlan({ platform: 'ios', stack: 'flutter', root: '' }).steps[0]).toEqual(['flutter', 'build', 'ios', '--simulator', '--debug'])
  })

  it('refuses an Xcode build without its scheme', () => {
    expect(() => buildPlan({ platform: 'ios', stack: 'xcode', root: '', xcodeContainer: 'A.xcodeproj' })).toThrow('scheme')
  })
})

describe('pickDebugApk', () => {
  it('finds the debug APK of a plain app and of a flavored one, the remembered flavor first', () => {
    expect(pickDebugApk(['debug/app-debug.apk', 'debug/output-metadata.json'])).toEqual({ path: 'debug/app-debug.apk', flavor: null })
    const flavored = ['prod/debug/app-prod-debug.apk', 'demo/debug/app-demo-debug.apk', 'demo/debug/app-demo-debug-androidTest.apk']
    expect(pickDebugApk(flavored)).toEqual({ path: 'demo/debug/app-demo-debug.apk', flavor: 'demo' })
    expect(pickDebugApk(flavored, 'prod')).toEqual({ path: 'prod/debug/app-prod-debug.apk', flavor: 'prod' })
    expect(pickDebugApk(['release/app-release.apk'])).toBeNull()
  })
})

describe('pickArtifact', () => {
  it('prefers an arm64 or universal APK and never a test build', () => {
    expect(pickArtifact(['app-x86_64-debug.apk', 'app-arm64-v8a-debug.apk', 'app-universal-debug.apk'], '.apk')).toBe('app-arm64-v8a-debug.apk')
    expect(pickArtifact(['app-debug-androidTest.apk', 'app-debug.apk'], '.apk')).toBe('app-debug.apk')
    expect(pickArtifact(['ShopUITests-Runner.app', 'Shop.app'], '.app')).toBe('Shop.app')
    expect(pickArtifact(['readme.txt'], '.apk')).toBeNull()
  })
})

describe('pickDevice', () => {
  const d = (name: string, platform: string, status = 'shutdown', formFactor = 'phone') => ({ id: name, name, platform, status, formFactor, sessionId: `s-${name}` })

  it('reuses a booted stock phone, then a stock phone, never a person-named or tablet first', async () => {
    const { pickDevice } = await import('../mobile-project')
    const list = [d('olimar', 'ios', 'booted'), d('iPad Pro 13-inch (M5)', 'ios', 'booted', 'tablet'), d('iPhone 17 Pro', 'ios'), d('iPhone 17', 'ios', 'booted'), d('tapflow-phone', 'android')]
    expect(pickDevice(list, 'ios')?.name).toBe('iPhone 17')
    expect(pickDevice(list.filter((x) => x.name !== 'iPhone 17'), 'ios')?.name).toBe('olimar') // booted beats a cold boot
    expect(pickDevice([d('olimar', 'ios'), d('iPhone 17 Pro', 'ios')], 'ios')?.name).toBe('iPhone 17 Pro')
    expect(pickDevice(list, 'android')?.name).toBe('tapflow-phone')
    expect(pickDevice([d('iPad Air 11-inch (M4)', 'ios', 'shutdown', 'tablet')], 'ios')?.name).toBe('iPad Air 11-inch (M4)')
    expect(pickDevice(list, 'android' as const) && pickDevice([], 'ios')).toBeNull()
  })
})

describe('dependencies of cross-platform and CocoaPods apps', () => {
  const files = (names: string[]) => ({ exists: (relative: string) => names.includes(relative) })
  it('installs JavaScript dependencies with the project\'s own package manager', () => {
    expect(jsInstallCommand(files(['package-lock.json']), true)).toEqual(['npm', 'ci', '--no-audit', '--no-fund'])
    expect(jsInstallCommand(files(['package-lock.json']), false)).toEqual(['npm', 'install', '--no-audit', '--no-fund'])
    expect(jsInstallCommand(files(['pnpm-lock.yaml', 'package-lock.json']), true)).toEqual(['pnpm', 'install', '--frozen-lockfile'])
    expect(jsInstallCommand(files(['yarn.lock']), true)).toEqual(['yarn', 'install', '--frozen-lockfile'])
    expect(jsInstallCommand(files(['yarn.lock', '.yarnrc.yml']), true)).toEqual(['yarn', 'install', '--immutable'])
    expect(jsInstallCommand(files(['bun.lock']), true)).toEqual(['bun', 'install', '--frozen-lockfile'])
    // No lockfile: none is written (it would become part of the change).
    expect(jsInstallCommand(files([]), true)).toEqual(['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock'])
  })

  it('runs pod install only when the installed pods differ from the lockfile', () => {
    const read = (map: Record<string, string>) => (relative: string) => map[relative] ?? null
    expect(podsNeedInstall(read({}), 'ios')).toBe(false)
    expect(podsNeedInstall(read({ 'ios/Podfile': 'pod "X"' }), 'ios')).toBe(true)
    expect(podsNeedInstall(read({ 'ios/Podfile': 'pod "X"', 'ios/Podfile.lock': 'A', 'ios/Pods/Manifest.lock': 'A' }), 'ios')).toBe(false)
    expect(podsNeedInstall(read({ 'ios/Podfile': 'pod "X"', 'ios/Podfile.lock': 'B', 'ios/Pods/Manifest.lock': 'A' }), 'ios')).toBe(true)
  })
})

describe('Expo per platform', () => {
  it('keeps prebuilding the platform whose native folder is missing', () => {
    const files: ProjectFiles = {
      exists: (relative) => ['package.json', 'ios', 'ios/App.xcodeproj'].includes(relative),
      read: (relative) => relative === 'package.json' ? JSON.stringify({ dependencies: { expo: '~58.1.0', 'react-native': '0.88.1' } })
        : relative === 'ios/App.xcodeproj/project.pbxproj' ? 'com.apple.product-type.application"; SDKROOT = iphoneos;' : null,
      list: (relative) => relative === 'ios' ? ['App.xcodeproj'] : relative === '' ? ['ios', 'package.json'] : [],
    }
    expect(detectMobileApps(files)).toEqual([
      { platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: 'App.xcodeproj' },
      { platform: 'android', stack: 'expo', root: '' },
    ])
  })
})

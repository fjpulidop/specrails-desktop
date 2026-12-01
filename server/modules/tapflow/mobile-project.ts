/**
 * Which mobile apps a repository builds, how to build each one for a simulator/emulator, and which platform
 * to test first. Pure: the file system is a port (`ProjectFiles`), so the rules are testable with fixtures.
 *
 * Tapflow installs only simulator builds: an iOS `.app` built for the simulator (zipped on upload) and an
 * arm64 `.apk`; never `.ipa` or `.aab`. It never builds; Specrails does, with the project's own tools.
 */

import { conflictFirstSide, pbxprojConflictLines, readXcodeJsonProject, xcodeProjectProblem, type XcodeJsonProject } from './xcode-project'

export type MobilePlatform = 'ios' | 'android'
export type MobileStack = 'xcode' | 'gradle' | 'flutter' | 'react-native' | 'expo'

export interface MobileApp {
  platform: MobilePlatform
  stack: MobileStack
  /** Directory the build runs in, relative to the repository root ('' = the root). */
  root: string
  /** iOS: the `.xcworkspace` (preferred, CocoaPods) or `.xcodeproj` to build, relative to `root`. */
  xcodeContainer?: string
  /** Android: the Gradle module of the application (e.g. `app`). */
  gradleModule?: string
}

/** Read-only view of the repository (paths are relative to its root, '/'-separated). */
export interface ProjectFiles {
  exists(path: string): boolean
  /** Entry names of a directory, or [] when it does not exist. */
  list(dir: string): string[]
  /** File content (bounded by the adapter), or null. */
  read(path: string): string | null
}

const join = (...parts: string[]) => parts.filter(Boolean).join('/')
const SKIP = new Set(['node_modules', 'Pods', 'build', 'DerivedData', '.git', '.specrails', '.gradle', 'vendor'])

function packageJson(files: ProjectFiles, dir: string): { dependencies?: Record<string, string>; devDependencies?: Record<string, string> } | null {
  const raw = files.read(join(dir, 'package.json'))
  if (!raw) return null
  try { return JSON.parse(raw) } catch { return null }
}

function dependsOn(pkg: ReturnType<typeof packageJson>, name: string): boolean {
  return Boolean(pkg && (pkg.dependencies?.[name] || pkg.devDependencies?.[name]))
}

const APP_TARGET = /com\.apple\.product-type\.application"?;/
// Build settings that only an iOS (or iPadOS) target has. Modular projects often keep SDKROOT in `.xcconfig`
// files, so the deployment target or the device family alone is enough.
const IOS_SETTING = /SDKROOT = iphoneos;|IPHONEOS_DEPLOYMENT_TARGET = |TARGETED_DEVICE_FAMILY = |SUPPORTED_PLATFORMS = "[^"]*iphone/
const IOS_XCCONFIG = /^\s*(SDKROOT\s*=\s*iphoneos|IPHONEOS_DEPLOYMENT_TARGET\s*=|TARGETED_DEVICE_FAMILY\s*=)/m

/** The `.xcconfig` files a project's configurations are based on, relative to the repository root. */
function xcconfigsOf(files: ProjectFiles, xcodeproj: string, paths: Iterable<string>): string[] {
  const parent = xcodeproj.includes('/') ? xcodeproj.slice(0, xcodeproj.lastIndexOf('/')) : ''
  const names = new Set<string>(paths)
  const found: string[] = []
  for (const name of names) {
    // Paths in a project are usually relative to their group; the file's own name is tried under the
    // project's folder and the usual config folders when the group path is not the folder's.
    const base = name.split('/').pop()!
    const candidates = [join(parent, name), join(parent, base), join(parent, 'Configurations', base), join(parent, 'Config', base), join(parent, 'Configs', base), join(parent, 'xcconfigs', base)]
    const hit = candidates.find((candidate) => files.exists(candidate))
    if (hit) found.push(hit)
  }
  return found
}
const iosXcconfig = (files: ProjectFiles, xcodeproj: string, paths: Iterable<string>) => xcconfigsOf(files, xcodeproj, paths).some((config) => IOS_XCCONFIG.test(files.read(config) ?? ''))

/** An app target for iOS in an Xcode project (not a framework, not macOS-only). */
function isIosAppProject(files: ProjectFiles, xcodeproj: string): boolean {
  return iosAppProblem(files, xcodeproj) === null
}

const NO_APP_TARGET = (xcodeproj: string) => `${xcodeproj} has no application target (only frameworks, libraries or tests).`
const MAC_APP = (xcodeproj: string) => `${xcodeproj} builds a macOS app, not an iOS one.`
const NOT_IOS = (xcodeproj: string) => `${xcodeproj} has an application target, but no build setting says it is for iOS (SDKROOT = iphoneos).`

/** Why an Xcode project is not an iOS app Specrails builds, or null when it is one. */
function iosAppProblem(files: ProjectFiles, xcodeproj: string): string | null {
  const pbxPath = join(xcodeproj, 'project.pbxproj')
  const pbx = files.read(pbxPath)
  if (pbx === null) {
    if (files.exists(pbxPath)) return `${xcodeproj}/project.pbxproj could not be read.`
    // Xcode 27 stores the project as JSON (`project.xcproj`) in place of the property list.
    const jsonPath = join(xcodeproj, 'project.xcproj')
    const json = files.read(jsonPath)
    if (json !== null) {
      // A conflicted file is not JSON: one side says what the project is, and the build names the conflict lines.
      const conflicted = pbxprojConflictLines(json).length > 0
      const project = readXcodeJsonProject(json) ?? (conflicted ? readXcodeJsonProject(conflictFirstSide(json)) : null)
      if (!project && conflicted) return xcodeProjectProblem(jsonPath, json, null)
      return jsonProjectProblem(files, xcodeproj, project)
    }
    return files.exists(jsonPath)
      ? `${xcodeproj}/project.xcproj could not be read.`
      : `${xcodeproj} has no project.pbxproj or project.xcproj (it has ${files.list(xcodeproj).join(', ') || 'nothing'}). Xcode cannot open it either: restore the file from git.`
  }
  if (!APP_TARGET.test(pbx)) return NO_APP_TARGET(xcodeproj)
  if (IOS_SETTING.test(pbx)) return null
  if (/SDKROOT = macosx;/.test(pbx) && !/SDKROOT = iphoneos;/.test(pbx)) return MAC_APP(xcodeproj)
  const named = [...pbx.matchAll(/path = "?([^";]+\.xcconfig)"?;/g)].map((match) => match[1]!)
  if (iosXcconfig(files, xcodeproj, named)) return null
  return NOT_IOS(xcodeproj)
}

/** The same rules for a project stored as JSON: only the project's and the application targets' settings count. */
function jsonProjectProblem(files: ProjectFiles, xcodeproj: string, project: XcodeJsonProject | null): string | null {
  if (!project) return `${xcodeproj}/project.xcproj could not be read (it is not the JSON Xcode writes).`
  const apps = project.targets.filter((target) => target.productType === 'application')
  if (!apps.length) return NO_APP_TARGET(xcodeproj)
  // A key can carry a condition (`SDKROOT[arch=arm64]`); a value is a string or a list of strings.
  const settings = [project.buildSettings, ...apps.map((target) => target.buildSettings)]
    .flatMap((group) => Object.entries(group).map(([key, value]) => [key.replace(/\[.*$/, ''), Array.isArray(value) ? value.join(' ') : String(value)] as const))
  const sdk = settings.filter(([key]) => key === 'SDKROOT').map(([, value]) => value)
  const ios = sdk.some((value) => value.startsWith('iphone'))
    || settings.some(([key, value]) => key === 'IPHONEOS_DEPLOYMENT_TARGET' || key === 'TARGETED_DEVICE_FAMILY' || (key === 'SUPPORTED_PLATFORMS' && value.includes('iphone')))
  if (ios) return null
  if (sdk.some((value) => value.startsWith('macosx'))) return MAC_APP(xcodeproj)
  if (iosXcconfig(files, xcodeproj, project.xcconfigs)) return null
  return NOT_IOS(xcodeproj)
}

/**
 * Why no iOS app was found, for the message that says so: the Xcode projects the repository has (root and one
 * level down) and what each lacks. Null when there is no Xcode project at all.
 */
export function explainNoIosApp(files: ProjectFiles): string | null {
  const problems: string[] = []
  for (const dir of ['', ...files.list('').filter((name) => !SKIP.has(name) && !name.startsWith('.') && !name.includes('.'))]) {
    for (const name of files.list(dir).filter((entry) => entry.endsWith('.xcodeproj'))) {
      const problem = iosAppProblem(files, join(dir, name))
      if (problem) problems.push(problem)
    }
  }
  return problems.length ? problems.slice(0, 3).join(' ') : null
}

/** The Xcode container to build in `dir`: a workspace that is not the project's inner one, else the project. */
function xcodeContainerIn(files: ProjectFiles, dir: string): string | null {
  const entries = files.list(dir)
  const project = entries.find((name) => name.endsWith('.xcodeproj') && isIosAppProject(files, join(dir, name)))
  if (!project) return null
  const workspace = entries.find((name) => name.endsWith('.xcworkspace'))
  return workspace ?? project
}

// `libs.plugins.androidApplication`: the camelCase alias of Kotlin Multiplatform's wizard and JetBrains' template.
const ANDROID_APP_PLUGIN = /com\.android\.application|android\.application\b|alias\(libs\.plugins\.android\.application\)|libs\.plugins\.androidApplication\b/

/** The Gradle application module under `dir` (Android Studio's default is `app`). */
function gradleAppModuleIn(files: ProjectFiles, dir: string): string | null {
  const isGradleRoot = ['settings.gradle', 'settings.gradle.kts'].some((name) => files.exists(join(dir, name)))
  if (!isGradleRoot) return null
  const candidates = ['app', ...files.list(dir).filter((name) => name !== 'app' && !SKIP.has(name) && !name.startsWith('.'))]
  for (const module of candidates) {
    for (const script of ['build.gradle.kts', 'build.gradle']) {
      const content = files.read(join(dir, module, script))
      if (content && ANDROID_APP_PLUGIN.test(content)) return module
    }
  }
  return null
}

/**
 * Every mobile app the repository builds. Cross-platform stacks (Flutter, React Native, Expo) are
 * recognised first, so their `ios/` and `android/` folders are not reported again as native apps.
 */
export function detectMobileApps(files: ProjectFiles): MobileApp[] {
  const apps: MobileApp[] = []
  const pubspec = files.read('pubspec.yaml')
  if (pubspec && /^\s*flutter:\s*$|sdk:\s*flutter/m.test(pubspec)) {
    if (files.exists('ios/Runner.xcodeproj') || files.exists('ios')) apps.push({ platform: 'ios', stack: 'flutter', root: '' })
    if (gradleAppModuleIn(files, 'android')) apps.push({ platform: 'android', stack: 'flutter', root: '' })
    return apps
  }
  const pkg = packageJson(files, '')
  if (dependsOn(pkg, 'react-native') || dependsOn(pkg, 'expo')) {
    const iosContainer = xcodeContainerIn(files, 'ios')
    const androidModule = gradleAppModuleIn(files, 'android')
    // Expo without native folders (managed workflow) is built after `expo prebuild`.
    // Per platform: an Expo app with one native folder committed (or generated) still prebuilds the other.
    const expo = dependsOn(pkg, 'expo')
    if (iosContainer) apps.push({ platform: 'ios', stack: 'react-native', root: 'ios', xcodeContainer: iosContainer })
    else if (expo) apps.push({ platform: 'ios', stack: 'expo', root: '' })
    if (androidModule) apps.push({ platform: 'android', stack: 'react-native', root: 'android', gradleModule: androidModule })
    else if (expo) apps.push({ platform: 'android', stack: 'expo', root: '' })
    return apps
  }
  // Native: the root and one level down (e.g. `iosApp/` and `androidApp/` of a Kotlin Multiplatform project).
  for (const dir of ['', ...files.list('').filter((name) => !SKIP.has(name) && !name.startsWith('.') && !name.includes('.'))]) {
    const container = xcodeContainerIn(files, dir)
    if (container && !apps.some((app) => app.platform === 'ios')) apps.push({ platform: 'ios', stack: 'xcode', root: dir, xcodeContainer: container })
    const module = gradleAppModuleIn(files, dir)
    if (module && !apps.some((app) => app.platform === 'android')) apps.push({ platform: 'android', stack: 'gradle', root: dir, gradleModule: module })
  }
  return apps
}

const IOS_SOURCE = /\.(swift|m|mm|h|xib|storyboard|plist|xcassets|entitlements)$|\.xcodeproj\/|(^|\/)ios\/|Podfile/
const ANDROID_SOURCE = /\.(kt|kts|java|gradle)$|(^|\/)android\/|AndroidManifest\.xml|(^|\/)res\//

export type PlatformChoice =
  | { kind: 'none' }
  | { kind: 'single'; platform: MobilePlatform }
  /** Both platforms exist: ask, recommending the one the change touched (or the remembered one). */
  | { kind: 'ask'; recommended: MobilePlatform | 'both' }

/**
 * What to test: the only platform there is; otherwise the platform the change touched; shared code
 * (Dart, JS/TS, Kotlin Multiplatform common) touches both. The person's last choice for the project wins.
 */
export function choosePlatforms(apps: readonly MobileApp[], changedFiles: readonly string[], remembered?: MobilePlatform | 'both' | null): PlatformChoice {
  const platforms = [...new Set(apps.map((app) => app.platform))]
  if (platforms.length === 0) return { kind: 'none' }
  if (platforms.length === 1) return { kind: 'single', platform: platforms[0]! }
  if (remembered) return { kind: 'ask', recommended: remembered }
  const ios = changedFiles.some((file) => IOS_SOURCE.test(file))
  const android = changedFiles.some((file) => ANDROID_SOURCE.test(file))
  return { kind: 'ask', recommended: ios && !android ? 'ios' : android && !ios ? 'android' : 'both' }
}

/** One build, as argv run in `cwd` (relative to the repository root), and where its artifact appears. */
/**
 * The command that installs a JavaScript app's dependencies, from its lockfile (the package manager the project
 * uses): a clean install when `node_modules` is absent (a fresh clone or an Intent worktree), an incremental one
 * otherwise. No lockfile: npm.
 */
export function jsInstallCommand(files: Pick<ProjectFiles, 'exists'>, fresh: boolean): string[] {
  if (files.exists('pnpm-lock.yaml')) return ['pnpm', 'install', '--frozen-lockfile']
  if (files.exists('yarn.lock')) return files.exists('.yarnrc.yml') ? ['yarn', 'install', '--immutable'] : ['yarn', 'install', '--frozen-lockfile']
  if (files.exists('bun.lock') || files.exists('bun.lockb')) return ['bun', 'install', '--frozen-lockfile']
  if (files.exists('package-lock.json')) return fresh ? ['npm', 'ci', '--no-audit', '--no-fund'] : ['npm', 'install', '--no-audit', '--no-fund']
  // No lockfile in the project: none is written either (it would become part of the change).
  return ['npm', 'install', '--no-audit', '--no-fund', '--no-package-lock']
}

/**
 * CocoaPods has to run before Xcode builds `dir`: it has a Podfile and the installed pods (`Pods/Manifest.lock`)
 * are missing or differ from what `Podfile.lock` asks for. `read` returns a file's text, or null.
 */
export function podsNeedInstall(read: (relative: string) => string | null, dir: string): boolean {
  if (read(join(dir, 'Podfile')) === null) return false
  const manifest = read(join(dir, 'Pods/Manifest.lock'))
  const lock = read(join(dir, 'Podfile.lock'))
  return manifest === null || lock === null || manifest !== lock
}

export interface MobileBuildPlan {
  platform: MobilePlatform
  cwd: string
  steps: string[][]
  /** Directory (relative to the repository root) searched for the artifact after the build. */
  artifactDir: string
  /** `.app` (zipped on upload) or `.apk`. */
  artifactExtension: '.app' | '.apk'
}

/**
 * Where earlier builds wrote Xcode's DerivedData INSIDE the working copy. Not every repository ignores
 * `.specrails/`, and DerivedData holds Swift package checkouts with their own `.git`: a loop's change set
 * (or an Intent's hand-off) then picked them up. Builds now write outside (`derivedDataPath`); this leftover
 * is removed from a working copy before a build.
 */
export const LEGACY_MOBILE_BUILD_DIR = '.specrails/mobile-build'

/**
 * The simulator/emulator build of one app. `scheme` comes from `xcodebuild -list` (an effect, resolved by
 * the caller). Debug builds, no code signing, arm64 (Apple Silicon simulators and emulators).
 */
/**
 * Xcode settings of every simulator build. Only the Mac's own architecture (arm64): the generic simulator
 * destination otherwise builds x86_64 too (twice the work), and a Kotlin Multiplatform framework without
 * an x86_64 target fails outright. No code index (Xcode's editor uses it, a build does not).
 */
export const SIMULATOR_BUILD_SETTINGS = ['ARCHS=arm64', 'ONLY_ACTIVE_ARCH=YES', 'COMPILER_INDEX_STORE_ENABLE=NO', 'CODE_SIGNING_ALLOWED=NO']

/** The Gradle task that assembles one Android variant (`demo` + debug → `assembleDemoDebug`). */
export function assembleTask(module: string, flavor?: string | null): string {
  return `:${module}:assemble${flavor ? flavor.charAt(0).toUpperCase() + flavor.slice(1) : ''}Debug`
}

/**
 * A Gradle init script for React Native apps: their debug variant bundles the JavaScript like a release one, so the
 * app runs on the emulator without a Metro server (React Native's debug app falls back to the bundled script).
 * The project's own files stay untouched.
 */
export const REACT_NATIVE_BUNDLE_INIT = `allprojects { project ->
  project.plugins.withId('com.facebook.react') {
    project.extensions.getByName('react').debuggableVariants.set([])
  }
}
`

export function buildPlan(app: MobileApp, opts: { scheme?: string; derivedDataPath?: string; flavor?: string | null; gradleInit?: string | readonly string[] } = {}): MobileBuildPlan {
  if (app.platform === 'ios') {
    if (app.stack === 'flutter') {
      return { platform: 'ios', cwd: app.root, steps: [['flutter', 'build', 'ios', '--simulator', '--debug']], artifactDir: join(app.root, 'build/ios/iphonesimulator'), artifactExtension: '.app' }
    }
    if (app.stack === 'expo') throw new Error('Run `expo prebuild` first: a managed Expo app is built as React Native.')
    const steps: string[][] = []
    const cwd = app.root
    const container = app.xcodeContainer
    if (!opts.scheme) throw new Error('An Xcode build needs its scheme (xcodebuild -list).')
    // Absolute and outside the working copy: Xcode's output never becomes part of a change.
    const derivedData = opts.derivedDataPath
    if (!derivedData || !derivedData.startsWith('/')) throw new Error('An Xcode build needs an absolute DerivedData path outside the working copy.')
    const target = container ? [container.endsWith('.xcworkspace') ? '-workspace' : '-project', container] : []
    // Package plugins and macros run without the interactive trust prompt a person gives in Xcode.
    steps.push(['xcodebuild', ...target, '-scheme', opts.scheme, '-configuration', 'Debug', '-sdk', 'iphonesimulator',
      '-destination', 'generic/platform=iOS Simulator', '-derivedDataPath', derivedData, '-skipPackagePluginValidation', '-skipMacroValidation',
      ...SIMULATOR_BUILD_SETTINGS, 'build'])
    return { platform: 'ios', cwd, steps, artifactDir: join(derivedData, 'Build/Products/Debug-iphonesimulator'), artifactExtension: '.app' }
  }
  if (app.stack === 'flutter') {
    return { platform: 'android', cwd: app.root, steps: [['flutter', 'build', 'apk', '--debug', '--target-platform', 'android-arm64']], artifactDir: join(app.root, 'build/app/outputs/flutter-apk'), artifactExtension: '.apk' }
  }
  if (app.stack === 'expo') throw new Error('Run `expo prebuild` first: a managed Expo app is built as React Native.')
  const cwd = app.root
  const module = app.gradleModule ?? 'app'
  // One variant when it is known (an app with product flavors otherwise builds them all); the APK is searched
  // under outputs/apk. (Android Studio's `android.injected.build.abi` would put it under intermediates/.)
  const inits = typeof opts.gradleInit === 'string' ? [opts.gradleInit] : opts.gradleInit ?? []
  const steps: string[][] = [['./gradlew', ...inits.flatMap((init) => ['-I', init]), assembleTask(module, opts.flavor)]]
  return { platform: 'android', cwd, steps, artifactDir: join(cwd, module, 'build/outputs/apk'), artifactExtension: '.apk' }
}

/**
 * The debug APK under `outputs/apk` (relative paths: `debug/app-debug.apk`, `demo/debug/app-demo-debug.apk`)
 * and its flavor (null without flavors): the given flavor's when present, else the first flavor by name.
 */
export function pickDebugApk(relativePaths: readonly string[], flavor?: string | null): { path: string; flavor: string | null } | null {
  const debug = relativePaths
    .map((rel) => rel.split('/'))
    .filter((parts) => parts.length >= 2 && parts.at(-2) === 'debug' && parts.at(-1)!.endsWith('.apk') && !/androidTest|test/i.test(parts.at(-1)!))
    .map((parts) => ({ path: parts.join('/'), flavor: parts.length >= 3 ? parts.at(-3)! : null }))
    .sort((a, b) => a.path.localeCompare(b.path))
  if (!debug.length) return null
  const byFlavor = flavor ? debug.filter((apk) => apk.flavor === flavor) : []
  const pool = byFlavor.length ? byFlavor : debug.filter((apk) => apk.flavor === debug[0]!.flavor)
  const names = pool.map((apk) => apk.path.split('/').pop()!)
  const best = pickArtifact(names, '.apk')
  return pool.find((apk) => apk.path.endsWith(`/${best}`) || apk.path === best) ?? pool[0]!
}

/** The artifact to install among the build outputs: arm64 or universal APKs first, never a test build. */
export function pickArtifact(entries: readonly string[], extension: '.app' | '.apk'): string | null {
  const candidates = entries.filter((name) => name.endsWith(extension) && !/test|androidTest|UITests/i.test(name))
  if (extension === '.apk') {
    return candidates.find((name) => /arm64/.test(name)) ?? candidates.find((name) => /universal/.test(name)) ?? candidates.find((name) => !/x86|armeabi-v7a/.test(name)) ?? null
  }
  return candidates[0] ?? null
}

/** A device as Tapflow's `list_devices` reports it (the fields Specrails uses). */
export interface TapflowDevice {
  id: string
  name: string
  platform: string
  status: string
  formFactor?: string
  sessionId: string
}

/** Stock simulator/emulator names: never pick a device the person named and configured themselves. */
const STOCK_DEVICE = /^(iPhone \d+[a-z]?( (Pro|Pro Max|Plus|mini))?|iPhone Air|iPhone SE.*|tapflow-(phone|compact|large)|Pixel.*|Medium Phone.*)$/

/**
 * The device to run on: the one the person chose (if Tapflow still lists it), else a phone of the platform
 * that is already booted (no boot cost), else a stock
 * phone (the newest-looking first, as listed), else any phone; tablets and person-named devices last.
 */
export function pickDevice(devices: readonly TapflowDevice[], platform: MobilePlatform, preferredId?: string): TapflowDevice | null {
  const ofPlatform = devices.filter((device) => device.platform === platform)
  // The device the person chose, when Tapflow still has it.
  const preferred = preferredId ? ofPlatform.find((device) => device.id === preferredId) : undefined
  if (preferred) return preferred
  const phones = ofPlatform.filter((device) => (device.formFactor ?? 'phone') === 'phone')
  const booted = (list: readonly TapflowDevice[]) => list.find((device) => /booted/i.test(device.status))
  return booted(phones.filter((device) => STOCK_DEVICE.test(device.name)))
    ?? booted(phones)
    ?? phones.find((device) => STOCK_DEVICE.test(device.name))
    ?? phones[0]
    ?? ofPlatform[0]
    ?? null
}

/**
 * `ditto` arguments that zip a simulator `.app` for Tapflow: the layout Tapflow (and Xcode) expect
 * (`--keepParent`), and no macOS metadata. Without `--norsrc --noextattr` every extended attribute (a
 * fresh build's files carry `com.apple.provenance`) becomes a `._name` entry: the simulator then saw
 * `PlugIns/._Action Extension.appex` as a second, broken extension and refused to install the app (Blear).
 */
export function simulatorAppZipArgs(appDir: string, zipFile: string, level = 0): string[] {
  // Stored (level 0) unless asked: the zip only travels to Tapflow on this Mac, and compressing a large app took
  // seconds. An app too large for Tapflow's upload limit is compressed (`zipLevelFor`).
  return ['-c', '-k', '--norsrc', '--noextattr', '--noqtn', '--noacl', '--zlibCompressionLevel', String(level), '--keepParent', appDir, zipFile]
}

/**
 * An app this large is compressed for the upload: stored, its zip is as large as the app, and Tapflow refuses a
 * build over 500 MiB by default. 400 MiB leaves room for the zip's own overhead whatever limit the service has.
 */
export const STORED_ZIP_MAX_BYTES = 400 * 1024 * 1024
/** Level 1: on a 525 MB Debug app, 259 MB in 6 s (level 6: 247 MB in 13 s). */
export const zipLevelFor = (appBytes: number, storedMax = STORED_ZIP_MAX_BYTES): number => (appBytes >= storedMax ? 1 : 0)

/** A size for a person: whole MB under 1 GB, else GB with one decimal. */
export function formatBytes(bytes: number): string {
  const mb = bytes / (1024 * 1024)
  return mb >= 1024 ? `${(mb / 1024).toFixed(1)} GB` : `${Math.max(1, Math.round(mb))} MB`
}

/** What to say when Tapflow refuses a build: for its size, the file's size and how to raise the limit. */
export function buildRefusalMessage(fileName: string, bytes: number | null, status: number, error: string | null): string {
  if (error && /size limit/i.test(error)) {
    return `Tapflow refused the build: ${fileName} is ${bytes === null ? 'too large' : formatBytes(bytes)}, over Tapflow's upload limit. Turn Tapflow off and on in Plugins ▸ Tapflow (Specrails starts it with a 2 GB limit), or set TAPFLOW_MAX_BUILD_BYTES for a larger one.`
  }
  return `Tapflow refused the build (HTTP ${status}${error ? `: ${error}` : ''}).`
}

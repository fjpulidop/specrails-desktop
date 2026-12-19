/**
 * Which mobile apps a repository has (platform, stack, where each lives), what installs their dependencies
 * before anything runs, and which Tapflow device to pick. Pure: the file system is a port (`ProjectFiles`),
 * so the rules are testable with fixtures.
 */

import { conflictFirstSide, pbxprojConflictLines, readXcodeJsonProject, xcodeProjectProblem, type XcodeJsonProject } from './xcode-project'

export type MobilePlatform = 'ios' | 'android'
type MobileStack = 'xcode' | 'gradle' | 'flutter' | 'react-native' | 'expo'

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

/**
 * The command that installs a JavaScript app's dependencies, from its lockfile (the package manager the project
 * uses): a clean install when `node_modules` is absent (a fresh clone or a new checkout), an incremental one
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

/**
 * Where earlier versions wrote Xcode's DerivedData INSIDE the working copy. Not every repository ignores
 * `.specrails/`, and DerivedData holds Swift package checkouts with their own `.git`, so a delivery could pick
 * them up. Xcode's output now goes outside the repository; this leftover is removed from a working copy.
 */
export const LEGACY_MOBILE_BUILD_DIR = '.specrails/mobile-build'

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

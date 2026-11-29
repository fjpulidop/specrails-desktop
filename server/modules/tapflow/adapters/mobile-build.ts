/**
 * Builds a mobile app for the simulator in a working copy: reads the repository (bounded), resolves the
 * Xcode scheme (`xcodebuild -list -json`), runs each step without a shell with a time limit (tree kill),
 * streams its lines to the run log, keeps a bounded tail for the failure reason, and finds the artifact.
 */
import { execFile, execFileSync, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import treeKill from 'tree-kill'
import { androidBuildEnvironment } from '../domain'
import { pbxprojConflictLines, xcodeProjectProblem } from '../xcode-project'
import { LEGACY_MOBILE_BUILD_DIR, REACT_NATIVE_BUNDLE_INIT, buildPlan, detectMobileApps, jsInstallCommand, podsNeedInstall, pickArtifact, pickDebugApk, type MobileApp, type MobilePlatform, type MobileStack, type ProjectFiles } from '../mobile-project'
import { findAndroidSdk, findGradleJdk } from './android-toolchain'
import { resolveSpecrailsHome } from '../../../util/specrails-home'

const READ_LIMIT = 512 * 1024

/** The repository as `ProjectFiles`, confined to `root` (no symlink escapes). */
export function projectFilesAt(root: string): ProjectFiles {
  const real = fs.realpathSync(root)
  const inside = (rel: string): string | null => {
    const abs = path.resolve(real, rel)
    return abs === real || abs.startsWith(real + path.sep) ? abs : null
  }
  return {
    exists: (rel) => { const abs = inside(rel); return abs !== null && fs.existsSync(abs) },
    list: (rel) => { const abs = inside(rel); try { return abs ? fs.readdirSync(abs) : [] } catch { return [] } },
    read: (rel) => {
      const abs = inside(rel)
      if (!abs) return null
      try {
        const stat = fs.statSync(abs)
        if (!stat.isFile() || stat.size > READ_LIMIT) return null
        return fs.readFileSync(abs, 'utf8')
      } catch { return null }
    },
  }
}

/** Picks the scheme to build: the one named like the app's container, else the first that is not a test/pod scheme. */
export function chooseScheme(schemes: readonly string[], container: string | undefined): string | null {
  const base = container ? path.basename(container).replace(/\.(xcworkspace|xcodeproj)$/, '') : null
  const usable = schemes.filter((scheme) => !/Tests?$|^Pods-|-Pods/.test(scheme))
  return (base && usable.find((scheme) => scheme === base)) ?? usable[0] ?? null
}

/** The React Native bundling init script, written once beside the builds (outside every repository). */
function reactNativeBundleInit(buildRoot: string): string {
  const file = path.join(buildRoot, 'react-native-bundle-debug.init.gradle')
  try {
    if (readText(file) !== REACT_NATIVE_BUNDLE_INIT) { fs.mkdirSync(buildRoot, { recursive: true }); fs.writeFileSync(file, REACT_NATIVE_BUNDLE_INIT) }
  } catch { /* the build says why when it cannot read it */ }
  return file
}

/** A file's text, or null when it cannot be read. */
function readText(file: string): string | null {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}

/** CocoaPods' own reason (its `[!]` line: a missing spec, incompatible versions, an outdated repo). */
export function cocoapodsReason(tail: string): string | null {
  const line = tail.split('\n').map((text) => text.trim()).find((text) => text.startsWith('[!]'))
  return line ? line.replace(/^\[!\]\s*/, '').slice(0, 400) : null
}

export interface StepRunner {
  /** `env` adds to the server's environment for this step. */
  run(argv: readonly string[], cwd: string, onLine: (line: string) => void, timeoutMs: number, env?: Record<string, string>, onSpawn?: (pid: number) => void): Promise<{ code: number | null; tail: string; errors?: string[] }>
}

const TAIL_LINES = 40
const MAX_ERRORS = 20

/**
 * A compiler or build tool's error line (Swift/clang `path:12:3: error: …`, Kotlin `e: file:///…`, Gradle
 * `* What went wrong:` + `> …`): kept apart from the tail, where a long build pushes them out.
 */
export function isBuildErrorLine(line: string): boolean {
  return /^\S.*:\d+:\d+: (fatal )?error: /.test(line) || /^(xcodebuild: )?error: /.test(line) || /^e: (file:|\/)/.test(line) || /^\* What went wrong:/.test(line)
}

/** The failure in a person's words: the build's first error and how many there were, else null. */
export function summarizeBuildErrors(tool: string, errors: readonly string[], root: string): string | null {
  const gradle = errors.filter((line) => line.startsWith('gradle: ')).map((line) => line.slice('gradle: '.length))
  const real = errors.filter((line) => !/^\* What went wrong:/.test(line) && !line.startsWith('gradle: '))
  // Gradle's own reason when the compilers reported nothing (a packaging or configuration failure).
  if (!real.length && gradle.length) return `${tool} failed: ${gradle.join(' — ').split(root + '/').join('').slice(0, 500)}`
  if (!real.length) return null
  const first = real[0]!.split(root + '/').join('').trim().slice(0, 400)
  const count = real.length >= MAX_ERRORS ? `${MAX_ERRORS}+` : String(real.length)
  return `${tool} failed with ${count} error${real.length === 1 ? '' : 's'} in the app's code. First: ${first}`
}

export const processStepRunner: StepRunner = {
  run: (argv, cwd, onLine, timeoutMs, extraEnv, onSpawn) => new Promise((resolve) => {
    const tail: string[] = []
    const errors: string[] = []
    // Gradle says what went wrong on the lines after `* What went wrong:` (the task, then `> reason`).
    let gradleReason = 0
    const keep = (line: string) => {
      tail.push(line); if (tail.length > TAIL_LINES) tail.shift()
      if (gradleReason > 0 && line.trim()) { gradleReason--; if (errors.length < MAX_ERRORS) errors.push(`gradle: ${line.trim().replace(/^>\s*/, '')}`) }
      if (/^\* What went wrong:/.test(line)) gradleReason = 2
      if (errors.length < MAX_ERRORS && isBuildErrorLine(line) && !errors.includes(line)) errors.push(line)
    }
    const child = spawn(argv[0]!, argv.slice(1), { cwd, env: { ...process.env, ...extraEnv, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
    if (child.pid) onSpawn?.(child.pid)
    const timer = setTimeout(() => { keep(`[timed out after ${Math.round(timeoutMs / 60_000)} min]`); if (child.pid) treeKill(child.pid, 'SIGKILL') }, timeoutMs)
    let pending = ''
    const feed = (chunk: Buffer) => {
      pending += chunk.toString('utf8')
      const lines = pending.split('\n')
      pending = lines.pop() ?? ''
      for (const line of lines) { keep(line); onLine(line) }
    }
    child.stdout.on('data', feed)
    child.stderr.on('data', feed)
    child.on('error', (err) => { clearTimeout(timer); keep(err.message); resolve({ code: null, tail: tail.join('\n'), errors }) })
    child.on('close', (code) => { clearTimeout(timer); if (pending) keep(pending); resolve({ code, tail: tail.join('\n'), errors }) })
  }),
}

/**
 * The shared schemes of a project or workspace, read from its `xcshareddata/xcschemes` (instant). `xcodebuild
 * -list` resolves every Swift package first (minutes for a large app, and it once ran out of time on one), so it
 * is only the fallback for a project without shared schemes.
 */
export function sharedSchemes(cwd: string, container?: string): string[] {
  if (!container) return []
  const dirs = [path.join(cwd, container, 'xcshareddata', 'xcschemes')]
  // A workspace's schemes include those of the projects it references (the usual CocoaPods / RN layout).
  if (container.endsWith('.xcworkspace')) {
    try {
      const data = fs.readFileSync(path.join(cwd, container, 'contents.xcworkspacedata'), 'utf8')
      for (const match of data.matchAll(/location\s*=\s*"group:([^"]+\.xcodeproj)"/g)) dirs.push(path.join(cwd, match[1]!, 'xcshareddata', 'xcschemes'))
    } catch { /* no workspace data */ }
  }
  const names: string[] = []
  for (const dir of dirs) {
    try { for (const file of fs.readdirSync(dir)) if (file.endsWith('.xcscheme')) names.push(file.slice(0, -'.xcscheme'.length)) } catch { /* none */ }
  }
  return [...new Set(names)]
}

const listSchemes = (cwd: string, container?: string) => new Promise<string[]>((resolve) => {
  const shared = sharedSchemes(cwd, container)
  if (shared.length) { resolve(shared); return }
  const args = ['-list', '-json', ...(container ? [container.endsWith('.xcworkspace') ? '-workspace' : '-project', container] : [])]
  execFile('xcodebuild', args, { cwd, timeout: 600_000, maxBuffer: 4 * 1024 * 1024 }, (err, stdout) => {
    if (err) return resolve([])
    try {
      const parsed = JSON.parse(stdout) as { workspace?: { schemes?: string[] }; project?: { schemes?: string[] } }
      resolve(parsed.workspace?.schemes ?? parsed.project?.schemes ?? [])
    } catch { resolve([]) }
  })
})

/** A React Native or Expo app: where its JavaScript lives, for Metro. */
export interface JsAppInfo { stack: 'expo' | 'react-native'; root: string }
/** The app a build came from: its stack and its own directory (live reload watches and attaches there). */
export interface BuiltAppSource { stack: MobileStack; root: string }

export type BuildOutcome = (
  | { outcome: 'built'; artifacts: Array<{ platform: MobilePlatform; path: string; js?: JsAppInfo; source?: BuiltAppSource }> }
  | { outcome: 'none'; detail: string }
  | { outcome: 'failed'; detail: string; command?: string; tail?: string }
) & { timings?: Record<string, number> }

const STEP_TIMEOUT_MS = 30 * 60_000

/** The Android toolchain a Gradle build needs (see `androidBuildEnvironment`). */
export interface AndroidToolchain { sdk: string | null; jdk: string | null }
const localAndroidToolchain = (): AndroidToolchain => ({ sdk: findAndroidSdk(), jdk: process.env.JAVA_HOME ? null : findGradleJdk() })

/** `<SPECRAILS_REGISTRY_HOME or ~>/.specrails/mobile-build`: Xcode's output, outside every repository. */
const defaultBuildRoot = (env: NodeJS.ProcessEnv = process.env) => path.join(resolveSpecrailsHome(env.SPECRAILS_REGISTRY_HOME || undefined), '.specrails', 'mobile-build')

/** Build outputs unused this long are removed (DerivedData of a deleted worktree is gigabytes). */
const BUILD_OUTPUT_TTL_MS = 7 * 24 * 60 * 60 * 1000

/**
 * Xcode's DerivedData for one working copy, under Specrails' own data (never inside the repository): one
 * directory per working copy, so a rebuild of the same copy is incremental. Outputs untouched for a week are
 * pruned, and the leftover of builds that wrote inside the working copy is removed.
 */
export function derivedDataFor(buildRoot: string, targetPath: string, now = Date.now()): string {
  let real = targetPath
  try { real = fs.realpathSync(targetPath) } catch { /* not there yet */ }
  const id = crypto.createHash('sha256').update(real).digest('hex').slice(0, 16)
  try {
    for (const entry of fs.readdirSync(buildRoot)) {
      if (entry === id) continue
      const dir = path.join(buildRoot, entry)
      try { if (now - fs.statSync(dir).mtimeMs > BUILD_OUTPUT_TTL_MS) fs.rmSync(dir, { recursive: true, force: true }) } catch { /* in use or gone */ }
    }
  } catch { /* no outputs yet */ }
  const own = path.join(buildRoot, id)
  fs.mkdirSync(own, { recursive: true })
  try { fs.utimesSync(own, new Date(now), new Date(now)) } catch { /* best effort */ }
  removeLegacyBuildOutput(real)
  return path.join(own, 'ios')
}

/**
 * Removes the Xcode output earlier builds left INSIDE a working copy (`.specrails/mobile-build`, Specrails'
 * own folder). Done before a mobile test starts: a loop's change set is checked before the build runs.
 */
export function removeLegacyBuildOutput(targetPath: string): void {
  try { fs.rmSync(path.join(targetPath, LEGACY_MOBILE_BUILD_DIR), { recursive: true, force: true }) } catch { /* best effort */ }
}

/**
 * Config files a project keeps out of git and ships as a template (`Foo.xcconfig.template`, `.example`,
 * `.sample`): its README asks to copy the template before building (Ice Cubes). Copied when the file is
 * missing and git ignores it, so the copy never shows as a change. Returns the files created.
 */
export function provideConfigFromTemplates(root: string, ignored: (file: string) => boolean): string[] {
  const created: string[] = []
  let entries: string[] = []
  try { entries = fs.readdirSync(root) } catch { return created }
  for (const entry of entries) {
    const match = /^(.+\.xcconfig)\.(template|example|sample)$/.exec(entry)
    if (!match) continue
    const target = path.join(root, match[1]!)
    if (fs.existsSync(target) || !ignored(target)) continue
    fs.copyFileSync(path.join(root, entry), target)
    created.push(match[1]!)
  }
  return created
}

const gitIgnores = (file: string): boolean => {
  try { execFileSync('git', ['check-ignore', '-q', file], { cwd: path.dirname(file), stdio: 'ignore' }); return true } catch { return false }
}

/** What an Xcode failure means for the person, when it is one they fix outside the code. */
export function xcodeFailureHint(tail: string): string | null {
  const watch = /embedded Apple Watch app\. watchOS ([\d.]+) must be installed/.exec(tail)
  if (watch) return `This app embeds an Apple Watch app, which needs the watchOS ${watch[1]} platform in Xcode. Install it (Xcode ▸ Settings ▸ Components, or run \`xcodebuild -downloadPlatform watchOS\`) and run the test again.`
  const platform = /(iOS|tvOS|visionOS) ([\d.]+) is not installed/.exec(tail)
  if (platform) return `Xcode needs the ${platform[1]} ${platform[2]} platform. Install it (Xcode ▸ Settings ▸ Components, or run \`xcodebuild -downloadPlatform ${platform[1]}\`) and run the test again.`
  return null
}

/** What a failed Flutter build needs from the person: a newer SDK, a workspace root, a package path. */
export function flutterFailureHint(tail: string): string | null {
  const sdk = /Because (\S+) requires SDK version ([^,]+), version solving failed/.exec(tail)
  if (sdk) {
    const current = /The current Dart SDK version is (\d+(?:\.\d+)*)/.exec(tail)?.[1]
    return `${sdk[1]} needs Dart ${sdk[2]}${current ? `, and the Flutter on this Mac has Dart ${current}` : ''}. Update Flutter (\`flutter upgrade\`, or the channel the project uses) and run the test again.`
  }
  if (/has resolution `workspace`[\s\S]*found no workspace root/.test(tail)) return 'This Flutter app is a member of a pub workspace whose root is not in this project (resolution: workspace). Open the workspace root as the project, or remove that line to build the app alone.'
  const missing = /depends on (\S+) from path which doesn't exist \(could not find package \S+ at "([^"]+)"\)/.exec(tail)
  if (missing) return `The app depends on ${missing[1]} at ${missing[2]}, a path outside this project. Add that package to the project (or point pubspec.yaml at where it is) and run the test again.`
  return null
}

/** The flavor last built per Android module (a later build assembles only that variant). */
function variantMemory(buildRoot: string) {
  const file = path.join(buildRoot, 'android-variants.json')
  const read = (): Record<string, string | null> => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, string | null> } catch { return {} } }
  return {
    get: (key: string): string | null | undefined => read()[key],
    set: (key: string, flavor: string | null) => {
      try { fs.mkdirSync(buildRoot, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...read(), [key]: flavor })) } catch { /* best effort */ }
    },
  }
}

const listFiles = (dir: string, prefix = ''): string[] => {
  let out: string[] = []
  let entries: fs.Dirent[] = []
  try { entries = fs.readdirSync(dir, { withFileTypes: true }) } catch { return out }
  for (const entry of entries) {
    const rel = prefix ? `${prefix}/${entry.name}` : entry.name
    if (entry.isDirectory()) out = out.concat(listFiles(path.join(dir, entry.name), rel))
    else out.push(rel)
  }
  return out
}

/**
 * The app targets of an Xcode project (`productType = "com.apple.product-type.application"`): Xcode creates a
 * scheme for each when the project shares none, so one named like the project is a scheme to build.
 */
export function applicationTargets(pbxproj: string): string[] {
  const out: string[] = []
  for (const block of pbxproj.split(/isa = PBXNativeTarget;/).slice(1)) {
    const body = block.split(/isa = /)[0]!
    const name = /\bname = "?([^";]+)"?;/.exec(body)?.[1]
    if (name && /productType = "com\.apple\.product-type\.application"/.test(body)) out.push(name.trim())
  }
  return out
}

/**
 * The scheme to build, remembered per project until its project file changes: `xcodebuild -list` costs seconds
 * on every build of a project without shared schemes (and once answered nothing on a cold Mac, KMP). An empty
 * answer is asked again once, then the app target Xcode would make a scheme of is used.
 */
function schemeMemory(buildRoot: string, list: (cwd: string, container?: string) => Promise<string[]>) {
  const file = path.join(buildRoot, 'ios-schemes.json')
  const read = (): Record<string, { stamp: number; scheme: string }> => { try { return JSON.parse(fs.readFileSync(file, 'utf8')) as Record<string, { stamp: number; scheme: string }> } catch { return {} } }
  return async (cwd: string, container: string | undefined): Promise<string | null> => {
    const projectFile = container ? path.join(cwd, container, container.endsWith('.xcworkspace') ? 'contents.xcworkspacedata' : 'project.pbxproj') : null
    let stamp = 0
    try { stamp = projectFile ? fs.statSync(projectFile).mtimeMs : 0 } catch { /* no project file */ }
    const key = container ? path.join(fs.existsSync(cwd) ? fs.realpathSync(cwd) : cwd, container) : cwd
    const remembered = read()[key]
    if (remembered && remembered.stamp === stamp && stamp) return remembered.scheme
    let scheme = chooseScheme(await list(cwd, container), container)
    if (!scheme) { await new Promise((resolve) => setTimeout(resolve, 2_000)); scheme = chooseScheme(await list(cwd, container), container) }
    if (!scheme && container?.endsWith('.xcodeproj')) {
      let targets: string[] = []
      try { targets = applicationTargets(fs.readFileSync(path.join(cwd, container, 'project.pbxproj'), 'utf8')) } catch { /* unreadable */ }
      scheme = chooseScheme(targets, container)
    }
    if (scheme && stamp) {
      try { fs.mkdirSync(buildRoot, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...read(), [key]: { stamp, scheme } })) } catch { /* best effort */ }
    }
    return scheme
  }
}

export function createMobileBuilder(deps: { runner?: StepRunner; schemes?: (cwd: string, container?: string) => Promise<string[]>; files?: (root: string) => ProjectFiles; android?: () => AndroidToolchain; buildRoot?: string; ignored?: (file: string) => boolean } = {}) {
  const runner = deps.runner ?? processStepRunner
  const schemes = deps.schemes ?? listSchemes
  const filesAt = deps.files ?? projectFilesAt
  const androidToolchain = deps.android ?? localAndroidToolchain
  const buildRoot = deps.buildRoot ?? defaultBuildRoot()
  const ignored = deps.ignored ?? gitIgnores
  const variants = variantMemory(buildRoot)
  const resolveScheme = schemeMemory(buildRoot, schemes)
  /** `onProcess`: the PID of each build step as it starts (a mission's Processes shows it). */
  async function build(targetPath: string, platforms: readonly MobilePlatform[], log: (line: string) => void, onProcess?: (pid: number) => void): Promise<BuildOutcome> {
    const timings: Record<string, number> = {}
    const outcome = await buildTimed(targetPath, platforms, log, timings, onProcess)
    return { ...outcome, timings }
  }
  /** What the app's own tests share with its build (`adapters/mobile-tests.ts`). */
  return Object.assign(build, {
    /** A damaged Xcode project file in an iOS folder (merge conflict markers, an unreadable plist): what to say, or null. */
    checkXcodeProject: (iosDir: string) => xcodeProjectCheck(iosDir),
    /** The dependencies a build would install first (JavaScript packages, pods); a failed outcome, or null. */
    async prepare(targetPath: string, apps: readonly MobileApp[], log: (line: string) => void, onProcess?: (pid: number) => void): Promise<BuildOutcome | null> {
      if (apps.some((app) => app.stack === 'react-native' || app.stack === 'expo')) {
        const failed = await ensureJsDependencies(targetPath, log, onProcess)
        if (failed) return failed
      }
      for (const app of apps) {
        if (app.platform !== 'ios' || app.stack === 'flutter' || app.stack === 'expo') continue
        const iosDir = path.join(targetPath, app.root)
        if (podsNeedInstall((relative) => readText(path.join(iosDir, relative)), '')) {
          const failed = await installPods(iosDir, log, onProcess)
          if (failed) return failed
        }
      }
      return null
    },
    scheme: (targetPath: string, app: MobileApp) => resolveScheme(path.join(targetPath, app.root), app.xcodeContainer),
    derivedData: (targetPath: string) => derivedDataFor(buildRoot, targetPath),
    androidEnv: () => androidBuildEnvironment(process.env, androidToolchain()),
    /** The product flavor last built for an Android module (null: none). */
    flavor: (targetPath: string, app: MobileApp) => variants.get(`${fs.existsSync(targetPath) ? fs.realpathSync(targetPath) : targetPath}#${app.root}:${app.gradleModule ?? 'app'}`) ?? null,
    run: (...args: Parameters<StepRunner['run']>) => runner.run(...args),
    apps: (targetPath: string) => detectMobileApps(filesAt(targetPath)),
  })

  /**
   * Installs a JavaScript app's dependencies when `node_modules` is missing or older than its lockfile, with the
   * project's package manager. Returns a failed outcome, or null when they are there.
   */
  async function ensureJsDependencies(targetPath: string, log: (line: string) => void, onProcess?: (pid: number) => void): Promise<BuildOutcome | null> {
    const modules = path.join(targetPath, 'node_modules')
    const lockfile = ['package-lock.json', 'pnpm-lock.yaml', 'yarn.lock', 'bun.lock', 'bun.lockb', 'package.json'].map((name) => path.join(targetPath, name)).find((file) => fs.existsSync(file))!
    const marker = ['.package-lock.json', '.modules.yaml', '.yarn-state.yml', '.yarn-integrity'].map((name) => path.join(modules, name)).find((file) => fs.existsSync(file)) ?? modules
    const mtime = (file: string) => { try { return fs.statSync(file).mtimeMs } catch { return 0 } }
    const fresh = !fs.existsSync(modules)
    if (!fresh && mtime(marker) >= mtime(lockfile)) return null
    const command = jsInstallCommand({ exists: (relative) => fs.existsSync(path.join(targetPath, relative)) }, fresh)
    log(fresh ? 'Installing the JavaScript dependencies (no node_modules yet)…' : 'Updating the JavaScript dependencies (the lockfile changed)…')
    log(`$ ${command.join(' ')}`)
    const result = await runner.run(command, targetPath, (line) => log(`  ${line}`), STEP_TIMEOUT_MS, undefined, onProcess)
    if (result.code === 0) return null
    const missing = /ENOENT|command not found|not found/i.test(result.tail) && result.code !== 1
    return {
      outcome: 'failed', command: command.join(' '), tail: result.tail,
      detail: missing
        ? `${command[0]} is not installed on this Mac, and this project uses it (its lockfile). Install it (for pnpm and yarn: corepack enable) and run again.`
        : `${command.join(' ')} failed (exit ${result.code ?? 'no code'}): the JavaScript dependencies could not be installed.`,
    }
  }

  /**
   * The copy of a managed Expo app its native projects are generated and built in: `<build root>/<working copy>/expo`,
   * synced from the working copy (rsync, without node_modules, native folders, .git), its node_modules a link to the
   * working copy's. `expo prebuild` runs again only when the app config changed or the platform folder is missing.
   */
  async function expoShadow(targetPath: string, platform: MobilePlatform, log: (line: string) => void, onProcess?: (pid: number) => void): Promise<{ dir: string } | BuildOutcome> {
    const dir = path.join(path.dirname(derivedDataFor(buildRoot, targetPath)), 'expo')
    fs.mkdirSync(dir, { recursive: true })
    const sync = ['rsync', '-a', '--delete', '--exclude', 'node_modules', '--exclude', 'ios', '--exclude', 'android', '--exclude', '.git', '--exclude', '.expo', '--exclude', '.specrails', '--exclude', '.prebuild-hash-*', `${targetPath.replace(/\/$/, '')}/`, `${dir}/`]
    const synced = await runner.run(sync, targetPath, () => undefined, STEP_TIMEOUT_MS)
    if (synced.code !== 0) return { outcome: 'failed', detail: 'The Expo app could not be copied for its native build.', command: sync.join(' '), tail: synced.tail }
    const modules = path.join(dir, 'node_modules')
    try { if (!fs.existsSync(modules)) fs.symlinkSync(path.join(targetPath, 'node_modules'), modules) } catch { /* the prebuild says it */ }
    const config = ['app.json', 'app.config.js', 'app.config.ts', 'package.json'].map((name) => readText(path.join(dir, name)) ?? '').join('\0')
    const hash = crypto.createHash('sha256').update(config).digest('hex')
    const hashFile = path.join(dir, `.prebuild-hash-${platform}`)
    if (readText(hashFile) === hash && fs.existsSync(path.join(dir, platform))) return { dir }
    const prebuild = ['npx', 'expo', 'prebuild', '--platform', platform, '--no-install']
    log('Generating the native project of the Expo app (outside the working copy)…')
    log(`$ ${prebuild.join(' ')}`)
    const generated = await runner.run(prebuild, dir, (line) => log(`  ${line}`), STEP_TIMEOUT_MS, { CI: '1' }, onProcess)
    if (generated.code !== 0) return { outcome: 'failed', detail: `expo prebuild exited with ${generated.code ?? 'no code'}.`, command: prebuild.join(' '), tail: generated.tail }
    fs.writeFileSync(hashFile, hash)
    return { dir }
  }

  /** The first Xcode project in an iOS folder left with merge conflict markers: what to say, or null. */
  async function xcodeProjectCheck(iosDir: string): Promise<string | null> {
    let entries: string[] = []
    try { entries = fs.readdirSync(iosDir).filter((name) => name.endsWith('.xcodeproj') && name !== 'Pods.xcodeproj') } catch { return null }
    for (const project of entries) {
      const file = path.join(iosDir, project, 'project.pbxproj')
      const text = readText(file)
      if (text === null) continue
      if (pbxprojConflictLines(text).length) return xcodeProjectProblem(path.join(project, 'project.pbxproj'), text, null)
    }
    return null
  }

  /** `pod install` in an iOS folder (UTF-8 locale: CocoaPods refuses another). Returns a failed outcome, or null. */
  async function installPods(iosDir: string, log: (line: string) => void, onProcess?: (pid: number) => void): Promise<BuildOutcome | null> {
    log('Installing the CocoaPods dependencies (Pods/ is missing or out of date)…')
    log('$ pod install')
    const result = await runner.run(['pod', 'install'], iosDir, (line) => log(`  ${line}`), STEP_TIMEOUT_MS, { LANG: 'en_US.UTF-8', LC_ALL: 'en_US.UTF-8' }, onProcess)
    if (result.code === 0) return null
    const missing = result.code === null && /ENOENT/i.test(result.tail)
    return {
      outcome: 'failed', command: 'pod install', tail: result.tail,
      detail: missing ? 'CocoaPods is not installed on this Mac and this project needs it (it has a Podfile): brew install cocoapods, then run again.'
        : `pod install failed (exit ${result.code ?? 'no code'}): ${cocoapodsReason(result.tail) ?? 'see the run log.'}`,
    }
  }

  async function buildTimed(targetPath: string, platforms: readonly MobilePlatform[], log: (line: string) => void, timings: Record<string, number>, onProcess?: (pid: number) => void): Promise<BuildOutcome> {
    /** Milliseconds per build phase (`ios.schemes`, `ios.xcodebuild`, `android.gradlew`…), for the run's record. */
    const timed = async <T>(phase: string, work: () => Promise<T>): Promise<T> => {
      const start = Date.now()
      try { return await work() } finally { timings[phase] = (timings[phase] ?? 0) + (Date.now() - start) }
    }
    const apps = detectMobileApps(filesAt(targetPath))
    const wanted = platforms.map((platform) => apps.find((app) => app.platform === platform)).filter((app): app is MobileApp => Boolean(app))
    if (!wanted.length) return { outcome: 'none', detail: `This project has no ${platforms.join(' or ')} app Specrails can build.` }
    const artifacts: Array<{ platform: MobilePlatform; path: string; js?: JsAppInfo; source?: BuiltAppSource }> = []
    let jsReady = false
    for (let app of wanted) {
      const js: JsAppInfo | undefined = app.stack === 'expo' || app.stack === 'react-native' ? { stack: app.stack, root: targetPath } : undefined
      const source: BuiltAppSource = { stack: app.stack, root: path.join(targetPath, app.root) }
      // A JavaScript app's dependencies first: a fresh clone or an Intent worktree has no node_modules.
      if ((app.stack === 'react-native' || app.stack === 'expo') && !jsReady) {
        const failed = await timed('deps.node', () => ensureJsDependencies(targetPath, log, onProcess))
        if (failed) return failed
        jsReady = true
      }
      // Managed Expo: its native project is generated in a copy outside the working copy (expo prebuild rewrites
      // app.json and package.json and writes ios/ and android/), then built there like React Native.
      let workPath = targetPath
      if (app.stack === 'expo') {
        const shadow = await timed('deps.expo', () => expoShadow(targetPath, app.platform, log, onProcess))
        if ('outcome' in shadow) return shadow
        workPath = shadow.dir
        const native = detectMobileApps(filesAt(workPath)).find((candidate) => candidate.platform === app.platform && candidate.stack === 'react-native')
        if (!native) return { outcome: 'failed', detail: `expo prebuild did not produce a native ${app.platform} project.` }
        app = native
      }
      // CocoaPods (a native app with a Podfile, React Native): the pods the lockfile asks for, then the workspace.
      if (app.platform === 'ios' && app.stack !== 'flutter') {
        const iosDir = path.join(workPath, app.root)
        if (podsNeedInstall((relative) => readText(path.join(iosDir, relative)), '')) {
          const failed = await timed('deps.pods', () => installPods(iosDir, log, onProcess))
          if (failed) return failed
          app = detectMobileApps(filesAt(workPath)).find((candidate) => candidate.platform === 'ios' && candidate.stack === app.stack) ?? app
        }
      }
      // A merge that left conflict markers in project.pbxproj: say where, before xcodebuild calls the project damaged.
      if (app.platform === 'ios') {
        const damaged = await xcodeProjectCheck(path.join(workPath, app.stack === 'flutter' ? path.join(app.root, 'ios') : app.root))
        if (damaged) return { outcome: 'failed', detail: damaged }
      }
      let scheme: string | undefined
      if (app.platform === 'ios' && app.stack !== 'flutter') {
        scheme = (await timed(`${app.platform}.schemes`, () => resolveScheme(path.join(workPath, app.root), app.xcodeContainer))) ?? undefined
        if (!scheme) return { outcome: 'failed', detail: `No buildable scheme found in ${app.xcodeContainer ?? app.root}. Share the app scheme in Xcode (Manage Schemes ▸ Shared).` }
      }
      let env: Record<string, string> | undefined
      if (app.platform === 'android') {
        const toolchain = androidToolchain()
        // Flutter finds the SDK through its own config; the Gradle stacks need it here.
        if (!toolchain.sdk && app.stack !== 'flutter' && !process.env.ANDROID_HOME && !process.env.ANDROID_SDK_ROOT) {
          return { outcome: 'failed', detail: 'No Android SDK on this Mac. Set up Android in Plugins ▸ Tapflow ▸ Set up iOS and Android, or install Android Studio.' }
        }
        env = androidBuildEnvironment(process.env, toolchain)
      }
      // React Native: the JavaScript bundled into the debug build, so the app runs without Metro.
      if (app.stack === 'react-native' && app.platform === 'ios') env = { ...env, FORCE_BUNDLING: '1' }
      const gradleInit = app.stack === 'react-native' && app.platform === 'android' ? reactNativeBundleInit(buildRoot) : undefined
      if (app.platform === 'ios') {
        for (const file of provideConfigFromTemplates(path.join(workPath, app.root), ignored)) log(`Created ${file} from its template (git ignores it; the project's README asks for it).`)
      }
      const gradle = app.platform === 'android' && app.stack !== 'flutter'
      const variantKey = gradle ? `${fs.existsSync(workPath) ? fs.realpathSync(workPath) : workPath}#${app.root}:${app.gradleModule ?? 'app'}` : ''
      let flavor = gradle ? variants.get(variantKey) : undefined
      const runPlan = async (chosen: string | null | undefined) => {
        const plan = buildPlan(app, { scheme, derivedDataPath: derivedDataFor(buildRoot, workPath), flavor: chosen, ...(gradleInit ? { gradleInit } : {}) })
        for (const step of plan.steps) {
          log(`$ ${step.join(' ')}`)
          const result = await timed(`${app.platform}.${path.basename(step[0]!)}`, () => runner.run(step, path.join(workPath, plan.cwd), (line) => log(`  ${line}`), STEP_TIMEOUT_MS, env, onProcess))
          if (result.code !== 0) return { plan, failure: { step, result } }
        }
        return { plan, failure: null }
      }
      log(`Building the ${app.platform === 'ios' ? 'iOS' : 'Android'} app (${app.stack})…`)
      let { plan, failure } = await runPlan(flavor)
      // A remembered variant that no longer exists: build every variant once, as the first time.
      if (failure && flavor && /Task '.*assemble.*' not found|Cannot locate tasks/.test(failure.result.tail)) {
        flavor = null
        ;({ plan, failure } = await runPlan(null))
      }
      if (failure) {
        const errors = failure.result.errors ?? []
        const output = [...errors, failure.result.tail].join('\n')
        const hint = (app.stack === 'flutter' ? flutterFailureHint(output) : null) ?? (app.platform === 'ios' ? xcodeFailureHint(output) : null)
        const timedOut = /\[timed out after/.test(failure.result.tail)
        const detail = hint
          ?? (timedOut ? `${path.basename(failure.step[0]!)} did not finish within ${Math.round(STEP_TIMEOUT_MS / 60_000)} min building the ${app.platform} app.` : null)
          ?? summarizeBuildErrors(path.basename(failure.step[0]!), errors, path.join(workPath, app.root).replace(/\/$/, ''))
          ?? `${failure.step[0]} exited with ${failure.result.code ?? 'no code'} while building the ${app.platform} app.`
        // The errors first: the tail of a long build is mostly what came after them.
        const tail = errors.length ? `${errors.join('\n')}\n…\n${failure.result.tail}` : failure.result.tail
        return { outcome: 'failed', detail, command: failure.step.join(' '), tail }
      }
      const dir = path.resolve(workPath, plan.artifactDir)
      let artifactPath: string | null = null
      if (gradle) {
        const apk = pickDebugApk(listFiles(dir), flavor)
        if (apk) {
          artifactPath = path.join(dir, apk.path)
          if (apk.flavor !== (flavor ?? null)) variants.set(variantKey, apk.flavor)
        }
      } else {
        const artifact = pickArtifact(fs.existsSync(dir) ? fs.readdirSync(dir) : [], plan.artifactExtension)
        if (artifact) artifactPath = path.join(dir, artifact)
      }
      if (!artifactPath) return { outcome: 'failed', detail: `The build finished but no ${plan.artifactExtension} was found in ${plan.artifactDir}.` }
      artifacts.push({ platform: app.platform, path: artifactPath, ...(js ? { js } : {}), source })
      log(`Built ${path.basename(artifactPath)}.`)
    }
    return { outcome: 'built', artifacts }
  }
}

/**
 * What the app's own tests need of a mobile project in a working copy: its apps (read from the repository,
 * bounded), the Xcode scheme (`xcodebuild -list -json`), its dependencies (JavaScript packages, pods), the
 * Android toolchain, and a step runner without a shell, with a time limit (tree kill) and a bounded tail for
 * the failure reason.
 */
import { execFile, spawn } from 'node:child_process'
import crypto from 'node:crypto'
import fs from 'node:fs'
import path from 'node:path'
import treeKill from 'tree-kill'
import { androidBuildEnvironment } from '../domain'
import { XCODE_PROJECT_FILES, isJsonProjectFile, jsonApplicationTargets, pbxprojConflictLines, xcodeProjectProblem } from '../xcode-project'
import { LEGACY_MOBILE_BUILD_DIR, detectMobileApps, explainNoIosApp, jsInstallCommand, podsNeedInstall, type MobileApp, type ProjectFiles } from '../mobile-project'
import { findAndroidSdk, findGradleJdk } from './android-toolchain'
import { userShellEnv, withShellGaps } from './user-shell-env'
import { readProductFlavors } from '../android-flavors'
import { resolveSpecrailsHome } from '../../../util/specrails-home'

// Large apps have multi-megabyte project files (`project.pbxproj` or `project.xcproj`, 1–10 MB); the detector must read them whole.
const READ_LIMIT = 32 * 1024 * 1024

/** The repository as `ProjectFiles`, confined to `root` (no symlink escapes). */
function projectFilesAt(root: string): ProjectFiles {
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

/** A file's text, or null when it cannot be read. */
function readText(file: string): string | null {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}

/** CocoaPods' own reason (its `[!]` line: a missing spec, incompatible versions, an outdated repo). */
function cocoapodsReason(tail: string): string | null {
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

const processStepRunner: StepRunner = {
  run: async (argv, cwd, onLine, timeoutMs, extraEnv, onSpawn) => {
    // What the person's shell profile exports (a keystore path, a registry token): Specrails opened from the
    // Finder does not inherit it, and Gradle or xcodebuild read it as their terminal would.
    const base = withShellGaps(process.env, await userShellEnv())
    return new Promise((resolve) => {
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
      const child = spawn(argv[0]!, argv.slice(1), { cwd, env: { ...base, ...extraEnv, CI: '1' }, stdio: ['ignore', 'pipe', 'pipe'] })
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
    })
  },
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

/** A step that had to work before the tests could run (installing dependencies) and did not: what to tell the person. */
interface PrepareFailure { outcome: 'failed'; detail: string; command?: string; tail?: string }

const STEP_TIMEOUT_MS = 30 * 60_000

/** The Android toolchain a Gradle build needs (see `androidBuildEnvironment`). */
interface AndroidToolchain { sdk: string | null; jdk: string | null }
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
function derivedDataFor(buildRoot: string, targetPath: string, now = Date.now()): string {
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

/** Removes the Xcode output earlier versions left INSIDE a working copy (`.specrails/mobile-build`, Specrails' own folder). */
function removeLegacyBuildOutput(targetPath: string): void {
  try { fs.rmSync(path.join(targetPath, LEGACY_MOBILE_BUILD_DIR), { recursive: true, force: true }) } catch { /* best effort */ }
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

/** The project file of a `.xcodeproj` folder: `project.pbxproj`, or Xcode 27's `project.xcproj` when it has no other. */
function xcodeProjectFile(xcodeproj: string): string {
  return path.join(xcodeproj, XCODE_PROJECT_FILES.find((name) => fs.existsSync(path.join(xcodeproj, name))) ?? XCODE_PROJECT_FILES[0])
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
    const projectFile = container ? (container.endsWith('.xcworkspace') ? path.join(cwd, container, 'contents.xcworkspacedata') : xcodeProjectFile(path.join(cwd, container))) : null
    let stamp = 0
    try { stamp = projectFile ? fs.statSync(projectFile).mtimeMs : 0 } catch { /* no project file */ }
    const key = container ? path.join(fs.existsSync(cwd) ? fs.realpathSync(cwd) : cwd, container) : cwd
    const remembered = read()[key]
    if (remembered && remembered.stamp === stamp && stamp) return remembered.scheme
    let scheme = chooseScheme(await list(cwd, container), container)
    if (!scheme) { await new Promise((resolve) => setTimeout(resolve, 2_000)); scheme = chooseScheme(await list(cwd, container), container) }
    if (!scheme && container?.endsWith('.xcodeproj')) {
      let targets: string[] = []
      try {
        const file = xcodeProjectFile(path.join(cwd, container))
        const text = fs.readFileSync(file, 'utf8')
        targets = isJsonProjectFile(file) ? jsonApplicationTargets(text) : applicationTargets(text)
      } catch { /* unreadable */ }
      scheme = chooseScheme(targets, container)
    }
    if (scheme && stamp) {
      try { fs.mkdirSync(buildRoot, { recursive: true }); fs.writeFileSync(file, JSON.stringify({ ...read(), [key]: { stamp, scheme } })) } catch { /* best effort */ }
    }
    return scheme
  }
}

/** What the app's own tests use of a mobile project (`adapters/mobile-tests.ts`). */
export function createMobileBuilder(deps: { runner?: StepRunner; schemes?: (cwd: string, container?: string) => Promise<string[]>; files?: (root: string) => ProjectFiles; android?: () => AndroidToolchain; buildRoot?: string } = {}) {
  const runner = deps.runner ?? processStepRunner
  const schemes = deps.schemes ?? listSchemes
  const filesAt = deps.files ?? projectFilesAt
  const androidToolchain = deps.android ?? localAndroidToolchain
  const buildRoot = deps.buildRoot ?? defaultBuildRoot()
  const resolveScheme = schemeMemory(buildRoot, schemes)
  return {
    /** A damaged Xcode project file in an iOS folder (merge conflict markers, an unreadable plist): what to say, or null. */
    checkXcodeProject: (iosDir: string) => xcodeProjectCheck(iosDir),
    /** The dependencies the tests need installed first (JavaScript packages, pods); a failed outcome, or null. */
    async prepare(targetPath: string, apps: readonly MobileApp[], log: (line: string) => void, onProcess?: (pid: number) => void): Promise<PrepareFailure | null> {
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
    /** The product flavor an Android module's tests run on: the default (else the first) its build script declares; null when it declares none. */
    flavor: (targetPath: string, app: MobileApp) => readProductFlavors(filesAt(targetPath), app.root, app.gradleModule ?? 'app')?.chosen ?? null,
    run: (...args: Parameters<StepRunner['run']>) => runner.run(...args),
    apps: (targetPath: string) => detectMobileApps(filesAt(targetPath)),
    /** Why the working copy has no iOS app Specrails recognises, from its Xcode projects; null when it has none at all. */
    whyNoIosApp: (targetPath: string) => explainNoIosApp(filesAt(targetPath)),
  }

  /**
   * Installs a JavaScript app's dependencies when `node_modules` is missing or older than its lockfile, with the
   * project's package manager. Returns a failed outcome, or null when they are there.
   */
  async function ensureJsDependencies(targetPath: string, log: (line: string) => void, onProcess?: (pid: number) => void): Promise<PrepareFailure | null> {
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

  /** The first Xcode project in an iOS folder left with merge conflict markers: what to say, or null. */
  async function xcodeProjectCheck(iosDir: string): Promise<string | null> {
    let entries: string[] = []
    try { entries = fs.readdirSync(iosDir).filter((name) => name.endsWith('.xcodeproj') && name !== 'Pods.xcodeproj') } catch { return null }
    for (const project of entries) {
      const file = xcodeProjectFile(path.join(iosDir, project))
      const text = readText(file)
      if (text === null) continue
      if (pbxprojConflictLines(text).length) return xcodeProjectProblem(path.join(project, path.basename(file)), text, null)
    }
    return null
  }

  /** `pod install` in an iOS folder (UTF-8 locale: CocoaPods refuses another). Returns a failed outcome, or null. */
  async function installPods(iosDir: string, log: (line: string) => void, onProcess?: (pid: number) => void): Promise<PrepareFailure | null> {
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
}

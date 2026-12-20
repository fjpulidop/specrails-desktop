import fs from 'fs'
import path from 'path'
import { atomicWrite, resolveHome } from './artifact-registry'
import { coreDispatcher, getBundledCoreRoot } from './bundled-core'
import { isSupportedCoreVersion, SUPPORTED_CORE_MAJORS } from './core-package'
import { compareVersions } from './semver-lite'

export type CoreRuntimeSource = 'override' | 'managed' | 'bundled' | 'local' | 'global'
interface CoreRuntime { root: string; cli: string; version: string; source: CoreRuntimeSource }
const VERSION = /^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?(?:\+[0-9A-Za-z.-]+)?$/

export function managedCoreRoot(home?: string): string {
  return path.join(resolveHome(home), '.specrails', 'core')
}

/** Where the version of the managed Core in use is recorded: written when an update is activated. */
function activeCorePointerPath(home?: string): string {
  return path.join(managedCoreRoot(home), 'current.json')
}

/**
 * The Core version an update activated, or null when none was. An installation
 * from before Core stopped installing a framework has no pointer of its own:
 * the version its last update activated is then read from where that
 * installation recorded it (`<home>/.specrails/framework/current`), so it keeps
 * running the Core it was on. That directory is only read, never written.
 */
export function readActiveCoreVersion(home?: string): string | null {
  try {
    const value = (JSON.parse(fs.readFileSync(activeCorePointerPath(home), 'utf8')) as { version?: unknown }).version
    if (typeof value === 'string' && VERSION.test(value)) return value
  } catch { /* no update was activated by this version yet */ }
  return readEarlierActiveCoreVersion(home)
}

/** Record the managed Core an update activated. Atomic: a reader sees the old or the new version, never half a file. */
export function writeActiveCoreVersion(version: string, home?: string): void {
  if (!VERSION.test(version)) throw new Error(`Not a Core version: ${version}`)
  fs.mkdirSync(managedCoreRoot(home), { recursive: true, mode: 0o700 })
  atomicWrite(activeCorePointerPath(home), JSON.stringify({ version }))
}

function readEarlierActiveCoreVersion(home?: string): string | null {
  const root = path.join(resolveHome(home), '.specrails', 'framework')
  const current = path.join(root, 'current')
  try {
    // realpath also rejects dangling pointers; a pathname alone is not an install.
    const link = fs.lstatSync(current)
    const target = link.isSymbolicLink() ? fs.readlinkSync(current) : current
    const resolved = fs.realpathSync(path.isAbsolute(target) ? target : path.resolve(root, target))
    const name = path.basename(resolved)
    if (VERSION.test(name)) return name
    const versions = new Set<string>()
    for (const file of fs.readdirSync(resolved)) {
      if (!/^\.framework-stamp.*\.json$/.test(file)) continue
      const value = JSON.parse(fs.readFileSync(path.join(resolved, file), 'utf8')).version
      if (typeof value === 'string' && VERSION.test(value)) versions.add(value)
    }
    return versions.size === 1 ? [...versions][0]! : null
  } catch { return null }
}

export function readCoreRuntime(root: string, source: CoreRuntimeSource): CoreRuntime | null {
  try {
    const realRoot = fs.realpathSync(root)
    const pkg = JSON.parse(fs.readFileSync(path.join(realRoot, 'package.json'), 'utf8'))
    if (pkg.name && pkg.name !== 'specrails-core') return null
    if (typeof pkg.version !== 'string' || !VERSION.test(pkg.version)) return null
    const dispatcher = coreDispatcher(realRoot)
    if (!dispatcher) return null
    const cli = fs.realpathSync(dispatcher)
    return { root: realRoot, cli, version: pkg.version, source }
  } catch { return null }
}

function packageForBinary(binary: string, source: CoreRuntimeSource): CoreRuntime | null {
  const candidates = path.isAbsolute(binary) || /[/\\]/.test(binary)
    ? [path.resolve(binary)]
    : (process.env.PATH ?? '').split(path.delimiter).filter(Boolean).flatMap(dir =>
      process.platform === 'win32'
        ? ['', '.cmd', '.exe', '.bat'].map(ext => path.join(dir, binary + ext))
        : [path.join(dir, binary)])
  for (const candidate of candidates) {
    try {
      let directory = path.dirname(fs.realpathSync(candidate))
      // npm's Windows shim is beside node_modules, not inside the package.
      const adjacent = readCoreRuntime(path.join(directory, 'node_modules', 'specrails-core'), source)
      if (adjacent) return adjacent
      for (let depth = 0; depth < 6; depth++) {
        const runtime = readCoreRuntime(directory, source)
        if (runtime) return runtime
        const parent = path.dirname(directory)
        if (directory === parent) break
        directory = parent
      }
    } catch { /* missing PATH entry */ }
  }
  return null
}

/** Read-only package discovery. No npm downloads and no execution of a PATH shim. */
export function discoverExternalCoreRuntimes(): CoreRuntime[] {
  const result: CoreRuntime[] = []
  try {
    const pkg = require.resolve('specrails-core/package.json')
    const local = readCoreRuntime(path.dirname(pkg), 'local')
    if (local) result.push(local)
  } catch { /* not a local dependency */ }
  const global = packageForBinary('specrails-core', 'global')
  if (global) result.push(global)
  return result
}

/** A caller supplying an isolated home can also supply its isolated external inventory. */
export function resolveCoreRuntime(home?: string, external?: CoreRuntime[]): CoreRuntime | null {
  const current = readActiveCoreVersion(home)
  const override = process.env.SPECRAILS_CORE_BIN
  if (override) {
    const runtime = packageForBinary(override, 'override')
    if (!runtime) throw new Error('SPECRAILS_CORE_BIN does not resolve to a usable specrails-core package.')
    if (!isSupportedCoreVersion(runtime.version)) throw new Error(`The explicit Core package is not compatible with this Desktop. Supported Core majors: ${SUPPORTED_CORE_MAJORS.join(', ')}.`)
    if (current && compareVersions(runtime.version, current) < 0) throw new Error(`The explicit Core ${runtime.version} is older than the Core in use (${current}); Desktop will not downgrade it.`)
    return runtime
  }
  // The Core a developer's Desktop runs (SPECRAILS_CORE_RUNTIME_PATH, its agent-runtime entry) is as explicit as
  // SPECRAILS_CORE_BIN: it is the package Desktop loads (findCoreAgentRuntimeEntry), whatever version the home last recorded.
  const explicitRuntime = process.env.SPECRAILS_CORE_RUNTIME_PATH
  if (explicitRuntime) {
    const runtime = readCoreRuntime(path.resolve(explicitRuntime, '..', '..', '..'), 'override')
    if (runtime && isSupportedCoreVersion(runtime.version)) return runtime
  }
  const candidates: CoreRuntime[] = []
  const bundled = getBundledCoreRoot()
  if (bundled) {
    const runtime = readCoreRuntime(bundled, 'bundled')
    if (runtime) candidates.push(runtime)
  }
  // Only activated managed packages are candidates. Failed staged updates must
  // not become active simply because their directory exists after a restart.
  if (current) {
    const managed = readCoreRuntime(path.join(managedCoreRoot(home), current, 'node_modules', 'specrails-core'), 'managed')
    if (managed && managed.version === current) candidates.push(managed)
  }
  candidates.push(...(external ?? (home === undefined ? discoverExternalCoreRuntimes() : [])))
  const compatible = candidates.filter(candidate => isSupportedCoreVersion(candidate.version)).sort((a, b) => compareVersions(b.version, a.version))
  const selected = compatible[0] ?? null
  if (current && (!selected || compareVersions(selected.version, current) < 0)) {
    throw new Error(`Core ${current} is the one in use, but its package is unavailable. Reinstall Core ${current} or a newer compatible version; Desktop will not downgrade it.`)
  }
  return selected
}

export function getCoreRuntimeStatus(home?: string): { runtime: CoreRuntime | null; error: string | null } {
  try { return { runtime: resolveCoreRuntime(home), error: null } }
  catch (error) { return { runtime: null, error: error instanceof Error ? error.message : String(error) } }
}

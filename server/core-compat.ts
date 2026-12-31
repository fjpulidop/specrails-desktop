import { execFile } from 'child_process'
import { checkSessionContract, type SessionContractBlock, type SessionContractCheck } from './modules/agent-sessions'
import fs from 'fs'
import path from 'path'
import { getBundledCoreRoot } from './bundled-core'
import { getCoreRuntimeStatus } from './core-runtime'
import { binaryOnPathAsync, runProbeCommand } from './binary-probe'

// Windows has no `which`; probe PATH via `where` instead.
const WHICH_CMD = process.platform === 'win32' ? 'where' : 'which'

/** What Desktop reads of Core's `integration-contract.json`. */
interface IntegrationContract {
  schemaVersion: string
  agentRuntime?: { sessions?: SessionContractBlock }
  coreVersion?: string
}

interface CoreCompatResult {
  /** Always true: what Desktop uses of a Core is gated by the capabilities it reports, not by its contract. */
  compatible: boolean
  coreVersion: string | null
  desktopVersion: string
  contractFound: boolean
  contractSchemaVersion?: string
  /** Agent session host contract (optional capability; never makes the pair incompatible). */
  sessions?: SessionContractCheck | null
}

/**
 * The Core contract schema this Desktop is paired with (`check-core-compat`
 * prints it beside the one found). An earlier one is still read, 6.0 (Core 7.0
 * and 7.1) or 5.x (Core 6): what Desktop uses of a Core is gated by the
 * capabilities `cli.js api` reports, never by the contract.
 */
export const EXPECTED_CORE_CONTRACT_SCHEMA_VERSION = '6.1'

export async function findCoreContract(): Promise<string | null> {
  const selected = getCoreRuntimeStatus()
  if (selected.runtime) {
    const contract = path.join(selected.runtime.root, 'integration-contract.json')
    return fs.existsSync(contract) ? contract : null
  }
  // A broken selected runtime must not advertise a different package's contract.
  if (selected.error) return null
  // Strategy 1: the packaged Desktop's bundled Core is authoritative.
  const bundledRoot = getBundledCoreRoot()
  if (bundledRoot) {
    const contractPath = path.join(bundledRoot, 'integration-contract.json')
    if (fs.existsSync(contractPath)) return contractPath
  }

  // Strategy 2: Try require.resolve (works for local installs)
  try {
    const contractPath = require.resolve('specrails-core/integration-contract.json')
    if (fs.existsSync(contractPath)) return contractPath
  } catch { /* not locally installed */ }

  // Strategy 3: npm root -g (async, bounded, memoized — see globalNpmRoot)
  const globalRoot = await globalNpmRoot()
  if (globalRoot) {
    const contractPath = path.join(globalRoot, 'specrails-core', 'integration-contract.json')
    if (fs.existsSync(contractPath)) return contractPath
  }

  return null
}

// `npm root -g` boots npm (~0.3–1 s) and used to run through execSync with no
// timeout on every checkCoreCompat() — i.e. inside every provider detection
// cycle that saw Kimi. The global prefix practically never changes while the
// app runs, so resolve it off the event loop, bounded, and memoize it (a
// failure is memoized too; both expire after the TTL).
const NPM_ROOT_TIMEOUT_MS = 10_000
const NPM_ROOT_TTL_MS = 10 * 60_000
let _npmRoot: { at: number; value: Promise<string | null> } | null = null

function globalNpmRoot(): Promise<string | null> {
  const now = Date.now()
  if (_npmRoot && now - _npmRoot.at < NPM_ROOT_TTL_MS) return _npmRoot.value
  const value = runProbeCommand('npm root -g', { timeout: NPM_ROOT_TIMEOUT_MS })
    .then((out) => out || null)
    .catch(() => null /* npm not available or failed */)
  _npmRoot = { at: now, value }
  return value
}

/** Test-only: forget the memoized `npm root -g`. */
export function _resetGlobalNpmRootForTests(): void {
  _npmRoot = null
}

// âââ CLI detection ââââââââââââââââââââââââââââââââââââââââââââââââââââââââââââ

// Importing the providers barrel registers every bundled adapter so the
// detection helpers below walk the registry instead of hardcoding provider
// ids. Detection order follows registration order (claude first, codex
// second today) so behaviour is unchanged for existing callers that take
// the first non-null result.
import { listAdapters } from './providers'

type CLIProvider = string

/**
 * Which AI CLIs are on the PATH, one entry per registered adapter: a PATH probe
 * (`which`/`where`) run as concurrent child processes so request handlers never stall the
 * event loop while it resolves.
 */
export async function detectAvailableCLIsAsync(): Promise<Record<string, boolean>> {
  const adapters = listAdapters()
  const found = await Promise.all(adapters.map((adapter) => new Promise<boolean>((resolve) => {
    execFile(WHICH_CMD, [adapter.binary], { windowsHide: true, timeout: 5000 }, (error) => resolve(!error))
  })))
  return Object.fromEntries(adapters.map((adapter, index) => [adapter.id, found[index]]))
}

interface CLIStatus {
  provider: CLIProvider | null
  version: string | null
}

/**
 * Detect the active CLI (first registered adapter on PATH) and its version.
 * Non-blocking: the PATH lookups share binaryOnPath's memo and the version
 * probe is a bounded async child (it used to freeze the server per request).
 */
export async function getCLIStatus(): Promise<CLIStatus> {
  let adapter: (ReturnType<typeof listAdapters>)[number] | undefined
  for (const candidate of listAdapters()) {
    if (await binaryOnPathAsync(candidate.binary)) { adapter = candidate; break }
  }
  if (!adapter) return { provider: null, version: null }
  const provider = adapter.id

  try {
    // Use the registry's binary name rather than the provider id (they match
    // for claude/codex but future providers MAY split them).
    const raw = await runProbeCommand(`${adapter.binary} --version`, { timeout: 3000 })
    // Extract semver-like token from output (e.g. "Claude Code 1.2.3" â "1.2.3")
    const match = raw.match(/\d+\.\d+\.\d+[\w.-]*/)
    return { provider, version: match ? match[0] : raw }
  } catch {
    return { provider, version: null }
  }
}

/** The running app's version (its package.json), or 'unknown'. */
export function readDesktopVersion(): string {
  // __dirname is server/ in dev (tsx) or server/dist/ when compiled
  const candidates = [
    path.join(__dirname, '..', 'package.json'),       // from server/ (dev)
    path.join(__dirname, '..', '..', 'package.json'), // from server/dist/ (compiled)
  ]
  for (const p of candidates) {
    try {
      const pkg = JSON.parse(fs.readFileSync(p, 'utf-8')) as { name?: string; version?: string }
      if (pkg.name === 'specrails-desktop' && pkg.version) return pkg.version
    } catch { /* skip */ }
  }
  return 'unknown'
}

export async function checkCoreCompat(): Promise<CoreCompatResult> {
  const desktopVersion = readDesktopVersion()
  const contractPath = await findCoreContract()

  if (!contractPath) {
    return {
      compatible: true,
      coreVersion: null,
      desktopVersion,
      contractFound: false,
    }
  }

  const contract: IntegrationContract = JSON.parse(fs.readFileSync(contractPath, 'utf-8'))
  return {
    compatible: true,
    coreVersion: contract.coreVersion ?? readCoreVersionNear(contractPath),
    desktopVersion,
    contractFound: true,
    contractSchemaVersion: contract.schemaVersion,
    sessions: contract.agentRuntime?.sessions ? checkSessionContract(contract.agentRuntime.sessions) : null,
  }
}

// v3 contracts no longer include `coreVersion` at the top level â fall back
// to reading it from the package.json next to the contract file.
function readCoreVersionNear(contractPath: string): string | null {
  try {
    let dir = path.dirname(contractPath)
    for (let i = 0; i < 4; i++) {
      const pkgPath = path.join(dir, 'package.json')
      if (fs.existsSync(pkgPath)) {
        const pkg = JSON.parse(fs.readFileSync(pkgPath, 'utf-8')) as { name?: string; version?: string }
        if (pkg.name === 'specrails-core' && pkg.version) return pkg.version
      }
      const parent = path.dirname(dir)
      if (parent === dir) break
      dir = parent
    }
  } catch { /* ignore */ }
  return null
}

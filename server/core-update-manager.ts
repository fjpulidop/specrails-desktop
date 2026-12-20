import fs from 'fs'
import os from 'os'
import path from 'path'

import { compareVersions, isNewer, isValidVersion } from './semver-lite'
import { windowsSpawnEnv } from './util/win-spawn'
import { runBounded } from './util/bounded-exec'
import { getBundledCoreVersion } from './bundled-core'
import { getCoreRuntimeStatus, managedCoreRoot, readActiveCoreVersion, readCoreRuntime, writeActiveCoreVersion, type CoreRuntimeSource } from './core-runtime'
import { coreDesktopLevel, coreFitsDesktop, DESKTOP_LEVEL, isSupportedCoreVersion, SUPPORTED_CORE_MAJORS } from './core-package'
import { atomicWrite, withFileLockAsync } from './artifact-registry'
import { DEFAULT_UPDATE_CHANNEL, isUpdateChannel, type UpdateChannel } from './update-channel'

/** A Core update retains the complete npm package and its dependencies under
 * the Specrails home and then records it as the Core in use: the sessions and
 * the verification of every project start from it from then on. Nothing is
 * written into any project. Older packages remain available for diagnosis and
 * recovery.
 *
 * The target is the newest published Core this Desktop can run (its supported
 * majors and DESKTOP_LEVEL, never a deprecated version). Packaged builds keep
 * Core on it automatically, switching only when nothing is running
 * (`startAutoUpdates`); the person can turn that off and update from Settings. */

const CORE_PACKAGE = 'specrails-core'
const CHECK_TIMEOUT_MS = 10_000
const INSTALL_TIMEOUT_MS = 180_000
/** First automatic check after startup: once startup itself has settled. */
const AUTO_FIRST_CHECK_MS = 60_000
/** Registry check cadence of automatic updates. */
const AUTO_CHECK_EVERY_MS = 6 * 60 * 60_000
/** While work is running, how often an automatic update looks for a quiet moment. */
const AUTO_IDLE_RETRY_MS = 5 * 60_000

/** npm registry Core is read from: `SPECRAILS_CORE_REGISTRY` (a mirror) or the public registry. */
function coreRegistryBase(): string {
  const custom = (process.env.SPECRAILS_CORE_REGISTRY ?? '').trim().replace(/\/+$/, '')
  return /^https?:\/\//.test(custom) ? custom : 'https://registry.npmjs.org'
}

/** npm dist-tag a channel resolved to. `stable` falls back to `latest` while
 * Core publishes no `stable` dist-tag (HTTP 404 on the tag). */
interface CoreChannelRelease {
  version: string
  distTag: 'latest' | 'stable'
  /** The newest version up to the channel's tag that needs a newer Desktop than this one. */
  needsNewerDesktop?: string | null
}

/** Why automatic updates are not running in this build (null: they are). */
export type CoreAutoUpdateInactive = 'developer-core' | 'not-packaged'

interface CoreAutoUpdateStatus {
  /** The person's setting (default on). */
  enabled: boolean
  /** Automatic updates run in this build: packaged, with no developer Core override. */
  active: boolean
  inactiveReason: CoreAutoUpdateInactive | null
  /** An update is ready and waits for nothing to be running. */
  waitingForIdle: boolean
  /** Last automatic check or update failure (cleared by the next success). */
  lastError: string | null
}

type CoreUpdatePhase = 'downloading' | 'done' | 'error'

/** App-level WS broadcast (no projectId): `core_update.progress`. */
type CoreUpdateBroadcast = (msg: { type: string; [k: string]: unknown }) => void

interface CoreUpdateStatus {
  /** True when Desktop has a Core it can update (a usable Core, or one an update activated). */
  available: boolean
  /** The Core in use: the one Desktop starts (falls back to the one an update last activated). */
  currentVersion: string | null
  /** The core version shipped inside this app build. */
  bundledVersion: string | null
  /** Latest published npm version (null until a check has run). */
  latestVersion: string | null
  /** latestVersion strictly newer than currentVersion. */
  updateAvailable: boolean
  /** An update is currently in progress. */
  updating: boolean
  /** Epoch ms of the last successful npm check (null if never). */
  lastCheckedAt: number | null
  runtimeVersion: string | null
  runtimeSource: CoreRuntimeSource | null
  runtimeError: string | null
  /** Selected release channel (app setting). */
  channel: UpdateChannel
  /** npm dist-tag the last check for this channel resolved (null until checked). */
  resolvedDistTag: 'latest' | 'stable' | null
  /** True when `stable` was requested but Core has no `stable` dist-tag yet. */
  channelFallback: boolean
  /** The Desktop level this build provides (Cores declare the lowest they need). */
  desktopLevel: number
  /** A published Core newer than latestVersion that needs a newer Desktop (null when none). */
  needsNewerDesktop: string | null
  /** Why the last update (manual or automatic) failed; cleared by the next success. */
  lastError: string | null
  autoUpdate: CoreAutoUpdateStatus
}

interface CoreAutoUpdateDeps {
  /** The person's setting; read on every pass. */
  enabled: () => boolean
  /** True while anything runs (a mission's turn, a Spec on a rail): Core switches only when nothing does. */
  busy: () => boolean
  firstCheckMs?: number
  checkEveryMs?: number
  idleRetryMs?: number
}

/** Outcome of one automatic pass (tests and logs). */
type CoreAutoUpdatePass = 'disabled' | 'unavailable' | 'current' | 'waiting' | 'updated' | 'failed'

interface CoreUpdateResult {
  ok: boolean
  version?: string
  error?: string
}

interface CoreUpdateManagerOptions {
  home?: string
  broadcast?: CoreUpdateBroadcast
  /** Selected release channel; read on every check/status (default `latest`). */
  channel?: () => UpdateChannel
  /** Override the npm dist-tag fetch (tests). A bare string means `latest`. */
  fetchLatest?: (channel: UpdateChannel) => Promise<string | CoreChannelRelease>
  /** Override the npm install (tests). Installs `spec` into `cwd`. */
  npmInstall?: (spec: string, cwd: string) => void | Promise<void>
}

export class CoreUpdateManager {
  private readonly home?: string
  private readonly broadcast?: CoreUpdateBroadcast
  private readonly fetchLatestFn: (channel: UpdateChannel) => Promise<string | CoreChannelRelease>
  private readonly channelFn: () => UpdateChannel
  private readonly npmInstallFn: (spec: string, cwd: string) => void | Promise<void>

  private latestVersion: string | null = null
  /** Channel the cached `latestVersion` was resolved for (legacy caches: latest). */
  private latestChannel: UpdateChannel = DEFAULT_UPDATE_CHANNEL
  private latestDistTag: 'latest' | 'stable' | null = null
  private needsNewerDesktop: string | null = null
  private auto: (CoreAutoUpdateDeps & { timer: ReturnType<typeof setTimeout> | null; checkedThisRun: boolean }) | null = null
  private autoWaiting = false
  private autoError: string | null = null
  private lastUpdateError: string | null = null
  private autoInactive: CoreAutoUpdateInactive | null = 'not-packaged'
  private autoEnabled: () => boolean = () => true
  private lastCheckedAt: number | null = null
  private updating = false

  constructor(opts: CoreUpdateManagerOptions = {}) {
    this.home = opts.home
    this.broadcast = opts.broadcast
    this.fetchLatestFn = opts.fetchLatest ?? ((channel) => fetchCompatibleRelease(channel))
    this.channelFn = opts.channel ?? (() => DEFAULT_UPDATE_CHANNEL)
    this.npmInstallFn = opts.npmInstall ?? defaultNpmInstall
    try {
      const cached = JSON.parse(fs.readFileSync(path.join(managedCoreRoot(this.home), 'update-status.json'), 'utf8'))
      if (typeof cached.latestVersion === 'string' && isValidVersion(cached.latestVersion) && Number.isFinite(cached.lastCheckedAt)) {
        this.latestVersion = cached.latestVersion
        this.lastCheckedAt = cached.lastCheckedAt
        this.latestChannel = isUpdateChannel(cached.channel) ? cached.channel : DEFAULT_UPDATE_CHANNEL
        this.latestDistTag = cached.distTag === 'stable' || cached.distTag === 'latest' ? cached.distTag : this.latestChannel
        // A check made by a Desktop of another level says nothing about this one.
        this.needsNewerDesktop = cached.desktopLevel === DESKTOP_LEVEL && typeof cached.needsNewerDesktop === 'string' && isValidVersion(cached.needsNewerDesktop) ? cached.needsNewerDesktop : null
      }
    } catch { /* first launch / cache unavailable: installed state is independent */ }
  }

  /** True when there is a Core to update: one Desktop can start, or one an update activated. */
  isAvailable(): boolean {
    return getCoreRuntimeStatus(this.home).runtime !== null || readActiveCoreVersion(this.home) !== null
  }

  private currentChannel(): UpdateChannel {
    try {
      const channel = this.channelFn()
      return isUpdateChannel(channel) ? channel : DEFAULT_UPDATE_CHANNEL
    } catch { return DEFAULT_UPDATE_CHANNEL }
  }

  /** Cached target for the CURRENT channel; a check made for another channel never offers its version. */
  private channelLatest(): string | null {
    return this.latestChannel === this.currentChannel() ? this.latestVersion : null
  }

  /** Current status — no network (uses the cached latest from the last check). */
  getStatus(): CoreUpdateStatus {
    const channel = this.currentChannel()
    const latestVersion = this.channelLatest()
    const resolvedDistTag = latestVersion === null ? null : this.latestDistTag
    const selected = getCoreRuntimeStatus(this.home)
    const bundledVersion = getBundledCoreVersion()
    const currentVersion = selected.runtime?.version ?? readActiveCoreVersion(this.home)
    const updateAvailable = latestVersion != null &&
      currentVersion != null &&
      (isNewer(latestVersion, currentVersion) || selected.error !== null && latestVersion === currentVersion) &&
      isSupportedCoreVersion(latestVersion)
    return {
      available: this.isAvailable(),
      currentVersion,
      bundledVersion,
      latestVersion,
      updateAvailable,
      updating: this.updating,
      lastCheckedAt: this.lastCheckedAt,
      runtimeVersion: selected.runtime?.version ?? null,
      runtimeSource: selected.runtime?.source ?? null,
      runtimeError: selected.error,
      channel,
      resolvedDistTag,
      channelFallback: channel === 'stable' && resolvedDistTag === 'latest',
      desktopLevel: DESKTOP_LEVEL,
      needsNewerDesktop: latestVersion === null ? null : this.needsNewerDesktop,
      lastError: this.lastUpdateError,
      autoUpdate: {
        enabled: this.readAutoEnabled(),
        active: this.auto !== null,
        inactiveReason: this.auto ? null : this.autoInactive,
        waitingForIdle: this.autoWaiting,
        lastError: this.autoError,
      },
    }
  }

  private readAutoEnabled(): boolean {
    try { return this.autoEnabled() !== false } catch { return true }
  }

  /**
   * Keep Core on the newest compatible version automatically: a registry check
   * soon after startup (so a Desktop update brings its newer Cores in at once) and
   * every few hours, then the update once nothing is running. Returns a stop
   * function. Timers are unref'd: they never keep the process alive.
   */
  startAutoUpdates(deps: CoreAutoUpdateDeps): () => void {
    this.stopAutoUpdates()
    this.autoEnabled = deps.enabled
    this.auto = { ...deps, timer: null, checkedThisRun: false }
    this.scheduleAuto(deps.firstCheckMs ?? AUTO_FIRST_CHECK_MS)
    return () => this.stopAutoUpdates()
  }

  /** Why automatic updates do not run in this build (shown in status). */
  setAutoUpdateInactive(reason: CoreAutoUpdateInactive, enabled?: () => boolean): void {
    this.autoInactive = reason
    if (enabled) this.autoEnabled = enabled
  }

  stopAutoUpdates(): void {
    if (this.auto?.timer) clearTimeout(this.auto.timer)
    this.auto = null
    this.autoWaiting = false
  }

  private scheduleAuto(ms: number): void {
    const auto = this.auto
    if (!auto) return
    if (auto.timer) clearTimeout(auto.timer)
    // Node fires a delay past 2^31-1 ms at once: clamp it.
    auto.timer = setTimeout(() => { void this.autoUpdatePass() }, Math.min(Math.max(ms, 0), 2_147_483_647))
    auto.timer.unref?.()
  }

  /**
   * One automatic pass. Checks the registry on the first pass and whenever the
   * last check is older than the cadence, then updates if a newer compatible Core
   * exists and nothing is running; otherwise it looks again for a quiet moment.
   * Never throws: failures are kept in `autoUpdate.lastError` for status.
   */
  async autoUpdatePass(): Promise<CoreAutoUpdatePass> {
    const auto = this.auto
    if (!auto) return 'disabled'
    const every = auto.checkEveryMs ?? AUTO_CHECK_EVERY_MS
    const idleRetry = auto.idleRetryMs ?? AUTO_IDLE_RETRY_MS
    let next = every
    try {
      // Off: look again soon (no network), so turning it back on acts within minutes.
      if (!this.readAutoEnabled()) { this.autoWaiting = false; next = idleRetry; return 'disabled' }
      if (!this.isAvailable()) return 'unavailable'
      if (this.updating) { next = idleRetry; return 'waiting' }
      const stale = this.lastCheckedAt === null || Date.now() - this.lastCheckedAt >= every
      if (!auto.checkedThisRun || stale || this.latestChannel !== this.currentChannel()) {
        try {
          await this.checkForUpdate()
          auto.checkedThisRun = true
        } catch (error) {
          // Offline or the registry failed: keep the installed Core, try again later.
          this.autoError = `Could not check for Core updates: ${error instanceof Error ? error.message : String(error)}`
          next = auto.checkedThisRun ? every : idleRetry * 6
          return 'failed'
        }
      }
      if (!this.getStatus().updateAvailable) { this.autoWaiting = false; this.autoError = null; return 'current' }
      let busy = true
      try { busy = auto.busy() } catch { busy = true }
      if (busy) { this.autoWaiting = true; next = idleRetry; return 'waiting' }
      this.autoWaiting = false
      const result = await this.update()
      this.autoError = result.ok ? null : result.error ?? 'Core update failed'
      return result.ok ? 'updated' : 'failed'
    } catch (error) {
      this.autoError = error instanceof Error ? error.message : String(error)
      return 'failed'
    } finally {
      if (this.auto === auto) this.scheduleAuto(next)
    }
  }

  /** Hit npm for the selected channel's dist-tag, cache it, return refreshed status. */
  async checkForUpdate(): Promise<CoreUpdateStatus> {
    const channel = this.currentChannel()
    const fetched = await this.fetchLatestFn(channel)
    const release: CoreChannelRelease = typeof fetched === 'string' ? { version: fetched, distTag: 'latest' } : fetched
    const latest = release.version
    if (!isValidVersion(latest)) {
      throw new Error(`core-update: npm returned an unparseable version "${latest}"`)
    }
    this.latestVersion = latest.trim().replace(/^[v=]+/, '')
    this.latestChannel = channel
    this.latestDistTag = release.distTag === 'stable' ? 'stable' : 'latest'
    this.needsNewerDesktop = typeof release.needsNewerDesktop === 'string' && isValidVersion(release.needsNewerDesktop) ? release.needsNewerDesktop : null
    this.lastCheckedAt = Date.now()
    this.persistStatus()
    return this.getStatus()
  }

  /**
   * Install `targetVersion` (default: the cached latest) and make it the Core in
   * use. Streams `core_update.progress` WS events. Returns the outcome; never
   * throws (errors become a failed result + an `error` progress event).
   */
  async update(targetVersion?: string): Promise<CoreUpdateResult> {
    if (this.updating) {
      return { ok: false, error: 'An update is already in progress.' }
    }
    if (!this.isAvailable()) {
      return { ok: false, error: 'Core updates are unavailable in this build.' }
    }
    const requested = (targetVersion ?? this.channelLatest() ?? '').trim().replace(/^[v=]+/, '')
    if (!requested || !isValidVersion(requested)) {
      return { ok: false, error: 'No valid target version to update to. Check for updates first.' }
    }
    if (!/^\d+\.\d+\.\d+(?:-[0-9A-Za-z.-]+)?$/.test(requested) || !isSupportedCoreVersion(requested)) {
      return { ok: false, error: `This Desktop supports Core ${SUPPORTED_CORE_MAJORS.join(', ')}. Update Desktop before installing another major version.` }
    }
    // The Core in use is the floor: the one Desktop starts, or the one last activated when that one cannot start.
    const inUse = (): { version: string | null; broken: boolean } => {
      const selected = getCoreRuntimeStatus(this.home)
      return { version: selected.runtime?.version ?? readActiveCoreVersion(this.home), broken: selected.error !== null }
    }
    const before = inUse()
    if (before.version && !isNewer(requested, before.version) && !(requested === before.version && before.broken)) {
      return { ok: false, error: `Already on ${before.version}; ${requested} is not newer.` }
    }

    this.updating = true
    this.emit('downloading', { version: requested })
    // realpath the tmp root: on macOS os.tmpdir() is a symlinked path
    // (/var/folders → /private/var/folders), and the package is compared by its real path below.
    let tmp: string | undefined
    try {
      tmp = fs.mkdtempSync(path.join(realTmpDir(), 'core-update-'))
      const retained = path.join(managedCoreRoot(this.home), requested, 'node_modules', CORE_PACKAGE)
      if (readCoreRuntime(retained, 'managed')?.version === requested) {
        // A package retained by an earlier attempt installs fully offline.
        // Force JS traversal: Node 22's native directory copy mishandles Unicode
        // Windows profiles (nodejs/node#61878). Both copy targets are fresh
        // staging directories, so native file replacement is avoided too.
        // Asynchronous: a Core installation is ~120 MB in ~12k files, and the
        // synchronous copy froze the server for seconds (automatic updates run it
        // with nobody waiting on it).
        await fs.promises.cp(path.dirname(path.dirname(retained)), tmp, { recursive: true, filter: () => true, mode: fs.constants.COPYFILE_FICLONE })
      } else {
        await this.npmInstallFn(`${CORE_PACKAGE}@${requested}`, tmp)
      }
      let coreRoot = path.join(tmp, 'node_modules', CORE_PACKAGE)
      const staged = readCoreRuntime(coreRoot, 'managed')
      if (!staged) throw new Error('The downloaded Core package is not usable.')
      if (staged.version !== requested) throw new Error(`Downloaded Core version does not match requested ${requested}.`)
      // However it was requested, a Core that needs a newer Desktop is never activated.
      const engines = readPackageEngines(coreRoot)
      if (!coreFitsDesktop(engines)) {
        const needs = coreDesktopLevel(engines)
        throw new Error(`Core ${requested} needs a newer Specrails Desktop${needs ? ` (level ${needs}; this Desktop is level ${DESKTOP_LEVEL})` : ''}. Update Desktop first.`)
      }
      const installed = staged.version
      // Retain the complete npm installation, including sibling dependencies.
      // Publication is a same-filesystem rename and occurs before the Core in use changes.
      const store = managedCoreRoot(this.home)
      fs.mkdirSync(store, { recursive: true, mode: 0o700 })
      const destination = path.join(store, installed)
      if (readCoreRuntime(path.join(destination, 'node_modules', CORE_PACKAGE), 'managed')?.version !== installed) {
        const staging = fs.mkdtempSync(path.join(store, '.stage-'))
        let retainedBackup: string | null = null
        try {
          await fs.promises.cp(tmp, staging, { recursive: true, filter: () => true, mode: fs.constants.COPYFILE_FICLONE })
          try {
            fs.lstatSync(destination)
            const backup = fs.mkdtempSync(path.join(store, `.previous-${installed}-`))
            retainedBackup = path.join(backup, 'installation')
            fs.renameSync(destination, retainedBackup)
          } catch (error) {
            if ((error as NodeJS.ErrnoException).code !== 'ENOENT') throw error
          }
          fs.renameSync(staging, destination)
        } catch (error) {
          // Restore only when publication never created a destination. The
          // retained previous installation is never deleted, even on success.
          if (retainedBackup && !fs.existsSync(destination)) fs.renameSync(retainedBackup, destination)
          throw error
        } finally { await fs.promises.rm(staging, { recursive: true, force: true }) }
      }
      coreRoot = path.join(destination, 'node_modules', CORE_PACKAGE)
      if (readCoreRuntime(coreRoot, 'managed')?.version !== installed) throw new Error('The retained Core package could not be verified. Retry the update.')
      // Activation is one atomic write under the registry lock, so two Desktop
      // processes never record different versions out of order: the newer one stays.
      await withFileLockAsync(this.home, async () => {
        const now = inUse()
        if (now.version && isNewer(now.version, installed)) throw new Error(`Core advanced to ${now.version} while downloading; refusing to downgrade.`)
        writeActiveCoreVersion(installed, this.home)
      })
      // Installation is not a registry-latest check. Preserve its cached value
      // and timestamp, including a known version newer than this target.
      this.persistStatus()
      this.updating = false
      this.lastUpdateError = null
      this.emit('done', { version: installed })
      return { ok: true, version: installed }
    } catch (err) {
      const message = err instanceof Error ? err.message : String(err)
      this.lastUpdateError = message
      this.updating = false
      this.emit('error', { message })
      return { ok: false, error: message }
    } finally {
      this.updating = false
      try {
        if (tmp) await fs.promises.rm(tmp, { recursive: true, force: true })
      } catch {
        /* best-effort temp cleanup */
      }
    }
  }

  private persistStatus(): void {
    try {
      const root = managedCoreRoot(this.home)
      fs.mkdirSync(root, { recursive: true, mode: 0o700 })
      atomicWrite(path.join(root, 'update-status.json'), JSON.stringify({ latestVersion: this.latestVersion, channel: this.latestChannel, distTag: this.latestDistTag, lastCheckedAt: this.lastCheckedAt, needsNewerDesktop: this.needsNewerDesktop, desktopLevel: DESKTOP_LEVEL }))
    } catch {
      // A registry-cache failure does not erase the installed version.
    }
  }

  private emit(phase: CoreUpdatePhase, extra: { version?: string; message?: string }): void {
    this.safeBroadcast({ type: 'core_update.progress', phase, ...extra })
  }

  private safeBroadcast(msg: { type: string; [k: string]: unknown }): void {
    try {
      this.broadcast?.(msg)
    } catch {
      /* broadcast is best-effort */
    }
  }
}

/** os.tmpdir() with symlinks resolved (macOS /var/folders → /private/var/folders). */
function realTmpDir(): string {
  const dir = os.tmpdir()
  try {
    return fs.realpathSync(dir)
  } catch {
    return dir
  }
}

/** A Core package's `engines` from its package.json (null when unreadable). */
function readPackageEngines(coreRoot: string): unknown {
  try { return (JSON.parse(fs.readFileSync(path.join(coreRoot, 'package.json'), 'utf8')) as { engines?: unknown }).engines ?? null }
  catch { return null }
}

interface RegistryVersion { engines?: unknown; deprecated?: unknown }

/**
 * The newest published Core this Desktop can run for a channel, from the npm
 * registry's install metadata (one request, no npm binary, no download). The
 * channel's dist-tag caps it (`stable` falls back to `latest` while Core
 * publishes no `stable` tag); below that cap the choice is the newest
 * release version (no prerelease) of a supported major that is not deprecated and
 * whose declared Desktop level this Desktop meets. Also reports the newest version
 * under the cap that needs a newer Desktop, so Settings can say why it is not
 * offered.
 */
export async function fetchCompatibleRelease(
  channel: UpdateChannel,
  opts: { fetchImpl?: typeof fetch; level?: number; registry?: string } = {},
): Promise<CoreChannelRelease> {
  const fetchImpl = opts.fetchImpl ?? fetch
  const controller = new AbortController()
  const timer = setTimeout(() => controller.abort(), CHECK_TIMEOUT_MS)
  let document: { 'dist-tags'?: Record<string, unknown>; versions?: Record<string, RegistryVersion> }
  try {
    const res = await fetchImpl(`${opts.registry ?? coreRegistryBase()}/${CORE_PACKAGE}`, {
      signal: controller.signal,
      // The abbreviated install metadata carries engines and deprecation, at a fraction of the full document.
      headers: { accept: 'application/vnd.npm.install-v1+json; q=1.0, application/json; q=0.8' },
    })
    if (!res.ok) throw new Error(`npm registry returned ${res.status}`)
    document = (await res.json()) as typeof document
  } finally {
    clearTimeout(timer)
  }
  const tags = document?.['dist-tags'] ?? {}
  const tag = (name: string): string | null => {
    const value = tags[name]
    return typeof value === 'string' && isValidVersion(value) ? value.trim().replace(/^[v=]+/, '') : null
  }
  const stable = channel === 'stable' ? tag('stable') : null
  const distTag: 'latest' | 'stable' = stable ? 'stable' : 'latest'
  const cap = stable ?? tag('latest')
  if (!cap) throw new Error('npm registry response has no latest version')
  const versions = document?.versions && typeof document.versions === 'object' ? document.versions : {}
  const candidates = Object.keys(versions)
    .filter((version) => /^\d+\.\d+\.\d+$/.test(version) && isSupportedCoreVersion(version) && compareVersions(version, cap) <= 0)
    .filter((version) => {
      const deprecated = versions[version]?.deprecated
      return !(typeof deprecated === 'string' && deprecated.length > 0) && deprecated !== true
    })
    .sort((a, b) => compareVersions(b, a))
  const fits = (version: string) => coreFitsDesktop(versions[version]?.engines, opts.level ?? DESKTOP_LEVEL)
  const chosen = candidates.find(fits)
  if (!chosen) throw new Error('No published Core works with this Desktop. Update Specrails Desktop.')
  const blocked = candidates.find((version) => !fits(version))
  return { version: chosen, distTag, needsNewerDesktop: blocked && isNewer(blocked, chosen) ? blocked : null }
}

/**
 * Install `spec` into `cwd` with a minimal isolated package.json — mirrors
 * `scripts/assemble-bundled-core.mjs`. On Windows npm is `npm.cmd`; Node 20.12+
 * (CVE-2024-27980) refuses to spawn a `.cmd` without a shell, so run through the
 * shell there. POSIX spawns directly.
 */
export async function defaultNpmInstall(
  spec: string,
  cwd: string,
  opts: { command?: string; args?: string[]; timeoutMs?: number } = {},
): Promise<void> {
  fs.writeFileSync(
    path.join(cwd, 'package.json'),
    JSON.stringify({ name: 'core-update-stage', private: true, version: '0.0.0' }),
  )
  const command = opts.command ?? 'npm'
  // The same registry the check read (a mirror through SPECRAILS_CORE_REGISTRY).
  const registry = process.env.SPECRAILS_CORE_REGISTRY ? ['--registry', coreRegistryBase()] : []
  const args = opts.args ?? ['install', spec, '--no-audit', '--no-fund', '--no-save', '--ignore-scripts', '--silent', ...registry]
  const timeoutMs = opts.timeoutMs ?? INSTALL_TIMEOUT_MS
  // Async + bounded: the old execFileSync froze every project, WebSocket and
  // queue for the whole download (up to INSTALL_TIMEOUT_MS). On timeout the
  // npm process TREE is killed (npm forks registry/extract workers).
  const res = await runBounded(command, args, {
    cwd,
    timeoutMs,
    shell: process.platform === 'win32',
    // SystemRoot/ComSpec so npm.cmd's cmd.exe can start even if the packaged
    // sidecar inherited a stripped Windows environment.
    env: windowsSpawnEnv(),
  })
  // npm output used to be inherited onto the server's stdout/stderr; keep it visible in the log.
  if (res.stdout.trim()) process.stdout.write(res.stdout.endsWith('\n') ? res.stdout : `${res.stdout}\n`)
  if (res.stderr.trim()) process.stderr.write(res.stderr.endsWith('\n') ? res.stderr : `${res.stderr}\n`)
  if (res.error) throw new Error(`npm install failed to start: ${res.error.message}`)
  if (res.timedOut) throw new Error(`npm install timed out after ${Math.round(timeoutMs / 1000)} s`)
  if (res.code !== 0) {
    const detail = res.stderr.trim().split(/\r?\n/).slice(-3).join(' ')
    throw new Error(`npm install exited with ${res.code ?? res.signal}${detail ? `: ${detail}` : ''}`)
  }
}

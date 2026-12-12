/**
 * The host's side of Core's slot store and the runtime shims, on disk:
 *
 *   <root>/<scope>/<class>/class.json          written here (Core never writes it)
 *   <root>/<scope>/<class>/slot-<n>/owner.json read here (Core's holders)
 *   <root>/<scope>/<class>/queue/*.json        read here (Core's waiters)
 *   ~/.specrails/bin/sr-slot[.cmd]             the wrapper
 *   ~/.specrails/bin/projects/<slug>/…         a project's command shims and its ledger
 *
 * Reads never change Core's files. The one write into a class besides
 * `class.json` is a forced release the person confirmed, done the way Core
 * reclaims a slot (moved aside, checked again, removed, waiters woken).
 */
import { randomBytes } from 'node:crypto'
import fs from 'node:fs'
import os from 'node:os'
import path from 'node:path'
import {
  classFileBody,
  parseOwnerRecord,
  type SlotClassDeclaration,
  type SlotClassReading,
  type SlotLivenessProbes,
} from '../domain'
import {
  EXECUTION_SLOT_CAPACITY_MAX,
  SLOT_CLASS_NAME_RE,
  SLOT_LEDGER_FILE,
  isSlotScopeKey,
  parseSlotLedger,
  type SlotLedger,
} from '../../../shared/execution-slots'
import { SHIM_MARKER, wrapperFileName } from '../shims'
import type { SlotStore } from '../ports'

const CLASS_FILE = 'class.json'
const OWNER_FILE = 'owner.json'
const QUEUE_DIR = 'queue'
const BELL_FILE = '.bell'
const SLOT_DIR = /^slot-(\d+)$/

export interface SlotPaths {
  /** Core's slot store (`SPECRAILS_SLOTS_ROOT`, else `<home>/.specrails/execution-slots`). */
  root: string
  /** `<home>/.specrails/bin`. */
  binDir: string
  platform: NodeJS.Platform
}

/** `home` is the directory that contains `.specrails/` (the registry home override applies). */
export function slotPaths(options: { home: string; env?: NodeJS.ProcessEnv; platform?: NodeJS.Platform }): SlotPaths {
  const override = options.env?.SPECRAILS_SLOTS_ROOT?.trim()
  return {
    root: path.resolve(override || path.join(options.home, '.specrails', 'execution-slots')),
    binDir: path.join(options.home, '.specrails', 'bin'),
    platform: options.platform ?? process.platform,
  }
}

export function projectBinDir(paths: SlotPaths, slug: string): string {
  return path.join(paths.binDir, 'projects', slug)
}

export function wrapperPath(paths: SlotPaths): string {
  return path.join(paths.binDir, wrapperFileName(paths.platform))
}

function errorCode(error: unknown): string | undefined {
  return (error as NodeJS.ErrnoException | undefined)?.code
}

function readText(file: string): string | null {
  try { return fs.readFileSync(file, 'utf8') } catch { return null }
}

function list(dir: string): string[] {
  try { return fs.readdirSync(dir) } catch { return [] }
}

function ageMs(file: string, now: number): number {
  try { return now - fs.statSync(file).mtimeMs } catch { return 0 }
}

/** Write only when the content differs; readers never see a partial file. */
function writeIfChanged(file: string, content: string, mode: number): boolean {
  if (readText(file) === content) {
    try { fs.chmodSync(file, mode) } catch { /* best effort */ }
    return false
  }
  fs.mkdirSync(path.dirname(file), { recursive: true, mode: 0o700 })
  const temporary = path.join(path.dirname(file), `.${path.basename(file)}.${process.pid}.${randomBytes(4).toString('hex')}.tmp`)
  fs.writeFileSync(temporary, content, { mode })
  try {
    fs.renameSync(temporary, file)
  } catch {
    fs.rmSync(temporary, { force: true })
    fs.writeFileSync(file, content, { mode })
  }
  try { fs.chmodSync(file, mode) } catch { /* best effort */ }
  return true
}

/** Core's declaration rules (`slotClassProblem`): anything else reads as undeclared. */
export function readClassDeclaration(root: string, scope: string, name: string): SlotClassDeclaration | null {
  const raw = readText(path.join(root, scope, name, CLASS_FILE))
  if (!raw) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const entry = value as Record<string, unknown>
  if (entry.name !== name || entry.scope !== scope) return null
  if (typeof entry.capacity !== 'number' || !Number.isInteger(entry.capacity) || entry.capacity < 1 || entry.capacity > EXECUTION_SLOT_CAPACITY_MAX) return null
  if (entry.maxWaitSec !== undefined && (typeof entry.maxWaitSec !== 'number' || !Number.isFinite(entry.maxWaitSec) || entry.maxWaitSec < 0)) return null
  return { scope, name, capacity: entry.capacity, ...(typeof entry.maxWaitSec === 'number' ? { maxWaitSec: entry.maxWaitSec } : {}) }
}

export function writeClassDeclaration(root: string, declaration: SlotClassDeclaration): boolean {
  return writeIfChanged(path.join(root, declaration.scope, declaration.name, CLASS_FILE), `${JSON.stringify(classFileBody(declaration))}\n`, 0o600)
}

/** Remove a class's declaration only: holders and waiters are Core's and stay. */
export function removeClassDeclaration(root: string, scope: string, name: string): void {
  fs.rmSync(path.join(root, scope, name, CLASS_FILE), { force: true })
}

/** Class names under `<root>/<scope>` that carry a `class.json`. */
export function declaredClassNames(root: string, scope: string): string[] {
  return list(path.join(root, scope)).filter((name) => SLOT_CLASS_NAME_RE.test(name) && fs.existsSync(path.join(root, scope, name, CLASS_FILE))).sort()
}

function ringBell(classDir: string): void {
  try { fs.writeFileSync(path.join(classDir, BELL_FILE), String(Date.now())) } catch { /* waiters still poll */ }
}

export function createFileSlotStore(root: string, options: { now?: () => number } = {}): SlotStore {
  const now = options.now ?? Date.now
  return {
    readClass(scope, name): SlotClassReading {
      const dir = path.join(root, scope, name)
      const at = now()
      const slots: SlotClassReading['slots'] = []
      for (const entry of list(dir)) {
        const match = SLOT_DIR.exec(entry)
        if (!match) continue
        const full = path.join(dir, entry)
        try { if (!fs.statSync(full).isDirectory()) continue } catch { continue }
        slots.push({ slot: Number(match[1]), owner: parseOwnerRecord(readText(path.join(full, OWNER_FILE))), ageMs: ageMs(full, at) })
      }
      const queueDir = path.join(dir, QUEUE_DIR)
      const tickets = list(queueDir)
        .filter((entry) => entry.endsWith('.json') && !entry.startsWith('.'))
        .map((entry) => ({ name: entry, record: parseOwnerRecord(readText(path.join(queueDir, entry))), ageMs: ageMs(path.join(queueDir, entry), at) }))
      return { declaration: readClassDeclaration(root, scope, name), slots, tickets }
    },
    forceRelease(key, slot, pid) {
      const [scope, name] = key.split('/')
      if (!scope || !name || !isSlotScopeKey(scope) || !SLOT_CLASS_NAME_RE.test(name)) return 'not_found'
      const classDir = path.join(root, scope, name)
      const dir = path.join(classDir, `slot-${slot}`)
      const seen = parseOwnerRecord(readText(path.join(dir, OWNER_FILE)))
      if (!fs.existsSync(dir)) return 'not_found'
      if (!seen || seen.pid !== pid) return 'changed'
      // Core's reclaim: move it aside, judge it again, put it back if it changed hands meanwhile.
      const tombstone = `${dir}.reclaim-${process.pid}-${randomBytes(4).toString('hex')}`
      try { fs.renameSync(dir, tombstone) } catch (error) { return errorCode(error) === 'ENOENT' ? 'not_found' : 'changed' }
      const moved = parseOwnerRecord(readText(path.join(tombstone, OWNER_FILE)))
      if (!moved || moved.pid !== pid || moved.token !== seen.token) {
        try { if (!fs.existsSync(dir)) fs.renameSync(tombstone, dir); else fs.rmSync(tombstone, { recursive: true, force: true }) } catch { /* a leftover Core cleans */ }
        return 'changed'
      }
      try { fs.rmSync(tombstone, { recursive: true, force: true }) } catch { /* a leftover Core cleans after its grace */ }
      ringBell(classDir)
      return 'released'
    },
  }
}

/** Core's liveness probes for this machine. */
export function defaultSlotProbes(): SlotLivenessProbes {
  const alive = (target: number): boolean => {
    try { process.kill(target, 0); return true } catch (error) { return errorCode(error) === 'EPERM' }
  }
  return {
    host: os.hostname(),
    platform: process.platform,
    pidAlive: (pid) => Number.isInteger(pid) && pid > 0 && alive(pid),
    // -1 would address every process we may signal.
    groupAlive: (pgid) => process.platform !== 'win32' && Number.isInteger(pgid) && pgid > 1 && alive(-pgid),
  }
}

/**
 * Wake on a release without waiting for the next poll: Core rewrites each
 * class's bell file on every release, reclaim and ticket removal. A file, not
 * the directory (a watched directory goes through FSEvents on macOS, whose
 * teardown can block). Missing bells are created empty.
 */
export function watchSlotBells(root: string, keys: readonly string[], onRing: () => void): () => void {
  const watchers: fs.FSWatcher[] = []
  for (const key of keys) {
    const [scope, name] = key.split('/')
    if (!scope || !name) continue
    const bell = path.join(root, scope, name, BELL_FILE)
    try {
      if (!fs.existsSync(bell)) { fs.mkdirSync(path.dirname(bell), { recursive: true, mode: 0o700 }); fs.writeFileSync(bell, '') }
      const watcher = fs.watch(bell, { persistent: false }, () => onRing())
      watcher.on('error', () => { try { watcher.close() } catch { /* already closed */ } })
      watchers.push(watcher)
    } catch { /* polling still covers it */ }
  }
  return () => { for (const watcher of watchers.splice(0)) { try { watcher.close() } catch { /* already closed */ } } }
}

// ─── Wrapper, command shims and the project ledger ──────────────────────────

export function writeWrapper(paths: SlotPaths, content: string): boolean {
  fs.mkdirSync(paths.binDir, { recursive: true, mode: 0o700 })
  return writeIfChanged(wrapperPath(paths), content, 0o755)
}

export function readLedger(paths: SlotPaths, slug: string): SlotLedger | null {
  return parseSlotLedger(readText(path.join(projectBinDir(paths, slug), SLOT_LEDGER_FILE)))
}

/** Every project's ledger (loaded or not): machine classes are shared by all of them. */
export function readAllLedgers(paths: SlotPaths): SlotLedger[] {
  const out: SlotLedger[] = []
  for (const slug of list(path.join(paths.binDir, 'projects')).filter(isSlotScopeKey).sort()) {
    const ledger = readLedger(paths, slug)
    if (ledger && ledger.slug === slug && ledger.classes.length) out.push(ledger)
  }
  return out
}

/**
 * Make `projects/<slug>/` hold exactly this ledger and these shims. Only files
 * carrying the shim marker are ever removed; with no classes the ledger goes
 * and the directory too once nothing else is left in it.
 */
export function syncProjectShims(paths: SlotPaths, slug: string, ledger: SlotLedger | null, shims: ReadonlyArray<{ file: string; content: string }>): void {
  const dir = projectBinDir(paths, slug)
  const wanted = new Set(shims.map((shim) => shim.file))
  if (ledger && ledger.classes.length) {
    fs.mkdirSync(dir, { recursive: true, mode: 0o700 })
    writeIfChanged(path.join(dir, SLOT_LEDGER_FILE), `${JSON.stringify(ledger, null, 2)}\n`, 0o600)
    for (const shim of shims) writeIfChanged(path.join(dir, shim.file), shim.content, 0o755)
  } else {
    fs.rmSync(path.join(dir, SLOT_LEDGER_FILE), { force: true })
  }
  for (const entry of list(dir)) {
    if (entry === SLOT_LEDGER_FILE || (ledger?.classes.length && wanted.has(entry))) continue
    const file = path.join(dir, entry)
    if (readText(file)?.includes(SHIM_MARKER)) fs.rmSync(file, { force: true })
  }
  if (!(ledger && ledger.classes.length) && list(dir).length === 0) {
    try { fs.rmdirSync(dir) } catch { /* kept */ }
  }
}

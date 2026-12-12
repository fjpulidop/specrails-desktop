/**
 * Execution slots, as the host sees them: which classes the loaded projects
 * declare, what Core must read (`class.json`), which commands get a PATH shim,
 * what an agent process is given (PATH, `SPECRAILS_SLOT*`), the one-line notes
 * agents read, and the live state of each class. Pure: the filesystem, Core
 * and processes are reached through adapters.
 */
import {
  MACHINE_SLOT_SCOPE,
  slotClassKey,
  type ExecutionSlotClassSetting,
} from '../../shared/execution-slots'

export {
  EXECUTION_SLOT_CAPACITY_MAX,
  EXECUTION_SLOT_CLASSES_MAX,
  HEAVY_SLOT_PRESET,
  MACHINE_SLOT_SCOPE,
  SLOT_LEDGER_FILE,
  SLOT_WRAPPER_NAME,
  isSlotScopeKey,
  parseExecutionSlotsSetting,
  slotClassKey,
  slotLedgerFor,
  type ExecutionSlotClassSetting,
  type ExecutionSlotScope,
  type SlotLedger,
  type SlotLedgerClass,
} from '../../shared/execution-slots'

/** Environment names Core reads (`agentRuntime.slots.env`) plus the wrapper's path. */
export const SLOT_ENV = {
  /** Absolute path of `sr-slot` (Windows: `sr-slot.cmd`). */
  wrapper: 'SPECRAILS_SLOT',
  scope: 'SPECRAILS_SLOT_SCOPE',
  label: 'SPECRAILS_SLOT_LABEL',
  held: 'SPECRAILS_SLOT_HELD',
  root: 'SPECRAILS_SLOTS_ROOT',
} as const

/** Core's exit status when the longest wait passed (`slot run`). */
export const SLOT_EXIT_MAX_WAIT = 75
/** A slot directory with no owner file yet is being taken; after this long it was abandoned (Core's grace). */
export const SLOT_UNCLAIMED_GRACE_MS = 30_000
const LABEL_MAX = 120

// ─── Declarations ───────────────────────────────────────────────────────────

/** One project's declared classes, as the host recorded them. */
export interface ProjectSlotClasses {
  slug: string
  classes: readonly ExecutionSlotClassSetting[]
}

/** What `<root>/<scope>/<name>/class.json` must say (Core's declaration shape). */
export interface SlotClassDeclaration {
  scope: string
  name: string
  capacity: number
  maxWaitSec?: number
}

export interface DeclaredSlotClass extends SlotClassDeclaration {
  /** `<scope>/<name>`. */
  key: string
  /** Slugs of the projects that declare it (several for a machine class). */
  declaredBy: string[]
}

/**
 * The declarations Core must read. A project class is its project's alone; a
 * machine class is one queue shared by every project that declares it, so
 * when two projects disagree the stricter value wins (the smallest capacity
 * and the shortest declared wait).
 */
export function slotDeclarations(projects: readonly ProjectSlotClasses[]): DeclaredSlotClass[] {
  const byKey = new Map<string, DeclaredSlotClass>()
  for (const project of projects) {
    for (const entry of project.classes) {
      const key = slotClassKey(entry, project.slug)
      const current = byKey.get(key)
      if (!current) {
        byKey.set(key, {
          key, scope: entry.scope === 'machine' ? MACHINE_SLOT_SCOPE : project.slug, name: entry.name, capacity: entry.capacity,
          ...(entry.maxWaitSec !== undefined ? { maxWaitSec: entry.maxWaitSec } : {}), declaredBy: [project.slug],
        })
        continue
      }
      current.capacity = Math.min(current.capacity, entry.capacity)
      if (entry.maxWaitSec !== undefined) current.maxWaitSec = current.maxWaitSec === undefined ? entry.maxWaitSec : Math.min(current.maxWaitSec, entry.maxWaitSec)
      if (!current.declaredBy.includes(project.slug)) current.declaredBy.push(project.slug)
    }
  }
  return [...byKey.values()].sort((a, b) => (a.key < b.key ? -1 : a.key > b.key ? 1 : 0))
}

/** The `class.json` body for a declaration (exactly Core's keys). */
export function classFileBody(declaration: SlotClassDeclaration): { name: string; capacity: number; scope: string; maxWaitSec?: number } {
  return { name: declaration.name, capacity: declaration.capacity, scope: declaration.scope, ...(declaration.maxWaitSec !== undefined ? { maxWaitSec: declaration.maxWaitSec } : {}) }
}

/** Each executable basename a project's classes name, with every class it takes (a shim takes them together). */
export function shimCommands(classes: readonly ExecutionSlotClassSetting[]): Array<{ command: string; classes: string[] }> {
  const byCommand = new Map<string, string[]>()
  for (const entry of classes) {
    for (const command of entry.commands ?? []) {
      const list = byCommand.get(command) ?? []
      if (!list.includes(entry.name)) list.push(entry.name)
      byCommand.set(command, list)
    }
  }
  return [...byCommand].map(([command, names]) => ({ command, classes: [...names].sort() })).sort((a, b) => (a.command < b.command ? -1 : a.command > b.command ? 1 : 0))
}

// ─── Agent environment ──────────────────────────────────────────────────────

export interface SlotEnvironmentInput {
  slug: string
  label: string
  /** `~/.specrails/bin` (holds `sr-slot`). */
  binDir: string
  /** `~/.specrails/bin/projects/<slug>` (the project's command shims). */
  projectBinDir: string
  /** Absolute path of the wrapper. */
  wrapper: string
  /** `:` on POSIX, `;` on Windows. */
  delimiter: string
}

/** One line, bounded: Core shows it to whoever waits behind the holder. */
export function slotLabel(projectName: string, detail?: string | null): string {
  const clean = (value: string): string => value.replace(/[\0-\x1f\x7f]+/g, ' ').replace(/\s+/g, ' ').trim()
  const name = clean(projectName) || 'Specrails'
  const extra = detail ? clean(detail) : ''
  const text = extra ? `${name} · ${extra}` : name
  return text.length > LABEL_MAX ? `${text.slice(0, LABEL_MAX - 1)}…` : text
}

/**
 * `env` plus the slot environment: the project's shim directory and the
 * wrapper's directory first on PATH (each once, wherever it was before), the
 * wrapper's path, the project scope for bare class names and the holder
 * label. Idempotent; Windows' `Path` spelling is kept.
 */
export function withSlotEnvironment(env: NodeJS.ProcessEnv, input: SlotEnvironmentInput): NodeJS.ProcessEnv {
  const pathKey = Object.keys(env).find((key) => key.toUpperCase() === 'PATH') ?? 'PATH'
  const ours = new Set([input.projectBinDir, input.binDir])
  const rest = (env[pathKey] ?? '').split(input.delimiter).filter((entry) => entry && !ours.has(entry))
  return {
    ...env,
    [pathKey]: [input.projectBinDir, input.binDir, ...rest].join(input.delimiter),
    [SLOT_ENV.wrapper]: input.wrapper,
    [SLOT_ENV.scope]: input.slug,
    [SLOT_ENV.label]: input.label,
  }
}

// ─── What agents read ───────────────────────────────────────────────────────

/** Said once, in the static persona of a project that declares classes. */
export const SLOT_PERSONA_LINE = 'Execution slots: when the turn note lists Slots, run every command of a listed class as `sr-slot run <class> -- <command>`. It waits for a free slot and prints its place in line; never run such a command without it.'

function quoteGlob(glob: string): string {
  return /[\s,;"]/.test(glob) ? JSON.stringify(glob) : glob
}

function classLine(entry: ExecutionSlotClassSetting): string {
  const what = [...(entry.commands ?? []), ...(entry.match ?? []).map(quoteGlob)]
  return `${entry.name}=${what.length ? what.join(',') : 'any heavy command'}`
}

/** The per-turn line (` | Slots: …`), or null when nothing is declared (zero tokens). */
export function slotTurnNote(classes: readonly ExecutionSlotClassSetting[]): string | null {
  if (!classes.length) return null
  return `Slots: ${classes.map(classLine).join('; ')}`
}

/** Self-contained, for the roles of a rail or loop run (no persona says it there). */
export function slotRoleNote(classes: readonly ExecutionSlotClassSetting[]): string | null {
  if (!classes.length) return null
  return `Execution slots: run every command of these classes as \`sr-slot run <class> -- <command>\` (it waits for a free slot on this machine; never run it without the wrapper): ${classes.map(classLine).join('; ')}.`
}

// ─── Live state ─────────────────────────────────────────────────────────────

/** A holder (`owner.json`) or a waiter (queue ticket), as Core writes it. */
export interface SlotOwnerRecord {
  pid: number
  host: string
  since: string
  label?: string
  token?: string
  childPid?: number
  pgid?: number
}

/** How a record is judged alive (injected, so every branch is testable). */
export interface SlotLivenessProbes {
  host: string
  platform: NodeJS.Platform
  pidAlive(pid: number): boolean
  groupAlive(pgid: number): boolean
}

/**
 * Core's rule (`holderAlive`): a record from another host is never judged
 * dead; otherwise its process, or once it started its command, the command's
 * process group (POSIX) or the command itself (Windows).
 */
export function recordAlive(owner: SlotOwnerRecord, probes: SlotLivenessProbes): boolean {
  if (owner.host !== probes.host) return true
  if (probes.pidAlive(owner.pid)) return true
  if (probes.platform === 'win32') return owner.childPid !== undefined && owner.childPid !== owner.pid && probes.pidAlive(owner.childPid)
  if (owner.pgid !== undefined) return probes.groupAlive(owner.pgid)
  return owner.childPid !== undefined && probes.pidAlive(owner.childPid)
}

/** Tolerant parse of an owner file or ticket (Core's `readRecord`). */
export function parseOwnerRecord(raw: string | null): SlotOwnerRecord | null {
  if (!raw) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (!value || typeof value !== 'object' || Array.isArray(value)) return null
  const record = value as Record<string, unknown>
  const positive = (entry: unknown): entry is number => typeof entry === 'number' && Number.isInteger(entry) && entry > 0
  if (!positive(record.pid) || typeof record.host !== 'string') return null
  return {
    pid: record.pid, host: record.host, since: typeof record.since === 'string' ? record.since : String(record.since ?? ''),
    ...(typeof record.label === 'string' ? { label: record.label } : {}),
    ...(typeof record.token === 'string' ? { token: record.token } : {}),
    ...(positive(record.childPid) ? { childPid: record.childPid } : {}),
    ...(positive(record.pgid) ? { pgid: record.pgid } : {}),
  }
}

export interface SlotHolderView {
  slot: number
  state: 'held' | 'pending' | 'stale'
  pid?: number
  host?: string
  since?: string
  label?: string
}

export interface SlotWaiterView {
  /** 1-based place among live waiters; null for a stale ticket. */
  position: number | null
  state: 'waiting' | 'stale'
  pid: number
  since: string
  label?: string
}

export interface SlotClassView {
  key: string
  scope: string
  name: string
  /** Declared capacity (Core's `class.json`); null when the file is missing or invalid. */
  capacity: number | null
  maxWaitSec?: number
  /** `class.json` is present and valid: without it Core runs the class at once with a warning. */
  declared: boolean
  /** Ids of the loaded projects that declare it. */
  projects: string[]
  holders: SlotHolderView[]
  queue: SlotWaiterView[]
}

export interface SlotsSnapshot {
  /** The active Core advertises `slots`; otherwise nothing is applied and the list is empty. */
  available: boolean
  classes: SlotClassView[]
}

/** Raw reading of one class directory (the filesystem adapter fills it). */
export interface SlotClassReading {
  declaration: SlotClassDeclaration | null
  slots: Array<{ slot: number; owner: SlotOwnerRecord | null; ageMs: number }>
  tickets: Array<{ name: string; record: SlotOwnerRecord | null; ageMs: number }>
}

/** Judge one class's holders and queue the way Core's `slot status` does. */
export function projectClassState(reading: SlotClassReading, probes: SlotLivenessProbes): Pick<SlotClassView, 'holders' | 'queue'> {
  const holders = reading.slots
    .map(({ slot, owner, ageMs }): SlotHolderView => {
      const state: SlotHolderView['state'] = !owner ? (ageMs > SLOT_UNCLAIMED_GRACE_MS ? 'stale' : 'pending') : recordAlive(owner, probes) ? 'held' : 'stale'
      return { slot, state, ...(owner ? { pid: owner.pid, host: owner.host, since: owner.since, ...(owner.label ? { label: owner.label } : {}) } : {}) }
    })
    .sort((a, b) => a.slot - b.slot)
  let position = 0
  const queue: SlotWaiterView[] = []
  for (const ticket of [...reading.tickets].sort((a, b) => (a.name < b.name ? -1 : a.name > b.name ? 1 : 0))) {
    if (!ticket.record) continue
    const alive = recordAlive(ticket.record, probes)
    queue.push({ position: alive ? ++position : null, state: alive ? 'waiting' : 'stale', pid: ticket.record.pid, since: ticket.record.since, ...(ticket.record.label ? { label: ticket.record.label } : {}) })
  }
  return { holders, queue }
}

/** A stable fingerprint: a snapshot is broadcast only when it changed. */
export function snapshotFingerprint(snapshot: SlotsSnapshot): string {
  return JSON.stringify([snapshot.available, snapshot.classes.map((entry) => [entry.key, entry.capacity, entry.declared, entry.projects,
    entry.holders.map((holder) => [holder.slot, holder.state, holder.pid, holder.since]),
    entry.queue.map((waiter) => [waiter.position, waiter.state, waiter.pid, waiter.since])])])
}

/** Only the classes a project declares (its own and the machine classes it shares). */
export function snapshotForProject(snapshot: SlotsSnapshot, projectId: string): SlotsSnapshot {
  return { available: snapshot.available, classes: snapshot.classes.filter((entry) => entry.projects.includes(projectId)) }
}

// ─── Release ────────────────────────────────────────────────────────────────

/**
 * `stale`: remove what dead processes left (Core's `slot release --stale`;
 * live holders are never touched). `force`: free one held slot the person
 * judged stuck; the holder's command keeps running without it. Both need the
 * person's confirmation.
 */
export type SlotReleaseRequest =
  | { mode: 'stale'; confirmed: boolean }
  | { mode: 'force'; key: string; slot: number; pid: number; confirmed: boolean }

export class SlotReleaseError extends Error {
  constructor(message: string, readonly code: 'invalid_input' | 'not_found' | 'changed' | 'unavailable' | 'confirmation_required') {
    super(message)
    this.name = 'SlotReleaseError'
  }
}

export function parseSlotReleaseRequest(body: unknown): SlotReleaseRequest {
  const input = body && typeof body === 'object' && !Array.isArray(body) ? body as Record<string, unknown> : {}
  const confirmed = input.confirmed === true
  if (input.mode === 'stale') return { mode: 'stale', confirmed }
  if (input.mode !== 'force') throw new SlotReleaseError("mode must be 'stale' or 'force'", 'invalid_input')
  const key = typeof input.class === 'string' ? input.class.trim() : ''
  if (!/^[a-z0-9-]{1,128}\/[a-z0-9-]{1,64}$/.test(key)) throw new SlotReleaseError('class must be a slot class key (<scope>/<name>)', 'invalid_input')
  const slot = input.slot
  const pid = input.pid
  if (typeof slot !== 'number' || !Number.isInteger(slot) || slot < 0 || slot > 63) throw new SlotReleaseError('slot must be the slot number', 'invalid_input')
  if (typeof pid !== 'number' || !Number.isInteger(pid) || pid < 1) throw new SlotReleaseError('pid must be the holder\'s process id', 'invalid_input')
  return { mode: 'force', key, slot, pid, confirmed }
}

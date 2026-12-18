/**
 * Execution slots: the project setting and the on-disk record the host keeps
 * of it (pure, dependency-free; parsed the same way by the settings, the
 * execution-slots module and the agent policy hook, which is bundled).
 *
 * A project may declare classes of heavy work (builds, full test suites,
 * emulators…) with a small capacity. Core (`specrails-core slot run`) queues
 * the processes that take a slot of a class, machine-wide and first come,
 * first served. Nothing here names a tool or ships a built-in class: the
 * default is no class at all, and the app offers one generic preset, `heavy`.
 */

export type ExecutionSlotScope = 'project' | 'machine'

export interface ExecutionSlotClassSetting {
  /** Lowercase letters, digits and `-` (Core's class alphabet, at most 64). */
  name: string
  /** Slots of the class: how many holders may run at once (1-16). */
  capacity: number
  /** `project`: this project's own queue; `machine`: one queue shared by every project that declares it. */
  scope: ExecutionSlotScope
  /** Executable basenames that always take this class (a PATH shim wraps each one). */
  commands?: string[]
  /** Command-line globs (`*` any text, `?` one character) that take this class. */
  match?: string[]
  /** Longest wait before giving up (exit 75), in seconds; absent = no limit. */
  maxWaitSec?: number
}

export const EXECUTION_SLOT_CLASSES_MAX = 16
export const EXECUTION_SLOT_CAPACITY_MAX = 16
export const EXECUTION_SLOT_ENTRIES_MAX = 32
export const EXECUTION_SLOT_GLOB_MAX = 200
export const EXECUTION_SLOT_MAX_WAIT_SEC = 86_400
/** Core's class alphabet (`execution-slots.ts` CLASS_NAME). */
export const SLOT_CLASS_NAME_RE = /^[a-z0-9](?:[a-z0-9-]{0,62}[a-z0-9])?$/
/** Core's scope alphabet: a project slug (`machine` is the shared scope). */
export const SLOT_SCOPE_KEY_RE = /^[a-z0-9](?:[a-z0-9-]{0,126}[a-z0-9])?$/
export const MACHINE_SLOT_SCOPE = 'machine'
/** An executable basename: no path, no leading dot or dash. */
const COMMAND_RE = /^[A-Za-z0-9_+][A-Za-z0-9._+-]{0,63}$/
/** The host's own wrapper: never shimmed. */
export const SLOT_WRAPPER_NAME = 'sr-slot'
/** The record of a project's classes beside its shims (`~/.specrails/bin/projects/<slug>/`). */
export const SLOT_LEDGER_FILE = '.slot-classes.json'

/** The one preset the app offers: a single machine-wide turn of heavy work. */
export const HEAVY_SLOT_PRESET: Readonly<ExecutionSlotClassSetting> = Object.freeze({ name: 'heavy', capacity: 1, scope: 'machine' })

export class ExecutionSlotsValidationError extends Error {
  constructor(message: string) {
    super(message)
    this.name = 'ExecutionSlotsValidationError'
  }
}

const CLASS_KEYS = new Set(['name', 'capacity', 'scope', 'commands', 'match', 'maxWaitSec'])

function isRecord(value: unknown): value is Record<string, unknown> {
  return !!value && typeof value === 'object' && !Array.isArray(value)
}

function stringList(value: unknown, label: string, check: (entry: string) => string | null): string[] {
  if (!Array.isArray(value)) throw new ExecutionSlotsValidationError(`${label} must be a list`)
  const out: string[] = []
  for (const raw of value) {
    if (typeof raw !== 'string') throw new ExecutionSlotsValidationError(`${label} entries must be text`)
    const entry = raw.trim()
    if (!entry) continue
    const problem = check(entry)
    if (problem) throw new ExecutionSlotsValidationError(`${label}: ${problem}`)
    if (!out.includes(entry)) out.push(entry)
  }
  if (out.length > EXECUTION_SLOT_ENTRIES_MAX) throw new ExecutionSlotsValidationError(`${label} can list at most ${EXECUTION_SLOT_ENTRIES_MAX} entries`)
  return out
}

function parseClass(value: unknown, index: number): ExecutionSlotClassSetting {
  const at = `executionSlots[${index}]`
  if (!isRecord(value)) throw new ExecutionSlotsValidationError(`${at} must be an object`)
  const unknown = Object.keys(value).filter((key) => !CLASS_KEYS.has(key))
  if (unknown.length) throw new ExecutionSlotsValidationError(`${at} has unknown keys: ${unknown.join(', ')}`)
  const name = typeof value.name === 'string' ? value.name.trim() : ''
  if (!SLOT_CLASS_NAME_RE.test(name)) throw new ExecutionSlotsValidationError(`${at}.name must use lowercase letters, digits and "-" (at most 64)`)
  const capacity = value.capacity
  if (typeof capacity !== 'number' || !Number.isInteger(capacity) || capacity < 1 || capacity > EXECUTION_SLOT_CAPACITY_MAX) {
    throw new ExecutionSlotsValidationError(`${at}.capacity must be an integer from 1 to ${EXECUTION_SLOT_CAPACITY_MAX}`)
  }
  const scope = value.scope === undefined ? 'project' : value.scope
  if (scope !== 'project' && scope !== 'machine') throw new ExecutionSlotsValidationError(`${at}.scope must be 'project' or 'machine'`)
  const out: ExecutionSlotClassSetting = { name, capacity, scope }
  if (value.commands !== undefined && value.commands !== null) {
    const commands = stringList(value.commands, `${at}.commands`, (entry) =>
      !COMMAND_RE.test(entry) ? `"${entry.slice(0, 40)}" is not a command name (no path, no spaces)`
        : entry === SLOT_WRAPPER_NAME || entry === SLOT_LEDGER_FILE ? `"${entry}" is reserved` : null)
    if (commands.length) out.commands = commands
  }
  if (value.match !== undefined && value.match !== null) {
    const match = stringList(value.match, `${at}.match`, (entry) =>
      entry.length > EXECUTION_SLOT_GLOB_MAX ? `a pattern is longer than ${EXECUTION_SLOT_GLOB_MAX} characters`
        : /[\0\r\n]/.test(entry) ? 'a pattern must be one line' : null)
    if (match.length) out.match = match
  }
  if (value.maxWaitSec !== undefined && value.maxWaitSec !== null) {
    const wait = value.maxWaitSec
    if (typeof wait !== 'number' || !Number.isInteger(wait) || wait < 0 || wait > EXECUTION_SLOT_MAX_WAIT_SEC) {
      throw new ExecutionSlotsValidationError(`${at}.maxWaitSec must be a whole number of seconds from 0 to ${EXECUTION_SLOT_MAX_WAIT_SEC}`)
    }
    out.maxWaitSec = wait
  }
  return out
}

/**
 * Strict check of the `executionSlots` setting: a list of classes (null or an
 * empty list = off). Names are unique; lists are trimmed and de-duplicated;
 * empty lists are dropped.
 */
export function parseExecutionSlotsSetting(value: unknown): ExecutionSlotClassSetting[] {
  if (value === null || value === undefined) return []
  if (!Array.isArray(value)) throw new ExecutionSlotsValidationError('executionSlots must be a list of slot classes')
  if (value.length > EXECUTION_SLOT_CLASSES_MAX) throw new ExecutionSlotsValidationError(`executionSlots can declare at most ${EXECUTION_SLOT_CLASSES_MAX} classes`)
  const classes = value.map(parseClass)
  const seen = new Set<string>()
  for (const entry of classes) {
    if (seen.has(entry.name)) throw new ExecutionSlotsValidationError(`executionSlots declares "${entry.name}" twice`)
    seen.add(entry.name)
  }
  return classes
}

/** A stored value that no longer parses reads as "no classes" (fail-open: a broken row never blocks work). */
export function readExecutionSlotsSetting(raw: string | null | undefined): ExecutionSlotClassSetting[] {
  if (!raw) return []
  try { return parseExecutionSlotsSetting(JSON.parse(raw)) } catch { return [] }
}

export function isSlotScopeKey(scope: string): boolean {
  return SLOT_SCOPE_KEY_RE.test(scope)
}

/** `<scope>/<class>`: the class's key in Core's store (`machine/<name>` or `<slug>/<name>`). */
export function slotClassKey(entry: Pick<ExecutionSlotClassSetting, 'name' | 'scope'>, slug: string): string {
  return `${entry.scope === 'machine' ? MACHINE_SLOT_SCOPE : slug}/${entry.name}`
}

// ─── Command-line globs ─────────────────────────────────────────────────────

const globCache = new Map<string, RegExp>()

/** Whole-line glob: `*` any text (spaces and `/` included), `?` one character; everything else literal. */
export function slotGlobMatches(glob: string, text: string): boolean {
  let pattern = globCache.get(glob)
  if (!pattern) {
    let source = ''
    for (const ch of glob) source += ch === '*' ? '[\\s\\S]*' : ch === '?' ? '[\\s\\S]' : ch.replace(/[.+^${}()|[\]\\]/g, '\\$&')
    pattern = new RegExp(`^${source}$`)
    if (globCache.size > 256) globCache.clear()
    globCache.set(glob, pattern)
  }
  return pattern.test(text)
}

// ─── The host's record (read by the policy hook) ────────────────────────────

/** One class as recorded beside the project's shims. */
export interface SlotLedgerClass {
  name: string
  /** `<scope>/<class>` in Core's store. */
  key: string
  scope: ExecutionSlotScope
  capacity: number
  maxWaitSec?: number
  commands: string[]
  match: string[]
}

export interface SlotLedger {
  v: 1
  slug: string
  classes: SlotLedgerClass[]
}

export function slotLedgerFor(slug: string, classes: readonly ExecutionSlotClassSetting[]): SlotLedger {
  return {
    v: 1,
    slug,
    classes: classes.map((entry) => ({
      name: entry.name,
      key: slotClassKey(entry, slug),
      scope: entry.scope,
      capacity: entry.capacity,
      ...(entry.maxWaitSec !== undefined ? { maxWaitSec: entry.maxWaitSec } : {}),
      commands: [...(entry.commands ?? [])],
      match: [...(entry.match ?? [])],
    })),
  }
}

/** The ledger path with `/` separators (the policy hook is POSIX-only). */
export function slotLedgerPath(specrailsHome: string, slug: string): string {
  return `${specrailsHome.replace(/\/+$/, '')}/.specrails/bin/projects/${slug}/${SLOT_LEDGER_FILE}`
}

/** Tolerant read: anything malformed is dropped (absent or junk = no classes). */
export function parseSlotLedger(raw: string | null | undefined): SlotLedger | null {
  if (!raw) return null
  let value: unknown
  try { value = JSON.parse(raw) } catch { return null }
  if (!isRecord(value) || value.v !== 1 || typeof value.slug !== 'string' || !Array.isArray(value.classes)) return null
  const strings = (list: unknown): string[] => Array.isArray(list) ? list.filter((entry): entry is string => typeof entry === 'string' && entry.length > 0) : []
  const classes: SlotLedgerClass[] = []
  for (const entry of value.classes) {
    if (!isRecord(entry) || typeof entry.name !== 'string' || !SLOT_CLASS_NAME_RE.test(entry.name)) continue
    const scope: ExecutionSlotScope = entry.scope === 'machine' ? 'machine' : 'project'
    const capacity = typeof entry.capacity === 'number' && Number.isInteger(entry.capacity) && entry.capacity >= 1 && entry.capacity <= EXECUTION_SLOT_CAPACITY_MAX ? entry.capacity : 1
    classes.push({
      name: entry.name,
      key: typeof entry.key === 'string' ? entry.key : `${scope === 'machine' ? MACHINE_SLOT_SCOPE : value.slug}/${entry.name}`,
      scope,
      capacity,
      ...(typeof entry.maxWaitSec === 'number' && Number.isFinite(entry.maxWaitSec) && entry.maxWaitSec >= 0 ? { maxWaitSec: entry.maxWaitSec } : {}),
      commands: strings(entry.commands),
      match: strings(entry.match),
    })
  }
  return { v: 1, slug: value.slug, classes }
}

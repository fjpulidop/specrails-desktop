/**
 * Progressive disclosure (pure): which Specrails concepts a person sees first.
 *
 * A newcomer starts as a chat, as in their CLI. Board, specs, rails, Intent and
 * loops appear when real usage says they are useful (a spec, a rail or a run
 * exists) or the person opens them once (a first-use flag). The app setting
 * `interfaceLevel` is `auto` (this rule) or `full` (everything, as before).
 *
 * Nothing is ever hidden from someone who already uses it: an install that had
 * any usage when this rule first ran keeps the full interface (`baseline:
 * existing`), and every concept with usage or a first-use flag stays shown.
 */

export const INTERFACE_LEVELS = ['auto', 'full'] as const
export type InterfaceLevel = (typeof INTERFACE_LEVELS)[number]

/** The concepts that appear progressively. Missions are always there: they are the chat. */
export const DISCLOSURE_CONCEPTS = ['board', 'specs', 'rails', 'intent', 'loops'] as const
export type DisclosureConcept = (typeof DISCLOSURE_CONCEPTS)[number]

/** The "coming from Claude Code / Codex" equivalence hints, each shown once. */
export const CONCEPT_HINTS = ['mission', 'intent', 'spec', 'rail', 'loop'] as const
export type ConceptHint = (typeof CONCEPT_HINTS)[number]

/** Whether the install already had usage the first time the rule ran (written once). */
export type InterfaceBaseline = 'new' | 'existing'
/** What the person sees: everything, or the guided subset. */
export type InterfaceEffective = 'guided' | 'full'
/** Why a concept shows: the full interface, real usage, or the person opened it once. */
export type RevealReason = 'full' | 'usage' | 'first-use'

/** Real usage of one project (counts; never contents). */
export interface ProjectUsage {
  projectId: string
  specs: number
  /** Specs assigned to rails. */
  rails: number
  /** Intent sessions, any state. */
  intents: number
  jobs: number
  loopRuns: number
}

export interface InstallUsage {
  projects: readonly ProjectUsage[]
  /** Loops the person made (built-ins excluded). */
  customLoops: number
}

export interface UsageTotals {
  projects: number
  specs: number
  rails: number
  intents: number
  jobs: number
  loopRuns: number
  customLoops: number
}

export interface DisclosureView {
  level: InterfaceLevel
  levelSource: 'default' | 'app'
  baseline: InterfaceBaseline
  effective: InterfaceEffective
  /** true: the concept's surfaces show. */
  concepts: Record<DisclosureConcept, boolean>
  /** Why each shown concept shows (null: hidden for now). */
  reasons: Record<DisclosureConcept, RevealReason | null>
  /** First-use flags. */
  revealed: DisclosureConcept[]
  hintsSeen: ConceptHint[]
  /** Usage totals, when they were read (always under `auto` with a new baseline). */
  usage: UsageTotals | null
}

/** WebSocket frame: the interface changed (Settings, MCP, a first use); every window re-reads it. */
export interface DisclosureBroadcast {
  type: 'desktop.interface'
  state: DisclosureView
  timestamp: string
}

export interface DisclosurePatch {
  level?: InterfaceLevel
  /** Adds first-use flags. */
  reveal?: DisclosureConcept[]
  /** Replaces the first-use flags (usage still reveals). */
  revealed?: DisclosureConcept[]
  /** Adds hints to the seen list. */
  seeHints?: ConceptHint[]
  /** Replaces the seen hints (`[]` shows every hint again). */
  hintsSeen?: ConceptHint[]
}

export class DisclosureValidationError extends Error {
  constructor(readonly field: string, message: string) {
    super(message)
    this.name = 'DisclosureValidationError'
  }
}

export function isInterfaceLevel(value: unknown): value is InterfaceLevel {
  return typeof value === 'string' && (INTERFACE_LEVELS as readonly string[]).includes(value)
}

function listOf<T extends string>(allowed: readonly T[], raw: unknown): T[] {
  if (!Array.isArray(raw)) return []
  const seen = new Set<T>()
  for (const item of raw) if (typeof item === 'string' && (allowed as readonly string[]).includes(item)) seen.add(item as T)
  // Stable, canonical order.
  return allowed.filter((value) => seen.has(value))
}

/** A stored JSON list (tolerant: unreadable or unknown entries are dropped). */
export function parseStoredList<T extends string>(allowed: readonly T[], raw: string | undefined): T[] {
  if (!raw) return []
  try { return listOf(allowed, JSON.parse(raw)) } catch { return [] }
}

export const parseConcepts = (raw: string | undefined): DisclosureConcept[] => parseStoredList(DISCLOSURE_CONCEPTS, raw)
export const parseHints = (raw: string | undefined): ConceptHint[] => parseStoredList(CONCEPT_HINTS, raw)

/** Strict input list: every entry must be known. */
function strictList<T extends string>(field: string, allowed: readonly T[], raw: unknown): T[] {
  if (!Array.isArray(raw) || raw.some((item) => typeof item !== 'string' || !(allowed as readonly string[]).includes(item))) {
    throw new DisclosureValidationError(field, `${field} must be a list of: ${allowed.join(', ')}`)
  }
  return listOf(allowed, raw)
}

/** A PATCH body, strictly: unknown fields and values are refused before anything is written. */
export function parseDisclosurePatch(body: unknown): DisclosurePatch {
  if (!body || typeof body !== 'object' || Array.isArray(body)) throw new DisclosureValidationError('body', 'body must be an object')
  const input = body as Record<string, unknown>
  const known = new Set(['level', 'reveal', 'revealed', 'seeHints', 'hintsSeen'])
  const unknown = Object.keys(input).find((key) => !known.has(key))
  if (unknown) throw new DisclosureValidationError(unknown, `unknown field ${unknown}`)
  const patch: DisclosurePatch = {}
  if (input.level !== undefined) {
    if (!isInterfaceLevel(input.level)) throw new DisclosureValidationError('level', `level must be one of: ${INTERFACE_LEVELS.join(', ')}`)
    patch.level = input.level
  }
  if (input.reveal !== undefined) patch.reveal = strictList('reveal', DISCLOSURE_CONCEPTS, input.reveal)
  if (input.revealed !== undefined) patch.revealed = strictList('revealed', DISCLOSURE_CONCEPTS, input.revealed)
  if (input.seeHints !== undefined) patch.seeHints = strictList('seeHints', CONCEPT_HINTS, input.seeHints)
  if (input.hintsSeen !== undefined) patch.hintsSeen = strictList('hintsSeen', CONCEPT_HINTS, input.hintsSeen)
  return patch
}

export interface DisclosureSettings {
  level: InterfaceLevel | null
  revealed: DisclosureConcept[]
  hintsSeen: ConceptHint[]
}

/** The settings after a patch: replace lists first, then additions. */
export function applyDisclosurePatch(current: DisclosureSettings, patch: DisclosurePatch): DisclosureSettings {
  const revealed = listOf(DISCLOSURE_CONCEPTS, [...(patch.revealed ?? current.revealed), ...(patch.reveal ?? [])])
  const hintsSeen = listOf(CONCEPT_HINTS, [...(patch.hintsSeen ?? current.hintsSeen), ...(patch.seeHints ?? [])])
  return { level: patch.level ?? current.level, revealed, hintsSeen }
}

/** Any usage at all when the rule first runs makes the install an existing one. */
export function baselineFor(install: { projects: number; missions: number }): InterfaceBaseline {
  return install.projects > 0 || install.missions > 0 ? 'existing' : 'new'
}

export function totalsOf(usage: InstallUsage): UsageTotals {
  const sum = (key: keyof Omit<ProjectUsage, 'projectId'>) => usage.projects.reduce((total, project) => total + Math.max(0, project[key] || 0), 0)
  return {
    projects: usage.projects.length,
    specs: sum('specs'),
    rails: sum('rails'),
    intents: sum('intents'),
    jobs: sum('jobs'),
    loopRuns: sum('loopRuns'),
    customLoops: Math.max(0, usage.customLoops || 0),
  }
}

/** The effective level: `full` asked for, or an install that was in use before this rule. */
export function effectiveLevel(level: InterfaceLevel, baseline: InterfaceBaseline): InterfaceEffective {
  return level === 'full' || baseline === 'existing' ? 'full' : 'guided'
}

/** The same view with every concept shown (the setting itself is kept as it is). */
export function showEverything(view: DisclosureView): DisclosureView {
  return {
    ...view,
    effective: 'full',
    concepts: Object.fromEntries(DISCLOSURE_CONCEPTS.map((concept) => [concept, true])) as Record<DisclosureConcept, boolean>,
    reasons: Object.fromEntries(DISCLOSURE_CONCEPTS.map((concept) => [concept, 'full'])) as Record<DisclosureConcept, RevealReason>,
  }
}

/**
 * The rule, per concept, under the guided level (an OR across projects: what
 * one project uses shows everywhere, so switching project never hides it):
 *
 * - specs: a spec exists in any project;
 * - rails: a spec sits on a rail, or any run (job) exists;
 * - intent: an Intent session exists (its first offer comes from the agent, in the chat);
 * - loops: a loop of the person's own exists, or a loop has run;
 * - board: specs or rails show.
 *
 * A first-use flag (the person opened the surface, or the agent offered it)
 * shows a concept with no usage yet.
 */
export function resolveDisclosure(input: {
  level: InterfaceLevel
  levelSource: 'default' | 'app'
  baseline: InterfaceBaseline
  revealed: readonly DisclosureConcept[]
  hintsSeen: readonly ConceptHint[]
  usage: UsageTotals | null
}): DisclosureView {
  const effective = effectiveLevel(input.level, input.baseline)
  const flagged = new Set(input.revealed)
  const usage = input.usage
  const reasons = {} as Record<DisclosureConcept, RevealReason | null>
  if (effective === 'full') {
    for (const concept of DISCLOSURE_CONCEPTS) reasons[concept] = 'full'
  } else {
    const used: Record<Exclude<DisclosureConcept, 'board'>, boolean> = {
      specs: (usage?.specs ?? 0) > 0,
      rails: (usage?.rails ?? 0) > 0 || (usage?.jobs ?? 0) > 0,
      intent: (usage?.intents ?? 0) > 0,
      loops: (usage?.customLoops ?? 0) > 0 || (usage?.loopRuns ?? 0) > 0,
    }
    for (const concept of ['specs', 'rails', 'intent', 'loops'] as const) {
      reasons[concept] = used[concept] ? 'usage' : flagged.has(concept) ? 'first-use' : null
    }
    reasons.board = reasons.specs === 'usage' || reasons.rails === 'usage'
      ? 'usage'
      : flagged.has('board') || reasons.specs || reasons.rails ? 'first-use' : null
  }
  const concepts = Object.fromEntries(DISCLOSURE_CONCEPTS.map((concept) => [concept, reasons[concept] !== null])) as Record<DisclosureConcept, boolean>
  return {
    level: input.level,
    levelSource: input.levelSource,
    baseline: input.baseline,
    effective,
    concepts,
    reasons,
    revealed: listOf(DISCLOSURE_CONCEPTS, [...input.revealed]),
    hintsSeen: listOf(CONCEPT_HINTS, [...input.hintsSeen]),
    usage,
  }
}

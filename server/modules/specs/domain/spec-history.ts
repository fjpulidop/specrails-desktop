/**
 * The history of a Spec: what changed in it, when and who did it, with what it said each time that changed.
 *
 * A version is what the person can bring back: what the Spec asks for and what its card says. How its work goes (its
 * state, proofs, reviews, rules, delivery) makes a line in the history and is never brought back. Entries may come from
 * another computer: they are data, and `readHistoryEntry` is the only way in.
 *
 * Pure domain.
 */
import type { SpecIntent } from './intent'
import { activeCriteria, type CriterionKind, type SpecDecision, type SpecRecord } from './spec-record'

/** What a Spec says at one moment. `description`: only of a card that has no record. */
export interface SpecDefinition {
  title: string
  description?: string
  problem?: string
  outcome?: string
  criteria?: Array<{ id: string; text: string; kind: CriterionKind; shown?: string }>
  constraints?: string[]
  outOfScope?: string[]
  openQuestions?: Array<{ question: string; answer?: string; delegated?: boolean }>
  /** The ones taken while it was defined. Without a reason: the person's word. */
  decisions?: Array<{ text: string; reason?: string }>
  /** How the person will see it, what waits for another Spec, what comes after it, and what it may collide with. */
  seeing?: string
  completes?: string
  later?: string[]
  careful?: string[]
  repositories?: string[]
  priority?: string
  labels?: string[]
  assignee?: string
  nonGoals?: string[]
  intent?: SpecIntent
}
export type DefinitionField = keyof SpecDefinition
/** In the order a person reads them. */
export const DEFINITION_FIELDS: readonly DefinitionField[] = ['title', 'description', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions', 'decisions', 'seeing', 'completes', 'later', 'careful', 'repositories', 'priority', 'labels', 'assignee', 'nonGoals', 'intent']

const ACTORS = ['person', 'agent', 'specrails', 'jira', 'unknown'] as const
const WAYS = ['app', 'mcp', 'companion', 'order', 'merge', 'outside'] as const
/**
 * `baseline`: what was there when its history began. `outside`: found changed without anybody having said so (another
 * program, or an older Specrails). `merged`: what two computers had written, made one.
 */
const OPERATIONS = ['baseline', 'outside', 'merged', 'created', 'edited', 'amended', 'saved', 'started', 'stopped', 'delivered', 'reviewed', 'rules', 'closed', 'discarded', 'reopened', 'trashed', 'restored', 'brought_back', 'cleared'] as const
export type SpecChangeOperation = typeof OPERATIONS[number]

/** Who changes a Spec, and from where. Asked of everything that writes one. */
export interface ChangeAuthor { actor: typeof ACTORS[number]; via: typeof WAYS[number]; /** When what changed does not say it by itself. */ op?: SpecChangeOperation; ref?: string }
/** Specrails by itself: a rule of a rail, a watch, a chain that moves on. */
export const SPECRAILS: ChangeAuthor = { actor: 'specrails', via: 'app' }
/** The agent of a mission, through the actions it is given. */
export const AGENT: ChangeAuthor = { actor: 'agent', via: 'app' }
/** The inbound sync with Jira. */
export const JIRA: ChangeAuthor = { actor: 'jira', via: 'app' }
/** The person, in the window. */
export const PERSON: ChangeAuthor = { actor: 'person', via: 'app' }

export interface SpecHistoryEntry {
  /** A UUID, the same on every computer. */
  id: string
  at: string
  actor: ChangeAuthor['actor']
  via: ChangeAuthor['via']
  op: SpecChangeOperation
  /** What of the Spec changed: fields of its definition or, when it is about them, its rules. */
  changed: string[]
  /** What it is about: an amendment (`A3`), a review, the version it was brought back from. */
  ref?: string
  /** The entry that says how it was before this one. */
  from?: string
  /** What the Spec says since this change. Only when it changed that. */
  content?: SpecDefinition
  /** The person had what it said forgotten. */
  forgotten?: true
}

/** The kept history of a Spec, per computer. `packed`: compressed, on its way to the others. `unpacked`: what is read of one that arrives. */
export const HISTORY_LIMITS = { entries: 200, packed: 64 * 1024, unpacked: 8 * 1024 * 1024, forgotten: 1000, computers: 200 } as const

type Card = { title?: unknown; description?: unknown; priority?: unknown; labels?: unknown; assignee?: unknown; nonGoals?: unknown; intent?: unknown; repositoryIds?: unknown }
const words = (value: unknown): string | undefined => typeof value === 'string' && value.trim() ? value : undefined
const lines = (value: unknown): string[] | undefined => { const list = Array.isArray(value) ? value.filter((item): item is string => typeof item === 'string') : []; return list.length ? list : undefined }
/** Nothing is said of what is empty: a field that is missing and one that says nothing are the same. */
function told(definition: Record<string, unknown>): SpecDefinition {
  return { title: '', ...Object.fromEntries(DEFINITION_FIELDS.flatMap(field => definition[field] === undefined ? [] : [[field, definition[field]]])) }
}

/** What was agreed to while it was defined, or what took its place since. */
function agreedNow(decisions: readonly SpecDecision[]): SpecDecision[] {
  const agreed = new Set(decisions.filter(item => item.defining).map(item => item.id))
  for (const { id, replaces } of decisions) if (replaces?.some(earlier => agreed.has(earlier))) agreed.add(id)
  return decisions.filter(item => agreed.has(item.id) && !item.replacedBy)
}
/** What a Spec says: its record when it has one, and what only its card has. */
export function definitionOf(card: object, record?: object): SpecDefinition {
  const on = card as Card, spec = record as Partial<SpecRecord> | undefined, decided = Array.isArray(spec?.decisions) ? agreedNow(spec.decisions) : undefined
  const mine = spec ? {
    title: words(spec.title) ?? '', problem: words(spec.problem), outcome: words(spec.outcome),
    criteria: Array.isArray(spec.criteria) && spec.criteria.length ? activeCriteria({ criteria: spec.criteria }).map(({ id, text, kind, shown }) => ({ id, text, kind, ...(shown ? { shown } : {}) })) : undefined,
    constraints: lines(spec.constraints), outOfScope: lines(spec.outOfScope),
    openQuestions: Array.isArray(spec.openQuestions) && spec.openQuestions.length ? spec.openQuestions.map(({ question, answer, delegated }) => ({ question, ...(answer === undefined ? {} : { answer }), ...(delegated === undefined ? {} : { delegated }) })) : undefined,
    decisions: decided?.length ? decided.map(({ text, reason }) => ({ text, ...(reason ? { reason } : {}) })) : undefined, seeing: words(spec.seeing), completes: words(spec.completes), later: lines(spec.later), careful: lines(spec.careful),
  } : { title: words(on.title) ?? '', description: words(on.description) }
  return told({ ...mine, repositories: lines(spec?.repositoryIds) ?? lines(on.repositoryIds), priority: words(on.priority), labels: lines(on.labels), assignee: words(on.assignee), nonGoals: lines(on.nonGoals), intent: on.intent && typeof on.intent === 'object' ? on.intent : undefined })
}

/** The same text for the same content, whatever the order it was written in. */
export function canonical(value: unknown): string {
  if (Array.isArray(value)) return `[${value.map(canonical).join(',')}]`
  if (value && typeof value === 'object') return `{${Object.entries(value).filter(([, item]) => item !== undefined).sort(([a], [b]) => a < b ? -1 : 1).map(([key, item]) => `${JSON.stringify(key)}:${canonical(item)}`).join(',')}}`
  return JSON.stringify(value) ?? 'null'
}
export function changedFields(before: SpecDefinition | null, after: SpecDefinition | null): DefinitionField[] {
  return DEFINITION_FIELDS.filter(field => canonical(before?.[field]) !== canonical(after?.[field]) && (before?.[field] !== undefined || (after?.[field] !== undefined && after[field] !== '')))
}
/** The fields in which two versions do not say the same to who reads them. A criterion that came back may have another id, and a decision nobody said why of, a reason. */
export function differingFields(a: SpecDefinition, b: SpecDefinition): DefinitionField[] {
  const said = ({ criteria }: SpecDefinition): string => canonical(criteria?.map(({ text, kind, shown }) => [text, kind, shown]))
  const decided = ({ decisions }: SpecDefinition, other: SpecDefinition): string => canonical(decisions?.map(({ text, reason }, at) => [text, other.decisions?.[at]?.reason && reason]))
  return changedFields(a, b).filter(field => field === 'criteria' ? said(a) !== said(b) : field === 'decisions' ? decided(a, b) !== decided(b, a) : true)
}

/** What happened to a Spec between two versions of its record, when it is something a person would look for. */
export function whatHappened(before: SpecRecord, after: SpecRecord): { op: SpecChangeOperation; changed?: string[]; ref?: string } | null {
  if (before.state !== after.state) {
    if (after.state === 'building') return { op: 'started' }
    if (after.state === 'stopped') return { op: 'stopped', ...(after.stop ? { ref: after.stop.rule } : {}) }
    if (after.state === 'delivered' || after.state === 'closed' || after.state === 'discarded') return { op: after.state }
    return { op: before.state === 'intent' ? 'saved' : 'reopened' }
  }
  if (after.state === 'delivered' && after.delivery?.deliveredAt !== before.delivery?.deliveredAt) return { op: 'delivered' }
  const rules = [...new Set([...Object.keys(before.rules), ...Object.keys(after.rules)])].filter(rule => canonical(before.rules[rule as never]) !== canonical(after.rules[rule as never]))
  if (rules.length) return { op: 'rules', changed: rules }
  if (after.reviews.length > before.reviews.length) return { op: 'reviewed', ref: String(after.reviews[after.reviews.length - 1]!.round) }
  const applied = after.amendments.filter(item => item.state === 'applied' && !before.amendments.some(known => known.id === item.id && known.state === 'applied'))
  return applied.length ? { op: 'amended', ref: applied.map(({ id }) => id).join(', ').slice(0, 80) } : null
}

/** Which of the entries of one computer stay when they are too many: how it began, how it was saved, and the newest. Oldest first, as given. */
export function keptEntries<T extends Pick<SpecHistoryEntry, 'op'> & { defines: boolean }>(entries: readonly T[], limit: number): T[] {
  if (entries.length <= limit) return [...entries]
  const first = entries.find(entry => entry.defines), saved = entries.filter(entry => entry.op === 'saved').pop()
  const always = new Set([first, saved].filter(entry => entry !== undefined).slice(0, Math.max(0, limit - 1)))
  const newest = new Set(entries.filter(entry => !always.has(entry)).slice(-Math.max(1, limit - always.size)))
  return entries.filter(entry => always.has(entry) || newest.has(entry))
}

// ── What arrives from another computer ─────────────────────────────────────────────────────

export const HISTORY_ID = /^[0-9a-f]{8}(?:-[0-9a-f]{4}){3}-[0-9a-f]{12}$/
const isRecord = (value: unknown): value is Record<string, unknown> => !!value && typeof value === 'object' && !Array.isArray(value)
const isText = (value: unknown, limit: number): value is string => typeof value === 'string' && value.length <= limit
const isList = (value: unknown, count: number, limit: number): value is string[] => Array.isArray(value) && value.length <= count && value.every(item => isText(item, limit))
const among = <T extends string>(value: unknown, known: readonly T[], otherwise: T): T => known.includes(value as T) ? value as T : otherwise
/** More than the app lets anybody write, so that nothing it wrote is refused, and little enough to be shown. */
const LONG = 1_000_000, LINE = 20_000, MANY = 500

const QUESTIONS = (value: unknown): SpecDefinition['openQuestions'] => Array.isArray(value) && value.length <= MANY && value.every(item => isRecord(item) && isText(item.question, LINE) && (item.answer === undefined || isText(item.answer, LINE)))
  ? value.map(item => ({ question: item.question, ...(item.answer !== undefined ? { answer: item.answer } : {}), ...(item.delegated === true ? { delegated: true } : {}) })) : undefined
const READERS: { [F in DefinitionField]-?: (value: unknown) => SpecDefinition[F] } = {
  title: value => isText(value, LINE) ? value : undefined as never,
  description: value => isText(value, LONG) ? value : undefined,
  problem: value => isText(value, LONG) ? value : undefined,
  outcome: value => isText(value, LONG) ? value : undefined,
  criteria: value => Array.isArray(value) && value.length <= MANY && value.every(item => isRecord(item) && isText(item.id, 20) && isText(item.text, LINE) && (item.shown === undefined || isText(item.shown, LINE)))
    ? value.map(item => ({ id: item.id, text: item.text, kind: item.kind === 'judgement' ? 'judgement' : 'checkable', ...(item.shown ? { shown: item.shown } : {}) })) : undefined,
  constraints: value => isList(value, MANY, LINE) ? value : undefined,
  outOfScope: value => isList(value, MANY, LINE) ? value : undefined,
  openQuestions: QUESTIONS,
  decisions: value => Array.isArray(value) && value.length <= MANY && value.every(item => isRecord(item) && isText(item.text, LINE) && (item.reason === undefined || isText(item.reason, LINE)))
    ? value.map(item => ({ text: item.text, ...(item.reason ? { reason: item.reason } : {}) })) : undefined,
  seeing: value => isText(value, LINE) ? value : undefined,
  completes: value => isText(value, LINE) ? value : undefined,
  later: value => isList(value, MANY, LINE) ? value : undefined,
  careful: value => isList(value, MANY, LINE) ? value : undefined,
  repositories: value => isList(value, MANY, 200) ? value : undefined,
  priority: value => isText(value, 40) ? value : undefined,
  labels: value => isList(value, MANY, 1000) ? value : undefined,
  assignee: value => isText(value, 1000) ? value : undefined,
  nonGoals: value => isList(value, MANY, LINE) ? value : undefined,
  intent: value => {
    if (!isRecord(value) || !isText(value.problem, LONG) || !isText(value.outcome, LONG) || !isList(value.successSignals, MANY, LINE) || !isList(value.affects, MANY, LINE) || !isList(value.constraints, MANY, LINE)) return undefined
    const { problem, outcome, successSignals, affects, constraints, hypothesis } = value, openQuestions = QUESTIONS(value.openQuestions)
    return openQuestions ? { problem, outcome, successSignals, affects, constraints, openQuestions: openQuestions as SpecIntent['openQuestions'], ...(isText(hypothesis, LONG) ? { hypothesis } : {}) } : undefined
  },
}
/** What a version says, or null when it is not one: one field with another shape and none of it is believed. */
export function readDefinition(value: unknown): SpecDefinition | null {
  if (!isRecord(value)) return null
  const said: Record<string, unknown> = {}
  for (const field of DEFINITION_FIELDS) {
    if (value[field] === undefined) continue
    const read = READERS[field](value[field])
    if (read === undefined) return null
    said[field] = read
  }
  return typeof said.title === 'string' ? told(said) : null
}
/** A time as this app writes them. */
export function readTime(value: unknown): string | null {
  const at = isText(value, 40) ? Date.parse(value) : NaN
  return Number.isNaN(at) ? null : new Date(at).toISOString()
}
/** One entry, or null when it does not have the shape of one. What a newer Specrails says in words this one does not know is still a change. */
export function readHistoryEntry(value: unknown): SpecHistoryEntry | null {
  if (!isRecord(value) || !isText(value.id, 36) || !HISTORY_ID.test(value.id)) return null
  const at = readTime(value.at), content = value.content === undefined ? undefined : readDefinition(value.content)
  if (!at || content === null || !isList(value.changed, MANY, 60)) return null
  return {
    id: value.id, at, actor: among(value.actor, ACTORS, 'unknown'), via: among(value.via, WAYS, 'app'), op: among(value.op, OPERATIONS, 'edited'), changed: value.changed,
    ...(isText(value.ref, 80) && value.ref ? { ref: value.ref } : {}), ...(isText(value.from, 36) && HISTORY_ID.test(value.from) ? { from: value.from } : {}),
    ...(value.forgotten === true ? { forgotten: true as const } : content ? { content } : {}),
  }
}
/** What a program calls a computer is shown as it is: one line, and not a long one. */
export function readComputerName(value: unknown): string {
  // eslint-disable-next-line no-control-regex
  return typeof value === 'string' ? value.replace(/[\x00-\x1F\x7F\u200B-\u200F\u202A-\u202E\u2066-\u2069]/g, '').trim().slice(0, 80) : ''
}

// ── Bringing one back ──────────────────────────────────────────────────────────────────────

export interface CriterionStep { change: 'added' | 'changed' | 'retired'; criterionId?: string; text?: string; kind?: CriterionKind; shown?: string }
/**
 * The amendments that leave the criteria of a saved Spec as a version had them. One that was retired since comes back
 * with another id: ids are never used again. What is missing is added before anything is retired, so that the Spec is
 * never left without criteria, unless it already has as many as it can (`most`).
 */
export function criteriaSteps(now: NonNullable<SpecDefinition['criteria']>, version: NonNullable<SpecDefinition['criteria']>, most: number): CriterionStep[] {
  const isHere = (id: string): boolean => now.some(criterion => criterion.id === id)
  // One that was retired and written again says the same under another id: that one stays.
  const spare = now.filter(({ id }) => !version.some(wanted => wanted.id === id)), missing: typeof version = []
  for (const wanted of version.filter(({ id }) => !isHere(id))) {
    const twin = spare.findIndex(criterion => criterion.text === wanted.text && criterion.kind === wanted.kind)
    if (twin >= 0) spare.splice(twin, 1); else missing.push(wanted)
  }
  const how = ({ shown }: (typeof version)[number]): Pick<CriterionStep, 'shown'> => shown ? { shown } : {}
  const steps: CriterionStep[] = version.flatMap(wanted => {
    const { id, text, kind, shown } = wanted, mine = now.find(criterion => criterion.id === id)
    return !mine || (mine.text === text && mine.kind === kind && (!shown || mine.shown === shown)) ? [] : [{ change: 'changed', criterionId: id, text, kind, ...how(wanted) }]
  })
  for (let active = now.length; missing.length || spare.length;) {
    if (missing.length && (active < most || !spare.length)) { const wanted = missing.shift()!; steps.push({ change: 'added', text: wanted.text, kind: wanted.kind, ...how(wanted) }); active++ }
    else { steps.push({ change: 'retired', criterionId: spare.shift()!.id }); active-- }
  }
  return steps
}

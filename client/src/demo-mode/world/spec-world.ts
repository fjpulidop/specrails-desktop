/**
 * The demo's Specs, kept in memory and changed by the same rules the server applies.
 *
 * The domain of a Spec (`server/modules/specs/domain/spec-record.ts`) is pure: no file, no
 * network. The demo imports it as it is, so accepting a criterion, answering the reader or
 * saving an Intent refuses and words exactly what the app would. What the server does around
 * it (files, models, Git) is played by the scene: a reader that finds what the scene wrote,
 * a build that moves on a timer.
 */
import {
  acceptCriteria, activeCriteria, answerMark, applyReaderPass, changeIntentItem, deliveryGaps, dismissMark, effectiveRules,
  mechanicalProblems, openFindings, openMarks, pendingAmendments, proposeIntent, readerScope, saveSpec, startBuilding, undeliveredChanges, unprovenCriteria, validateRule,
  type ReaderFinding, type SpecRecord, type SpecRules,
} from '../../../../server/modules/specs/domain/spec-record'
import { AUTO_CHECK_PASSES, beginAutoCheck, endAutoCheck, nextPass, saveAutoChecked, settleMarks } from '../../../../server/modules/specs/domain/auto-check'
import type { SpecProgress, TotalProgress } from '../../../../server/modules/specs/domain/spec-progress'
import type { RailLogLine } from '../../features/specs/lib/spec-record'

/** A stable stand-in for the server's content hash: what the reader has seen is compared by it. */
export const demoHash = (text: string): string => {
  let hash = 5381
  for (let i = 0; i < text.length; i++) hash = ((hash << 5) + hash + text.charCodeAt(i)) | 0
  return `h${(hash >>> 0).toString(16)}`
}

const records = new Map<number, SpecRecord>()
/** Cards that came from elsewhere, read as an Intent: they are Specs only once somebody touches them. */
const cards = new Map<number, SpecRecord>()
/** Specs whose card is in "Recently deleted": their record is kept, and no list shows them. */
const deleted = new Set<number>()
let projectRules: SpecRules | undefined
/** What the person changed of them. */
let changedRules: Partial<SpecRules> = {}
const listeners = new Set<(record: SpecRecord) => void>()

export const specWorld = {
  reset(seed: SpecRecord[], rules: SpecRules): void {
    records.clear()
    cards.clear()
    deleted.clear()
    for (const record of seed) records.set(record.id, record)
    projectRules = rules
    changedRules = {}
  },
  /** A Spec that did not exist: the agent has just written it down. */
  add(record: SpecRecord): SpecRecord { records.set(record.id, record); for (const listener of listeners) listener(record); return record },
  addCard(record: SpecRecord): void { cards.set(record.id, record) },
  get: (id: number): SpecRecord | undefined => records.get(id) ?? cards.get(id),
  persisted: (id: number): boolean => records.has(id),
  all: (): SpecRecord[] => [...records.values()].filter(({ id }) => !deleted.has(id)),
  delete(id: number): void { deleted.add(id) },
  undelete(id: number): void { deleted.delete(id) },
  ofConversation: (conversationId: string): SpecRecord | undefined => [...records.values()].find(record => record.conversationId === conversationId),
  onChange(listener: (record: SpecRecord) => void): () => void { listeners.add(listener); return () => listeners.delete(listener) },
  /** Applies a change with the domain's own rules; a refusal is thrown as the server would answer it. */
  change(id: number, apply: (record: SpecRecord, now: string) => SpecRecord): SpecRecord {
    const current = specWorld.get(id)
    if (!current) throw Object.assign(new Error(`There is no Spec #${id}`), { code: 'unknown-spec', status: 404 })
    const next = apply(current, new Date().toISOString())
    records.set(id, next)
    for (const listener of listeners) listener(next)
    return next
  },
  /** Something around the Spec moved (a check, a merge): the screens read it again. */
  touch(id: number): void { const record = records.get(id); if (record) for (const listener of listeners) listener(record) },
  start: (id: number, mode: 'live' | 'alone', conversationId?: string): SpecRecord => specWorld.change(id, (record, now) => startBuilding(record, mode, now, conversationId)),
  rules: (): SpecRules => effectiveRules(projectRules!, changedRules),
  /** What GET …/spec-rules answers, after changing one of them (no value: back to the built-in one). */
  projectRules(rule?: string, value?: unknown) {
    if (rule !== undefined) {
      if (value !== undefined) validateRule(rule, value)
      const { [rule as keyof SpecRules]: _before, ...others } = changedRules
      changedRules = value === undefined ? others : { ...others, [rule]: value }
    }
    return { rules: specWorld.rules(), changed: Object.keys(changedRules), defaults: projectRules! }
  },
}

/** What GET …/record and every change of a record answer. */
export function recordView(record: SpecRecord) {
  return { record, persisted: specWorld.persisted(record.id), summary: summarize(record), rules: effectiveRules(projectRules!, record.rules), project: projectRules!, changed: Object.keys(record.rules) }
}

/** What is on disk and in the ledger around a Spec being built: the server reads it, the scene plays it. */
export interface BuildFacts {
  /** The content as it is now; it changes with each edit of the agent. */
  candidateHash?: string
  verification?: { status: string; deliverable: boolean; at: string; candidateHash: string; checks: unknown[] }
  usage?: { workedMs: number; spentUsd: number | null; turns: number; turnLive: boolean; held: 'no' | 'quota' | 'network'; /** Of one that another computer builds. */ workingSince?: string; step?: SpecProgress['step']; /** With what the other computers did in it. */ total?: TotalProgress }
  repositories?: Array<{ id: string; name: string; path: string; branch: string; baseBranch?: string }>
  delivering?: boolean
  /** The criteria proven by commands that another computer wrote and nobody has accepted on this one. */
  notAccepted?: string[]
  /** What the supervisor of a rail has written down. */
  log?: RailLogLine[]
}

/** Something in the Intent has not been read by the fresh reader yet. */
export function unread(record: SpecRecord): boolean {
  if (record.state !== 'intent') return false
  const scope = readerScope(record, demoHash)
  return scope.full || scope.body || scope.criteria.length > 0
}

/** What GET …/build/state answers: the Spec, the rules in force and what stands between it and a delivery. */
export function standingView(record: SpecRecord, facts: BuildFacts = {}, standing?: string) {
  const { candidateHash, verification, notAccepted } = facts
  return {
    record, summary: summarize(record, notAccepted), rules: effectiveRules(specWorld.rules(), record.rules),
    ...(candidateHash ? { candidateHash } : {}),
    ...(verification ? { verification, lastVerification: verification } : {}),
    ...(facts.usage ? { usage: facts.usage } : {}),
    ...(facts.repositories ? { workspace: { repositories: facts.repositories } } : {}),
    gaps: record.state === 'intent' ? [] : deliveryGaps(record, candidateHash, verification, notAccepted),
    supervisor: { log: facts.log ?? [], ...(facts.log?.length ? { last: facts.log[facts.log.length - 1] } : {}) }, delivering: facts.delivering === true,
    ...(standing ? { standing } : {}),
    ...(record.state === 'intent' ? { unread: unread(record) } : {}),
    ...(undeliveredChanges(record, candidateHash) ? { undelivered: true } : {}),
  }
}

/** The same summary the server's `summarizeSpec` gives (it sits beside file code, so it is repeated here). */
export function summarize(record: SpecRecord, notAccepted: readonly string[] = []) {
  const criteria = activeCriteria(record), unproven = unprovenCriteria(record, notAccepted)
  return {
    id: record.id, state: record.state, ...(record.mode ? { mode: record.mode } : {}), ...(record.conversationId ? { conversationId: record.conversationId } : {}), title: record.title,
    criteria: { total: criteria.length, accepted: criteria.filter(criterion => criterion.accepted).length, proven: criteria.length - unproven.length, judgement: criteria.filter(criterion => criterion.kind === 'judgement').length },
    decisions: record.decisions.length, amendments: { applied: record.amendments.filter(item => item.state === 'applied').length, pending: pendingAmendments(record).length },
    marks: openMarks(record).length, findings: { open: openFindings(record).length, blocking: openFindings(record, true).length },
    ...(record.stop ? { stop: record.stop } : {}),
    ...(record.delivery ? { delivery: { ...(record.delivery.prUrl ? { prUrl: record.delivery.prUrl } : {}), ...(record.delivery.withOpenFindings ? { withOpenFindings: true } : {}) } } : {}),
    ...(record.state === 'intent' ? { missing: mechanicalProblems(record) } : {}),
  }
}

/** The person's changes to an Intent and a saved Spec, as the record routes apply them. */
export const intentActions = {
  edit: (id: number, patch: Record<string, unknown>) => specWorld.change(id, (record, now) => proposeIntent(record, patch, 'person', now)),
  item: (id: number, item: Record<string, unknown>) => specWorld.change(id, (record, now) => changeIntentItem(record, item, 'person', now)),
  accept: (id: number, ids?: string[]) => specWorld.change(id, (record, now) => acceptCriteria(record, ids, now)),
  dismiss: (id: number, mark: string) => specWorld.change(id, (record, now) => dismissMark(record, mark, now)),
  answer: (id: number, mark: string, given: { answer?: unknown; delegated?: unknown }) => specWorld.change(id, (record, now) => answerMark(record, mark, given, now)),
  /** The fresh reader: in the demo it says what the scene wrote for this content, then nothing more. */
  check: (id: number, findings: (record: SpecRecord) => ReaderFinding[]) =>
    specWorld.change(id, (record, now) => unread(record) ? applyReaderPass(record, findings(record), demoHash, now) : record),
  /** Auto Check as the server runs it (`auto-check-service.ts`), one reading at a time: false when it has ended. */
  autoCheckStart: (id: number) => specWorld.change(id, (record, now) => beginAutoCheck(record, now)),
  autoCheckStop: (id: number) => specWorld.change(id, (record, now) => record.autoCheck?.state === 'running' ? endAutoCheck(record, { state: 'stopped', reason: 'person' }, now) : record),
  autoCheckPass: (id: number) => specWorld.change(id, nextPass),
  autoCheckSettle(id: number, findings: (record: SpecRecord) => ReaderFinding[]): boolean {
    if (specWorld.get(id)?.autoCheck?.state !== 'running') return false
    const after = specWorld.change(id, (record, now) => {
      const read = unread(record) ? applyReaderPass(record, findings(record), demoHash, now) : record
      const last = (read.autoCheck?.pass ?? 0) >= AUTO_CHECK_PASSES
      const settled = settleMarks(read, now, { rewrite: !last })
      if (openMarks(settled.record).length) return endAutoCheck(settled.record, { state: 'needs-you', reason: last ? 'passes' : 'marks' }, now)
      return settled.rewrote ? settled.record : saveAutoChecked(settled.record, now)
    })
    return after.autoCheck?.state === 'running'
  },
  /** As the server saves: what nobody read yet is read first, and what the reader marks stays written even when saving is refused. */
  save(id: number, findings: (record: SpecRecord) => ReaderFinding[]): SpecRecord {
    intentActions.check(id, findings)
    return specWorld.change(id, (record, now) => saveSpec(record, now))
  },
}

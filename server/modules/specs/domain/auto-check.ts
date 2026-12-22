/**
 * Auto Check: the person has the readings of an Intent settled for them, up to the save.
 *
 * Pure: what it settles and how. Every criterion is accepted as worded, every question is
 * left to the agent, and every suggestion of the reader is taken as it is written. What has
 * no suggestion to take is left for the person. Each thing settled is written down.
 */
import { SpecRecordError, acceptCriteria, activeCriteria, answerMark, dismissMark, mechanicalProblems, openMarks, proposeIntent, saveSpec, type AutoCheck, type AutoCheckChange, type BuildableRepository, type SpecRecord } from './spec-record'

/** How many readings it may make. Each is a model call, and a reader can always find one more thing to say. */
export const AUTO_CHECK_PASSES = 4

/** A change the domain refuses (a list that is full, a text too long) leaves the Intent as it was: the mark stays for the person. */
function unlessRefused(record: SpecRecord, change: (record: SpecRecord) => SpecRecord): SpecRecord {
  try { return change(record) } catch (error) { if (error instanceof SpecRecordError) return record; throw error }
}
const note = (record: SpecRecord, changes: readonly AutoCheckChange[]): SpecRecord => record.autoCheck ? { ...record, autoCheck: { ...record.autoCheck, changes: [...record.autoCheck.changes, ...changes] } } : record

/**
 * Settles the marks that are open. `rewrite: false` (the last reading) leaves the criteria alone, since nobody
 * would read a new wording. `rewrote`: some criterion is new or reworded, so there is something to read again.
 */
export function settleMarks(record: SpecRecord, now: string, options: { rewrite: boolean }): { record: SpecRecord; rewrote: boolean } {
  const pass = record.autoCheck?.pass ?? 0
  const changes: AutoCheckChange[] = []
  let next = record
  let rewrote = false
  for (const { id } of openMarks(record)) {
    // Rewording a criterion for one mark settles every other mark on it.
    const mark = next.marks.find(item => item.id === id && item.state === 'open')
    if (!mark) continue
    if (mark.about === 'question') {
      const settled = unlessRefused(next, current => answerMark(current, id, { delegated: true }, now))
      if (settled !== next) changes.push({ kind: 'delegated', pass, text: mark.text })
      next = settled
      continue
    }
    if (!options.rewrite || !mark.suggestion || !mark.asWritten) continue
    const text = mark.suggestion, criteria = activeCriteria(next), kept = criteria.map(criterion => ({ id: criterion.id, text: criterion.text }))
    // It asks for what is already there.
    if (criteria.some(criterion => criterion.text === text)) { next = dismissMark(next, id, now); continue }
    const before = mark.about === 'criterion' ? criteria.find(criterion => criterion.id === mark.criterionId)?.text : undefined
    if (mark.about === 'criterion' && before === undefined) continue
    const written = unlessRefused(next, current => proposeIntent(current, { criteria: before === undefined ? [...kept, { text, answers: [id] }] : kept.map(criterion => criterion.id === mark.criterionId ? { ...criterion, text } : criterion) }, 'agent', now))
    if (written === next) continue
    const criterionId = before === undefined ? activeCriteria(written).slice(-1)[0]!.id : mark.criterionId!
    changes.push(before === undefined ? { kind: 'added', pass, criterionId, text } : { kind: 'reworded', pass, criterionId, text, before })
    next = acceptCriteria(written, [criterionId], now)
    rewrote = true
  }
  return { record: note(next, changes), rewrote }
}

/** Starts it: what can be settled without a reading is. Refused when the Intent lacks something only the person can write. */
export function beginAutoCheck(record: SpecRecord, now: string, repositories?: readonly BuildableRepository[]): SpecRecord {
  if (record.state !== 'intent') throw new SpecRecordError('not-an-intent', 'This Spec is already saved.')
  const pending = activeCriteria(record).filter(criterion => !criterion.accepted), asked = record.openQuestions.filter(item => !item.answer && !item.delegated)
  let next = acceptCriteria(record, undefined, now)
  if (asked.length) next = proposeIntent(next, { openQuestions: next.openQuestions.map(item => item.answer || item.delegated ? item : { question: item.question, delegated: true }) }, 'person', now)
  const problems = mechanicalProblems(next, repositories)
  if (problems.length) throw new SpecRecordError('not-sufficient', 'Auto Check cannot write this for the person.', problems)
  next = { ...next, autoCheck: { state: 'running', pass: 0, maxPasses: AUTO_CHECK_PASSES, startedAt: now, changes: [
    ...pending.map((criterion): AutoCheckChange => ({ kind: 'accepted', pass: 0, criterionId: criterion.id, text: criterion.text })),
    ...asked.map((item): AutoCheckChange => ({ kind: 'delegated', pass: 0, text: item.question })),
  ] } }
  // A mark with no wording to take is asked for again: the Intent is read from the start, and those marks go.
  const unusable = openMarks(next).filter(mark => mark.about !== 'question' && !(mark.suggestion && mark.asWritten)).map(mark => mark.id)
  if (unusable.length) next = { ...next, readerSeen: undefined, marks: next.marks.map(mark => unusable.includes(mark.id) ? { ...mark, state: 'resolved' as const } : mark) }
  return settleMarks(next, now, { rewrite: true }).record
}

/** One more reading starts. */
export function nextPass(record: SpecRecord, now: string): SpecRecord {
  return record.autoCheck ? { ...record, updatedAt: now, autoCheck: { ...record.autoCheck, pass: record.autoCheck.pass + 1 } } : record
}
export function endAutoCheck(record: SpecRecord, end: Pick<AutoCheck, 'state' | 'reason' | 'detail'>, now: string): SpecRecord {
  return record.autoCheck ? { ...record, updatedAt: now, autoCheck: { ...record.autoCheck, ...end, endedAt: now } } : record
}
/** It got to the end: the Intent is saved as a Spec, by the word the person gave when they started it. */
export function saveAutoChecked(record: SpecRecord, now: string, repositories?: readonly BuildableRepository[]): SpecRecord {
  return endAutoCheck(saveSpec(record, now, repositories), { state: 'saved' }, now)
}

/**
 * Auto Check: the person has the readings of an Intent settled for them, up to the save.
 *
 * Pure: what it settles and how. Every criterion is accepted as worded, the recommended answers are taken, the
 * suggestions of the reader are written as they are, and what whoever builds it can answer is left to them. What only
 * the person can answer never is: it waits for them. Each thing settled is written down.
 */
import { CARD_LIMITS, asAgreed, closeReading, defineIntent, isSmall, lacking, leaveToBuilder, looksFor, unanswered } from './intent-card'
import { SpecRecordError, acceptCriteria, activeCriteria, dismissMark, openMarks, saveSpec, type AutoCheck, type AutoCheckChange, type BuildableRepository, type SpecRecord } from './spec-record'

/** How many criteria it may add in all: a reader can always find one more thing to say. */
const MOST_ADDED = 2

/** A change the domain refuses (a list that is full, a text too long) leaves the Intent as it was: the mark stays for the person. */
function unlessRefused(record: SpecRecord, change: (record: SpecRecord) => SpecRecord): SpecRecord {
  try { return change(record) } catch (error) { if (error instanceof SpecRecordError) return record; throw error }
}
const note = (record: SpecRecord, changes: readonly AutoCheckChange[]): SpecRecord => record.autoCheck ? { ...record, autoCheck: { ...record.autoCheck, changes: [...record.autoCheck.changes, ...changes] } } : record

/** Settles the marks that are open. What stays open is for the person. */
export function settleMarks(record: SpecRecord, now: string): SpecRecord {
  const pass = record.autoCheck?.pass ?? 0
  const changes: AutoCheckChange[] = []
  const hasRoom = (current: SpecRecord): boolean => [...record.autoCheck?.changes ?? [], ...changes].filter(change => change.kind === 'added').length < MOST_ADDED
    && !(isSmall(current) && activeCriteria(current).length >= CARD_LIMITS.smallCriteria)
  let next = record
  for (const { id } of openMarks(record)) {
    // Rewording a criterion for one mark settles every other mark on it.
    const mark = next.marks.find(item => item.id === id && item.state === 'open')
    if (!mark || (mark.about === 'question' && mark.who === 'person')) continue
    if (mark.about !== 'question' && !(mark.suggestion && mark.asWritten)) continue
    // What it has no room to add is left in sight of whoever builds it, with what they can answer.
    if (mark.about === 'question' || (mark.about === 'coverage' && !hasRoom(next))) {
      const left = leaveToBuilder(next, id, now)
      if (left !== next) changes.push({ kind: 'delegated', pass, text: mark.text })
      next = left
      continue
    }
    const text = mark.suggestion!, before = activeCriteria(next).find(criterion => criterion.id === mark.criterionId)?.text
    // It asks for what is already there.
    if (activeCriteria(next).some(criterion => criterion.text === text)) { next = dismissMark(next, id, now); continue }
    if (mark.about === 'criterion' && before === undefined) continue
    const written = unlessRefused(next, current => defineIntent(current, { keep: true, criteria: [before === undefined ? { text, answers: [id] } : { id: mark.criterionId, text }] }, 'agent', now))
    if (written === next) continue
    const criterionId = before === undefined ? activeCriteria(written).find(criterion => criterion.text === text)!.id : mark.criterionId!
    changes.push(before === undefined ? { kind: 'added', pass, criterionId, text } : { kind: 'reworded', pass, criterionId, text, before })
    next = acceptCriteria(written, [criterionId], now)
  }
  return note(next, changes)
}

/** Starts it: what can be settled without a reading is. Refused when the Intent lacks something only the person can write. */
export function beginAutoCheck(record: SpecRecord, now: string, repositories?: readonly BuildableRepository[]): SpecRecord {
  if (record.state !== 'intent') throw new SpecRecordError('not-an-intent', 'This Spec is already saved.')
  const problems = lacking(record, repositories)
  if (problems.length) throw new SpecRecordError('not-sufficient', 'Auto Check cannot write this for the person.', problems)
  const answered = asAgreed(record), pending = activeCriteria(answered).filter(criterion => !criterion.accepted)
  const accepted = acceptCriteria(answered, undefined, now)
  let next: SpecRecord = { ...accepted, autoCheck: { state: 'running', pass: 0, maxPasses: looksFor(accepted), startedAt: now, changes: pending.map((criterion): AutoCheckChange => ({ kind: 'accepted', pass: 0, criterionId: criterion.id, text: criterion.text })) } }
  // A mark with no wording to take is asked for again: the Intent is read from the start, and those marks go.
  const unusable = openMarks(next).filter(mark => mark.about !== 'question' && !(mark.suggestion && mark.asWritten)).map(mark => mark.id)
  if (unusable.length) next = { ...next, readerSeen: undefined, marks: next.marks.map(mark => unusable.includes(mark.id) ? { ...mark, state: 'resolved' as const } : mark) }
  return settleMarks(next, now)
}

/** One more reading starts. */
export function nextPass(record: SpecRecord, now: string): SpecRecord {
  return record.autoCheck ? { ...record, updatedAt: now, autoCheck: { ...record.autoCheck, pass: record.autoCheck.pass + 1 } } : record
}
/** Whether it may have it read once more. What it writes after the last reading is the reader's own wording, and the Intent says which it is. */
export const mayReadAgain = (record: SpecRecord): boolean => (record.autoCheck?.pass ?? 0) < (record.autoCheck?.maxPasses ?? 0)
export function endAutoCheck(record: SpecRecord, end: Pick<AutoCheck, 'state' | 'reason' | 'detail'>, now: string): SpecRecord {
  return record.autoCheck ? { ...record, updatedAt: now, autoCheck: { ...record.autoCheck, ...end, endedAt: now } } : record
}
/**
 * The readings are over. When nothing is left that only the person can settle, the Intent is saved as a Spec, by the word
 * they gave when they started it. `most`: how many questions may wait for them in it.
 */
export function finishAutoCheck(record: SpecRecord, hash: (text: string) => string, now: string, most?: number, repositories?: readonly BuildableRepository[]): SpecRecord {
  const closed = closeReading(record, hash, now, most)
  if (openMarks(closed).length || unanswered(closed).length) return endAutoCheck(closed, { state: 'needs-you', reason: 'marks' }, now)
  return endAutoCheck(saveSpec(closed, now, repositories), { state: 'saved' }, now)
}

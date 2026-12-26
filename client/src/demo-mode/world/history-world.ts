/**
 * What changed in the demo's Specs since the scene opened.
 *
 * What a change is, what a version says and how the criteria of a saved Spec go back are the server's own rules
 * (`server/modules/specs/domain/spec-history.ts`); here they are kept in memory instead of in the project's database.
 */
import { SPECRAILS, changedFields, criteriaSteps, definitionOf, differingFields, whatHappened, type DefinitionField } from '../../../../server/modules/specs/domain/spec-history'
import { MOST_CRITERIA, SpecRecordError, activeCriteria, amend, newIntent, proposeIntent, type SpecRecord } from '../../../../server/modules/specs/domain/spec-record'
import type { BringBackPreview, BringBackWay, HistoryLine, HistoryView, SpecVersion } from '../../features/specs/lib/spec-history'
import { computers, specItem } from './computers'
import { demoHash, specWorld } from './spec-world'

type Line = Omit<HistoryLine, 'kept' | 'current'> & { said?: SpecVersion }
const kept = new Map<number, { record?: SpecRecord; lines: Line[] }>()
/** Whatever moves on its own in a scene is the agent's; what a call of the screen changes, or an order that it gave, is the person's. */
type Doer = Pick<Line, 'actor' | 'via'>
const AGENT: Doer = { actor: 'agent', via: 'app' }
let doer = AGENT
/** One inside another: once it is done, whoever was at it goes on. */
function as<T>(who: Doer, act: () => T): T {
  const before = doer
  doer = who
  try { return act() } finally { doer = before }
}
let count = 0

const saidBy = (record: SpecRecord): SpecVersion => definitionOf({}, record)
/** On the computer that has the Spec. */
function write(id: number, line: Omit<Line, 'id' | 'actor' | 'via' | 'computer'> & Partial<Doer>): void {
  const holder = computers.of(specItem(id))
  kept.get(id)!.lines.unshift({ id: `change-${++count}`, ...doer, computer: holder ? { id: holder, name: computers.name(holder) } : null, ...line })
}
const linesOf = (id: number): HistoryLine[] => {
  const now = JSON.stringify(saidBy(specWorld.get(id)!)), lines = kept.get(id)?.lines ?? [], current = lines.find(({ said }) => JSON.stringify(said) === now)?.id
  return lines.map(({ said, ...line }) => ({ ...line, kept: !!said, current: line.id === current }))
}

function stepOf(id: number, change: string, asNew: boolean): { way: BringBackWay; line: HistoryLine; version: SpecVersion; apply: (record: SpecRecord, now: string) => SpecRecord } {
  const record = specWorld.get(id)!, line = linesOf(id).find((item) => item.id === change), version = kept.get(id)?.lines.find((item) => item.id === change)?.said
  if (!line || !version) throw new SpecRecordError('unknown-version', 'What the Spec said then is not kept here.')
  const way = asNew || record.state === 'closed' || record.state === 'discarded' ? 'new' : record.state === 'intent' ? 'intent' : 'amendments'
  if (way === 'amendments') return { way, line, version, apply: (current, now) => {
    if (current.state === 'building') throw new SpecRecordError('being-built', 'It is being built. Stop the build first.')
    if (!version.criteria?.length) throw new SpecRecordError('nothing-to-bring-back', 'It had no criteria then.')
    return criteriaSteps(activeCriteria(current), version.criteria, MOST_CRITERIA).reduce((next, step) => amend(next, { ...step, reason: `Back to the version of ${line.at.slice(0, 16).replace('T', ' ')} UTC.`, by: 'person' }, current.mode ?? 'live', now).record, current)
  } }
  const { title, problem = '', outcome = '', constraints = [], outOfScope = [], openQuestions = [], repositories = [], criteria = [] } = version
  return { way, line, version, apply: (current, now) => {
    const known = new Set(way === 'new' ? [] : current.criteria.map((criterion) => criterion.id))
    return proposeIntent(current, { title, problem, outcome, constraints, outOfScope, openQuestions, repositoryIds: repositories, criteria: criteria.map(({ id: own, text, kind }) => ({ ...(known.has(own) ? { id: own } : {}), text, kind })) }, 'person', now)
  } }
}

export const historyWorld = {
  reset(records: readonly SpecRecord[]): void {
    kept.clear(); doer = AGENT; count = 0
    for (const record of records) { kept.set(record.id, { record, lines: [] }); write(record.id, { at: record.updatedAt, actor: 'unknown', op: 'baseline', changed: [], said: saidBy(record) }) }
  },
  /** What is done meanwhile is the person's: from the screen, or by an order that another computer carries out. */
  asPerson: <T>(act: () => T, via: 'app' | 'order' = 'app'): T => as({ actor: 'person', via }, act),
  /** What follows by itself from what somebody did. */
  asSpecrails: <T>(act: () => T): T => as(SPECRAILS, act),
  follow(record: SpecRecord): void {
    const before = kept.get(record.id)?.record, said = saidBy(record), at = new Date().toISOString()
    if (!before) { kept.set(record.id, { record, lines: [] }); write(record.id, { at, op: 'created', changed: [], said }); return }
    kept.get(record.id)!.record = record
    const what = whatHappened(before, record), changed = changedFields(saidBy(before), said)
    if (what || changed.length) write(record.id, { at, op: what?.op ?? 'edited', changed: what?.changed ?? changed, ...(what?.ref ? { ref: what.ref } : {}), ...(changed.length ? { said } : {}) })
  },
  view: (id: number): HistoryView => { const changes = linesOf(id); return { changes, total: changes.length, older: 0, unexplained: false, next: null } },
  preview(id: number, change: string, asNew: boolean): BringBackPreview {
    const { way, line, version, apply } = stepOf(id, change, asNew), record = specWorld.get(id)!, now = saidBy(record), at = new Date().toISOString()
    let after = now, refused: BringBackPreview['refused']
    try {
      after = saidBy(apply(way === 'new' ? newIntent(0, at) : record, at))
      if (way !== 'new' && !differingFields(now, after).length) refused = { code: 'nothing-to-bring-back', detail: 'The Spec already says that.' }
    } catch (error) { if (!(error instanceof SpecRecordError)) throw error; refused = { code: error.code, detail: error.message } }
    const changes: DefinitionField[] = way === 'new' ? changedFields(null, after) : differingFields(now, after)
    return { way, line, version, now, after, differs: differingFields(version, now), changes, stays: differingFields(version, after), expect: demoHash(JSON.stringify([way, record.state, now])), jira: [], ...(refused ? { refused } : {}) }
  },
  /** `add`: puts a new Intent on the board, with the number `free`. */
  bringBack(id: number, change: string, expect: string, asNew: boolean, free: number, add: (record: SpecRecord) => void): { way: BringBackWay; id: number } {
    const { way, refused, expect: mark } = historyWorld.preview(id, change, asNew), { apply } = stepOf(id, change, asNew)
    if (mark !== expect) throw new SpecRecordError('changed-since', 'The Spec changed after you looked.')
    if (refused) throw new SpecRecordError(refused.code as SpecRecordError['code'], refused.detail)
    if (way === 'new') {
      const now = new Date().toISOString()
      add(apply(newIntent(free, now), now))
      return { way, id: free }
    }
    specWorld.change(id, apply)
    Object.assign(kept.get(id)!.lines[0]!, { op: 'brought_back', ref: change })
    return { way, id }
  },
  forget(id: number, change: string): void {
    const said = JSON.stringify(kept.get(id)?.lines.find((line) => line.id === change)?.said)
    if (!said) throw new SpecRecordError('unknown-version', 'What the Spec said then is not kept here.')
    for (const line of kept.get(id)!.lines) if (JSON.stringify(line.said) === said) { delete line.said; line.forgotten = true }
  },
  clear(id: number): void {
    kept.set(id, { record: specWorld.get(id)!, lines: [] })
    write(id, { at: new Date().toISOString(), op: 'cleared', changed: [] })
  },
}

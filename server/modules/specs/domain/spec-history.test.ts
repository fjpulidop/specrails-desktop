import { describe, expect, it } from 'vitest'
import { canonical, changedFields, criteriaSteps, definitionOf, differingFields, keptEntries, readComputerName, readDefinition, readHistoryEntry, readTime, whatHappened, type SpecDefinition } from './spec-history'
import { agree, changeIntentPart, closeReading, defineIntent, reopenIntent } from './intent-card'
import { MOST_CRITERIA, activeCriteria, amend, decideAmendment, newIntent, proposeIntent, recordDecision, setRule, type SpecRecord } from './spec-record'

const AT = '2026-12-20T10:00:00.000Z', ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const criterion = (id: string, text: string, kind: 'checkable' | 'judgement' = 'checkable') => ({ id, text, kind })

describe('what a Spec says', () => {
  const record = proposeIntent(newIntent(1, AT), { title: 'T', problem: 'P', criteria: [{ text: 'One.' }], repositoryIds: ['api'] }, 'agent', AT)
  it('is its record and what only the card has, never how its work goes', () => {
    expect(definitionOf({ title: 'Card', description: 'Body', status: 'todo', priority: 'high', labels: ['a'], assignee: ' ', repositoryIds: ['web'], metadata: { secret: 1 }, jira_key: 'A-1' }, record))
      .toEqual({ title: 'T', problem: 'P', criteria: [criterion('C1', 'One.')], repositories: ['api'], priority: 'high', labels: ['a'] })
  })
  it('is also how each criterion is shown, what was decided, how it will be seen and what to be careful with, never what was offered nor how it was read', () => {
    const defined = defineIntent(record, {
      keep: true, criteria: [{ id: 'C1', text: 'One.', shown: 'A test' }], openQuestions: [{ question: 'Q', options: [{ text: 'A', recommended: true, criteria: [{ text: 'Two.' }] }, { text: 'B' }], changes: 'x' }], decisions: [{ text: 'Keep it', reason: 'why', otherwise: 'Drop it' }, { text: 'It is a file', reason: 'It travels' }],
      seeing: 'Open it', completes: 'The rest later', later: ['Import them, once they go out'], careful: ['Money'], found: { places: [{ path: 'a.ts', why: 'x' }] }, small: true,
    }, 'agent', AT)
    const said = { title: 'T', problem: 'P', criteria: [{ ...criterion('C1', 'One.'), shown: 'A test' }], openQuestions: [{ question: 'Q' }], decisions: [{ text: 'Keep it', reason: 'why' }, { text: 'It is a file', reason: 'It travels' }], seeing: 'Open it', completes: 'The rest later', later: ['Import them, once they go out'], careful: ['Money'], repositories: ['api'] }
    expect(definitionOf({ title: 'Card' }, defined)).toEqual(said)
    expect(definitionOf({ title: 'Card' }, closeReading(defined, text => text, AT))).toEqual(said)
    expect(readDefinition(JSON.parse(JSON.stringify(said)))).toEqual(said)
    const turned = changeIntentPart(changeIntentPart(defined, { decision: 'D1', turn: true }, AT), { question: 0, option: 0 }, AT)
    expect(definitionOf({}, turned)).toMatchObject({ openQuestions: [{ question: 'Q', answer: 'A' }], decisions: [{ text: 'Drop it' }, { text: 'It is a file' }], criteria: [{ id: 'C1' }, { id: 'C2', text: 'Two.' }] })
  })
  it('says what holds now of what was agreed: what took its place since, not what it replaced', () => {
    const agreed: SpecRecord = { ...record, state: 'building', mode: 'alone', decisions: [{ id: 'D1', text: 'Keep it', reason: 'why', at: AT, by: 'agent', defining: true }], counters: { ...record.counters, D: 1 } }
    const apart = recordDecision(agreed, { text: 'Named by its date', reason: 'Two in a day', by: 'agent' }, AT).record
    const first = recordDecision(apart, { text: 'Drop it', reason: 'It is empty', by: 'agent', replaces: ['D1'] }, AT).record
    expect(definitionOf({}, first).decisions).toEqual([{ text: 'Drop it', reason: 'It is empty' }])
    expect(definitionOf({}, recordDecision(first, { text: 'Fold it', reason: 'They may want it back', by: 'agent', replaces: ['D3'] }, AT).record).decisions).toEqual([{ text: 'Fold it', reason: 'They may want it back' }])
  })
  it('one that says nothing of that is the same it was before there could be any', () => {
    const old = { ...record, openQuestions: [{ question: 'Q', answer: 'A' }, { question: 'R', delegated: true as const }], decisions: [{ id: 'D1', text: 'Taken while building', reason: 'r', at: AT, by: 'agent' as const }] }
    expect(canonical(definitionOf({}, old))).toBe('{"criteria":[{"id":"C1","kind":"checkable","text":"One."}],"openQuestions":[{"answer":"A","question":"Q"},{"delegated":true,"question":"R"}],"problem":"P","repositories":["api"],"title":"T"}')
  })
  it('is the text of the card while it has no record', () => {
    expect(definitionOf({ title: 'Card', description: 'Body', labels: [], repositoryIds: ['web'] })).toEqual({ title: 'Card', description: 'Body', repositories: ['web'] })
  })
  it('is the same whatever the order, and empty is the same as missing', () => {
    expect(canonical({ b: [1, { d: 1, c: undefined }], a: null })).toBe('{"a":null,"b":[1,{"d":1}]}')
    expect(changedFields({ title: 'T', labels: ['a'] }, { labels: ['a'], title: 'T' })).toEqual([])
    expect(changedFields(null, { title: '' })).toEqual([])
    expect(changedFields({ title: 'T', labels: ['a'] }, { title: 'U', problem: 'P' })).toEqual(['title', 'problem', 'labels'])
  })
})

describe('what happened to it', () => {
  const saved: SpecRecord = { ...proposeIntent(newIntent(1, AT), { title: 'T', criteria: [{ text: 'One.' }, { text: 'Two.' }] }, 'person', AT), state: 'saved' }
  it('is said by its state, its rules, its reviews and its amendments', () => {
    expect(whatHappened({ ...saved, state: 'intent' }, saved)).toEqual({ op: 'saved' })
    expect(whatHappened(saved, { ...saved, state: 'building' })).toEqual({ op: 'started' })
    expect(whatHappened({ ...saved, state: 'discarded' }, saved)).toEqual({ op: 'reopened' })
    expect(whatHappened({ ...saved, state: 'delivered' }, { ...saved, state: 'closed' })).toEqual({ op: 'closed' })
    expect(whatHappened(saved, setRule(saved, 'keepTheBar', false, AT))).toEqual({ op: 'rules', changed: ['keepTheBar'] })
    expect(whatHappened(saved, { ...saved, reviews: [{ round: 2, kind: 'full', at: AT, candidateHash: 'h', approved: true, summary: '' }] })).toEqual({ op: 'reviewed', ref: '2' })
    const asked = amend(saved, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'agent' }, 'live', AT).record
    expect(whatHappened(saved, asked)).toBeNull()
    expect(whatHappened(asked, decideAmendment(asked, 'A1', true, AT))).toEqual({ op: 'amended', ref: 'A1' })
    expect(whatHappened(asked, decideAmendment(asked, 'A1', false, AT))).toBeNull()
  })
  it('says that it was saved when the person agrees to it, and that it is open again when they undo that', () => {
    const intent = closeReading({ ...proposeIntent(newIntent(1, AT), { title: 'T', problem: 'P', outcome: 'O', criteria: [{ text: 'One.' }] }, 'agent', AT), readerSeen: { body: '', criteria: {}, fullAt: AT } }, text => text, AT), agreed = agree(intent, { then: 'live', via: 'app' }, AT)
    expect(whatHappened(intent, agreed)).toEqual({ op: 'saved' })
    expect(whatHappened(agreed, reopenIntent(agreed, AT))).toEqual({ op: 'reopened' })
  })
  it('differs in what who reads it would see: not in the number of a criterion, nor in a reason only one of them has', () => {
    const one: SpecDefinition = { title: 'T', criteria: [criterion('C1', 'One.')], decisions: [{ text: 'A', reason: 'why' }] }
    expect(differingFields(one, { title: 'T', criteria: [criterion('C7', 'One.')], decisions: [{ text: 'A' }] })).toEqual([])
    expect(differingFields(one, { title: 'T', criteria: [{ ...criterion('C1', 'One.'), shown: 'A test' }], decisions: [{ text: 'A', reason: 'another' }], seeing: 'x' })).toEqual(['criteria', 'decisions', 'seeing'])
    expect(differingFields(one, { title: 'T', criteria: one.criteria! })).toEqual(['decisions'])
  })
})

describe('what is kept of too many', () => {
  it('is how it began, how it was saved and the newest', () => {
    const entries = Array.from({ length: 10 }, (_, n) => ({ n, op: n === 4 ? 'saved' as const : 'edited' as const, defines: n > 0 }))
    expect(keptEntries(entries, 5).map(({ n }) => n)).toEqual([1, 4, 7, 8, 9])
    expect(keptEntries(entries, 10)).toEqual(entries)
    expect(keptEntries(entries, 1).map(({ n }) => n)).toEqual([9])
  })
})

describe('what arrives from another computer', () => {
  const entry = { id: ID, at: AT, actor: 'person', via: 'app', op: 'edited', changed: ['title'], content: { title: 'T' } }
  it('is read when it has the shape of an entry, and only what is known of it', () => {
    expect(readHistoryEntry({ ...entry, extra: 1, content: { title: 'T', state: 'saved', rules: { machine: 'open' }, __proto__: { x: 1 } } })).toEqual(entry)
    expect(readHistoryEntry({ ...entry, actor: 'root', via: 'moon', op: 'exploded' })).toMatchObject({ actor: 'unknown', via: 'app', op: 'edited' })
    expect(readHistoryEntry({ ...entry, forgotten: true })).toEqual({ id: ID, at: AT, actor: 'person', via: 'app', op: 'edited', changed: ['title'], forgotten: true })
    expect(readHistoryEntry({ ...entry, ref: 'x'.repeat(81), from: '../../etc' })).toEqual(entry)
  })
  it.each([
    ['no entry', null], ['a list', []], ['another id', { ...entry, id: '../x' }], ['no time', { ...entry, at: 'yesterday' }], ['a time that is not text', { ...entry, at: 1 }], ['fields that are not text', { ...entry, changed: [1] }], ['too many fields', { ...entry, changed: Array(501).fill('a') }],
    ['content without a title', { ...entry, content: {} }], ['a title that is not text', { ...entry, content: { title: { html: 1 } } }], ['criteria of another shape', { ...entry, content: { title: 'T', criteria: [{ id: 'C1' }] } }],
    ['how it is shown that is not text', { ...entry, content: { title: 'T', criteria: [{ id: 'C1', text: 'One.', shown: {} }] } }], ['decisions of another shape', { ...entry, content: { title: 'T', decisions: [{ reason: 'r' }] } }], ['a reason that is not text', { ...entry, content: { title: 'T', decisions: [{ text: 'A', reason: [] }] } }], ['cares that are not lines', { ...entry, content: { title: 'T', careful: [{}] } }],
    ['too long a text', { ...entry, content: { title: 'T', problem: 'x'.repeat(1_000_001) } }], ['too many labels', { ...entry, content: { title: 'T', labels: Array(501).fill('a') } }], ['an old intent of another shape', { ...entry, content: { title: 'T', intent: { problem: 'P' } } }],
  ])('is not believed with %s', (_what, value) => { expect(readHistoryEntry(value)).toBeNull() })
  it('names a computer in one short line, whatever it calls itself', () => {
    expect(readComputerName('  Mac\u202Eevil\n<b>\u200B ')).toBe('Macevil<b>')
    expect(readComputerName('x'.repeat(200))).toHaveLength(80)
    expect(readComputerName({})).toBe('')
  })
  it('has a time as this app writes them', () => {
    expect(readTime('2026-12-20T11:00:00+01:00')).toBe(AT)
    expect(readTime('x'.repeat(50))).toBeNull()
  })
  it('keeps every field a Spec can say', () => {
    const whole: SpecDefinition = { title: 'T', description: 'D', problem: 'P', outcome: 'O', criteria: [criterion('C1', 'One.', 'judgement')], constraints: ['c'], outOfScope: ['o'], openQuestions: [{ question: 'q', answer: 'a' }, { question: 'r', delegated: true }], repositories: ['r'], priority: 'high', labels: ['l'], assignee: 'me', nonGoals: ['n'],
      intent: { problem: 'P', outcome: 'O', successSignals: ['s'], affects: ['a'], constraints: ['c'], openQuestions: [], hypothesis: 'h' } }
    expect(readDefinition(JSON.parse(JSON.stringify(whole)))).toEqual(whole)
  })
})

describe('going back to other criteria', () => {
  /** Does the steps as the person would, one after another. */
  const after = (record: SpecRecord, version: ReturnType<typeof criterion>[]) => activeCriteria(criteriaSteps(activeCriteria(record), version, MOST_CRITERIA).reduce((now, step) => amend(now, { ...step, reason: 'r', by: 'person' }, 'live', AT).record, record)).map(({ text, kind }) => [text, kind])
  const spec = (texts: string[]): SpecRecord => ({ ...proposeIntent(newIntent(1, AT), { title: 'T', criteria: texts.map(text => ({ text })) }, 'person', AT), state: 'saved' })
  it('changes, adds and retires what it takes, and nothing else', () => {
    expect(criteriaSteps([criterion('C1', 'One.'), criterion('C3', 'Three.')], [criterion('C1', 'One!'), criterion('C2', 'Two.')], 40)).toEqual([{ change: 'changed', criterionId: 'C1', text: 'One!', kind: 'checkable' }, { change: 'added', text: 'Two.', kind: 'checkable' }, { change: 'retired', criterionId: 'C3' }])
    expect(criteriaSteps([criterion('C1', 'One.'), criterion('C3', 'Two.')], [criterion('C1', 'One.'), criterion('C2', 'Two.')], 40)).toEqual([])
    expect(criteriaSteps([criterion('C1', 'One.')], [criterion('C1', 'One.', 'judgement')], 40)).toEqual([{ change: 'changed', criterionId: 'C1', text: 'One.', kind: 'judgement' }])
    // How it was shown comes back with it; one that said nothing of it takes nothing away.
    const shown = { ...criterion('C1', 'One.'), shown: 'A test' }
    expect(criteriaSteps([criterion('C1', 'One.')], [shown, { ...criterion('C2', 'Two.'), shown: 'By hand' }], 40)).toEqual([{ change: 'changed', criterionId: 'C1', text: 'One.', kind: 'checkable', shown: 'A test' }, { change: 'added', text: 'Two.', kind: 'checkable', shown: 'By hand' }])
    expect(criteriaSteps([shown], [criterion('C1', 'One.')], 40)).toEqual([])
  })
  it('never leaves it without criteria, nor with more than it can have', () => {
    const many = Array.from({ length: MOST_CRITERIA }, (_, n) => `New ${n}`), other = Array.from({ length: MOST_CRITERIA }, (_, n) => criterion(`C${n + 100}`, `Old ${n}`))
    expect(after(spec(many), other)).toEqual(other.map(({ text, kind }) => [text, kind]))
    expect(after(spec(['Only.']), [criterion('C9', 'Another.')])).toEqual([['Another.', 'checkable']])
  })
})

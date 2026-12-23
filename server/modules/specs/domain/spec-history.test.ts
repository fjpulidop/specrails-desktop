import { describe, expect, it } from 'vitest'
import { canonical, changedFields, criteriaSteps, definitionOf, keptEntries, readComputerName, readDefinition, readHistoryEntry, readTime, whatHappened, type SpecDefinition } from './spec-history'
import { MOST_CRITERIA, activeCriteria, amend, decideAmendment, newIntent, proposeIntent, setRule, type SpecRecord } from './spec-record'

const AT = '2026-12-20T10:00:00.000Z', ID = '0f8fad5b-d9cb-469f-a165-70867728950e'
const criterion = (id: string, text: string, kind: 'checkable' | 'judgement' = 'checkable') => ({ id, text, kind })

describe('what a Spec says', () => {
  const record = proposeIntent(newIntent(1, AT), { title: 'T', problem: 'P', criteria: [{ text: 'One.' }], repositoryIds: ['api'] }, 'agent', AT)
  it('is its record and what only the card has, never how its work goes', () => {
    expect(definitionOf({ title: 'Card', description: 'Body', status: 'todo', priority: 'high', labels: ['a'], assignee: ' ', repositoryIds: ['web'], metadata: { secret: 1 }, jira_key: 'A-1' }, record))
      .toEqual({ title: 'T', problem: 'P', criteria: [criterion('C1', 'One.')], repositories: ['api'], priority: 'high', labels: ['a'] })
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
  })
  it('never leaves it without criteria, nor with more than it can have', () => {
    const many = Array.from({ length: MOST_CRITERIA }, (_, n) => `New ${n}`), other = Array.from({ length: MOST_CRITERIA }, (_, n) => criterion(`C${n + 100}`, `Old ${n}`))
    expect(after(spec(many), other)).toEqual(other.map(({ text, kind }) => [text, kind]))
    expect(after(spec(['Only.']), [criterion('C9', 'Another.')])).toEqual([['Another.', 'checkable']])
  })
})

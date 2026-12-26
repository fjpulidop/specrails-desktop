import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterAll, describe, expect, it } from 'vitest'
import {
  acceptCriteria, amend, applyReaderPass, applyReview, boardStatus, closeSpec, decideAmendment, discardSpec, dismissMark, markDelivered, markProofsPassed, proposeIntent, recordDecision, registerProof,
  saveSpec, setRule, SpecRecordError, startBuilding, stopBuilding, type SpecRecord,
} from '../../specs/domain/spec-record'
import { agree, beginReading, changeIntentPart, closeReading, defineIntent, questionsToKeep, reopenIntent } from '../../specs/domain/intent-card'
import type { SpecChain } from '../../specs/domain/spec-chain'
import { readSpecRecord, writeSpecRecord, writeStoredRecord, type StoredRecord } from '../../specs/runtime/spec-record-store'
import type { Ticket } from '../../specs/runtime/ticket-store'
import type { Json, JsonObject, MergeConflict, MergeResult } from './contract'
import { canChoose, chainsWithoutRepeats, changedCriterion, chooseOther, mergeDocument, sameContent, takeTheirs, valueAt } from './merge'

const at = (minute: number): string => new Date(Date.UTC(2026, 11, 20, 9, minute)).toISOString()
const json = (value: unknown): Json => JSON.parse(JSON.stringify(value)) as Json
/** The document as code reads it, for the expectations. */
interface Doc { uid: string; card: Ticket; record: SpecRecord; trashedAt?: string; rail?: JsonObject; texts?: Record<string, string>; sketch?: { html: string } }
const doc = (value: Json): Doc => value as unknown as Doc
const hash = (text: string): string => `seen-${[...text].reduce((sum, letter) => (sum * 31 + letter.charCodeAt(0)) % 1_000_003, 7)}`

// ── A Spec of a bakery's web shop ──────────────────────────────────────────────────────────

const intent: SpecRecord = {
  schemaVersion: 1, id: 16, state: 'intent', title: 'Pick-up slots at checkout', problem: 'People arrive before their bread is out of the oven.', outcome: 'Every order says when it can be picked up.',
  criteria: [
    { id: 'C1', text: 'Checkout offers the next six half-hour slots', kind: 'checkable', accepted: true, proposedBy: 'agent' },
    { id: 'C2', text: 'A full slot cannot be chosen', kind: 'checkable', accepted: false, proposedBy: 'agent' },
    { id: 'C4', text: 'The choice of slot is easy to understand', kind: 'judgement', accepted: true, proposedBy: 'person' },
  ],
  constraints: ['No new payment provider', 'Works without JavaScript'], outOfScope: ['Home delivery'], repositoryIds: ['repo-shop'],
  openQuestions: [{ question: 'How many orders fit in a slot?' }, { question: 'Can a slot be changed later?', delegated: true }],
  marks: [
    { id: 'M1', about: 'criterion', criterionId: 'C2', text: 'It does not say what full means', state: 'open', at: at(3) },
    { id: 'M2', about: 'coverage', text: 'Nothing covers the opening hours', suggestion: 'Slots are only offered while the shop is open', asWritten: true, state: 'open', at: at(3) },
  ],
  readerSeen: { body: 'b1', criteria: { C1: 'c1', C2: 'c2', C4: 'c4' }, fullAt: at(3) },
  decisions: [], amendments: [], proofs: [], findings: [], reviews: [], rules: {}, ruleChanges: [], counters: { C: 4, D: 0, A: 0, R: 0, M: 2 }, createdAt: at(0), updatedAt: at(5),
}
const building: SpecRecord = {
  ...intent, state: 'building', mode: 'alone', savedAt: at(10), criteria: intent.criteria.map(criterion => ({ ...criterion, accepted: true })), openQuestions: [{ question: 'How many orders fit in a slot?', answer: 'Eight' }],
  marks: intent.marks.map(mark => ({ ...mark, state: 'dismissed' as const, dismissedAt: at(9) })),
  decisions: [{ id: 'D1', text: 'Slots are computed on the server', reason: 'The clock of a phone may be wrong', at: at(12), by: 'agent', criteria: ['C1'] }],
  amendments: [{ id: 'A1', change: 'changed', criterionId: 'C2', before: 'A full slot cannot be chosen', after: 'A slot with eight orders cannot be chosen', reason: 'Full had no number', at: at(13), by: 'agent', state: 'pending' }],
  proofs: [
    { criterionId: 'C1', kind: 'test', command: { repositoryId: 'repo-shop', command: 'npm', args: ['test', '--', 'slots'] }, registeredAt: at(14), passedOn: 'tree-1', passedAt: at(15) },
    { criterionId: 'C4', kind: 'note', note: 'Open the checkout on a phone', registeredAt: at(14) },
  ],
  findings: [{ id: 'R1', blocking: true, about: 'criterion', ref: 'C1', text: 'The sixth slot is missing at midnight', file: 'src/slots.ts', line: 40, state: 'open', openedIn: 1 }],
  reviews: [{ round: 1, kind: 'full', at: at(16), candidateHash: 'tree-1', approved: false, summary: 'One defect', reviewer: 'codex' }],
  rules: { budget: { minutes: 120, spendUsd: null }, noProgress: { warnAt: 3, stopAt: 6 } }, ruleChanges: [{ at: at(11), rule: 'budget', value: { minutes: 120, spendUsd: null } }],
  counters: { C: 4, D: 1, A: 1, R: 1, M: 2 }, updatedAt: at(16),
}
const card: Ticket = {
  id: 16, title: intent.title, description: 'As its record says', status: 'draft', priority: 'medium', labels: ['shop', 'checkout'], assignee: null, prerequisites: [12], metadata: { area: 'checkout', effort_level: 'medium' },
  comments: [{ id: 1, body: 'Asked for by the shop in Vic', created_at: at(1), created_by: 'user' }], origin_conversation_id: null, is_epic: false, parent_epic_id: null, execution_order: null, short_summary: null,
  created_at: at(0), updated_at: at(5), created_by: 'user', source: 'manual', repositoryIds: ['repo-shop'], nonGoals: ['Home delivery'],
  addenda: [{ id: '5f0c1a', version: 1, kind: 'note', title: 'From the shop', body: 'Sundays close at two', status: 'open', hash: 'h1', created_at: at(2), updated_at: at(2), created_by: 'user', origin_conversation_id: null, run_id: null, applied_at: null }],
} as unknown as Ticket
const document = (record: SpecRecord | undefined, over: Partial<Doc> = {}): Json => json({ uid: 'spec-7d1e', card: { ...card, status: record ? boardStatus(record.state) : 'draft' }, ...(record ? { record } : {}), rail: { phase: 'building', step: 2 }, texts: { 'legacy-description.md': 'Slots!' }, ...over } satisfies Partial<Doc>)

/** The same document with something changed in it. */
const edited = (from: Json, change: (draft: Doc) => void): Json => { const draft = structuredClone(from); change(doc(draft)); return json(draft) }
const record = (from: Json, change: (draft: SpecRecord) => void): Json => edited(from, draft => { change(draft.record); draft.record.updatedAt = at(30) })
const INTENT = document(intent), BUILDING = document(building)
const places = (result: MergeResult): string[] => result.conflicts.map(conflict => conflict.path.join('/'))
/** What is stored is the conflict as JSON. */
const choose = (result: MergeResult, index = 0): Doc => doc(chooseOther(result.content, json(result.conflicts[index]) as unknown as MergeConflict))
const choosable = (result: MergeResult): boolean[] => result.conflicts.map(conflict => canChoose(result.content, json(conflict) as unknown as MergeConflict))
const spec = (base: Json, mine: Json, theirs: Json): { result: MergeResult; merged: Doc } => { const result = mergeDocument('spec', base, mine, theirs); return { result, merged: doc(result.content) } }

describe('the same content', () => {
  it('does not depend on the order of the keys, and a key without a value is not there', () => {
    expect(sameContent({ a: 1, b: { c: [1, { d: null }] } }, { b: { c: [1, { d: null }] }, a: 1 })).toBe(true)
    expect(sameContent({ a: 1, b: undefined } as unknown as Json, { a: 1 })).toBe(true)
    expect(sameContent({ a: null }, {})).toBe(false)
    expect(sameContent([1, 2], [2, 1])).toBe(false)
    expect(sameContent([], {})).toBe(false)
    expect(sameContent(null, undefined)).toBe(false)
    expect(sameContent({ a: 1 }, { b: 1 })).toBe(false)
    expect(sameContent({}, { toString: 'x' })).toBe(false)
  })
})

describe('a whole document', () => {
  const changed = record(BUILDING, draft => { draft.title = 'Slots' })
  it('is deleted when the other side left it as it was, and stays when it was changed', () => {
    expect(mergeDocument('spec', BUILDING, null, BUILDING)).toEqual({ content: null, conflicts: [] })
    expect(mergeDocument('spec', BUILDING, BUILDING, null)).toEqual({ content: null, conflicts: [] })
    expect(mergeDocument('spec', BUILDING, null, null)).toEqual({ content: null, conflicts: [] })
    const here = mergeDocument('spec', BUILDING, changed, null), there = mergeDocument('spec', BUILDING, null, changed)
    expect(here).toEqual({ content: changed, conflicts: [{ path: [], kept: 'mine', base: BUILDING, mine: changed, theirs: null }] })
    expect(there).toEqual({ content: changed, conflicts: [{ path: [], kept: 'theirs', base: BUILDING, mine: null, theirs: changed }] })
    expect(chooseOther(here.content, here.conflicts[0]!)).toBeNull()
    expect(chooseOther(there.content, there.conflicts[0]!)).toBeNull()
  })
  it('that only one side ever had is that one', () => {
    expect(mergeDocument('spec', undefined, undefined, BUILDING)).toEqual({ content: BUILDING, conflicts: [] })
    expect(mergeDocument('chain', undefined, { id: 'K1' }, null)).toEqual({ content: { id: 'K1' }, conflicts: [] })
    expect(mergeDocument('settings', undefined, undefined, undefined)).toEqual({ content: null, conflicts: [] })
  })
  it('of a Spec or a chain is never merged with one it has nothing in common with', () => {
    expect(() => mergeDocument('spec', undefined, BUILDING, INTENT)).toThrow(/spec/)
    expect(() => mergeDocument('spec', null, BUILDING, INTENT)).toThrow(/spec/)
    expect(() => mergeDocument('chain', undefined, { id: 'K1' }, { id: 'K1', name: 'x' })).toThrow(/chain/)
    expect(mergeDocument('spec', undefined, BUILDING, BUILDING)).toEqual({ content: BUILDING, conflicts: [] })
  })
  it('in the trash on one side and changed on the other stays out of it, and choosing the trash keeps what was written', () => {
    const trashed = edited(BUILDING, draft => { draft.trashedAt = at(40) }), wanted = edited(changed, draft => { delete draft.trashedAt })
    for (const [mine, theirs, kept] of [[trashed, changed, 'theirs'], [changed, trashed, 'mine']] as const) {
      const { result } = spec(BUILDING, mine, theirs)
      expect(result).toEqual({ content: wanted, conflicts: [{ path: [], kept, base: BUILDING, mine, theirs }] })
      expect(choose(result)).toEqual({ ...doc(wanted), trashedAt: at(40) })
    }
    expect(spec(BUILDING, trashed, BUILDING).merged.trashedAt).toBe(at(40))
    // Both threw it away, at different times: nobody disagrees.
    expect(spec(BUILDING, trashed, edited(BUILDING, draft => { draft.trashedAt = at(41) })).result).toEqual({ content: edited(BUILDING, draft => { draft.trashedAt = at(41) }), conflicts: [] })
    // Taken out of the trash here while something else changed there.
    const restored = spec(trashed, BUILDING, record(trashed, draft => { draft.title = 'Slots' }))
    expect(restored.merged.trashedAt).toBeUndefined()
    expect(restored.merged.record.title).toBe('Slots')
    expect(restored.result.conflicts).toEqual([])
  })
})

describe('the fields of a Spec', () => {
  it('come from the side that changed them, and what both changed keeps what is published', () => {
    const mine = edited(BUILDING, draft => { draft.card.priority = 'high'; draft.card.metadata.area = 'shop'; draft.card.assignee = 'marta'; draft.card.short_summary = 'Slots' })
    const theirs = edited(BUILDING, draft => { draft.card.priority = 'low'; draft.card.metadata.effort_level = 'high'; draft.card.assignee = 'marta'; draft.card.updated_at = at(50) })
    const { result, merged } = spec(BUILDING, mine, theirs)
    expect(merged.card).toMatchObject({ priority: 'low', assignee: 'marta', short_summary: 'Slots', metadata: { area: 'shop', effort_level: 'high' }, updated_at: at(50) })
    expect(result.conflicts).toEqual([{ path: ['card', 'priority'], kept: 'theirs', base: 'medium', mine: 'high', theirs: 'low' }])
    expect(choose(result).card).toEqual({ ...merged.card, priority: 'high' })
  })
  it('deleted on one side and changed on the other keep the change', () => {
    const without = edited(BUILDING, draft => { delete draft.card.metadata.area }), other = edited(BUILDING, draft => { draft.card.metadata.area = 'shop' })
    for (const [mine, theirs, kept] of [[without, other, 'theirs'], [other, without, 'mine']] as const) {
      const { result, merged } = spec(BUILDING, mine, theirs)
      expect(merged.card.metadata.area).toBe('shop')
      expect(result.conflicts).toMatchObject([{ path: ['card', 'metadata', 'area'], kept }])
      expect(choose(result).card.metadata).toEqual({ effort_level: 'medium' })
    }
  })
  it('that are nobody’s decision never collide: dates, identity, the rail, its texts', () => {
    const mine = edited(BUILDING, draft => { draft.uid = 'x'; draft.card.updated_at = at(60); draft.card.created_at = at(61); draft.record.updatedAt = at(20); draft.record.createdAt = at(1); draft.rail = { phase: 'here' }; draft.texts!['delivery.md'] = 'mine' })
    const theirs = edited(BUILDING, draft => { draft.card.updated_at = at(59); draft.record.updatedAt = at(21); draft.record.createdAt = at(2); draft.rail = { phase: 'there', step: 3 }; draft.texts = { 'legacy-description.md': 'theirs' } })
    const { result, merged } = spec(BUILDING, mine, theirs)
    expect(result.conflicts).toEqual([])
    expect(merged).toMatchObject({ uid: 'spec-7d1e', card: { updated_at: at(60), created_at: at(0) }, record: { updatedAt: at(21), createdAt: at(0) } })
    expect(merged.rail).toEqual({ phase: 'there', step: 3 })
    expect(merged.texts).toEqual({ 'legacy-description.md': 'theirs', 'delivery.md': 'mine' })
  })
  it('of the card that mirror the record follow it without colliding, and collide in a card without one', () => {
    const rename = (from: Json, title: string): Json => edited(from, draft => { draft.card.title = title; if (draft.record) draft.record.title = title })
    const both = spec(BUILDING, rename(BUILDING, 'Mine'), rename(BUILDING, 'Theirs'))
    expect(places(both.result)).toEqual(['record/title'])
    expect(both.merged.card.title).toBe('Theirs')
    expect(choose(both.result)).toMatchObject({ card: { title: 'Mine' }, record: { title: 'Mine' } })
    expect(spec(BUILDING, rename(BUILDING, 'Mine'), edited(BUILDING, draft => { draft.card.labels = [] })).merged.card).toMatchObject({ title: 'Mine', labels: [] })
    const plain = document(undefined)
    expect(places(spec(plain, rename(plain, 'Mine'), rename(plain, 'Theirs')).result)).toEqual(['card/title'])
  })
  it('of the card that were written on it by hand collide like any other', () => {
    const byHand = (title: string, from = BUILDING): Json => edited(from, draft => { draft.card.title = title; draft.card.description = `About ${title}` })
    for (const merge of [mergeDocument, takeTheirs]) {
      const both = merge('spec', BUILDING, byHand('Mine'), byHand('Theirs'))
      expect(both.conflicts).toMatchObject([{ path: ['card', 'title'], kept: 'theirs', mine: 'Mine' }, { path: ['card', 'description'], mine: 'About Mine' }])
      expect(choose(both).card.title).toBe('Mine')
    }
    const renamed = edited(BUILDING, draft => { draft.card.title = draft.record.title = 'Theirs' })
    expect(places(spec(BUILDING, byHand('Mine'), renamed).result)).toEqual(['card/title'])
    // Renamed in the Spec, and once more on the card.
    expect(places(spec(BUILDING, byHand('Mine', edited(BUILDING, draft => { draft.record.title = 'Before' })), renamed).result)).toEqual(['record/title', 'card/title'])
    expect(spec(BUILDING, byHand('Mine'), BUILDING).merged.card.title).toBe('Mine')
  })
  it('that a newer Specrails wrote are kept, and a date somebody chose collides', () => {
    const newer = (due: number, over: JsonObject): Json => edited(BUILDING, draft => { Object.assign(draft.card, { dueAt: at(due), ...over }); Object.assign(draft.record, { risks: [{ id: 'X1', ...over }], future: over }); Object.assign(draft.record.counters, { note: 'kept' }); Object.assign(draft, { later: over }) })
    const { result, merged } = spec(BUILDING, newer(50, { a: 1 }), newer(55, { b: 2 }))
    expect(places(result).sort()).toEqual(['card/dueAt', 'record/risks'])
    expect(merged).toMatchObject({ card: { dueAt: at(55), a: 1, b: 2 }, record: { future: { a: 1, b: 2 }, counters: { note: 'kept', C: 4 } }, later: { a: 1, b: 2 } })
    expect(choose(result, places(result).indexOf('card/dueAt'))).toMatchObject({ card: { dueAt: at(50) }, record: { counters: { note: 'kept' } } })
    expect(choose(result, places(result).indexOf('record/risks')).record).toMatchObject({ risks: [{ id: 'X1', a: 1 }], counters: { note: 'kept' } })
  })
  it('may have the names that every object has', () => {
    const odd = (text: string): Json => { const draft = structuredClone(BUILDING); doc(draft).card.metadata = JSON.parse(`{"__proto__":{"polluted":"${text}"},"constructor":{"prototype":{"polluted":"${text}"}}}`); return draft }
    const { result, merged } = spec(BUILDING, odd('mine'), odd('theirs'))
    expect(places(result)).toEqual(['card/metadata/__proto__/polluted', 'card/metadata/constructor/prototype/polluted'])
    expect(JSON.stringify(merged.card.metadata)).toContain('"__proto__":{"polluted":"theirs"}')
    expect(JSON.stringify(choose(result).card.metadata)).toContain('"__proto__":{"polluted":"mine"}')
    expect(({} as { polluted?: string }).polluted).toBeUndefined()
  })
})

describe('the lists of a Spec', () => {
  it('merge element by element, in the order they had', () => {
    const mine = record(INTENT, draft => { draft.criteria[1]!.text = 'A slot with eight orders cannot be chosen'; draft.criteria.push({ id: 'C5', text: 'The order email shows the slot', kind: 'checkable', accepted: true, proposedBy: 'person' }); draft.counters.C = 5 })
    const theirs = record(INTENT, draft => { draft.criteria[1]!.text = 'A slot is full at eight'; draft.criteria.splice(0, 1); draft.criteria.push({ id: 'C5', text: 'The kitchen sees the slots', kind: 'checkable', accepted: false, proposedBy: 'agent' }); draft.counters.C = 5 })
    const { result, merged } = spec(INTENT, mine, theirs)
    expect(merged.record.criteria.map(criterion => [criterion.id, criterion.text])).toEqual([['C2', 'A slot is full at eight'], ['C4', 'The choice of slot is easy to understand'], ['C5', 'The kitchen sees the slots'], ['C6', 'The order email shows the slot']])
    expect(merged.record.counters.C).toBe(6)
    expect(result.conflicts).toEqual([{ path: ['record', 'criteria', 'C2', 'text'], kept: 'theirs', base: 'A full slot cannot be chosen', mine: 'A slot with eight orders cannot be chosen', theirs: 'A slot is full at eight' }])
    expect(choose(result).record.criteria[0]).toMatchObject({ id: 'C2', text: 'A slot with eight orders cannot be chosen' })
  })
  it('keep a new order that only one side gave them', () => {
    const turned = (from: Json): Json => record(from, draft => { draft.criteria.reverse() }), added = record(INTENT, draft => { draft.criteria.push({ id: 'C5', text: 'New', kind: 'checkable', accepted: false, proposedBy: 'agent' }) })
    for (const [mine, theirs] of [[turned(INTENT), added], [added, turned(INTENT)]] as const) expect(spec(INTENT, mine, theirs).merged.record.criteria.map(criterion => criterion.id)).toEqual(['C4', 'C2', 'C1', 'C5'])
  })
  it('keep an element that one side changed and the other removed', () => {
    const without = record(INTENT, draft => { draft.criteria.splice(1, 1) }), reworded = record(INTENT, draft => { draft.criteria[1]!.text = 'Eight orders fill a slot' })
    const { result, merged } = spec(INTENT, without, reworded)
    expect(merged.record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C4'])
    expect(result.conflicts).toMatchObject([{ path: ['record', 'criteria', 'C2'], kept: 'theirs', mine: undefined }])
    expect(choose(result).record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C4'])
  })
  it('of lines and labels take what each side added and removed', () => {
    const mine = edited(INTENT, draft => { draft.record.constraints = ['Works without JavaScript', 'Loads in a second']; draft.card.labels = ['checkout', 'shop', 'bread']; draft.card.prerequisites = [] })
    const theirs = edited(INTENT, draft => { draft.record.constraints = ['No new payment provider', 'Works without JavaScript', 'Tested in Safari']; draft.card.labels = ['shop', 'spring']; draft.card.prerequisites = [12, 14]; delete draft.card.nonGoals })
    const { result, merged } = spec(INTENT, mine, theirs)
    expect(result.conflicts).toEqual([])
    expect(merged.record.constraints).toEqual(['Works without JavaScript', 'Loads in a second', 'Tested in Safari'])
    expect(merged.card).toMatchObject({ labels: ['shop', 'bread', 'spring'], prerequisites: [14] })
    expect(merged.card.nonGoals).toBeUndefined()
    // Only theirs changed the order: it stays, with what mine added.
    const turned = record(INTENT, draft => { draft.constraints.reverse() }), longer = record(INTENT, draft => { draft.constraints.push('Loads in a second') })
    for (const [mine, theirs] of [[turned, longer], [longer, turned]] as const) expect(spec(INTENT, mine, theirs).merged.record.constraints).toEqual(['Works without JavaScript', 'No new payment provider', 'Loads in a second'])
  })
  it('merge proofs by criterion, reviews by round, questions by what they ask and rule changes by when', () => {
    const mine = record(BUILDING, draft => {
      draft.proofs[0] = { ...draft.proofs[0]!, passedOn: 'tree-2', passedAt: at(31) }; draft.proofs.push({ criterionId: 'C2', kind: 'evidence', artifact: 'full-slot.png', registeredAt: at(31) })
      draft.reviews.push({ round: 2, kind: 'check', at: at(32), candidateHash: 'tree-2', approved: true, summary: 'Mine' })
      draft.rules.budget = { minutes: 200, spendUsd: null }; draft.ruleChanges.push({ at: at(33), rule: 'budget', value: { minutes: 200, spendUsd: null } }); draft.openQuestions[0]!.answer = 'Nine'
    })
    const theirs = record(BUILDING, draft => {
      draft.proofs[1] = { ...draft.proofs[1]!, note: 'Open it on a tablet' }; draft.reviews.push({ round: 2, kind: 'check', at: at(34), candidateHash: 'tree-3', approved: false, summary: 'Theirs' })
      draft.rules.budget = { minutes: 120, spendUsd: 20 }; draft.ruleChanges.push({ at: at(35), rule: 'budget', value: { minutes: 120, spendUsd: 20 } }); draft.openQuestions.push({ question: 'And on Sundays?', answer: 'Four' })
    })
    const { result, merged } = spec(BUILDING, mine, theirs)
    expect(merged.record.proofs).toMatchObject([{ criterionId: 'C1', passedOn: 'tree-2' }, { criterionId: 'C4', note: 'Open it on a tablet' }, { criterionId: 'C2', artifact: 'full-slot.png' }])
    expect(merged.record.rules.budget).toEqual({ minutes: 200, spendUsd: 20 })
    expect(merged.record.ruleChanges.map(change => change.at)).toEqual([at(11), at(35), at(33)])
    expect(merged.record.openQuestions).toEqual([{ question: 'How many orders fit in a slot?', answer: 'Nine' }, { question: 'And on Sundays?', answer: 'Four' }])
    expect(places(result)).toEqual(['record/reviews/2'])
    expect(choose(result).record.reviews[1]!.summary).toBe('Mine')
  })
  it('never make one answer, proof or limit out of two halves', () => {
    const mine = record(INTENT, draft => { draft.openQuestions[0] = { question: 'How many orders fit in a slot?', answer: 'Eight' }; draft.marks[0] = { ...draft.marks[0]!, state: 'dismissed', dismissedAt: at(31) }; draft.rules.noProgress = { warnAt: 5, stopAt: 9 } })
    const theirs = record(INTENT, draft => { draft.openQuestions[0] = { question: 'How many orders fit in a slot?', delegated: true }; draft.marks[0] = { ...draft.marks[0]!, state: 'resolved', answeredBy: 'C2' }; draft.rules.noProgress = { warnAt: 2, stopAt: 4 } })
    const { result, merged } = spec(INTENT, mine, theirs)
    expect(merged.record.openQuestions[0]).toEqual({ question: 'How many orders fit in a slot?', delegated: true })
    expect(merged.record.marks[0]).toEqual(doc(theirs).record.marks[0])
    expect(merged.record.rules.noProgress).toEqual({ warnAt: 2, stopAt: 4 })
    expect(places(result).sort()).toEqual(['record/marks/M1', 'record/openQuestions/How many orders fit in a slot?', 'record/rules/noProgress'])
    const index = places(result).indexOf('record/openQuestions/How many orders fit in a slot?')
    expect(choose(result, index).record.openQuestions[0]).toEqual({ question: 'How many orders fit in a slot?', answer: 'Eight' })
  })
  it('agree on what both did at different times', () => {
    const dismiss = (minute: number): Json => record(INTENT, draft => { draft.marks[1] = { ...draft.marks[1]!, state: 'dismissed', dismissedAt: at(minute) } })
    const { result, merged } = spec(INTENT, dismiss(31), dismiss(32))
    expect(result.conflicts).toEqual([])
    expect(merged.record.marks[1]!.dismissedAt).toBe(at(32))
  })
  it('keep both of a question written twice', () => {
    const twice = record(INTENT, draft => { draft.openQuestions.push({ question: 'How many orders fit in a slot?', answer: 'Asked again' }) })
    expect(spec(INTENT, twice, record(INTENT, draft => { draft.title = 'Slots' })).merged.record.openQuestions).toHaveLength(3)
    expect(spec(INTENT, twice, record(INTENT, draft => { draft.openQuestions.pop() })).merged.record.openQuestions.map(item => item.answer)).toEqual([undefined, 'Asked again'])
  })
})

describe('an acceptance', () => {
  const reworded = record(INTENT, draft => { draft.criteria[1]!.text = 'Eight orders fill a slot' }), accepted = record(INTENT, draft => { draft.criteria[1]!.accepted = true })
  it('does not reach words the person never read', () => {
    for (const [mine, theirs, kept] of [[reworded, accepted, 'mine'], [accepted, reworded, 'theirs']] as const) {
      const { result, merged } = spec(INTENT, mine, theirs)
      expect(merged.record.criteria[1]).toMatchObject({ text: 'Eight orders fill a slot', accepted: false })
      expect(result.conflicts).toMatchObject([{ path: ['record', 'criteria', 'C2', 'accepted'], kept }])
      expect(choose(result).record.criteria[1]).toMatchObject({ text: 'Eight orders fill a slot', accepted: true })
    }
  })
  it('stays with the wording that is kept', () => {
    const agent = record(INTENT, draft => { Object.assign(draft.criteria[2]!, { text: 'By the agent', accepted: false, proposedBy: 'agent' }) }), person = record(INTENT, draft => { draft.criteria[2]!.text = 'By the person' })
    const { result, merged } = spec(INTENT, agent, person)
    expect(merged.record.criteria[2]).toEqual({ id: 'C4', text: 'By the person', kind: 'judgement', accepted: true, proposedBy: 'person' })
    expect(places(result)).toEqual(['record/criteria/C4/text'])
    expect(spec(INTENT, person, agent).merged.record.criteria[2]).toEqual({ id: 'C4', text: 'By the agent', kind: 'judgement', accepted: false, proposedBy: 'agent' })
  })
})

describe('a proof', () => {
  const reworded = json({ ...doc(BUILDING), record: amend({ ...building, proofs: building.proofs.map(proof => ({ ...proof, passedOn: undefined, passedAt: undefined })) }, { change: 'changed', criterionId: 'C1', text: 'Checkout offers eight slots', reason: 'r', by: 'person' }, 'live', at(31)).record })
  const waiting = record(BUILDING, draft => { delete draft.proofs[0]!.passedOn; delete draft.proofs[0]!.passedAt }), passed = json({ ...doc(waiting), record: markProofsPassed(doc(waiting).record, ['C1'], 'tree-2', at(32)) })
  it('that passed for some words has to be shown again for others', () => {
    for (const [mine, theirs] of [[passed, reworded], [reworded, passed]] as const) {
      const { result, merged } = spec(waiting, mine, theirs)
      expect(merged.record.criteria[0]!.text).toBe('Checkout offers eight slots')
      expect(merged.record.proofs[0]).toEqual({ criterionId: 'C1', kind: 'test', command: building.proofs[0]!.command, registeredAt: at(14) })
      expect(result.conflicts).toEqual([])
    }
    expect(spec(waiting, passed, record(waiting, draft => { draft.title = 'x' })).merged.record.proofs[0]!.passedOn).toBe('tree-2')
  })
  it('nor is it taken for shown when it, or other words, are chosen', () => {
    const replaced = (from: Json, artifact: string): Json => json({ ...doc(from), record: markProofsPassed(registerProof(doc(from).record, { criterionId: 'C1', kind: 'evidence', artifact }, at(33)), ['C1'], 'tree-3', at(34)) })
    const both = mergeDocument('spec', waiting, replaced(waiting, 'mine.png'), replaced(reworded, 'theirs.png'))
    expect(places(both)).toEqual(['record/proofs/C1'])
    expect(doc(both.content).record.proofs.find(proof => proof.criterionId === 'C1')).toMatchObject({ artifact: 'theirs.png', passedOn: 'tree-3' })
    const chosen = choose(both).record.proofs.find(proof => proof.criterionId === 'C1')!
    expect(chosen.artifact).toBe('mine.png')
    expect(chosen.passedOn).toBeUndefined()
  })
  it('collides for what it is, not for the content it last passed on', () => {
    const on = (tree: string, minute: number): Json => json({ ...doc(BUILDING), record: markProofsPassed(building, ['C1'], tree, at(minute)) })
    const { result, merged } = spec(BUILDING, on('tree-2', 31), on('tree-3', 32))
    expect(result.conflicts).toEqual([])
    expect(merged.record.proofs[0]!.passedOn).toBe('tree-3')
  })
})

describe('a criterion that is retired', () => {
  const change = (from: SpecRecord, input: Parameters<typeof amend>[1], minute: number): Json => json({ ...doc(BUILDING), record: amend(from, input, 'live', at(minute)).record })
  const retired = (minute: number, reason = 'Too much'): Json => change(building, { change: 'retired', criterionId: 'C1', reason, by: 'person' }, minute)
  it('on both sides is nobody’s disagreement', () => {
    const { result, merged } = spec(BUILDING, retired(31), retired(32, 'Nobody asked'))
    expect(result.conflicts).toEqual([])
    expect(merged.record.criteria[0]!.retiredBy).toBe('A2')
    expect(merged.record.amendments.slice(1).map(amendment => [amendment.id, amendment.criterionId, amendment.reason])).toEqual([['A2', 'C1', 'Nobody asked'], ['A3', 'C1', 'Too much']])
  })
  it('on one side and written again on the other stays, with its proof, and choosing retires it', () => {
    const reworded = change(building, { change: 'changed', criterionId: 'C1', text: 'Checkout offers eight slots', reason: 'r', by: 'person' }, 32)
    for (const [mine, theirs, kept] of [[retired(31), reworded, 'theirs'], [reworded, retired(31), 'mine']] as const) {
      const { result, merged } = spec(BUILDING, mine, theirs)
      expect(merged.record.criteria[0]).toMatchObject({ id: 'C1', text: 'Checkout offers eight slots' })
      expect(merged.record.criteria[0]!.retiredBy).toBeUndefined()
      expect(merged.record.proofs.map(proof => proof.criterionId).sort()).toEqual(['C1', 'C4'])
      expect(result.conflicts).toMatchObject([{ path: ['record', 'criteria', 'C1', 'retiredBy'], kept }])
      expect(choose(result).record.criteria[0]!.retiredBy).toMatch(/^A[23]$/)
      expect(choose(result).record.proofs.map(proof => proof.criterionId)).toEqual(['C4'])
    }
    // One that only changed in something else is retired.
    expect(spec(BUILDING, retired(31), record(BUILDING, draft => { draft.title = 'x' })).merged.record.criteria[0]!.retiredBy).toBe('A2')
  })

  const without = (from: SpecRecord, id: string, minute: number): SpecRecord => amend(from, { change: 'retired', criterionId: id, reason: `No ${id}`, by: 'person' }, 'live', at(minute)).record
  const active = (from: SpecRecord): string[] => from.criteria.filter(criterion => !criterion.retiredBy).map(criterion => criterion.id)
  it('here, while it was still there in the cloud, has nothing left to decide once it is retired there too', () => {
    const here = retired(31), told = takeTheirs('spec', BUILDING, here, BUILDING), [one, amendment] = told.conflicts as [MergeConflict, MergeConflict]
    expect([one.path, amendment.path].map(path => path.join('/'))).toEqual(['record/criteria/C1/retiredBy', 'record/amendments/A2'])
    // By an amendment of its own, with the same number.
    const there = retired(32, 'Another reason')
    expect([sameContent(chooseOther(there, one), there), sameContent(chooseOther(there, amendment), there)]).toEqual([true, false])
  })
  it('is never the last one: when each side leaves another, the one retired last waits, whoever publishes first', () => {
    const two = without(building, 'C2', 20), base = document(two), first = document(without(two, 'C1', 31)), second = document(without(two, 'C4', 32))
    for (const [mine, theirs, kept] of [[first, second, 'mine'], [second, first, 'theirs']] as const) {
      const { result, merged } = spec(base, mine, theirs)
      expect(active(merged.record)).toEqual(['C4'])
      expect(merged.record.proofs.map(proof => proof.criterionId)).toEqual(['C4'])
      expect(result.conflicts).toMatchObject([{ path: ['record', 'criteria', 'C4', 'retiredBy'], kept }])
      expect(choosable(result)).toEqual([true])
      // Merged once more, and by a third computer that has none of it.
      expect(mergeDocument('spec', base, result.content, theirs).content).toEqual(result.content)
      expect(mergeDocument('spec', base, base, result.content)).toEqual({ content: result.content, conflicts: [] })
      // The app refuses it while it is the last one, and takes it once there is another.
      const asked = changedCriterion(result.content, json(choose(result)))!
      expect(asked).toEqual({ id: 'C4', change: 'retired', text: 'The choice of slot is easy to understand', kind: 'judgement' })
      expect(() => without(merged.record, asked.id, 40)).toThrow(SpecRecordError)
      const more = amend(merged.record, { change: 'added', text: 'Slots can be printed', reason: 'r', by: 'person' }, 'live', at(41)).record
      expect(active(without(more, asked.id, 42))).toEqual(['C5'])
    }
    // The three of them between both sides: only the last retirement waits.
    const all = [document(without(without(building, 'C1', 31), 'C4', 33)), document(without(building, 'C2', 32))] as const
    for (const [mine, theirs] of [all, [all[1], all[0]]] as const) expect(active(spec(BUILDING, mine, theirs).merged.record)).toEqual(['C4'])
  })
  it('nor are both sides’ criteria gone when each saved the Intent with another one', () => {
    const saved = (id: string): Json => record(INTENT, draft => { Object.assign(draft, { state: 'saved', savedAt: at(31), marks: [], openQuestions: [] }); draft.criteria = draft.criteria.filter(criterion => criterion.id === id) })
    for (const [mine, theirs, kept] of [[saved('C1'), saved('C4'), 'theirs'], [saved('C4'), saved('C1'), 'mine']] as const) {
      const { result, merged } = spec(INTENT, mine, theirs)
      expect(active(merged.record)).toEqual(['C4'])
      expect(result.conflicts).toMatchObject([{ path: ['record', 'criteria', 'C4'], kept }])
      expect(changedCriterion(result.content, json(choose(result)))).toMatchObject({ id: 'C4', change: 'retired' })
    }
    // An Intent may have none.
    const written = (id: string): Json => record(INTENT, draft => { draft.criteria = draft.criteria.filter(criterion => criterion.id !== id && criterion.id !== 'C2') })
    expect(spec(INTENT, written('C1'), written('C4'))).toMatchObject({ result: { conflicts: [] }, merged: { record: { criteria: [] } } })
  })
})

describe('the same number for two things', () => {
  const mine = edited(BUILDING, ({ record, card }) => {
    record.criteria.push({ id: 'C5', text: 'Mine', kind: 'checkable', accepted: true, proposedBy: 'person', retiredBy: 'A3' })
    record.openQuestions.push({ question: 'Mine?', answer: 'Less', options: [{ text: 'Less', drop: ['C5', 'D2'] }], took: { marks: ['M3'], criteria: [{ place: 4, was: { id: 'C5', text: 'Mine', kind: 'checkable', accepted: true, proposedBy: 'person' } }] } })
    record.amendments.push({ id: 'A2', change: 'added', criterionId: 'C5', after: 'Mine', reason: 'Mine', at: at(31), by: 'person', state: 'applied', decidedAt: at(31) }, { id: 'A3', change: 'retired', criterionId: 'C5', before: 'Mine', reason: 'Mine again', at: at(32), by: 'person', state: 'applied', decidedAt: at(32) })
    record.decisions.push({ id: 'D2', text: 'Mine', reason: 'Mine', at: at(33), by: 'agent', criteria: ['C1', 'C5'], replacedBy: 'A3' })
    record.amendments[2]!.replaces = ['D2']
    record.proofs.push({ criterionId: 'C5', kind: 'note', note: 'Mine', registeredAt: at(33) })
    record.findings.push({ id: 'R2', blocking: false, about: 'criterion', ref: 'C5, C1', text: 'C5 is mine', state: 'open', openedIn: 1 }, { id: 'R3', blocking: false, about: 'constraint', ref: 'A USB C5 plug', text: 'Mine', state: 'open', openedIn: 1 })
    record.marks.push({ id: 'M3', about: 'criterion', criterionId: 'C5', answeredBy: 'C5', text: 'Mine', state: 'resolved', at: at(33) })
    record.readerSeen!.criteria.C5 = 'mine'
    record.autoCheck = { state: 'saved', pass: 1, maxPasses: 3, startedAt: at(31), changes: [{ kind: 'added', pass: 1, criterionId: 'C5', text: 'Mine' }] }
    record.counters = { C: 5, D: 2, A: 3, R: 3, M: 3 }
    card.comments!.push({ id: 2, body: 'Mine', created_at: at(33), created_by: 'user' })
  })
  const theirs = edited(BUILDING, ({ record, card }) => {
    record.criteria.push({ id: 'C5', text: 'Theirs', kind: 'checkable', accepted: true, proposedBy: 'person' })
    record.amendments.push({ id: 'A2', change: 'added', criterionId: 'C5', after: 'Theirs', reason: 'Theirs', at: at(35), by: 'person', state: 'applied', decidedAt: at(35) })
    record.decisions.push({ id: 'D2', text: 'Theirs', reason: 'Theirs', at: at(36), by: 'agent', criteria: ['C5'] })
    record.findings.push({ id: 'R2', blocking: true, about: 'criterion', ref: 'C5', text: 'Theirs', state: 'open', openedIn: 1 })
    record.marks.push({ id: 'M3', about: 'coverage', text: 'Theirs', state: 'open', at: at(36) })
    record.counters = { C: 7, D: 2, A: 2, R: 2, M: 3 }
    card.comments!.push({ id: 2, body: 'Theirs', created_at: at(36), created_by: 'user' }, { id: 3, body: 'Theirs too', created_at: at(37), created_by: 'user' })
  })
  const { result, merged } = spec(BUILDING, mine, theirs)
  it('keeps both: mine takes the next free number', () => {
    expect(result.conflicts).toEqual([])
    const texts = (list: Array<{ id: string | number; text?: string; reason?: string; body?: string }>): unknown => list.map(item => [item.id, item.body ?? item.reason ?? item.text])
    expect(texts(merged.record.criteria.slice(3))).toEqual([['C5', 'Theirs'], ['C8', 'Mine']])
    expect(texts(merged.record.amendments.slice(1))).toEqual([['A2', 'Theirs'], ['A4', 'Mine'], ['A3', 'Mine again']])
    expect(texts(merged.record.decisions.slice(1))).toEqual([['D2', 'Theirs'], ['D3', 'Mine']])
    expect(texts(merged.card.comments!.slice(1))).toEqual([[2, 'Theirs'], [3, 'Theirs too'], [4, 'Mine']])
    expect(merged.record.counters).toEqual({ C: 8, D: 3, A: 4, R: 4, M: 4 })
  })
  it('and whatever names it follows', () => {
    const { record } = merged, last = <T,>(list: T[]): T => list[list.length - 1]!
    expect(last(record.criteria)).toMatchObject({ id: 'C8', retiredBy: 'A3' })
    expect(record.amendments.filter(item => item.reason.startsWith('Mine')).map(item => item.criterionId)).toEqual(['C8', 'C8'])
    expect(last(record.decisions)).toMatchObject({ id: 'D3', criteria: ['C1', 'C8'], replacedBy: 'A3' })
    expect(record.amendments.find(item => item.id === 'A3')!.replaces).toEqual(['D3'])
    expect(last(record.openQuestions)).toMatchObject({ options: [{ drop: ['C8', 'D3'] }], took: { marks: ['M4'], criteria: [{ was: { id: 'C8' } }] } })
    expect(last(record.proofs).criterionId).toBe('C8')
    expect(record.findings.slice(1).map(finding => [finding.id, finding.ref, finding.text])).toEqual([['R2', 'C5', 'Theirs'], ['R4', 'C8, C1', 'C5 is mine'], ['R3', 'A USB C5 plug', 'Mine']])
    expect(last(record.marks)).toMatchObject({ id: 'M4', criterionId: 'C8', answeredBy: 'C8' })
    expect(record.readerSeen!.criteria).toEqual({ C1: 'c1', C2: 'c2', C4: 'c4', C8: 'mine' })
    expect(record.autoCheck!.changes[0]!.criterionId).toBe('C8')
  })
  it('is one element when both added the very same', () => {
    const again = edited(mine, draft => { draft.card.labels = [] })
    const both = spec(BUILDING, mine, again)
    expect(both.merged).toEqual(doc(again))
    const more = spec(BUILDING, edited(mine, draft => { draft.record.title = 'x' }), again)
    expect(more.merged.record.criteria).toEqual(doc(mine).record.criteria)
    expect(more.merged.card.comments).toHaveLength(2)
  })
  it('is not the same when what it names is another thing', () => {
    // Both wrote the same criterion and retired it, each for a reason of its own.
    const retired = (reason: string, minute: number): Json => record(BUILDING, draft => {
      draft.criteria.push({ id: 'C5', text: 'Slots can be printed', kind: 'checkable', accepted: true, proposedBy: 'person', retiredBy: 'A2' })
      draft.amendments.push({ id: 'A2', change: 'retired', criterionId: 'C5', reason, at: at(minute), by: 'person', state: 'applied' }); draft.counters.C = 5; draft.counters.A = 2
    })
    const { result, merged } = spec(BUILDING, retired('Nobody prints', 31), retired('Out of paper', 32))
    expect(result.conflicts).toEqual([])
    expect(merged.record.criteria.slice(3).map(criterion => [criterion.id, criterion.retiredBy])).toEqual([['C5', 'A2'], ['C6', 'A3']])
    expect(merged.record.amendments.slice(1).map(item => [item.id, item.criterionId, item.reason])).toEqual([['A2', 'C5', 'Out of paper'], ['A3', 'C6', 'Nobody prints']])
  })
  it('counts the criterion an amendment still asks for', () => {
    const asks = (after: string, minute: number): Json => record(BUILDING, draft => { draft.amendments.push({ id: 'A2', change: 'added', criterionId: 'C5', after, reason: 'Asked', at: at(minute), by: 'agent', state: 'pending' }); draft.counters.A = 2; draft.counters.C = 5 })
    const { merged } = spec(BUILDING, asks('One', 31), asks('Another', 32))
    expect(merged.record.amendments.slice(1).map(item => [item.id, item.criterionId, item.after])).toEqual([['A2', 'C5', 'Another'], ['A3', 'C6', 'One']])
    // The person accepts both: two criteria, not one twice.
    const both = decideAmendment(decideAmendment(merged.record, 'A2', true, at(40)), 'A3', true, at(41))
    expect(both.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C4', 'C5', 'C6'])
    expect(merged.record.counters).toMatchObject({ C: 6, A: 3 })
  })
})

describe('the life of a Spec', () => {
  it('moves whole, from the side that moved it', () => {
    const delivered = json({ ...doc(BUILDING), record: { ...markDelivered(building, { branch: 'spec-16', prUrl: 'https://example.test/pr/3', prNumber: 3, commit: 'abc' }, at(31)) } })
    const { result, merged } = spec(BUILDING, delivered, record(BUILDING, draft => { draft.decisions = [] }))
    expect(result.conflicts).toEqual([])
    expect(merged.record).toMatchObject({ state: 'delivered', delivery: { prNumber: 3 }, decisions: [] })
  })
  it('is one conflict when both moved it, only to be read', () => {
    const delivered = json({ ...doc(BUILDING), record: markDelivered(building, { prUrl: 'https://example.test/pr/3', commit: 'abc' }, at(31)) }), stopped = json({ ...doc(BUILDING), record: stopBuilding(building, { rule: 'budget', reason: 'Out of time' }, at(32)) })
    const { result, merged } = spec(BUILDING, delivered, stopped)
    expect(merged.record).toMatchObject({ state: 'stopped', stop: { rule: 'budget' } })
    expect(merged.record.delivery).toBeUndefined()
    expect(result.conflicts).toMatchObject([{ path: ['record', 'state'], kept: 'theirs', base: 'building', mine: 'delivered', theirs: 'stopped' }])
    // Moving it has effects: it is done with its own actions.
    expect(result.conflicts[0]!.together).toMatchObject({ state: 'delivered', delivery: { commits: ['abc'] } })
    expect(choosable(result)).toEqual([false])
    expect(json(choose(result))).toEqual(result.content)
  })
  it('is told where it differs when both got to the same state, each in its own way', () => {
    const delivered = (number: number, from = building): Json => document(markDelivered(from, { prUrl: `https://example.test/pr/${number}`, prNumber: number, commit: `c${number}` }, at(30 + number)))
    for (const merge of [mergeDocument, takeTheirs]) {
      expect(merge('spec', BUILDING, delivered(1), delivered(2)).conflicts).toMatchObject([{ path: ['record', 'delivery'], kept: 'theirs', base: undefined, mine: { prNumber: 1 }, theirs: { prNumber: 2 }, together: { state: 'delivered' } }])
      const stopped = (reason: string): Json => document(stopBuilding(building, { rule: 'person', reason }, at(31)))
      expect(merge('spec', BUILDING, stopped('Late'), stopped('Wrong branch')).conflicts).toMatchObject([{ path: ['record', 'stop'], mine: { reason: 'Late' }, theirs: { reason: 'Wrong branch' } }])
      const held = (heldReason: string): Json => ({ id: 'K1', specs: [1], state: 'held', heldReason })
      expect(merge('chain', { id: 'K1', specs: [1], state: 'running' }, held('prClosed'), held('No agent')).conflicts).toMatchObject([{ path: ['heldReason'], mine: 'prClosed', theirs: 'No agent' }])
      // Which of its Specs could not start goes with why it is held, and is told by it alone.
      const unstarted = (why: string): Json => ({ ...held(`Spec #1 could not be started: ${why}`) as object, heldStart: { spec: 1, reason: why, code: 'no-repository' } }), both = merge('chain', { id: 'K1', specs: [1], state: 'running' }, held('No agent'), unstarted('No Git'))
      expect(both.content).toMatchObject({ heldStart: { spec: 1, reason: 'No Git' } })
      expect(both.conflicts.map(({ path }) => path)).toEqual([['heldReason']])
      expect(merge('chain', { id: 'K1', specs: [1], state: 'running' }, held('Spec #1 could not be started: No Git'), unstarted('No Git')).conflicts).toEqual([])
    }
    // What this side did is in force, with more that only the other did.
    expect(spec(BUILDING, record(BUILDING, draft => { draft.mode = 'live' }), delivered(1, { ...building, mode: 'live' })).result.conflicts).toEqual([])
  })
  it('does not collide when both saved it', () => {
    const saved = (minute: number): Json => record(INTENT, draft => { draft.state = 'saved'; draft.savedAt = at(minute) })
    expect(spec(INTENT, saved(31), saved(32)).result.conflicts).toEqual([])
  })
  it('past the Intent, its text is the one that was saved', () => {
    const saved = edited(INTENT, draft => { Object.assign(draft.record, { state: 'saved', savedAt: at(31), title: 'Saved', openQuestions: [] }); Object.assign(draft.card, { status: 'todo', title: 'Saved' }) })
    const written = edited(INTENT, draft => {
      draft.record.title = draft.card.title = 'Written'; draft.record.criteria[0]!.text = 'Written'; draft.record.constraints.push('Written'); draft.record.readerSeen!.body = 'b2'
      draft.record.criteria.push({ id: 'C5', text: 'Written', kind: 'checkable', accepted: false, proposedBy: 'agent' }); draft.record.counters.C = 5; draft.record.repositoryIds = ['repo-kitchen']; draft.card.labels.push('kept')
    })
    for (const [mine, theirs, kept] of [[saved, written, 'mine'], [written, saved, 'theirs']] as const) {
      const { result, merged } = spec(INTENT, mine, theirs)
      expect(merged.record).toEqual({ ...doc(saved).record, counters: { ...intent.counters, C: 5 } })
      expect(merged.card).toMatchObject({ title: 'Saved', status: 'todo', labels: ['shop', 'checkout', 'kept'] })
      expect(places(result).sort()).toEqual(['record/constraints', 'record/criteria/C1/text', 'record/criteria/C5', 'record/repositoryIds', 'record/title'])
      expect(result.conflicts.every(conflict => conflict.kept === kept)).toBe(true)
      expect(choose(result, places(result).indexOf('record/criteria/C5')).record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C4', 'C5'])
      expect(choose(result, places(result).indexOf('record/repositoryIds')).card.repositoryIds).toEqual(['repo-kitchen'])
    }
  })
  it('an Intent somebody still writes is not discarded under them', () => {
    const discarded = edited(INTENT, draft => { draft.record.state = 'discarded'; draft.card.status = 'cancelled' }), written = record(INTENT, draft => { draft.problem = 'Written' })
    for (const [mine, theirs, kept] of [[discarded, written, 'theirs'], [written, discarded, 'mine']] as const) {
      const { result, merged } = spec(INTENT, mine, theirs)
      expect(merged).toMatchObject({ record: { state: 'intent', problem: 'Written' }, card: { status: 'draft' } })
      expect(result.conflicts).toMatchObject([{ path: ['record', 'state'], kept }])
      expect(choosable(result)).toEqual([false])
    }
    expect(spec(INTENT, discarded, INTENT).merged.record.state).toBe('discarded')
  })
  it('an amendment answered yes here and no there takes its criterion with the answer that is kept', () => {
    const yes = json({ ...doc(BUILDING), record: decideAmendment(building, 'A1', true, at(31)) }), no = json({ ...doc(BUILDING), record: decideAmendment(building, 'A1', false, at(32)) })
    const { result, merged } = spec(BUILDING, yes, no)
    expect(merged.record.amendments[0]!.state).toBe('rejected')
    expect(merged.record.criteria[1]!.text).toBe('A full slot cannot be chosen')
    expect(places(result).sort()).toEqual(['record/amendments/A1', 'record/criteria/C2/text'])
    expect(spec(BUILDING, no, yes).merged.record.criteria[1]!.text).toBe('A slot with eight orders cannot be chosen')
  })
  it('a card from before criteria can get its record on both sides', () => {
    const plain = document(undefined), mine = document(intent), theirs = document({ ...intent, title: 'Theirs', criteria: [{ ...intent.criteria[0]!, text: 'Theirs' }] })
    const { result, merged } = spec(plain, mine, theirs)
    expect(places(result)).toEqual(['record/title'])
    expect(merged.record.criteria.map(criterion => [criterion.id, criterion.text])).toEqual([['C1', 'Theirs'], ['C5', 'Checkout offers the next six half-hour slots'], ['C2', 'A full slot cannot be chosen'], ['C4', 'The choice of slot is easy to understand']])
    expect(merged.record.marks[0]).toMatchObject({ criterionId: 'C2' })
  })
})

describe('an Intent as the person agrees to it', () => {
  const defined = defineIntent({ ...intent, marks: [] }, {
    keep: true, seeing: 'Open the checkout', careful: ['Slots are a promise to the customer'], small: true, found: { places: [{ path: 'src/slots.ts', why: 'computes them' }] },
    openQuestions: [{ question: 'What if the shop closes early?', options: [{ text: 'Hide the slots', recommended: true, criteria: [{ text: 'With the shop closed at two, no slot after two is offered' }] }, { text: 'Show them crossed out', criteria: [{ id: 'C2', text: 'A full or closed slot is crossed out' }] }] }],
    decisions: [{ text: 'Slots start at the next half hour', reason: 'Nobody arrives sooner', otherwise: { text: 'They start an hour from now', criteria: [{ id: 'C1', text: 'Checkout offers six slots from an hour from now' }] } }],
  }, 'agent', at(6)), INTENT = document(defined), D1 = 'D1'
  const change = (part: object, minute: number): Json => document(changeIntentPart(defined, part, at(minute)))
  const saved = (minute: number, via: 'app' | 'companion' = 'app'): Json => document(agree({ ...defined, openQuestions: defined.openQuestions.map(item => ({ ...item, delegated: true as const })) }, { then: 'live', via }, at(minute)))

  it('keeps apart what each side answered and turned over, with what that wrote', () => {
    const { result, merged } = spec(INTENT, change({ question: 2, option: 0 }, 31), change({ decision: D1, turn: true }, 32))
    expect(result.conflicts).toEqual([])
    expect(merged.record.openQuestions[2]).toMatchObject({ answer: 'Hide the slots', settledBy: 'person', wrote: [{ id: 'C5' }] })
    expect(merged.record.decisions[0]).toMatchObject({ text: 'They start an hour from now', by: 'person', turned: { text: 'Slots start at the next half hour' } })
    expect(merged.record.criteria.map(criterion => criterion.text)).toEqual(['Checkout offers six slots from an hour from now', 'A full slot cannot be chosen', 'The choice of slot is easy to understand', 'With the shop closed at two, no slot after two is offered'])
  })
  it('takes from an earlier version only what it answered, though it wrote every question again without its options', () => {
    const stored = (record: SpecRecord, kept = record): Json => document({ ...record, keptQuestions: questionsToKeep(kept) } as StoredRecord), CLOSES = 'What if the shop closes early?'
    const there = (answers: Record<number, string>): Json => stored({ ...defined, updatedAt: at(32), openQuestions: defined.openQuestions.map(({ question, delegated }, index) => ({ question, ...(answers[index] ? { answer: answers[index] } : delegated ? { delegated } : {}) })) }, defined)
    const here = stored(changeIntentPart(defined, { question: 2, option: 0 }, at(31)))
    const read = (value: Json): SpecRecord => { writeStoredRecord(home, doc(value).record); return readSpecRecord(home, 16)! }
    for (const [mine, theirs] of [[here, there({ 0: 'Eight' })], [there({ 0: 'Eight' }), here]] as const) {
      const { result } = spec(stored(defined), mine, theirs), record = read(result.content)
      expect(result.conflicts).toEqual([])
      expect(record.openQuestions).toMatchObject([{ answer: 'Eight' }, { delegated: true }, { question: CLOSES, answer: 'Hide the slots', settledBy: 'person', wrote: [{ id: 'C5' }], options: [{ recommended: true }, {}] }])
      expect(record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C4', 'C5'])
    }
    // The same one settled in both: it is told once, and what stands is whole with what its answer writes.
    const { result } = spec(stored(defined), here, there({ 2: 'Show them crossed out' })), record = read(result.content)
    expect(places(result)).toEqual([`record/openQuestions/${CLOSES}`])
    expect(record.openQuestions[2]).toMatchObject({ answer: 'Show them crossed out', wrote: [{ id: 'C2' }], options: [{ recommended: true }, {}] })
    expect(record.criteria.map(criterion => criterion.text)).toEqual(['Checkout offers the next six half-hour slots', 'A full or closed slot is crossed out', 'The choice of slot is easy to understand'])
    expect(choose(result).record.openQuestions[2]).toMatchObject({ answer: 'Hide the slots', wrote: [{ id: 'C5' }] })
  })
  it('counts what one yes in words has let through as the side that let more through', () => {
    const words = { text: 'Yes, with a break at noon', at: at(20), messageId: 'm' }, corrected = (minute: number, ...seeing: string[]): Json => document(seeing.reduce((record, text) => defineIntent(record, { keep: true, constraints: [...record.constraints, text] }, 'agent', at(minute), { said: words }), defined))
    const [one, two] = [corrected(31, 'No break'), corrected(32, 'A break at noon', 'And another at six')]
    expect([doc(one).record.passed, doc(two).record.passed]).toEqual([1, 2])
    for (const { result, merged } of [spec(INTENT, one, two), spec(INTENT, two, one), spec(INTENT, INTENT, two)]) expect([result.conflicts, merged.record.passed]).toEqual([[], 2])
  })
  it('renames what a choice wrote and what it would write, wherever they are named', () => {
    const added = (from: Json, text: string): Json => document(changeIntentPart(doc(from).record, { text }, at(33)))
    const mine = document(defineIntent(doc(change({ question: 2, option: 0 }, 31)).record, { keep: true, decisions: [{ text: 'One line each', reason: 'Room', otherwise: { text: 'Two', criteria: [{ id: 'C5', text: 'Two lines' }] } }] }, 'agent', at(32)))
    const { merged: { record } } = spec(INTENT, mine, added(INTENT, 'Another one'))
    const wrote = record.criteria.find(criterion => criterion.text.startsWith('With the shop closed'))!.id
    expect(wrote).not.toBe('C5')
    expect([record.openQuestions[2]!.wrote![0]!.id, record.decisions[1]!.otherwise!.criteria![0]!.id]).toEqual([wrote, wrote])
  })
  it('tells how it is seen and shown when both changed it, and asks nothing about what only the app wrote', () => {
    const both = (minute: number, seeing: string): Json => {
      const presented = defineIntent(defined, { seeing, small: minute > 31, found: { places: [{ path: `src/${minute}.ts`, why: 'here' }] }, careful: [...defined.careful!, `Careful ${minute}`] }, 'agent', at(minute))
      return document(closeReading(beginReading(changeIntentPart(presented, { criterion: 'C1', shown: `By ${minute}` }, at(minute)), 1, at(minute)), hash, at(minute)))
    }
    const { result, merged: { record } } = spec(INTENT, both(32, 'On a phone'), both(31, 'On the page'))
    expect(places(result).sort()).toEqual(['record/criteria/C1/shown', 'record/seeing'])
    expect(record).toMatchObject({ seeing: 'On the page', found: { places: [{ path: 'src/32.ts' }] }, reading: { endedAt: at(32) }, wordedAt: at(32), small: { on: false }, careful: ['Slots are a promise to the customer', 'Careful 32', 'Careful 31'] })
    expect(choose(result, places(result).indexOf('record/seeing')).record.seeing).toBe('On a phone')
    // What the person said of its size goes before what an agent did later.
    const byHand = record.small && spec(INTENT, change({ small: false }, 31), document(defineIntent(defined, { small: true, seeing: 'x' }, 'agent', at(40)))).merged.record.small
    expect(byHand).toEqual({ on: false, by: 'person' })
  })
  it('once agreed on one side it stands as it was agreed, with its decisions and what was found', () => {
    const written = document(defineIntent(defined, { keep: true, seeing: 'Written later', found: { places: [{ path: 'src/later.ts', why: 'later' }] }, decisions: [{ text: 'Written later', reason: 'later' }] }, 'agent', at(40)))
    for (const [mine, theirs] of [[saved(31), written], [written, saved(31)]] as const) {
      const { result, merged } = spec(INTENT, mine, theirs)
      expect(merged.record).toEqual({ ...doc(saved(31)).record, updatedAt: at(40), counters: { ...doc(saved(31)).record.counters, D: 2 } })
      expect(places(result).sort()).toEqual(['record/decisions/D2', 'record/seeing'])
    }
  })
  it('agreed on two computers is no disagreement, and undone on one of them it is an Intent again', () => {
    expect(spec(INTENT, saved(31), saved(32, 'companion')).result.conflicts).toEqual([])
    const undone = document(reopenIntent(doc(saved(31)).record, at(33)))
    expect(spec(saved(31), undone, saved(31)).merged.record).toMatchObject({ state: 'intent' })
    expect(spec(saved(31), undone, saved(31)).merged.record.agreed).toBeUndefined()
  })
  it('its drawing goes with what the record that is kept says of it', () => {
    const drawn = (sketch: string, minute: number, over: Partial<SpecRecord> = {}): Json => document({ ...defined, sketch: { hash: sketch, at: at(minute) }, ...over }, { sketch: { html: `<p>${sketch}` } })
    expect(spec(INTENT, drawn('one', 32), drawn('two', 31)).merged.sketch).toEqual({ html: '<p>one' })
    expect(spec(INTENT, drawn('one', 31), drawn('two', 32)).merged.sketch).toEqual({ html: '<p>two' })
    // One that an older Specrails could not carry is still here.
    expect(spec(drawn('one', 31), drawn('one', 31, { title: 'x' }), document({ ...defined, problem: 'y', sketch: { hash: 'one', at: at(31) } })).merged.sketch).toEqual({ html: '<p>one' })
    expect(spec(drawn('one', 31), drawn('one', 31, { title: 'x' }), document({ ...defined, problem: 'y' })).merged.sketch).toBeUndefined()
  })
})

describe('taking what another computer published', () => {
  it('stands whole, and tells every change of mine it does not have', () => {
    const mine = edited(BUILDING, ({ record, card }) => {
      record.title = 'Mine'; record.decisions.push({ id: 'D2', text: 'Mine', reason: 'Mine', at: at(31), by: 'person' }); record.counters.D = 2; record.mode = 'live'
      card.labels = ['shop', 'mine']; card.priority = 'high'; card.metadata.area = 'both'; card.updated_at = at(31); card.nonGoals = ['Home delivery', 'both']
    })
    const theirs = edited(BUILDING, ({ record, card }) => {
      record.decisions.push({ id: 'D2', text: 'Theirs', reason: 'Theirs', at: at(32), by: 'agent' }); record.counters.D = 2; card.metadata.area = 'both'; card.nonGoals = ['both', 'more', 'Home delivery']
    })
    const result = takeTheirs('spec', BUILDING, mine, theirs)
    expect(result.content).toEqual(theirs)
    expect(places(result).sort()).toEqual(['card/labels', 'card/priority', 'record/decisions/D3', 'record/mode', 'record/title'])
    expect(result.conflicts.every(conflict => conflict.kept === 'theirs')).toBe(true)
    const pick = (place: string): Doc => choose(result, places(result).indexOf(place))
    expect(pick('card/labels').card.labels).toEqual(['shop', 'mine'])
    expect(pick('record/decisions/D3').record).toMatchObject({ decisions: [{ id: 'D1' }, { id: 'D2', text: 'Theirs' }, { id: 'D3', text: 'Mine' }], counters: { D: 3 } })
  })
  it('covers deletions and the trash', () => {
    const changed = record(BUILDING, draft => { draft.title = 'Mine' }), trashed = edited(BUILDING, draft => { draft.trashedAt = at(40) })
    expect(takeTheirs('spec', BUILDING, null, BUILDING)).toMatchObject({ content: BUILDING, conflicts: [{ path: [], kept: 'theirs', mine: null }] })
    expect(takeTheirs('spec', BUILDING, changed, null)).toMatchObject({ content: null, conflicts: [{ path: [], kept: 'theirs', mine: changed, theirs: null }] })
    expect(takeTheirs('spec', BUILDING, BUILDING, null)).toEqual({ content: null, conflicts: [] })
    expect(takeTheirs('spec', BUILDING, BUILDING, changed)).toEqual({ content: changed, conflicts: [] })
    const kept = takeTheirs('spec', BUILDING, trashed, BUILDING), out = takeTheirs('spec', trashed, BUILDING, trashed)
    expect(places(kept)).toEqual([''])
    expect(choose(kept).trashedAt).toBe(at(40))
    expect(places(out)).toEqual([''])
    expect(choose(out).trashedAt).toBeUndefined()
  })
  it('tells what a chain and the settings lost', () => {
    const base = json({ id: 'K1', name: 'Milestone', specs: [1, 2], state: 'draft', createdAt: at(0), updatedAt: at(0) })
    const result = takeTheirs('chain', base, { ...(base as JsonObject), specs: [2, 1], name: 'Mine' }, { ...(base as JsonObject), specs: [1, 2, 3] })
    expect(places(result).sort()).toEqual(['name', 'specs'])
    expect(takeTheirs('chain', base, { ...(base as JsonObject), specs: [1, 2, 3] }, { ...(base as JsonObject), specs: [1, 2, 3, 4] }).conflicts).toEqual([])
    expect(places(takeTheirs('preferences', { theme: 'dark' }, { theme: 'light' }, { theme: 'dark' }))).toEqual(['theme'])
  })
})

describe('a chain', () => {
  const chain: SpecChain = { id: 'K1', name: 'Milestone 1', specs: [1, 2, 3], state: 'draft', engine: { provider: 'claude' }, createdAt: at(0), updatedAt: at(0) }
  const with_ = (over: Partial<SpecChain>): Json => json({ ...chain, ...over })
  const specs = (mine: number[], theirs: number[]): { specs: number[]; conflicts: string[] } => { const result = mergeDocument('chain', with_({}), with_({ specs: mine }), with_({ specs: theirs })); return { specs: (result.content as unknown as SpecChain).specs, conflicts: places(result) } }
  it('takes what each side added and removed, in the order one of them gave it', () => {
    expect(specs([1, 2, 3, 4], [1, 2, 3])).toEqual({ specs: [1, 2, 3, 4], conflicts: [] })
    expect(specs([1, 2, 3, 4], [1, 2, 3, 5])).toEqual({ specs: [1, 2, 3, 5, 4], conflicts: [] })
    expect(specs([1, 7, 8, 2, 3], [1, 2, 5])).toEqual({ specs: [1, 7, 8, 2, 5], conflicts: [] })
    expect(specs([1, 3], [3, 2, 1, 6])).toEqual({ specs: [3, 1, 6], conflicts: [] })
    expect(specs([3, 1, 2], [1, 2, 9, 3])).toEqual({ specs: [9, 3, 1, 2], conflicts: [] })
    expect(specs([2, 1, 3], [2, 1, 3, 4])).toEqual({ specs: [2, 1, 3, 4], conflicts: [] })
  })
  it('collides only when both gave it another order', () => {
    const result = mergeDocument('chain', with_({}), with_({ specs: [3, 1, 2, 4] }), with_({ specs: [2, 1, 3] }))
    expect(result).toMatchObject({ content: { specs: [2, 1, 3, 4] }, conflicts: [{ path: ['specs'], kept: 'theirs', base: [1, 2, 3], mine: [3, 1, 2, 4], theirs: [2, 1, 3] }] })
    expect(chooseOther(result.content, result.conflicts[0]!)).toMatchObject({ specs: [3, 1, 2, 4] })
  })
  it('moves whole, and is built by one engine', () => {
    const held = with_({ state: 'held', heldReason: 'prClosed', launchedAt: at(1), engine: { provider: 'claude', model: 'opus' } }), done = with_({ state: 'done', doneAt: at(3), launchedAt: at(2), engine: { provider: 'codex' }, name: 'Theirs' })
    const result = mergeDocument('chain', with_({}), held, done)
    expect(result.content).toEqual(done)
    expect(places(result)).toEqual(['engine', 'state'])
    expect(result.conflicts[1]!.together).toEqual({ state: 'held', heldReason: 'prClosed', launchedAt: at(1) })
    expect(choosable(result)).toEqual([true, false])
    expect(mergeDocument('chain', with_({}), with_({ state: 'running', launchedAt: at(1) }), with_({ state: 'running', launchedAt: at(2) })).conflicts).toEqual([])
  })
})

describe('the other documents', () => {
  it('merge key by key, and their lists are values', () => {
    const base = { agent: { provider: 'claude', effort: 'high' }, hosts: ['a'], notify: true }
    const result = mergeDocument('settings', base, { agent: { provider: 'claude', effort: 'low' }, hosts: ['a', 'b'], notify: true, id: 'x' }, { agent: { provider: 'codex', effort: 'high' }, hosts: ['a', 'c'] })
    expect(result.content).toEqual({ agent: { provider: 'codex', effort: 'low' }, hosts: ['a', 'c'], id: 'x' })
    expect(places(result)).toEqual(['hosts'])
    expect(chooseOther(result.content, result.conflicts[0]!)).toMatchObject({ hosts: ['a', 'b'] })
    expect(places(mergeDocument('rules', { noProgress: { warnAt: 3, stopAt: 6 } }, { noProgress: { warnAt: 5, stopAt: 6 } }, { noProgress: { warnAt: 3, stopAt: 4 } }))).toEqual(['noProgress'])
    expect(places(mergeDocument('instructions', { 'CLAUDE.md': 'a' }, { 'CLAUDE.md': 'b' }, { 'CLAUDE.md': 'c' }))).toEqual(['CLAUDE.md'])
  })
  it('never collide for the preferences or the project’s name', () => {
    expect(mergeDocument('preferences', { theme: 'dark', language: 'en' }, { theme: 'light', language: 'es' }, { theme: 'system', language: 'en' })).toEqual({ content: { theme: 'system', language: 'es' }, conflicts: [] })
    const repository = (id: string, primary: boolean, name = id): JsonObject => ({ id, name, remote: null, primary })
    const base = { name: 'Bakery', repositories: [repository('a', true), repository('b', false), repository('c', false)] }
    const result = mergeDocument('meta', base, { name: 'Mine', repositories: [repository('a', false), repository('b', true, 'shop'), repository('c', false), repository('d', false)] }, { name: 'Theirs', repositories: [repository('a', false), repository('b', false), repository('c', true)] })
    expect(result).toEqual({ content: { name: 'Theirs', repositories: [repository('a', false), repository('b', false, 'shop'), repository('c', true), repository('d', false)] }, conflicts: [] })
  })
})

describe('settings that never had anything in common', () => {
  it('take the cloud’s, and say which ones changed here', () => {
    const mine = { budgets: { day: 5, week: 20 }, settings: { integrationBranch: 'dev' }, terminal: { size: 12 }, checks: { setup: ['a'] } }, theirs = { budgets: { day: 9 }, settings: { integrationBranch: 'dev', allowSubagents: false }, checks: { setup: ['b'] }, repositories: { r1: {} } }
    for (const kind of ['settings', 'rules', 'instructions', 'preferences'] as const) for (const base of [undefined, null]) {
      expect(mergeDocument(kind, base, mine, theirs)).toEqual({ content: { ...theirs, budgets: { day: 9, week: 20 }, terminal: { size: 12 } }, conflicts: [], replaced: ['budgets', 'checks'] })
      expect(mergeDocument(kind, base, { a: 1 }, { b: 2 })).toEqual({ content: { a: 1, b: 2 }, conflicts: [] })
      // Each one set another: both are in force, and nothing of here gave way.
      expect(mergeDocument(kind, base, { settings: { integrationBranch: 'dev' } }, { settings: { allowSubagents: false } })).toEqual({ content: { settings: { integrationBranch: 'dev', allowSubagents: false } }, conflicts: [] })
      expect(mergeDocument(kind, base, { a: 1 }, null)).toEqual({ content: { a: 1 }, conflicts: [] })
      expect(mergeDocument(kind, base, undefined, { a: 1 })).toEqual({ content: { a: 1 }, conflicts: [] })
    }
    // With one, as always.
    expect(mergeDocument('settings', {}, { a: 1 }, { a: 2 })).toEqual({ content: { a: 2 }, conflicts: [{ path: ['a'], kept: 'theirs', base: undefined, mine: 1, theirs: 2 }] })
  })
})

describe('two chains with the same Spec', () => {
  const chain = (id: string, specs: number[], state = 'draft'): Json => ({ id, specs, state, updatedAt: at(1) })
  const loses = (chains: Json[], holder?: Parameters<typeof chainsWithoutRepeats>[1]): unknown => chainsWithoutRepeats(chains, holder).map(chain => [chain.id, chain.loses])
  it('leave it in the lowest one', () => {
    expect(chainsWithoutRepeats([chain('K10', [1, 7]), chain('K2', [7, 3])])).toEqual([{ id: 'K10', loses: [7], content: chain('K10', [1]) }])
    expect(chainsWithoutRepeats([chain('K1', [1, 2]), chain('K2', [3]), null])).toEqual([])
  })
  it('or in the one that runs, was held or has finished', () => {
    expect(loses([chain('K1', [1, 4]), chain('K2', [1], 'running')])).toEqual([['K1', [1]]])
    expect(loses([chain('K1', [1, 4]), chain('K2', [1], 'held'), chain('K3', [4, 1], 'running')])).toEqual([['K1', [1, 4]], ['K2', [1]]])
    expect(loses([chain('K1', [1]), chain('K2', [1], 'done')])).toEqual([['K1', [1]]])
  })
  it('but first in the one that builds it now', () => {
    const turns: Record<string, string> = { 'spec/1': 'PC', 'chain/K1': 'Mac', 'chain/K2': 'PC' }
    expect(loses([chain('K1', [1, 4], 'running'), chain('K2', [1], 'held')], item => turns[item])).toEqual([['K1', [1]]])
    // Somebody has the turn of the Spec and of no chain, or nobody has it.
    expect(loses([chain('K1', [1, 4], 'running'), chain('K2', [1], 'held')], item => ({ ...turns, 'spec/1': 'Mini' })[item])).toEqual([['K2', [1]]])
    expect(loses([chain('K1', [1]), chain('K2', [1])], () => null)).toEqual([['K2', [1]]])
  })
  it('end with every Spec in one of them, the same in any order they are read', () => {
    for (let seed = 1; seed <= 3000; seed++) {
      const random = seeded(seed), pick = <T,>(list: readonly T[]): T => some(random, list)!, turns = new Map<string, string | null>()
      const chains = Array.from({ length: 1 + Math.floor(random() * 5) }, (_, index) => { const id = `K${index * 3 + 1}`; turns.set(`chain/${id}`, pick(['Mac', 'PC', null])); return chain(id, [1, 2, 3, 4, 5, 6].filter(() => random() > 0.5).sort(() => random() - 0.5), pick(['draft', 'running', 'held', 'done'])) })
      for (let id = 1; id <= 6; id++) turns.set(`spec/${id}`, pick(['Mac', 'PC', null]))
      const holder = (item: string): string | null | undefined => turns.get(item), result = chainsWithoutRepeats(chains, holder)
      const after = chains.map(one => result.find(({ id }) => id === (one as JsonObject).id)?.content ?? one), specs = (list: Json[]): number[] => list.flatMap(one => (one as JsonObject).specs as number[])
      expect([...specs(after)].sort(), `seed ${seed}`).toEqual([...new Set(specs(chains))].sort())
      expect(chainsWithoutRepeats(after, holder), `seed ${seed}`).toEqual([])
      const names = (list: ReturnType<typeof chainsWithoutRepeats>): unknown => [...list].sort((a, b) => a.id < b.id ? -1 : 1)
      expect(names(chainsWithoutRepeats([...chains].sort(() => random() - 0.5), holder)), `seed ${seed}`).toEqual(names(result))
    }
  })
})

describe('whether the other one can be chosen', () => {
  const conflict = (path: string[], kept: Json | undefined, other: Json | undefined): MergeConflict => ({ path, kept: 'theirs', base: undefined, mine: other, theirs: kept })
  const can = (content: Json, path: string[], kept: Json | undefined, other: Json | undefined): boolean => canChoose(content, conflict(path, kept, other))
  it('depends on its place being there', () => {
    expect(can(BUILDING, ['record', 'title'], 'x', 'y')).toBe(true)
    expect(can(null, ['record', 'title'], 'x', 'y')).toBe(false)
    expect(can(document(undefined), ['record', 'title'], 'x', 'y')).toBe(false)
    expect(can(BUILDING, ['record', 'criteria', 'C1', 'text'], 'x', 'y')).toBe(true)
    expect(can(BUILDING, ['record', 'criteria', 'C9', 'text'], 'x', 'y')).toBe(false)
    expect(can(BUILDING, ['card', 'gone', 'area'], 'x', 'y')).toBe(false)
    expect(can(BUILDING, ['card', 'title', 'x'], 'x', 'y')).toBe(false)
    expect(can({ a: 1 }, ['b'], undefined, 2)).toBe(true)
  })
  it('or on being itself what was removed', () => {
    expect(can(BUILDING, ['record', 'decisions', 'D9'], undefined, { id: 'D9', text: 'x' })).toBe(true)
    // Already removed: there is nothing left to do, and nothing to refuse.
    expect(can(BUILDING, ['record', 'decisions', 'D9'], { id: 'D9', text: 'x' }, undefined)).toBe(true)
    const silent = edited(BUILDING, ({ card }) => { delete card.comments }), comment = { id: 1, body: 'x', created_at: at(1) }
    expect(can(silent, ['card', 'comments', '1'], undefined, comment)).toBe(true)
    expect(doc(chooseOther(silent, conflict(['card', 'comments', '1'], undefined, comment))).card.comments).toEqual([comment])
  })
  it('of a whole document, on nobody having brought it back', () => {
    const trashed = edited(BUILDING, draft => { draft.trashedAt = at(40) })
    expect(can(null, [], null, BUILDING)).toBe(true)
    expect(can(INTENT, [], null, BUILDING)).toBe(false)
    expect(chooseOther(INTENT, conflict([], null, BUILDING))).toEqual(INTENT)
    expect(can(INTENT, [], BUILDING, null)).toBe(true)
    expect(can(BUILDING, [], BUILDING, trashed)).toBe(true)
    expect(can(null, [], BUILDING, trashed)).toBe(false)
    expect(can(null, [], trashed, BUILDING)).toBe(true)
  })
  it('of an amendment, on the app still taking it', () => {
    const asked: SpecRecord = { ...building, criteria: building.criteria.slice(0, 1), amendments: [{ id: 'A1', change: 'changed', criterionId: 'C1', before: building.criteria[0]!.text, after: 'Eight slots', reason: 'r', at: at(13), by: 'agent', state: 'pending' }] }
    const answered = (from: SpecRecord, yes: boolean): Json => document(decideAmendment(from, 'A1', yes, at(yes ? 31 : 32)))
    const changed = mergeDocument('spec', document(asked), answered(asked, true), answered(asked, false)), told = changed.conflicts[places(changed).indexOf('record/amendments/A1')]!
    expect(canChoose(changed.content, told)).toBe(true)
    expect(canChoose(record(changed.content, draft => { draft.state = 'closed' }), told)).toBe(false)
    const last: SpecRecord = { ...asked, criteria: building.criteria.slice(0, 2), amendments: [{ ...asked.amendments[0]!, change: 'retired', after: undefined }] }
    const retired = mergeDocument('spec', document(last), answered(last, true), answered(last, false)), one = retired.conflicts[places(retired).indexOf('record/amendments/A1')]!
    expect(canChoose(retired.content, one)).toBe(true)
    // The other one was retired since: this is the last.
    expect(canChoose(record(retired.content, draft => { draft.criteria[1]!.retiredBy = 'A7' }), one)).toBe(false)
  })
})

describe('the criterion that a choice changes', () => {
  const now = record(BUILDING, draft => { draft.criteria[2]!.retiredBy = 'A9' })
  const to = (change: (draft: SpecRecord) => void): ReturnType<typeof changedCriterion> => changedCriterion(now, record(now, change))
  it('is found by what differs', () => {
    expect(to(draft => { draft.criteria[0]!.text = 'Eight slots' })).toEqual({ id: 'C1', change: 'text', text: 'Eight slots', kind: 'checkable' })
    expect(to(draft => { draft.criteria[0]!.kind = 'judgement' })).toEqual({ id: 'C1', change: 'text', text: building.criteria[0]!.text, kind: 'judgement' })
    expect(to(draft => { draft.criteria.push({ id: 'C7', text: 'New', kind: 'judgement', accepted: true, proposedBy: 'person' }) })).toEqual({ id: 'C7', change: 'added', text: 'New', kind: 'judgement' })
    expect(to(draft => { draft.criteria[0]!.retiredBy = 'A2' })).toMatchObject({ id: 'C1', change: 'retired', text: building.criteria[0]!.text })
    expect(to(draft => { draft.criteria.shift() })).toMatchObject({ id: 'C1', change: 'retired', text: building.criteria[0]!.text })
    expect(to(draft => { delete draft.criteria[2]!.retiredBy })).toMatchObject({ id: 'C4', change: 'restored', text: building.criteria[2]!.text })
    expect(to(draft => { draft.criteria[0]!.accepted = false })).toMatchObject({ id: 'C1', change: 'none' })
    expect(to(draft => { draft.criteria[2]!.text = 'Of one that is not in force' })).toMatchObject({ id: 'C4', change: 'none' })
  })
  it('is none when no criterion changes, several do or the amendment comes along', () => {
    expect(to(draft => { draft.title = 'x' })).toBeNull()
    expect(to(draft => { draft.criteria.splice(0, 2) })).toBeNull()
    expect(to(draft => { draft.criteria[1]!.text = draft.amendments[0]!.after!; draft.amendments[0]!.state = 'applied' })).toBeNull()
    expect(changedCriterion(null, document(undefined))).toBeNull()
    expect(changedCriterion({ theme: 'dark' }, { theme: 'light' })).toBeNull()
  })
  it('is the one that comes back under another number, not the one that has its number now', () => {
    const mine = record(BUILDING, draft => { draft.criteria.push({ id: 'C5', text: 'Mine', kind: 'judgement', accepted: true, proposedBy: 'person' }); draft.counters.C = 5 })
    const told = takeTheirs('spec', BUILDING, mine, record(BUILDING, draft => { draft.title = 'x' })), since = record(told.content, draft => { draft.criteria.push({ id: 'C5', text: 'Since', kind: 'checkable', accepted: true, proposedBy: 'agent' }); draft.counters.C = 5 })
    expect(changedCriterion(since, chooseOther(since, told.conflicts[0]!))).toEqual({ id: 'C6', change: 'added', text: 'Mine', kind: 'judgement' })
  })
  it('and what is in its place now can be read', () => {
    expect(valueAt(BUILDING, ['record', 'criteria', 'C2', 'text'])).toBe('A full slot cannot be chosen')
    expect(valueAt(BUILDING, ['record', 'criteria', 'C9', 'text'])).toBeUndefined()
    expect(valueAt(BUILDING, [])).toEqual(BUILDING)
    expect(valueAt(null, ['record', 'title'])).toBeUndefined()
  })
})

describe('choosing the other one', () => {
  const conflict = (path: string[], mine: Json | undefined, theirs: Json | undefined, base?: Json): MergeConflict => ({ path, kept: 'theirs', base, mine, theirs })
  it('changes nothing when the place is not there any more', () => {
    for (const path of [['record', 'criteria', 'C9', 'text'], ['record', 'nothing', 'C1'], ['card', 'gone', 'area'], ['card', 'title', 'x']]) expect(chooseOther(BUILDING, conflict(path, 'x', 'y'))).toEqual(BUILDING)
    expect(chooseOther(BUILDING, conflict(['record', 'criteria', 'C9'], undefined, { id: 'C9' }))).toEqual(BUILDING)
    expect(chooseOther(null, conflict(['card', 'title'], 'x', 'y'))).toBeNull()
    expect(chooseOther(document(undefined), conflict(['record', 'title'], 'x', 'y'))).toEqual(document(undefined))
  })
  it('puts back what a list said, and leaves what was added to it or taken from it since then', () => {
    const mine = edited(BUILDING, ({ card, record }) => { card.labels = ['shop', 'mine']; record.constraints = ['Works without JavaScript']; delete card.nonGoals }), theirs = edited(BUILDING, ({ card }) => { card.labels = ['shop', 'checkout', 'theirs'] })
    const { conflicts } = takeTheirs('spec', BUILDING, mine, theirs), at = (path: string): MergeConflict => conflicts.find(conflict => conflict.path.join('/') === path)!
    const since = edited(theirs, ({ card, record }) => { card.labels = ['checkout', 'theirs', 'since']; record.constraints.push('Since'); card.nonGoals = ['Home delivery', 'Since'] })
    expect(doc(chooseOther(theirs, at('card/labels'))).card.labels).toEqual(['shop', 'mine'])
    expect(doc(chooseOther(since, at('card/labels'))).card.labels).toEqual(['mine', 'since'])
    expect(doc(chooseOther(since, at('record/constraints'))).record.constraints).toEqual(['Works without JavaScript', 'Since'])
    expect(doc(chooseOther(since, at('card/nonGoals'))).card.nonGoals).toEqual(['Since'])
    expect(doc(chooseOther(theirs, at('card/nonGoals'))).card.nonGoals).toBeUndefined()
    const order = (specs: number[]): Json => ({ id: 'K1', specs, state: 'draft' }), chain = mergeDocument('chain', order([1, 2, 3]), order([3, 1, 2]), order([2, 1, 3]))
    expect(chooseOther(order([2, 1, 3, 4]), chain.conflicts[0]!)).toMatchObject({ specs: [3, 1, 2, 4] })
  })
  it('does not bring back from the trash, to leave it there, what is not in it any more', () => {
    const { result } = spec(BUILDING, edited(BUILDING, draft => { draft.trashedAt = at(40) }), record(BUILDING, draft => { draft.title = 'Slots' }))
    expect(chooseOther(null, result.conflicts[0]!)).toBeNull()
  })
  it('finds nothing in names that every object has', () => {
    for (const name of ['constructor', '__proto__', 'toString']) {
      const now = JSON.parse(`{"${name}":[{"a":1}]}`) as Json
      expect(chooseOther(now, conflict([name, 'a'], 'x', 'y'))).toEqual(now)
    }
  })
})

describe('what comes back long after another computer took over', () => {
  // Written here while another computer built it: none of it entered.
  const mine = edited(BUILDING, ({ record }) => {
    Object.assign(record, amend(record, { change: 'added', text: 'Slots can be printed', reason: 'The baker asked', by: 'person' }, 'live', at(31)).record)
    Object.assign(record, recordDecision(record, { text: 'Printed by the browser', reason: 'No new library', by: 'agent', criteria: ['C5'] }, at(32)).record)
    Object.assign(record, registerProof(record, { criterionId: 'C5', kind: 'evidence', artifact: 'print.png' }, at(33)))
    record.reviews.push({ round: 2, kind: 'check', at: at(34), candidateHash: 'tree-2', approved: true, summary: 'Mine' })
  })
  const { conflicts, content } = takeTheirs('spec', BUILDING, mine, record(BUILDING, draft => { draft.title = 'Theirs' }))
  const bring = (now: Json, place: string): Json => chooseOther(now, json(conflicts.find(conflict => conflict.path.join('/') === place)) as unknown as MergeConflict)
  // And the other one went on, with the same numbers.
  const later = edited(content, ({ record }) => {
    Object.assign(record, amend(record, { change: 'added', text: 'Slots are in the calendar', reason: 'Asked later', by: 'agent' }, 'alone', at(41)).record)
    Object.assign(record, registerProof(record, { criterionId: 'C5', kind: 'evidence', artifact: 'calendar.png' }, at(42)))
    record.reviews.push({ round: 2, kind: 'check', at: at(43), candidateHash: 'tree-9', approved: true, summary: 'Theirs' })
  })
  const LATER = ['record/amendments/A2', 'record/criteria/C5', 'record/decisions/D2', 'record/proofs/C5', 'record/reviews/2']
  it('takes free numbers, and what names it follows, whatever comes back first', () => {
    expect(places({ content, conflicts }).sort()).toEqual(LATER)
    for (const order of [LATER, [...LATER].reverse()]) {
      const { record } = doc(order.reduce(bring, later)), text = (id: string | undefined): string | undefined => record.criteria.find(criterion => criterion.id === id)?.text
      expect(record.criteria.map(criterion => criterion.id)).toEqual(['C1', 'C2', 'C4', 'C5', expect.stringMatching(/^C[678]$/)])
      expect(text('C5')).toBe('Slots are in the calendar')
      expect(record.amendments.slice(1).map(amendment => amendment.id)).toEqual(['A2', 'A3'])
      expect(record.reviews.map(review => [review.round, review.summary])).toEqual([[1, 'One defect'], [2, 'Theirs'], [3, 'Mine']])
      expect(record.proofs.find(proof => proof.criterionId === 'C5')!.artifact).toBe('calendar.png')
      expect(record.proofs.find(proof => proof.artifact === 'print.png')!.criterionId).not.toBe('C5')
      expect(record.decisions[1]!.criteria).not.toEqual(['C5'])
      if (order === LATER) {
        expect(text('C6')).toBe('Slots can be printed')
        expect([record.amendments[2]!.criterionId, record.decisions[1]!.criteria, record.proofs.at(-1)!.criterionId]).toEqual(['C6', ['C6'], 'C6'])
      }
    }
  })
  it('keeps for itself the number of what it names, though that has not come back', () => {
    const { record } = doc(bring(content, 'record/decisions/D2'))
    expect(record.decisions[1]!.criteria).toEqual(['C5'])
    expect(amend(record, { change: 'added', text: 'Another', reason: 'r', by: 'person' }, 'live', at(50)).amendment.criterionId).toBe('C6')
  })
  it('is still the same one when it comes back with other words than it was added with', () => {
    const reworded = edited(mine, ({ record }) => { Object.assign(record, amend(record, { change: 'changed', criterionId: 'C5', text: 'Slots are printed large', reason: 'r', by: 'person' }, 'live', at(35)).record) }), told = takeTheirs('spec', BUILDING, reworded, content)
    const { record } = doc(['record/criteria/C5', 'record/decisions/D2', 'record/proofs/C5'].reduce((now, place) => chooseOther(now, told.conflicts.find(conflict => conflict.path.join('/') === place)!), content))
    expect(record.criteria[3]).toMatchObject({ id: 'C5', text: 'Slots are printed large' })
    expect([record.decisions[1]!.criteria, record.proofs.at(-1)!.criterionId, record.counters.C]).toEqual([['C5'], 'C5', 5])
  })
  it('keeps the number that an amendment of both had already given it', () => {
    const asked = record(BUILDING, draft => { draft.amendments.push({ id: 'A2', change: 'added', criterionId: 'C5', after: 'Asked for', reason: 'r', at: at(31), by: 'agent', state: 'pending' }); draft.counters.C = 5; draft.counters.A = 2 })
    const accepted = decideAmendment(doc(asked).record, 'A2', true, at(32)), reworded = amend(accepted, { change: 'changed', criterionId: 'C5', text: 'Put better', reason: 'r', by: 'person' }, 'live', at(33)).record
    const refused = takeTheirs('spec', asked, json({ ...doc(asked), record: reworded }), record(asked, draft => { draft.title = 'x' }))
    expect(choose(refused, places(refused).indexOf('record/criteria/C5')).record.criteria[3]).toMatchObject({ id: 'C5', text: 'Put better' })
  })
  it('a comment too', () => {
    const comment = (body: string, minute: number): Json => edited(BUILDING, ({ card }) => { card.comments!.push({ id: 2, body, created_at: at(minute), created_by: 'user' }) })
    const told = takeTheirs('spec', BUILDING, comment('Mine', 31), record(BUILDING, draft => { draft.title = 'x' }))
    expect(doc(chooseOther(comment('Since', 41), told.conflicts[0]!)).card.comments!.map(item => [item.id, item.body])).toEqual([[1, 'Asked for by the shop in Vic'], [2, 'Since'], [3, 'Mine']])
  })
})

describe('an amendment that is chosen', () => {
  const answered = (yes: boolean, minute: number, from = building): Json => json({ ...doc(BUILDING), record: decideAmendment(from, 'A1', yes, at(minute)) })
  const of = (result: MergeResult): number => places(result).indexOf('record/amendments/A1')
  it('brings what it did to its criterion, or takes it away', () => {
    const [yes, no] = [spec(BUILDING, answered(true, 31), answered(false, 32)), spec(BUILDING, answered(false, 31), answered(true, 32))].map(({ result }) => choose(result, of(result))) as [Doc, Doc]
    expect([yes.record.amendments[0]!.state, yes.record.criteria[1]!.text]).toEqual(['applied', 'A slot with eight orders cannot be chosen'])
    expect([no.record.amendments[0]!.state, no.record.criteria[1]!.text]).toEqual(['rejected', 'A full slot cannot be chosen'])
  })
  it('and to the proof of the one it retired', () => {
    const asked: SpecRecord = { ...building, amendments: [{ id: 'A1', change: 'retired', criterionId: 'C1', before: 'Checkout offers the next six half-hour slots', reason: 'Too much', at: at(13), by: 'agent', state: 'pending' }] }, base = document(asked)
    const [yes, no] = [mergeDocument('spec', base, answered(true, 31, asked), answered(false, 32, asked)), mergeDocument('spec', base, answered(false, 31, asked), answered(true, 32, asked))]
    const proofs = (from: Doc): string[] => from.record.proofs.map(proof => proof.criterionId).sort()
    expect([choose(yes, of(yes)).record.criteria[0]!.retiredBy, proofs(choose(yes, of(yes)))]).toEqual(['A1', ['C4']])
    expect([choose(no, of(no)).record.criteria[0]!.retiredBy, proofs(choose(no, of(no)))]).toEqual([undefined, ['C1', 'C4']])
  })
  it('but not over what was written after that', () => {
    const { result, merged } = spec(BUILDING, answered(true, 31), answered(false, 32)), since = json({ ...merged, record: amend(merged.record, { change: 'changed', criterionId: 'C2', text: 'Since', reason: 'r', by: 'person' }, 'live', at(40)).record })
    expect(doc(chooseOther(since, result.conflicts[of(result)]!)).record).toMatchObject({ amendments: [{ state: 'applied' }, { after: 'Since' }], criteria: [{}, { text: 'Since' }, {}] })
  })
})

// ── Properties, over Specs changed at random by the real functions of the domain ───────────

type Random = () => number
/** Mulberry32: the same seed gives the same Specs. */
const seeded = (seed: number): Random => () => { seed = (seed + 0x6D2B79F5) | 0; let t = Math.imul(seed ^ (seed >>> 15), 1 | seed); t = (t + Math.imul(t ^ (t >>> 7), 61 | t)) ^ t; return ((t ^ (t >>> 14)) >>> 0) / 4294967296 }
const some = <T,>(random: Random, list: readonly T[]): T | undefined => list[Math.floor(random() * list.length)]

/** Every text it writes has a mark of its own (`~17~`), so that what a person wrote can be looked for afterwards. */
function writer(random: Random, start: number): (from: Json) => Json {
  let count = start
  const text = (): string => `text ~${count}~`
  const onRecord: Array<(record: SpecRecord, now: string) => SpecRecord> = [
    (record, now) => proposeIntent(record, { [some(random, ['title', 'problem', 'outcome'])!]: text() }, 'person', now),
    (record, now) => proposeIntent(record, { criteria: [...record.criteria, { text: text() }] }, some(random, ['agent', 'person'])!, now),
    (record, now) => proposeIntent(record, { criteria: record.criteria.map(({ id, text: was }, index) => ({ id, text: index === 1 ? text() : was })) }, some(random, ['agent', 'person'])!, now),
    (record, now) => proposeIntent(record, { criteria: record.criteria.filter(() => random() > 0.2).map(({ id, text }) => ({ id, text })).sort(() => random() - 0.5) }, 'agent', now),
    (record, now) => proposeIntent(record, { constraints: [...record.constraints.filter(() => random() > 0.3), text()], outOfScope: [...record.outOfScope].reverse() }, 'person', now),
    (record, now) => proposeIntent(record, { openQuestions: [...record.openQuestions.map(item => random() > 0.5 ? { question: item.question, answer: text() } : item), { question: text() + '?' }] }, 'person', now),
    (record, now) => acceptCriteria(record, random() > 0.5 ? undefined : record.criteria.slice(0, 1).map(criterion => criterion.id), now),
    (record, now) => applyReaderPass(record, [{ about: 'criterion', criterionId: some(random, record.criteria)?.id, text: text() }], hash, now),
    (record, now) => dismissMark(record, some(random, record.marks)?.id ?? 'M0', now),
    (record, now) => saveSpec({ ...record, criteria: record.criteria.map(criterion => ({ ...criterion, accepted: true })), marks: [], openQuestions: [] }, now),
    (record, now) => discardSpec(record, now),
    (record, now) => recordDecision(record, { text: text(), reason: 'because', by: 'agent', criteria: record.criteria.slice(-1).map(criterion => criterion.id) }, now).record,
    (record, now) => amend(record, { change: 'added', text: text(), reason: text(), by: 'agent' }, some(random, ['alone', 'live'])!, now).record,
    (record, now) => amend(record, { change: 'changed', criterionId: some(random, record.criteria)?.id, text: text(), reason: text(), by: 'person' }, 'live', now).record,
    (record, now) => amend(record, { change: 'retired', criterionId: some(random, record.criteria)?.id, reason: text(), by: 'person' }, 'live', now).record,
    (record, now) => decideAmendment(record, some(random, record.amendments)?.id ?? 'A0', random() > 0.5, now),
    (record, now) => registerProof(record, { criterionId: some(random, record.criteria)?.id ?? 'C0', kind: 'evidence', artifact: text() }, now),
    (record, now) => markProofsPassed(record, record.proofs.map(proof => proof.criterionId), `tree-${count}`, now),
    (record, now) => applyReview(record, { kind: 'check', candidateHash: 'tree', summary: text(), findings: [{ blocking: true, about: 'criterion', ref: some(random, record.criteria)?.id, text: text() }], closed: record.findings.slice(0, 1).map(finding => finding.id) }, now).record,
    (record, now) => setRule(record, 'budget', { minutes: 1 + Math.floor(random() * 500), spendUsd: null }, now),
    (record, now) => startBuilding(record, some(random, ['alone', 'live'])!, now),
    (record, now) => stopBuilding(record, { rule: 'person', reason: text() }, now),
    (record, now) => markDelivered(record, { prUrl: text(), commit: text() }, now),
    (record, now) => closeSpec(record, now),
    (record, now) => reopenIntent(record, now),
  ]
  const onIntent: typeof onRecord = [
    (record, now) => defineIntent(record, {
      keep: true, seeing: text(), careful: [...(record.careful ?? []).slice(-1), text()], small: random() > 0.5, found: { places: [{ path: `src/${count}.ts`, why: 'here' }] },
      openQuestions: record.openQuestions.length > 3 ? [] : [{ question: text() + '?', changes: text(), options: [{ text: text(), recommended: true, criteria: [{ text: text(), shown: text() }] }, { text: text(), careful: text(), criteria: record.criteria.slice(0, 1).map(({ id }) => ({ id, text: text() })) }] }],
      decisions: record.decisions.length > 5 ? [] : [{ text: text(), reason: text(), otherwise: { text: text(), criteria: [{ text: text() }] } }],
    }, 'agent', now),
    (record, now) => changeIntentPart(record, { question: Math.floor(random() * record.openQuestions.length), ...some(random, [{ option: 0 }, { option: 1 }, { answer: text() }, { delegated: true }, { open: true }]) }, now),
    (record, now) => changeIntentPart(record, { decision: some(random, record.decisions)?.id ?? 'D0', ...some(random, [{ turn: true }, { instead: text() }, { back: true }]) }, now),
    (record, now) => changeIntentPart(record, { criterion: some(random, record.criteria)?.id ?? 'C0', shown: text() }, now),
    (record, now) => closeReading(beginReading(record, 1, now), hash, now),
    (record, now) => agree({ ...record, openQuestions: record.openQuestions.map(item => item.options || item.answer ? item : { ...item, delegated: true as const }) }, { then: some(random, ['alone', 'save'])!, via: some(random, ['app', 'companion'])! }, now),
  ]
  const onCard: Array<(document: Doc) => void> = [
    ({ card }) => { card.labels = [...card.labels.filter(() => random() > 0.3), text()] },
    ({ card }) => { card.comments!.push({ id: Math.max(0, ...card.comments!.map(comment => comment.id)) + 1, body: text(), created_at: at(count), created_by: 'user' }) },
    ({ card }) => { card.comments = card.comments!.filter(() => random() > 0.3) },
    ({ card }) => { card.priority = some(random, ['low', 'medium', 'high'] as const)! },
    ({ card }) => { card.short_summary = text() },
    document => { if (document.trashedAt) delete document.trashedAt; else document.trashedAt = at(count) },
  ]
  return from => {
    count++
    const draft = doc(structuredClone(from)), now = at(count)
    if (random() < 0.25) { some(random, onCard.slice(0, random() < 0.1 ? 6 : 5))!(draft); draft.card.updated_at = now }
    else {
      try { draft.record = some(random, draft.record.state === 'intent' && random() < 0.4 ? onIntent : onRecord)!(draft.record, now) } catch (error) { if (!(error instanceof SpecRecordError)) throw error }
      Object.assign(draft.card, { title: draft.record.title, status: boardStatus(draft.record.state), updated_at: now })
    }
    return json(draft)
  }
}
const after = (from: Json, write: (from: Json) => Json, times: number): Json => { let now = from; for (let turn = 0; turn < times; turn++) now = write(now); return now }
interface Case { seed: number; base: Json; mine: Json; theirs: Json }
const CASES: Case[] = Array.from({ length: 600 }, (_, index) => {
  const random = seeded(index + 1), base = after(index % 3 ? INTENT : BUILDING, writer(random, 100), Math.floor(random() * 4)), times = (): number => 1 + Math.floor(random() * 8)
  return { seed: index + 1, base, mine: after(base, writer(random, 200), times()), theirs: after(base, writer(random, 300), times()) }
})
const always = (check: (one: Case) => void): void => { for (const one of CASES) try { check(one) } catch (error) { (error as Error).message = `seed ${one.seed}: ${(error as Error).message}`; throw error } }

const LISTS = { criteria: 'id', decisions: 'id', amendments: 'id', findings: 'id', marks: 'id', proofs: 'criterionId', reviews: 'round', openQuestions: 'question' } as const
/** What a criterion said before is told with the words that took its place. */
const written = (value: unknown): Set<string> => new Set(JSON.stringify(value, (key, item: unknown) => key === 'before' ? undefined : item)?.match(/~\d+~/g) ?? [])
const isElement = (item: Json): item is JsonObject => typeof item === 'object' && item !== null
/** Every value of a document under the path a conflict would give it. */
function leaves(value: Json | undefined, place: string[] = [], found = new Map<string, Json>()): Map<string, Json> {
  const list = place[place.length - 1] ?? ''
  const name = (item: JsonObject): string => list === 'ruleChanges' ? `${String(item.at)} ${String(item.rule)}` : String(item[LISTS[list as keyof typeof LISTS] ?? 'id'])
  if (Array.isArray(value)) for (const item of value) isElement(item) ? leaves(item, [...place, name(item)], found) : found.set([...place, String(item)].join('/'), true)
  else if (value && typeof value === 'object') for (const [key, item] of Object.entries(value)) leaves(item, [...place, key], found)
  else if (value !== undefined) found.set(place.join('/'), value)
  return found
}
// On what a proof last passed is found out again; the rest follows from something else, or only the app writes it.
const NOBODYS = /At$|\/at$|_at$|passedOn$|retiredBy$|\/before$|^record\/(counters|readerSeen|reading|found|small|agreed)|^card\/(title|description|status|repositoryIds)|proposedBy$|^rail|^texts|^trashedAt/
const LIFE = /^record\/(state|mode|stop|delivery|savedAt|autoCheck|agreed|notStarted)(\/|$)/
/** What `side` changed and is neither in the result nor under a conflict. */
function lost(base: Json, side: Json, { content, conflicts }: MergeResult, renumbers: boolean): string[] {
  const was = leaves(base), is = leaves(side), now = leaves(content), told = conflicts.map(conflict => conflict.path.join('/'))
  // A criterion loses its proof when it is retired, and an acceptance is of the words that are told.
  const covered = (place: string): boolean => told.some(path => path !== '' && (place === path || place.startsWith(path + '/') || (LIFE.test(path) && LIFE.test(place)) || (path.endsWith('/text') && place === path.replace(/text$/, 'accepted')) || (path.endsWith('/retiredBy') && place.startsWith(path.replace('/criteria/', '/proofs/').replace(/retiredBy$/, '')))))
  const element = (place: string): string | undefined => /^((record|card)\/(criteria|decisions|amendments|findings|marks|proofs|comments)\/[^/]+)/.exec(place)?.[1]
  const known = new Set([...was.keys()].map(element))
  return [...new Set([...was.keys(), ...is.keys()])].filter(place => !sameContent(was.get(place), is.get(place)) && !sameContent(now.get(place), is.get(place)) && !NOBODYS.test(place) && !covered(place)
    // What this side added may have another number now: its text is looked for instead.
    && !(renumbers && element(place) && !known.has(element(place)))
    // And so may what it names.
    && !(renumbers && place.endsWith('/answeredBy') && now.has(place)))
}

const home = fs.mkdtempSync(path.join(os.tmpdir(), 'merge-'))
afterAll(() => fs.rmSync(home, { recursive: true, force: true }))

describe('any two sets of changes', () => {
  it('are varied: most collide somewhere, some do not', () => {
    const results = CASES.map(({ base, mine, theirs }) => mergeDocument('spec', base, mine, theirs))
    const quiet = results.filter(result => !result.conflicts.length).length
    expect(quiet).toBeGreaterThan(80)
    expect(quiet).toBeLessThan(500)
    const kinds = new Set(results.flatMap(places).map(place => place.replace(/\/([CDARM]?\d+|text ~.*)(?=\/|$)/, '/*')))
    for (const kind of ['', 'record/state', 'record/title', 'record/criteria/*/text', 'record/criteria/*', 'record/amendments/*', 'record/proofs/*', 'record/reviews/*', 'record/criteria/*/accepted', 'card/priority']) expect(kinds).toContain(kind)
  })
  it('leave alone what only one side touched', () => always(({ base, mine, theirs }) => {
    expect(mergeDocument('spec', base, mine, base)).toEqual({ content: mine, conflicts: [] })
    expect(mergeDocument('spec', base, base, theirs)).toEqual({ content: theirs, conflicts: [] })
    expect(mergeDocument('spec', base, mine, mine)).toEqual({ content: mine, conflicts: [] })
  }))
  it('do not change what they are given', () => {
    const { base, mine, theirs } = CASES[4]!, before = JSON.stringify([base, mine, theirs])
    const result = mergeDocument('spec', base, mine, theirs), content = JSON.stringify(result.content)
    result.conflicts.forEach(conflict => chooseOther(result.content, conflict))
    expect(JSON.stringify([base, mine, theirs])).toBe(before)
    expect(JSON.stringify(result.content)).toBe(content)
  })
  it('merged once more against the same give the same', () => always(({ base, mine, theirs }) => {
    const merged = mergeDocument('spec', base, mine, theirs).content
    expect(mergeDocument('spec', base, merged, theirs).content).toEqual(merged)
    expect(mergeDocument('spec', theirs, merged, theirs)).toEqual({ content: merged, conflicts: [] })
  }))
  it('lose nothing that is not told', () => always(({ base, mine, theirs }) => {
    const result = mergeDocument('spec', base, mine, theirs), there = written(result)
    expect(lost(base, theirs, result, false)).toEqual([])
    // One place, one conflict: what is stored is told apart by its path.
    expect(new Set(places(result)).size).toBe(result.conflicts.length)
    expect(lost(base, mine, result, true)).toEqual([])
    for (const side of [mine, theirs]) for (const text of written(side)) if (!written(base).has(text)) expect(there).toContain(text)
  }))
  it('lose nothing that is not told when theirs stands whole', () => always(({ base, mine, theirs }) => {
    const result = takeTheirs('spec', base, mine, theirs), there = written(result)
    expect(result.content).toEqual(theirs)
    expect(result.conflicts.every(conflict => conflict.kept === 'theirs')).toBe(true)
    expect(lost(base, mine, result, true)).toEqual([])
    for (const text of written(mine)) if (!written(base).has(text)) expect(there).toContain(text)
  }))
  it('give a Spec that can be read back, with every id once and none to be given again', () => always(({ base, mine, theirs, seed }) => {
    const { record } = doc(mergeDocument('spec', base, mine, theirs).content)
    for (const [list, key] of Object.entries(LISTS)) {
      const ids = (record[list as keyof typeof LISTS] as unknown as Array<Record<string, Json>>).map(item => String(item[key]))
      expect(new Set(ids).size, list).toBe(ids.length)
      if (key === 'id') for (const id of ids) expect(record.counters[id[0] as 'C']).toBeGreaterThanOrEqual(Number(id.slice(1)))
    }
    const some = [mine, theirs].every(side => doc(side).record.state !== 'intent' && doc(side).record.criteria.some(criterion => !criterion.retiredBy))
    if (some) expect(record.criteria.some(criterion => !criterion.retiredBy)).toBe(true)
    if (seed % 10 === 0) { writeSpecRecord(home, record); expect(readSpecRecord(home, 16)).toEqual(record) }
  }))
  it('keep what each decision and finding is about', () => always(({ base, mine, theirs }) => {
    const { record } = doc(mergeDocument('spec', base, mine, theirs).content), here = doc(mine).record, words = (from: SpecRecord, id: string | undefined): string | undefined => from.criteria.find(criterion => criterion.id === id)?.text
    const mark = (text: string): string => /~\d+~/.exec(text)?.[0] ?? text, isNew = (id: string | undefined): boolean => !!id && !doc(base).record.criteria.some(criterion => criterion.id === id)
    for (const decision of here.decisions) if (isNew(decision.criteria?.[0])) expect(words(record, record.decisions.find(item => item.text === decision.text)!.criteria![0])).toBe(words(here, decision.criteria![0]))
    for (const finding of here.findings) if (isNew(finding.ref)) expect(words(record, record.findings.find(item => mark(item.text) === mark(finding.text))!.ref)).toBe(words(here, finding.ref))
  }))
  it('really bring the other value when the person chooses it, and leave the rest', () => always(({ base, mine, theirs }) => {
    for (const result of [mergeDocument('spec', base, mine, theirs), takeTheirs('spec', base, mine, theirs)]) for (const stored of result.conflicts) {
      const conflict = json(stored) as unknown as MergeConflict, other = conflict.kept === 'mine' ? conflict.theirs : conflict.mine, chosen = chooseOther(result.content, conflict), place = conflict.path.join('/')
      const now = leaves(chosen), before = leaves(result.content)
      if (!canChoose(result.content, conflict)) {
        // The state is moved by its own actions; an amendment is only for a Spec that is saved and not finished, and never retires the last criterion.
        if (!conflict.together) {
          const { state, criteria } = doc(result.content).record, last = criteria.filter(criterion => !criterion.retiredBy).every(criterion => criterion.id === (other as JsonObject).criterionId)
          expect([place.startsWith('record/amendments/'), last || /^(intent|closed|discarded)$/.test(state)], place).toEqual([true, true])
        }
        expect(chosen).toEqual(result.content)
        continue
      }
      if (place === '') expect(doc(chosen).trashedAt).toBe((other as JsonObject).trashedAt)
      else for (const [name, value] of leaves(other, conflict.path)) if (!NOBODYS.test(name)) expect(now.get(name), `${place}: ${name}`).toEqual(value)
      // An amendment brings what it did.
      const does = conflict.path[1] === 'amendments' ? String((other as JsonObject).criterionId) : conflict.path[3] === 'retiredBy' ? conflict.path[2] : undefined
      const touched = (name: string): boolean => name === place || name.startsWith(place + '/') || (!!does && /^record\/(criteria|proofs)\//.test(name) && name.split('/')[2] === does) || NOBODYS.test(name)
      if (place !== '') expect([...new Set([...now.keys(), ...before.keys()])].filter(name => !touched(name) && !sameContent(now.get(name), before.get(name)))).toEqual([])
      expect(doc(chosen).record.state).toBe(doc(result.content).record.state)
    }
  }))
  it('can be chosen long after, in any order, without confusing one thing with another', () => always(({ seed, base, mine, theirs }) => {
    const random = seeded(seed * 31), taken = takeTheirs('spec', base, mine, theirs), mark = (value: unknown): string | undefined => [...written(value)][0]
    // Each criterion by the words it was added with, whatever it says now; alone, without its amendment, by the ones it has.
    const words = ({ criteria, amendments }: SpecRecord, id: string | undefined): string | undefined => amendments.find(item => item.change === 'added' && item.criterionId === id)?.after ?? criteria.find(criterion => criterion.id === id)?.text
    const here = doc(mine).record, isNew = (id: string | undefined): boolean => !!id && ![base, theirs].some(side => words(doc(side).record, id) !== undefined)
    let now = after(taken.content, writer(random, 400), 10)
    // Some of them, the rest is still to be chosen.
    for (const stored of [...taken.conflicts].sort(() => random() - 0.5)) if (stored.path.length && random() < 0.7) {
      const conflict = json(stored) as unknown as MergeConflict, chosen = chooseOther(now, conflict), was = doc(now).record, is = doc(chosen).record
      if (!canChoose(now, conflict)) expect(chosen).toBe(now)
      // A criterion never changes without an amendment that comes with it, or that somebody is asked to write.
      else if (!sameContent(json(was.criteria), json(is.criteria)) && sameContent(json(was.amendments), json(is.amendments))) expect(changedCriterion(now, chosen)).not.toBeNull()
      expect(is.state).toBe(was.state)
      now = json(chosen)
    }
    const { record } = doc(now)
    for (const list of ['criteria', 'decisions', 'amendments', 'findings', 'marks'] as const) { const ids = record[list].map(item => item.id); expect(new Set(ids).size, list).toBe(ids.length) }
    const follows = (what: string, was: string | undefined, is: string | undefined): void => {
      if (!isNew(was) || !is) return
      expect(record.counters.C, what).toBeGreaterThanOrEqual(Number(is!.slice(1)))
      if (words(record, is) !== undefined) expect([words(here, was), here.criteria.find(criterion => criterion.id === was)?.text], what).toContain(words(record, is))
    }
    for (const decision of here.decisions) if (!doc(base).record.decisions.some(item => item.text === decision.text)) follows(decision.text, decision.criteria?.[0], record.decisions.find(item => item.text === decision.text)?.criteria?.[0])
    for (const proof of here.proofs) if (isNew(proof.criterionId)) follows(proof.artifact!, proof.criterionId, record.proofs.find(item => mark(item.artifact) === mark(proof.artifact))?.criterionId)
  }))
  it('end the same on every computer, whoever publishes first', () => {
    for (let seed = 1; seed <= 150; seed++) {
      const random = seeded(seed * 7919), told: MergeConflict[] = [], computers = [0, 1, 2].map(index => ({ write: writer(random, 100 + index * 100), base: BUILDING, files: BUILDING })), notes = new Set<string>()
      let cloud = BUILDING
      const sync = (computer: (typeof computers)[number]): void => {
        const { content, conflicts } = mergeDocument('spec', computer.base, computer.files, cloud)
        told.push(...conflicts)
        computer.files = computer.base = cloud = content
      }
      for (let turn = 0; turn < 40; turn++) {
        const computer = some(random, computers)!
        if (random() < 0.3) sync(computer)
        else computer.files = computer.write(computer.files)
        for (const text of written(doc(computer.files).record.decisions)) notes.add(text)
      }
      computers.forEach(sync)
      computers.reverse().forEach(sync)
      for (const computer of computers) expect(computer.files, `seed ${seed}`).toEqual(cloud)
      // A decision is never taken back: every one that was written is still there.
      const kept = written(doc(cloud).record.decisions)
      for (const text of notes) expect(kept, `seed ${seed}`).toContain(text)
      const ids = doc(cloud).record.decisions.map(decision => decision.id)
      expect(new Set(ids).size).toBe(ids.length)
      expect(told.every(conflict => conflict.kept === 'mine' || conflict.kept === 'theirs')).toBe(true)
    }
  })
  it('give the same document in either order when nothing collides, but for the order and the numbers', () => always(({ base, mine, theirs }) => {
    const one = mergeDocument('spec', base, mine, theirs), other = mergeDocument('spec', base, theirs, mine)
    if (one.conflicts.length || other.conflicts.length) return
    const texts = (content: Json): string[] => [...written(content)].sort()
    expect(texts(one.content)).toEqual(texts(other.content))
    expect(doc(one.content).record.counters).toEqual(doc(other.content).record.counters)
    expect(doc(one.content).record.state).toBe(doc(other.content).record.state)
  }))
})

describe('any retirements of two computers', () => {
  it('leave a criterion, the same one whoever publishes first, and tell the retirement that waits', () => {
    let waited = 0
    for (let seed = 1; seed <= 3000; seed++) {
      const random = seeded(seed)
      const work = (from: SpecRecord, minute: number): Json => {
        let now = from
        for (let turn = 0; turn < 4; turn++) {
          const id = some(random, now.criteria)!.id, by = 'person' as const, reason = `r${minute + turn}`
          // The same minute on both, once in a while.
          try { now = amend(now, random() < 0.8 ? { change: 'retired', criterionId: id, reason, by } : random() < 0.5 ? { change: 'added', text: reason, reason, by } : { change: 'changed', criterionId: id, text: reason, reason, by }, 'live', at(minute + turn)).record } catch (error) { if (!(error instanceof SpecRecordError)) throw error }
        }
        return document(now)
      }
      const start = random() < 0.4 ? amend(building, { change: 'retired', criterionId: 'C2', reason: 'r', by: 'person' }, 'live', at(20)).record : building
      const base = document(start), mine = work(start, 30 + Math.floor(random() * 5)), theirs = work(start, 30 + Math.floor(random() * 5))
      const one = mergeDocument('spec', base, mine, theirs), other = mergeDocument('spec', base, theirs, mine)
      const kept = (result: MergeResult): string[] => doc(result.content).record.criteria.filter(criterion => !criterion.retiredBy).map(criterion => criterion.id)
      expect(kept(one).length, `seed ${seed}`).toBeGreaterThan(0)
      const old = (ids: string[]): string[] => ids.filter(id => start.criteria.some(criterion => criterion.id === id)).sort()
      expect(old(kept(one)), `seed ${seed}`).toEqual(old(kept(other)))
      expect(kept(one).length, `seed ${seed}`).toBe(kept(other).length)
      for (const result of [one, other]) {
        const record = doc(result.content).record
        for (const side of [mine, theirs]) for (const { id, retiredBy } of doc(side).record.criteria) if (retiredBy && start.criteria.some(criterion => criterion.id === id) && kept(result).includes(id)) { waited++; expect(places(result), `seed ${seed}`).toContain(`record/criteria/${id}/retiredBy`) }
        // A proof is there if and only if its criterion is, as in either of them.
        for (const { criterionId } of record.proofs) expect(kept(result), `seed ${seed}`).toContain(criterionId)
        expect(new Set(places(result)).size, `seed ${seed}`).toBe(result.conflicts.length)
      }
      expect(mergeDocument('spec', base, one.content, theirs).content, `seed ${seed}`).toEqual(one.content)
      expect(mergeDocument('spec', theirs, one.content, theirs), `seed ${seed}`).toEqual({ content: one.content, conflicts: [] })
    }
    expect(waited).toBeGreaterThan(500)
  })
})

describe('any two orders of a chain, any two sets and any two settings', () => {
  it('merge once and for all, without losing a Spec or a key', () => {
    for (let seed = 1; seed <= 2000; seed++) {
      const random = seeded(seed), shuffle = (list: number[]): number[] => random() > 0.5 ? list : list.map(id => [random(), id] as const).sort(([a], [b]) => a - b).map(([, id]) => id)
      const base = [1, 2, 3, 4, 5], change = (from: number): number[] => shuffle([...base.filter(() => random() > 0.2), ...[from, from + 1, 20].filter(() => random() > 0.5)])
      const chain = (specs: number[]): Json => ({ id: 'K1', specs, state: 'draft' }), mine = change(10), theirs = change(12), result = mergeDocument('chain', chain(base), chain(mine), chain(theirs)), specs = (result.content as unknown as SpecChain).specs
      const card = (prerequisites: number[]): Json => ({ uid: 'a', card: { prerequisites } }), sets = mergeDocument('spec', card(base), card(mine), card(theirs))
      expect([...doc(sets.content).card.prerequisites].sort(), `seed ${seed}`).toEqual([...specs].sort())
      expect(sets.conflicts).toEqual([])
      expect(mergeDocument('spec', card(base), sets.content, card(theirs)).content, `seed ${seed}`).toEqual(sets.content)
      const stays = (id: number): boolean => base.includes(id) ? mine.includes(id) && theirs.includes(id) : mine.includes(id) || theirs.includes(id)
      expect([...specs].sort(), `seed ${seed}`).toEqual([1, 2, 3, 4, 5, 10, 11, 12, 13, 20].filter(stays).sort())
      expect(mergeDocument('chain', chain(base), result.content, chain(theirs)).content, `seed ${seed}`).toEqual(result.content)

      const value = (depth: number): Json => { const kind = random(); return kind < 0.3 && depth < 3 ? settings(depth + 1) : kind < 0.5 ? [Math.floor(random() * 3)] : kind < 0.6 ? null : Math.floor(random() * 3) }
      const settings = (depth = 0): JsonObject => Object.fromEntries(['a', 'b', 'c', 'd'].filter(() => random() > 0.3).map(key => [key, value(depth)]))
      const [was, here, there] = [settings(), settings(), settings()], merged = mergeDocument('settings', was, here, there)
      expect(mergeDocument('settings', was, merged.content, there).content, `seed ${seed}`).toEqual(merged.content)
      expect(lost(was, here, merged, false), `seed ${seed}`).toEqual([])
      expect(lost(was, there, merged, false), `seed ${seed}`).toEqual([])
      // Without a common ground: the cloud's in force, what only one has stays, and what changed here is named.
      const met = mergeDocument('settings', undefined, here, there), now = met.content as JsonObject
      expect(lost({}, there, met, false), `seed ${seed}`).toEqual([])
      expect(met.conflicts).toEqual([])
      const stillThere = (mine: Json, after: Json | undefined): boolean => mine && typeof mine === 'object' && !Array.isArray(mine) ? !!after && typeof after === 'object' && !Array.isArray(after) && Object.entries(mine).every(([key, one]) => stillThere(one, after[key])) : JSON.stringify(mine) === JSON.stringify(after)
      expect(met.replaced ?? [], `seed ${seed}`).toEqual(Object.keys(here).filter(name => !stillThere(here[name]!, now[name])))
      expect(mergeDocument('settings', undefined, met.content, there), `seed ${seed}`).toEqual({ content: met.content, conflicts: [] })
    }
  })
})

// ── A mission that two computers have ──────────────────────────────────────────────────────

describe('merging a mission', () => {
  const said = (id: string, second: number, content = id, role = 'user'): JsonObject => ({ id, role, content, at: `2026-12-20 09:00:${String(second).padStart(2, '0')}` })
  const base: JsonObject = { title: 'Ovens', provider: 'claude', model: null, createdAt: '2026-12-20 08:59:00', home: 'laptop', messages: [said('a', 1), said('b', 2, 'b', 'assistant')] }
  const ids = (result: MergeResult): string[] => ((result.content as { messages: Array<{ id: string }> }).messages).map(({ id }) => id)
  const merge = (mine: JsonObject, theirs: JsonObject, from: JsonObject | undefined = base): MergeResult => mergeDocument('mission', from, mine, theirs)

  it('keeps what both computers said, in the order it was said, and asks nothing', () => {
    const result = merge({ ...base, messages: [said('a', 1), said('b', 2, 'b', 'assistant'), said('mine', 9)] }, { ...base, messages: [said('a', 1), said('b', 2, 'b', 'assistant'), said('theirs', 5)] })
    expect(ids(result)).toEqual(['a', 'b', 'theirs', 'mine'])
    expect(result.conflicts).toEqual([])
  })
  it('gives the same whichever side is asked, also for what was said in the same second', () => {
    const one = { ...base, messages: [said('a', 1), said('x', 5)] }, other = { ...base, messages: [said('a', 1), said('y', 5)] }
    const published = merge(one, other).content!
    expect(merge(other, published as JsonObject, other).content).toEqual(published)
  })
  it('does not lose what somebody said because a computer has it no more', () => {
    expect(ids(merge({ ...base, title: 'Bread ovens', messages: [said('b', 2, 'b', 'assistant')] }, { ...base, favoritedAt: 'x' }))).toEqual(['a', 'b'])
  })
  it('lets the app take back a row of its own', () => {
    const marked = { ...base, messages: [...base.messages as JsonObject[], said('m', 3, '{}', 'system')] }
    expect(ids(merge({ ...base, title: 'Bread ovens' }, { ...marked, archivedAt: 'x' }, marked))).toEqual(['a', 'b'])
  })
  it('is of the computer the cloud says when two continue it at once', () => {
    expect(merge({ ...base, home: 'tower' }, { ...base, home: 'mini' }).content).toMatchObject({ home: 'mini' })
    expect(merge({ ...base, home: 'tower' }, { ...base, title: 'Bread ovens' }).content).toMatchObject({ home: 'tower', title: 'Bread ovens' })
  })
  it('adds up what each computer says of itself', () => {
    const used = (workedMs: number): JsonObject => ({ workedMs, spentUsd: null, turns: 1 })
    expect(merge({ ...base, usage: { laptop: used(2) } }, { ...base, usage: { tower: used(3) } }, { ...base, usage: {} }).content).toMatchObject({ usage: { laptop: used(2), tower: used(3) } })
  })
  it('asks nothing either when one deletes it and the other goes on', () => {
    const result = mergeDocument('mission', base, null, { ...base, title: 'Bread ovens' })
    expect(result).toMatchObject({ content: { title: 'Bread ovens' }, conflicts: [] })
  })
})

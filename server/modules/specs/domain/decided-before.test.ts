import { describe, expect, it } from 'vitest'
import { decidedBefore } from './decided-before'
import { newIntent, proposeIntent, type SpecRecord } from './spec-record'

const at = (day: number): string => `2026-12-${String(day).padStart(2, '0')}T10:00:00.000Z`
const spec = (id: number, title: string, day: number, over: Partial<SpecRecord>): SpecRecord => ({ ...proposeIntent(newIntent(id, at(day)), { title }, 'agent', at(day)), state: 'saved', ...over, updatedAt: at(day) })

describe('what the person already decided in a project', () => {
  it('is what they answered, wrote or turned over, the newest first and each with its Spec', () => {
    const text = decidedBefore([
      spec(3, 'Export customers', 1, { state: 'closed', openQuestions: [{ question: 'Which separator?', answer: 'Semicolon', settledBy: 'person' }, { question: 'With a header?', answer: 'Yes', settledBy: 'recommended' }, { question: 'Where is it kept?', delegated: true }] }),
      spec(7, 'Discount codes', 9, { decisions: [
        { id: 'D1', text: 'A code works once for each customer', reason: '', at: at(9), by: 'person', defining: true, turned: { text: 'As many times as they like', reason: 'r', at: at(9) } },
        { id: 'D2', text: 'It is typed in the basket', reason: 'r', at: at(9), by: 'agent', defining: true },
        // What they said later took its place: a later Spec would follow the wrong one.
        { id: 'D3', text: 'It shows how much is saved', reason: '', at: at(9), by: 'person', replacedBy: 'D4' },
      ] }),
    ])
    expect(text.split('\n')).toEqual(['- A code works once for each customer (Spec 7, Discount codes)', '- Which separator? Semicolon (Spec 3, Export customers)'])
  })
  it('leaves out what was discarded, what nobody agreed to yet, what the reader already has and what is said twice', () => {
    const answered = { openQuestions: [{ question: 'Which separator?', answer: 'Semicolon', settledBy: 'person' as const }] }
    const records = [spec(1, 'Old', 1, answered), spec(2, 'Newer', 2, answered), spec(3, 'Discarded', 3, { ...answered, state: 'discarded' }),
      spec(4, 'This one', 4, { openQuestions: [{ question: 'Q?', answer: 'A', settledBy: 'person' }] }), spec(5, 'Not agreed yet', 5, { state: 'intent', openQuestions: [{ question: 'Q?', answer: 'B', settledBy: 'person' }] })]
    expect(decidedBefore(records, [4])).toBe('- Which separator? Semicolon (Spec 2, Newer)')
  })
  it('never takes more than its room, and says each one whole or not at all', () => {
    const many = Array.from({ length: 40 }, (_, index) => spec(index + 1, 'A title of some length', index + 1, { openQuestions: [{ question: `Question number ${index + 1}, with some words?`, answer: 'x'.repeat(400), settledBy: 'person' }] }))
    const text = decidedBefore(many)
    expect(text.length).toBeLessThanOrEqual(1_500)
    expect(text.split('\n')[0]).toContain('Question number 40')
    expect(text.split('\n').every(line => line.endsWith('A title of some length)'))).toBe(true)
  })
})

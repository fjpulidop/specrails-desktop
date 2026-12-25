import { describe, expect, it } from 'vitest'
import {
  carefulOf, chosenOption, criterionStanding, definingDecisions, deliveryLinks, intentGaps, limitUsed, personTasks, railRunState, reviewsExhausted, specRunState, summaryNeedsPerson, verificationIsCurrent,
  untouchedQuestions, type ReviewRound, type SpecQuestion, type SpecRecord, type SpecStanding,
} from '../spec-record'

export function record(over: Partial<SpecRecord> = {}): SpecRecord {
  return { id: 7, state: 'saved', title: 'Export customers', problem: 'People copy the list by hand.', outcome: 'The list can be exported.',
    criteria: [{ id: 'C1', text: 'There is an Export button.', kind: 'checkable', accepted: true, proposedBy: 'agent' }, { id: 'C2', text: 'It looks tidy.', kind: 'judgement', accepted: true, proposedBy: 'person' }],
    constraints: [], outOfScope: [], openQuestions: [], marks: [], decisions: [], amendments: [], proofs: [], findings: [], reviews: [], rules: {}, createdAt: '2026-12-18T10:00:00.000Z', updatedAt: '2026-12-18T10:00:00.000Z', ...over }
}
const round = (kind: ReviewRound['kind'], approved = false): ReviewRound => ({ round: 1, kind, at: '', candidateHash: 'h', approved, summary: '' })

describe('what an Intent lacks before it can be saved', () => {
  it('names each thing in the order the person meets it', () => {
    const intent = record({ state: 'intent', title: ' ', outcome: '', criteria: [{ id: 'C1', text: 'x', kind: 'checkable', accepted: false, proposedBy: 'agent' }, { id: 'C2', text: 'y', kind: 'checkable', accepted: true, proposedBy: 'person' }, { id: 'C3', text: 'gone', kind: 'checkable', accepted: false, proposedBy: 'agent', retiredBy: 'A1' }],
      openQuestions: [{ question: 'a?' }, { question: 'b?', answer: 'yes' }, { question: 'c?', delegated: true }], marks: [{ id: 'M1', about: 'coverage', text: 'm', state: 'open', at: '' }, { id: 'M2', about: 'question', text: 'n', state: 'dismissed', at: '' }] })
    expect(intentGaps(intent)).toEqual([{ kind: 'title' }, { kind: 'outcome' }, { kind: 'acceptance', ids: ['C1'] }, { kind: 'questions', count: 1 }, { kind: 'marks', count: 1 }])
    expect(intentGaps(record({ state: 'intent', criteria: [] }))).toEqual([{ kind: 'criteria' }])
    expect(intentGaps(record({ state: 'intent' }))).toEqual([])
  })
})

describe('what the card of an Intent asks and decides', () => {
  const question: SpecQuestion = { question: 'Which separator?', options: [{ text: 'Comma' }, { text: 'Semicolon', recommended: true }] }
  it('says what the choices that stand may collide with, once each', () => {
    const options = [{ text: 'Comma', careful: 'Names with commas break it.' }, { text: 'Semicolon', recommended: true as const, careful: 'Old spreadsheets open it badly.' }]
    const decision = { id: 'D1', text: 'Included.', reason: '', at: '', by: 'person' as const, defining: true as const, otherwise: { text: 'Included.', careful: 'They asked to be forgotten.' }, turned: { text: 'Left out.', reason: 'r', at: '' } }
    const intent = record({ careful: ['They asked to be forgotten.'], openQuestions: [{ ...question, options }], decisions: [decision] })
    expect(carefulOf(intent)).toEqual(['They asked to be forgotten.', 'Old spreadsheets open it badly.'])
    expect(carefulOf({ ...intent, careful: undefined, openQuestions: [{ ...question, options, delegated: true }], decisions: [{ ...decision, text: 'Left out.', turned: undefined }] })).toEqual([])
  })
  it('shows the recommended option as chosen until the person says otherwise', () => {
    expect(chosenOption(question)).toBe(1)
    expect(chosenOption({ ...question, answer: 'Comma', settledBy: 'person' })).toBe(0)
    // What they wrote themselves, and what they left to the agent, is none of the options.
    expect(chosenOption({ ...question, answer: 'Tabs', settledBy: 'person' })).toBeNull()
    expect(chosenOption({ ...question, delegated: true })).toBeNull()
    expect(chosenOption({ question: 'Who can export?' })).toBeNull()
    expect(untouchedQuestions(record({ openQuestions: [question, { ...question, answer: 'Comma' }, { ...question, delegated: true }] }))).toEqual([question])
  })
  it('tells what was decided while defining from what was decided while building', () => {
    const decision = { id: 'D1', text: 'Comma as separator.', reason: 'It is what the others use.', at: '', by: 'agent' as const }
    expect(definingDecisions(record({ decisions: [{ ...decision, defining: true }, { ...decision, id: 'D2' }] })).map((item) => item.id)).toEqual(['D1'])
  })
})

describe('how a criterion stands', () => {
  it('tells nothing-yet from a proof, a proof from one that passed on the content as it is now, and what is the person’s to judge', () => {
    const spec = record({ proofs: [{ criterionId: 'C1', kind: 'test', registeredAt: '', passedOn: 'hash-1' }] })
    const [c1, c2] = spec.criteria
    expect(criterionStanding(record(), c1!)).toBe('unproven')
    expect(criterionStanding(spec, c1!, 'hash-1')).toBe('verified')
    expect(criterionStanding(spec, c1!, 'hash-2')).toBe('proven')
    expect(criterionStanding(spec, c1!)).toBe('proven')
    // Its proof runs a command that is not accepted on this computer: here nothing shows it.
    expect(criterionStanding(spec, c1!, 'hash-1', ['C1'])).toBe('unproven')
    expect(criterionStanding(spec, c2!, 'hash-1')).toBe('judgement')
    expect(criterionStanding(spec, { ...c1!, retiredBy: 'A1' }, 'hash-1')).toBe('retired')
  })
})

describe('a Spec in the status vocabulary', () => {
  it('speaks through its rail’s standing when it is on one, through its own state otherwise', () => {
    expect((['intent', 'saved', 'building', 'stopped', 'delivered', 'closed', 'discarded'] as const).map((state) => specRunState(state))).toEqual(['queued', 'queued', 'working', 'blocked', 'review', 'done', 'stopped'])
    expect((['queued', 'working', 'delivering', 'watching-ci', 'paused-quota', 'paused-network', 'delivered', 'stopped'] as const).map(railRunState)).toEqual(['queued', 'working', 'working', 'working', 'paused', 'paused', 'review', 'blocked'])
    expect(specRunState('building', 'paused-quota')).toBe('paused')
  })
})

describe('what waits for the person', () => {
  const standing = (over: Partial<SpecRecord>, gaps: SpecStanding['gaps'] = []): Pick<SpecStanding, 'record' | 'gaps'> => ({ record: record(over), gaps })
  it('is an amendment the agent asked for, the go-ahead of a delivery, or a Spec that stopped', () => {
    const pending = { id: 'A1', change: 'changed' as const, criterionId: 'C1', reason: 'r', at: '', by: 'agent' as const, state: 'pending' as const }
    expect(personTasks(standing({ state: 'building', mode: 'live', amendments: [pending, { ...pending, id: 'A2', state: 'applied' }] }, [{ kind: 'amendment', text: '', refs: ['A1'] }]))).toEqual([{ kind: 'amendment', amendment: pending }])
    expect(personTasks(standing({ state: 'building', mode: 'live' }))).toEqual([{ kind: 'deliver' }])
    const stop = { rule: 'budget' as const, reason: 'Out of time.', at: '' }
    expect(personTasks(standing({ state: 'stopped', mode: 'alone', stop }))).toEqual([{ kind: 'stopped', stop }])
  })

  it('asks nothing while a rail works, while something is still missing, or once it is delivered', () => {
    expect(personTasks(standing({ state: 'building', mode: 'alone' }))).toEqual([])
    expect(personTasks(standing({ state: 'building', mode: 'live' }, [{ kind: 'verification', text: '' }]))).toEqual([])
    expect(personTasks(standing({ state: 'delivered', mode: 'live' }))).toEqual([])
    expect(personTasks(standing({ state: 'saved' }))).toEqual([])
  })

  it('hands the person the findings that still block once no review is left', () => {
    const exhausted = [round('full'), round('check'), round('check')]
    expect(reviewsExhausted({ reviews: exhausted })).toBe(true)
    expect(reviewsExhausted({ reviews: [round('full'), round('check')] })).toBe(false)
    expect(reviewsExhausted({ reviews: [...exhausted, round('full')] })).toBe(false)
    const gaps: SpecStanding['gaps'] = [{ kind: 'findings', text: '', refs: ['R1', 'R4'] }]
    expect(personTasks(standing({ state: 'building', mode: 'live', reviews: exhausted }, gaps))).toEqual([{ kind: 'findings', ids: ['R1', 'R4'] }])
    // Reviews are left: the agent goes on.
    expect(personTasks(standing({ state: 'building', mode: 'live', reviews: [round('full')] }, gaps))).toEqual([])
    // Something else is missing too: that comes first.
    expect(personTasks(standing({ state: 'building', mode: 'live', reviews: exhausted }, [...gaps, { kind: 'verification', text: '' }]))).toEqual([])
  })

  it('is told by a summary alone for the mission list', () => {
    expect(summaryNeedsPerson({ state: 'stopped', amendments: { applied: 0, pending: 0 } })).toBe(true)
    expect(summaryNeedsPerson({ state: 'building', amendments: { applied: 1, pending: 1 } })).toBe(true)
    expect(summaryNeedsPerson({ state: 'building', amendments: { applied: 3, pending: 0 } })).toBe(false)
  })
})

describe('limits, verification and delivery', () => {
  it('says how much of each limit is used, and nothing where there is no limit or no figure', () => {
    expect(limitUsed({ workedMs: 60 * 60_000, spentUsd: 2.5 }, { minutes: 240, spendUsd: 10 })).toEqual({ time: 0.25, spend: 0.25 })
    expect(limitUsed({ workedMs: 999 * 60_000, spentUsd: null }, { minutes: 240, spendUsd: 10 })).toEqual({ time: 1, spend: null })
    expect(limitUsed({ workedMs: 5, spentUsd: 1 }, { minutes: null, spendUsd: null })).toEqual({ time: null, spend: null })
    expect(limitUsed(undefined, { minutes: 240, spendUsd: 10 })).toEqual({ time: null, spend: null })
  })

  it('knows whether the last verification describes the content as it is now', () => {
    const last = { status: 'passed', deliverable: true, at: '', candidateHash: 'h1', checks: [] }
    expect(verificationIsCurrent({ candidateHash: 'h1', lastVerification: last })).toBe(true)
    expect(verificationIsCurrent({ candidateHash: 'h2', lastVerification: last })).toBe(false)
    expect(verificationIsCurrent({ lastVerification: last })).toBe(false)
    expect(verificationIsCurrent({ candidateHash: 'h1' })).toBe(false)
  })

  it('lists the pull requests of a delivery once each, and the branches that stayed local', () => {
    expect(deliveryLinks(undefined)).toEqual({ pullRequests: [], localBranches: [] })
    expect(deliveryLinks({ deliveredAt: '', commits: [], prUrl: 'https://example.test/pr/1', pullRequests: [{ repositoryId: 'app', branch: 'spec/x', prUrl: 'https://example.test/pr/1' }, { repositoryId: 'api', branch: 'spec/x', prUrl: 'https://example.test/pr/2' }, { repositoryId: 'docs', branch: 'spec/x', local: true }] }))
      .toEqual({ pullRequests: ['https://example.test/pr/1', 'https://example.test/pr/2'], localBranches: ['spec/x'] })
  })
})

import { describe, expect, it } from 'vitest'
import { SpecRecordError } from '../../specs/domain/spec-record'
import { amendmentInputs, decisionInputs, deliveryAnswer, leftInputs, proofInputs, refusedProofs } from './build-input'
import type { DeliverOutcome } from './deliver-service'

describe('what the routes of a build take in', () => {
  it('reads one proof or several, and none when one of them is of no kind there is', () => {
    const command = { executable: 'npm', args: ['test'] }
    expect(proofInputs({ criterionId: 'C1', kind: 'test', command, artifact: 3 })).toEqual([{ criterionId: 'C1', kind: 'test', command }])
    expect(proofInputs({ proofs: [{ criterionId: 'C1', kind: 'evidence', artifact: 'a.png', note: 'the screen' }, { criterionId: 'C2', kind: 'note', note: 'look at the menu' }] })).toEqual([{ criterionId: 'C1', kind: 'evidence', artifact: 'a.png', note: 'the screen' }, { criterionId: 'C2', kind: 'note', note: 'look at the menu' }])
    expect(proofInputs({ proofs: [{ criterionId: 'C1', kind: 'test', command }, { criterionId: 'C2', kind: 'photo' }] })).toBeNull()
    for (const wrong of [undefined, null, 'C1', {}]) expect(proofInputs(wrong)).toBeNull()
    expect(proofInputs({ proofs: [] })).toEqual([])
  })

  it('reads one decision or several', () => {
    expect(decisionInputs({ text: 'Semicolons', reason: 'Their Excel', criteria: ['C1', 2], outsideSpec: 'yes' })).toEqual([{ text: 'Semicolons', reason: 'Their Excel', criteria: ['C1', '2'] }])
    expect(decisionInputs({ decisions: [{ text: 'A', reason: 'B', outsideSpec: true }, { text: 'C' }] })).toEqual([{ text: 'A', reason: 'B', outsideSpec: true }, { text: 'C', reason: '' }])
    expect(decisionInputs({ text: 'A', reason: 'B', replaces: ['D3'], beforePublishing: true })).toEqual([{ text: 'A', reason: 'B', replaces: ['D3'], beforePublishing: true }])
    expect(decisionInputs({ text: 'A', reason: 'B', replaces: 'D3', beforePublishing: 'yes' })).toEqual([{ text: 'A', reason: 'B' }])
  })

  it('reads what an amendment undoes, and the remarks that stay as they are', () => {
    expect(amendmentInputs({ change: 'retired', criterionId: 'C2', reason: 'R', replaces: ['D1'] })).toEqual([{ change: 'retired', criterionId: 'C2', reason: 'R', replaces: ['D1'] }])
    expect(leftInputs({ left: [{ id: 'R2', reason: 'It is asked like that.' }, 'R3'] })).toEqual([{ id: 'R2', reason: 'It is asked like that.' }, { id: '', reason: '' }])
    for (const none of [undefined, {}, { left: 'R2' }]) expect(leftInputs(none)).toEqual([])
  })
})

describe('what they give back', () => {
  it('each proof that was not registered, with what its run said', () => {
    expect(refusedProofs([{ criterionId: 'C1', error: new SpecRecordError('proof-failed', 'C1 did not pass.', ['expected 2']) }, { criterionId: 'C9', error: new SpecRecordError('unknown-criterion', 'There is no C9.') }] as never))
      .toEqual([{ criterionId: 'C1', error: 'proof-failed', detail: 'C1 did not pass.', details: ['expected 2'] }, { criterionId: 'C9', error: 'unknown-criterion', detail: 'There is no C9.' }])
  })

  it('a delivery with what is left to say, and only what there is', () => {
    const remarks = [{ id: 'R2', text: 'A shorter name', blocking: false }]
    const delivered = { delivered: true, change: {}, pullRequests: [{ repositoryId: 'app', branch: 'spec/1' }], summary: 's', withOpenFindings: false, unreviewedChanges: false } as unknown as DeliverOutcome
    expect(deliveryAnswer(delivered)).toEqual({ delivered: true, pullRequests: [{ repositoryId: 'app', branch: 'spec/1' }], summary: 's', withOpenFindings: false, unreviewedChanges: false })
    expect(deliveryAnswer({ ...delivered, remarks } as DeliverOutcome, ['Write the guide'])).toMatchObject({ remarks, planLeft: ['Write the guide'] })
    expect(deliveryAnswer({ ...delivered, toFillIn: [{ id: 'D2', text: 'The phone is empty.', reason: 'Only they know it.', at: 'x', by: 'agent' }] } as DeliverOutcome)).toMatchObject({ toFillIn: [{ id: 'D2', text: 'The phone is empty.' }] })
    expect(deliveryAnswer(delivered, [], ['Pay by card'])).toMatchObject({ later: ['Pay by card'] })
    // The record of the change never travels in the answer.
    expect(deliveryAnswer(delivered)).not.toHaveProperty('change')
    const stopped = deliveryAnswer({ delivered: false, step: 'proofs', reason: 'C1 has no proof.', refs: ['C1'], refusals: [{ criterionId: 'C1', error: new SpecRecordError('proof-failed', 'C1 did not pass.') }], forPerson: true } as unknown as DeliverOutcome)
    expect(stopped).toEqual({ delivered: false, step: 'proofs', reason: 'C1 has no proof.', refs: ['C1'], refused: [{ criterionId: 'C1', error: 'proof-failed', detail: 'C1 did not pass.' }], forPerson: true })
    expect(deliveryAnswer({ delivered: false, step: 'review', reason: 'r', refusals: [] } as unknown as DeliverOutcome)).toEqual({ delivered: false, step: 'review', reason: 'r' })
    expect(deliveryAnswer({ delivered: false, step: 'review', reason: 'r', stillOpen: 'It still fails with one client.' })).toEqual({ delivered: false, step: 'review', reason: 'r', stillOpen: 'It still fails with one client.' })
  })
})

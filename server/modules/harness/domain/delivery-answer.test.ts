import { describe, expect, it } from 'vitest'
import { deliveryEnded, deliverySummary } from './delivery-answer'

describe('what the agent is told of a delivery', () => {
  it('says where it went, and never that a pull request was opened when none was', () => {
    expect(deliverySummary({ delivered: true, pullRequests: [{ prUrl: 'https://example.test/pr/1', branch: 'spec/1' }] })).toContain('Delivered: https://example.test/pr/1.')
    const local = deliverySummary({ delivered: true, pullRequests: [{ branch: 'spec/1', local: true }] })
    expect(local).toContain('Delivered.'); expect(local).toContain('committed on spec/1')
    expect(deliverySummary({ delivered: true, pullRequests: [{ branch: 'spec/1' }] })).toContain('spec/1 was pushed, but no pull request was opened')
  })

  it('brings what the review left, what went out open and the steps nobody said were done', () => {
    const said = deliverySummary({ delivered: true, withOpenFindings: true, remarks: [{ id: 'R2', text: 'The name could be shorter' }], planLeft: ['Write the guide'] })
    for (const line of ['findings that still block', 'say each to the person in one line', '"Write the guide"']) expect(said).toContain(line)
    expect(deliverySummary({ delivered: true })).not.toContain('steps of your plan')
  })

  it('has the agent offer to define what the person left for after it, the first one now and the rest kept', () => {
    expect(deliverySummary({ delivered: true, later: ['Pay by card.', 'Send the receipt.'] })).toContain('What the person left for after it: 1. Pay by card. 2. Send the receipt. Offer to define the first one now, with the rest written again in its later.')
    expect(deliverySummary({ delivered: true, later: ['Pay by card.'] })).toMatch(/1\. Pay by card\. Offer to define the first one now\.$/)
    expect(deliverySummary({ delivered: true })).not.toContain('left for after it')
  })

  it('says at which step it stopped and what comes next in each case', () => {
    const next = (step: string, forPerson = false): string => deliverySummary({ delivered: false, step, reason: 'Why it stopped.', ...(forPerson ? { forPerson } : {}) })
    expect(next('proofs')).toMatch(/^Not delivered\. Stopped at proofs: Why it stopped\. Call deliver again with those proofs, and only those\.$/)
    expect(next('verification')).toContain('Put it right and call deliver again.')
    // How something is shown is said once, unless it changes.
    expect(next('verification')).not.toContain('is kept')
    expect(deliverySummary({ delivered: false, step: 'verification', reason: 'One fails.', refs: ['C1'] })).toContain('How you showed each criterion is kept: send only what changes.')
    expect(deliverySummary({ delivered: false, step: 'proofs', reason: 'C2 has none.', refused: [{ criterionId: 'C1', detail: 'C1 did not pass.' }] })).toContain('One that ran and did not pass is kept')
    expect(next('review')).toMatch(/Put it right and call deliver again\.$/)
    expect(deliverySummary({ delivered: false, step: 'review', reason: 'One blocks.', findings: [{ id: 'R1', text: 'x' }], remarks: [{ id: 'R2', text: 'A typo' }] })).toContain('put right with it what takes a minute')
    expect(next('confirmation', true)).toContain('ask whether to deliver')
    expect(next('confirmation', true)).toContain('words: what they wrote, copied')
    // Why their words are not a yes already says what to do: it is not told to ask as if it had not.
    const notAYes = deliverySummary({ delivered: false, step: 'confirmation', forPerson: true, why: 'not-a-yes', reason: 'They ask something. Answer it.' })
    expect(notAYes).toBe('Not delivered. Stopped at confirmation: They ask something. Answer it. Nothing was run again, and they can also deliver it themselves.')
    expect(next('review', true)).toContain('A yes written here does not deliver it')
    expect(next('amendments', true)).toContain('the person\'s to decide')
    expect(next('amendments')).toContain('go on with what does not depend on it')
  })

  it('alone, has what takes a minute put right before it goes out, or left with why', () => {
    const said = deliverySummary({ delivered: false, step: 'review', why: 'remarks', reason: 'The reviewer approves the work.', remarks: [{ id: 'R2', text: 'The focus is lost' }] })
    expect(said).toContain('Put these right, with a test when one would have noticed, and call deliver again.')
    expect(said).toContain('left: [{ id, reason }]')
  })

  it('has the person told of what only they can give while it is still empty, and asked for it when they are there', () => {
    const toFillIn = [{ id: 'D2', text: 'The phone of the shop is empty (config/shop.json).' }]
    expect(deliverySummary({ delivered: true, toFillIn })).toContain('What only they can give is still empty (toFillIn): say it to them, with where it goes.')
    expect(deliverySummary({ delivered: false, step: 'confirmation', reason: 'It waits.', forPerson: true, toFillIn })).toContain('ask them for what is still empty (toFillIn')
    expect(deliverySummary({ delivered: true })).not.toContain('empty')
    expect(deliveryEnded({ delivered: true, toFillIn })).toContain('- D2, still empty: The phone of the shop is empty (config/shop.json).')
  })

  it('told in a turn of its own, carries what the proofs and the review said, a line each', () => {
    const lines = deliveryEnded({ delivered: false, step: 'review', reason: 'One finding blocks.', refused: [{ criterionId: 'C1', detail: 'C1 did not pass.' }], findings: [{ id: 'R1', text: 'It fails with no clients', file: 'src/export.ts', line: 12 }], remarks: [{ id: 'R2', text: 'A shorter name' }] }).split('\n')
    expect(lines[0]).toMatch(/^The delivery you asked for has ended\. Not delivered\. Stopped at review/)
    expect(lines.slice(1)).toEqual(['- C1 did not pass.', '- R1: It fails with no clients [src/export.ts:12]', '- R2: A shorter name'])
    expect(deliveryEnded({ delivered: true, remarks: [{ id: 'R2', text: 'A shorter name', file: 'a.ts' }] })).toContain('- R2: A shorter name [a.ts]')
    expect(deliveryEnded({ delivered: false, step: 'review', reason: 'One finding blocks.', findings: [{ id: 'R1', text: 'It fails with no clients' }], stillOpen: 'With one client it still fails.' })).toMatch(/- R1: It fails with no clients\n- What is still open, in the reviewer's words: With one client it still fails\.$/)
  })
})

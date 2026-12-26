import { describe, expect, it } from 'vitest'
import { defineIntent } from './intent-card'
import { deliveryTitle, renderDeliverySummary, type DeliveryFacts } from './spec-delivery'
import { amend, leaveFindings, newIntent, recordDecision, type SpecRecord } from './spec-record'

const AT = '2026-12-20T10:00:00.000Z'
const facts = (given: Partial<DeliveryFacts> = {}): DeliveryFacts => ({ preexisting: [], flaky: [], installed: [], withOpenFindings: false, unreviewedChanges: false, changedRules: [], ...given })
const defined = defineIntent(newIntent(4, AT, { title: 'Delete account' }), {
  problem: 'Only support can.', outcome: 'They delete it themselves.', criteria: [{ text: 'It asks for the password' }, { text: 'The orders stay, without a name' }, { text: 'The notice reads well', kind: 'judgement' }],
  careful: ['It cannot be undone'], openQuestions: [], decisions: [{ text: 'At once', reason: 'Nothing to wait for' }],
}, 'agent', AT)
const command = { repositoryId: 'primary', command: 'npm', args: ['test', '--', 'account'] }
const record: SpecRecord = {
  ...defined,
  found: { at: AT, places: [{ path: 'src/secret-place.ts', why: 'It deletes' }], today: 'It is done by hand', reuse: [], commands: [], discarded: ['src/old.ts'] },
  proofs: [
    { criterionId: 'C1', kind: 'test', command, note: 'asks for the password\n  before it deletes', at: AT },
    { criterionId: 'C2', kind: 'test', command, at: AT },
    { criterionId: 'C3', kind: 'note', note: 'Open Profile and press Delete account', at: AT },
  ],
  amendments: [{ id: 'A1', change: 'changed', criterionId: 'C2', before: 'The orders go', after: 'The orders stay, without a name', reason: 'The law asks for them', at: AT, by: 'person', state: 'applied', said: { text: 'no, los pedidos que se queden, que mi gestor me mata', messageId: 'm1' } }],
  findings: [
    { id: 'R1', blocking: false, about: 'proof', ref: 'C2', text: 'It does not look at the invoice.', file: 'src/account.test.ts', line: 12, state: 'open', openedIn: 1 },
    { id: 'R2', blocking: true, about: 'defect', text: 'The dialog cannot be closed.', state: 'closed', openedIn: 1 },
  ],
} as unknown as SpecRecord

describe('what a delivery says about itself', () => {
  it('says how each criterion is shown: the command, and the test of it that does', () => {
    const text = renderDeliverySummary(record, facts())
    expect(text).toContain('- **C1** It asks for the password — test `npm test -- account`: asks for the password before it deletes\n')
    expect(text).toContain('- **C2** The orders stay, without a name — test `npm test -- account`\n')
    expect(text).toContain('### For you to judge\n\n- **C3** The notice reads well — for you to look at: Open Profile and press Delete account\n')
  })

  it('brings what was decided, what changed of what was asked and what the review left open, and nothing it closed', () => {
    const text = renderDeliverySummary(record, facts())
    expect(text).toContain('- **D1** At once. Nothing to wait for')
    expect(text).toContain('- **A1** (person) C2: "The orders go" → "The orders stay, without a name". The law asks for them')
    expect(text).toContain('### Review notes\n\n- **R1** (C2) It does not look at the invoice. — `src/account.test.ts:12`')
    expect(text).not.toContain('The dialog cannot be closed.')
  })

  it('says first what is still to be filled in, and of two decisions that say the opposite only the one that holds', () => {
    let now = recordDecision({ ...record, state: 'building', mode: 'alone' }, { text: 'The confirmation leaves the address to write to empty (config/mail.json)', reason: 'Only they know it', by: 'agent', beforePublishing: true }, AT).record
    now = recordDecision(now, { text: 'After a day', reason: 'They may regret it', by: 'agent', replaces: ['D1'] }, AT).record
    now = amend(now, { change: 'retired', criterionId: 'C3', reason: 'There is no notice', by: 'agent', replaces: ['D3'] }, 'alone', AT).record
    const text = renderDeliverySummary(leaveFindings(now, [{ id: 'R1', reason: 'There are no invoices yet.' }], AT), facts())
    expect(text).toContain('They delete it themselves.\n\n### To fill in before it is published\n\n- **D2** The confirmation leaves the address to write to empty (config/mail.json)\n')
    expect(text).toContain('retired C3: "The notice reads well". There is no notice _(in place of D3, "After a day")_')
    expect(text).toContain('It does not look at the invoice. — `src/account.test.ts:12` _Left as it is: There are no invoices yet._')
    expect(text).not.toContain('At once')
    expect(renderDeliverySummary(recordDecision({ ...record, state: 'building', mode: 'alone' }, { text: 'After a day', reason: 'They may regret it', by: 'agent', replaces: ['D1'] }, AT).record, facts()))
      .toContain('### Decisions\n\n- **D2** After a day. They may regret it _(in place of D1, "At once")_\n')
  })

  it('leaves out what was said and seen on the way: the words of the person, what was read of the project and what they were warned of', () => {
    const text = renderDeliverySummary(record, facts({ withOpenFindings: true, unreviewedChanges: true, changedRules: ['No time limit'] }))
    for (const own of ['mi gestor', 'secret-place', 'by hand', 'src/old.ts', 'cannot be undone']) expect(text).not.toContain(own)
    expect(text).toContain('**Delivered with review findings that still block.**')
    expect(text).toContain('**Some changes were made after the last review**')
  })

  it('has a title that fits a commit', () => {
    expect(deliveryTitle({ id: 4, title: ' Delete\n account ' })).toBe('Delete account')
    expect(deliveryTitle({ id: 4, title: '' })).toBe('Spec 4')
    expect(deliveryTitle({ id: 4, title: 'a'.repeat(90) })).toHaveLength(72)
  })
})

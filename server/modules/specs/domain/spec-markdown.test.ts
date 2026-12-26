import { describe, expect, it } from 'vitest'
import { agree, changeIntentPart, closeReading, defineIntent } from './intent-card'
import { renderSpecMarkdown } from './spec-markdown'
import { DEFAULT_SPEC_RULES, newIntent, recordDecision, startBuilding, type SpecRecord } from './spec-record'

const AT = '2026-12-20T10:00:00.000Z', hash = (text: string): string => text
const defined = defineIntent(newIntent(4, AT, { title: 'Delete account' }), {
  problem: 'Only support can.', outcome: 'They delete it themselves.', criteria: [{ text: 'It asks for the password', shown: 'A test with a wrong one' }], completes: 'The email, when there are templates', later: ['Closing it for a while, once it can be deleted'],
  openQuestions: [{ question: 'What of its orders?', options: [{ text: 'Keep them without a name', recommended: true }, { text: 'Delete them', careful: 'The law asks for them for five years' }] }],
  decisions: [{ text: 'At once', reason: 'Nothing to wait for', otherwise: 'After 30 days' }, { text: 'From the profile', reason: 'It is where they look' }], seeing: 'Open Profile', careful: ['It cannot be undone'],
}, 'agent', AT)
const written = (record: SpecRecord): string => renderSpecMarkdown(record, DEFAULT_SPEC_RULES)

describe('the readable Spec', () => {
  it('says how each criterion is shown, what was decided with its other way, how it will be seen and what to be careful with', () => {
    const text = written(defined)
    for (const said of ['- **C1** It asks for the password _(not accepted yet)_\n  - Shown by: A test with a wrong one', '## How it will be seen\n\nOpen Profile', '## Careful\n\n- It cannot be undone\n', '- **D1** At once\n  - Why: Nothing to wait for\n  - Instead: After 30 days\n- **D2** From the profile\n  - Why: It is where they look', '## Completed later\n\nThe email, when there are templates', '## What comes after it\n\n- Closing it for a while, once it can be deleted\n']) expect(text).toContain(said)
  })
  it('says what the person made of it, and keeps apart what is decided while it is built', () => {
    let record = changeIntentPart(changeIntentPart(defined, { decision: 'D1', turn: true }, AT), { question: 0, option: 1 }, AT)
    record = agree(closeReading({ ...record, readerSeen: { body: '', criteria: {}, fullAt: AT } }, hash, AT), { then: 'live', via: 'app' }, AT)
    const text = written(recordDecision(startBuilding(record, 'live', AT), { text: 'In a dialog', reason: 'Like the others', by: 'agent' }, AT).record)
    for (const said of ["- **D1** After 30 days\n  - The person's own. It was: At once", '- What of its orders?\n  - Delete them', '- The law asks for them for five years', '## Decisions\n\n- **D3** In a dialog\n  - Why: Like the others _(agent, 2026-12-20)_']) expect(text).toContain(said)
  })
  it('has none of that when nobody wrote it', () => {
    expect(written(newIntent(1, AT, { title: 'T' }))).not.toMatch(/Shown by|How it will be seen|Careful|Decided|Completed later|What comes after it|Decisions/)
  })
})

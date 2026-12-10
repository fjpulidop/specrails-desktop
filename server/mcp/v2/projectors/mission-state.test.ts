import { describe, expect, it } from 'vitest'
import { projectCards } from './mission-state'

const draft = (ready: boolean) => '```intent-draft\n' + JSON.stringify({
  title: 'Greeting', problem: 'People are not greeted.', outcome: 'A greeting shows on load.',
  successSignals: ['The greeting shows'], affects: ['Visitors'], constraints: [], openQuestions: [],
  readings: { restated: 'Show a greeting.', alternative: 'Send a greeting email.', discriminator: 'On screen or by email?' }, ready,
}) + '\n```'

describe('intent-draft card decisions', () => {
  it('an open intent asks which reading; a settled one offers only Explore or Delegate, as the card does', () => {
    const open = projectCards([{ id: 'm1', role: 'assistant', content: draft(false), created_at: 'now' }], { busy: false })
    expect(open.find((card) => card.kind === 'intent-draft')?.decisions).toEqual(['restated', 'alternative'])
    const settled = projectCards([{ id: 'm2', role: 'assistant', content: draft(true), created_at: 'now' }], { busy: false })
    expect(settled.find((card) => card.kind === 'intent-draft')?.decisions).toEqual(['explore', 'delegate'])
  })
})

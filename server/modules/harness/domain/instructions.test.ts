import { describe, expect, it } from 'vitest'
import { BUILD_INSTRUCTIONS } from './instructions'
import { INTENT_PLAN_REMINDER } from '../../missions/runtime/flow-turn-context'

describe('what the agent building a Spec is told', () => {
  it('shows its plan where the person follows it: specrails_mission plan, every step with its status', () => {
    // Without the tool named, agents building a Spec kept no plan at all: the plan pill never showed.
    expect(BUILD_INSTRUCTIONS).toContain('specrails_mission: plan, spec,')
    expect(BUILD_INSTRUCTIONS).toMatch(/show it with specrails_mission plan .*before the first change/)
    expect(BUILD_INSTRUCTIONS).toContain('in_progress as it starts')
    expect(BUILD_INSTRUCTIONS).toContain('completed once verified')
    // Every turn reminds it with the same tool.
    expect(INTENT_PLAN_REMINDER).toContain('specrails_mission plan')
  })
})

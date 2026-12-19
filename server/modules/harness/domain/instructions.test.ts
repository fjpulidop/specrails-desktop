import { describe, expect, it } from 'vitest'
import { BUILD_INSTRUCTIONS, LIVE_START_TEXT } from './instructions'
import { RAIL_TEXTS } from './supervisor'
import { INTENT_PLAN_REMINDER } from '../../missions/runtime/flow-turn-context'

describe('what the agent building a Spec is told', () => {
  it('always shows its plan where the person follows it, every step with its status', () => {
    // Without the tool named, agents building a Spec kept no plan at all: the plan pill never showed.
    expect(BUILD_INSTRUCTIONS).toContain('specrails_mission: plan, spec,')
    expect(BUILD_INSTRUCTIONS).toContain('building a Spec always takes more than one step: show your plan before the first change')
    // The agent's own task list is shown live as well: either is the plan.
    expect(BUILD_INSTRUCTIONS).toMatch(/your own task list \(TaskCreate\/TaskUpdate, TodoWrite or update_plan.*\) or specrails_mission plan/)
    expect(BUILD_INSTRUCTIONS).toContain('in_progress as it starts')
    expect(BUILD_INSTRUCTIONS).toContain('completed only once verified')
    // A plan that no longer fits the work is changed first, not followed.
    expect(BUILD_INSTRUCTIONS).toContain('when something you learn changes the work, change the plan first')
    // Every turn reminds it with the same tool.
    expect(INTENT_PLAN_REMINDER).toContain('specrails_mission plan')
    // And the go-ahead, live or alone, asks for it first: agents follow the message that starts them.
    for (const start of [LIVE_START_TEXT, RAIL_TEXTS.start]) expect(start).toContain('show your plan before the first change (your task list, or specrails_mission plan')
  })
})

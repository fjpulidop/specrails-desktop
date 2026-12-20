import { beforeEach, describe, expect, it } from 'vitest'
import { PROGRESS_AFTER, forgetPlanNudges, planNudge, withPlanNudge, type PlanNudgeFacts } from './plan-nudge'

const plan = (agentAt: number, statuses: string[]): PlanNudgeFacts => ({ agentAt, steps: statuses.map(agentStatus => ({ agentStatus })) })

describe('the plan line in a build action\'s answer', () => {
  beforeEach(() => forgetPlanNudges())

  it('says nothing without an open plan', () => {
    expect(planNudge(null, undefined, 'discovery')).toEqual({ line: null, memory: undefined })
    expect(withPlanNudge('c1', 'progress', 'C1 has its proof.', () => null)).toBe('C1 has its proof.')
  })

  it('asks to change the plan first when something is found, once per version of the plan', () => {
    let facts = plan(100, ['in_progress', 'pending'])
    const said: string[] = []
    for (let i = 0; i < 3; i++) said.push(withPlanNudge('c1', 'discovery', 'Recorded as D1.', () => facts))
    expect(said[0]).toBe('Recorded as D1. Plan: if this changes the work, change your plan first (add, drop or reorder steps), then go on.')
    expect(said.slice(1)).toEqual(['Recorded as D1.', 'Recorded as D1.'])
    // The agent changed its plan: the next finding may change it again.
    facts = plan(200, ['completed', 'in_progress'])
    expect(withPlanNudge('c1', 'discovery', 'Recorded as D2.', () => facts)).toContain('change your plan first')
  })

  it('asks to mark the finished steps when the plan has not moved for a few steps, once per version', () => {
    const facts = plan(100, ['completed', 'in_progress', 'pending', 'pending'])
    const said = Array.from({ length: PROGRESS_AFTER + 2 }, (_, i) => withPlanNudge('c1', 'progress', `C${i + 1} has its proof.`, () => facts))
    expect(said.slice(0, PROGRESS_AFTER - 1).every(text => !text.includes('Plan:'))).toBe(true)
    expect(said[PROGRESS_AFTER - 1]).toBe(`C${PROGRESS_AFTER} has its proof. Plan: 1 of 4 steps marked done, unchanged for your last ${PROGRESS_AFTER} steps: mark what you finished (your task list or specrails_mission plan); the person follows it.`)
    expect(said.slice(PROGRESS_AFTER).every(text => !text.includes('Plan:'))).toBe(true)
  })

  it('counts both kinds of step together, says each at most once, and keeps missions apart', () => {
    const facts = plan(100, ['in_progress', 'pending'])
    expect(withPlanNudge('c1', 'discovery', 'a', () => facts)).toContain('change your plan first')
    expect(withPlanNudge('c1', 'progress', 'b', () => facts)).toBe('b')
    expect(withPlanNudge('c1', 'progress', 'c', () => facts)).toContain('0 of 2 steps marked done')
    // Another mission has its own count.
    expect(withPlanNudge('c2', 'discovery', 'd', () => facts)).toContain('change your plan first')
  })
})

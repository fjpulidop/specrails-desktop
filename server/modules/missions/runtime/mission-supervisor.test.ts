import { describe, expect, it } from 'vitest'

import {
  PARKED_PROMPT_MS, PLAN_BUSY_CALLS, PLAN_HELPER_GRACE_MS, PLAN_NUDGE_EVERY_MS, PLAN_REVIEW_OVERDUE_MS, PLAN_STALE_MS, STUCK_AFTER_MS, decidePlanNudge, planIsStale, planNudgeText, superviseMission,
  type PlanNudgeFacts, type PlanNudgeStepFacts, type SupervisorFacts,
} from './mission-supervisor'
import type { CoreTurnProbe } from './core-session-runner'

const now = 1_000_000
const probe = (stage: CoreTurnProbe['stage'], ago = 0): CoreTurnProbe => ({ stage, stageSince: now - ago, inputId: 'in_1', turnId: null, coreSessionId: 'c1' })
const facts = (over: Partial<SupervisorFacts> = {}): SupervisorFacts => ({
  now, desktopTurn: null, reserved: false, agentTurn: false, corePhase: 'idle', pending: { total: 0, steersWaiting: 0 }, suspectSince: null, ...over,
})

describe('superviseMission', () => {
  it('does nothing for an idle mission, a legacy turn, or a turn still opening', () => {
    expect(superviseMission(facts())).toEqual({ action: null, suspectSince: null })
    expect(superviseMission(facts({ desktopTurn: { probe: null } }))).toEqual({ action: null, suspectSince: null })
    expect(superviseMission(facts({ desktopTurn: { probe: probe('opening', 10 * STUCK_AFTER_MS) } }))).toEqual({ action: null, suspectSince: null })
  })

  it('releases an input parked behind a deferred prompt past the safety net', () => {
    expect(superviseMission(facts({ desktopTurn: { probe: probe('awaiting-prompt', PARKED_PROMPT_MS - 1) } })).action).toBeNull()
    expect(superviseMission(facts({ desktopTurn: { probe: probe('awaiting-prompt', PARKED_PROMPT_MS) } })).action).toEqual({ kind: 'heal-turn', why: 'parked-prompt' })
  })

  it('suspects, then heals, a Desktop turn Core does not run for STUCK_AFTER_MS', () => {
    const first = superviseMission(facts({ desktopTurn: { probe: probe('accepted') }, corePhase: 'background' }))
    expect(first).toEqual({ action: null, suspectSince: now })
    expect(superviseMission(facts({ now: now + STUCK_AFTER_MS - 1, desktopTurn: { probe: probe('accepted') }, corePhase: 'background', suspectSince: now })).action).toBeNull()
    expect(superviseMission(facts({ now: now + STUCK_AFTER_MS, desktopTurn: { probe: probe('running') }, corePhase: 'idle', suspectSince: now }))).toEqual({ action: { kind: 'heal-turn', why: 'not-running' }, suspectSince: null })
  })

  it('never heals while Core runs a turn (ours or the agent\'s own ahead of ours)', () => {
    expect(superviseMission(facts({ desktopTurn: { probe: probe('running') }, corePhase: 'turn', suspectSince: now - 10 * STUCK_AFTER_MS }))).toEqual({ action: null, suspectSince: null })
    expect(superviseMission(facts({ desktopTurn: { probe: probe('accepted') }, corePhase: 'background', agentTurn: true, suspectSince: now - 10 * STUCK_AFTER_MS })).action).toBeNull()
  })

  it('delivers pending input nothing holds, steers into the agent\'s own turn, and leaves a reserved mission alone', () => {
    expect(superviseMission(facts({ pending: { total: 2, steersWaiting: 0 } })).action).toEqual({ kind: 'drain' })
    expect(superviseMission(facts({ pending: { total: 2, steersWaiting: 1 }, agentTurn: true })).action).toEqual({ kind: 'deliver-steers' })
    expect(superviseMission(facts({ pending: { total: 2, steersWaiting: 0 }, agentTurn: true })).action).toBeNull()
    expect(superviseMission(facts({ pending: { total: 2, steersWaiting: 0 }, reserved: true })).action).toBeNull()
  })
})

describe('decidePlanNudge (stale-plan reminder)', () => {
  const minute = 60_000
  const step = (over: Partial<PlanNudgeStepFacts> & Pick<PlanNudgeStepFacts, 'id' | 'position'>): PlanNudgeStepFacts => ({ content: `Step ${over.position}`, status: 'pending', agentStatus: 'pending', live: 0, liveSince: null, doneAt: null, ...over })
  const plan = (over: Partial<NonNullable<PlanNudgeFacts['plan']>> = {}): NonNullable<PlanNudgeFacts['plan']> => ({
    agentAt: now - 17 * minute, toolCalls: 4,
    steps: [step({ id: 's1', position: 1, status: 'in_progress', agentStatus: 'in_progress', content: 'Postures' }), step({ id: 's2', position: 2, content: 'Minecart' }), step({ id: 's3', position: 3, status: 'completed', agentStatus: 'completed' })],
    ...over,
  })
  const nudge = (over: Partial<PlanNudgeFacts> = {}): PlanNudgeFacts => ({ now, enabled: true, staleMs: PLAN_STALE_MS, plan: plan(), lastNudgeAt: null, turnRunning: true, ...over })

  it('fires when the plan has not changed for planStaleMs while the agent works, naming the steps to update', () => {
    const decision = decidePlanNudge(nudge())
    expect(decision).toMatchObject({ kind: 'nudge', stale: true, reasons: ['stale'], steps: [{ id: 's1', position: 1, ask: 'update' }] })
    const text = planNudgeText(decision as Extract<typeof decision, { kind: 'nudge' }>, 17)
    expect(text).toContain('has not changed for 17 min')
    expect(text).toContain('step 1 "Postures"')
    expect(text).toContain('Not a new task')
    expect(text.length).toBeLessThan(400)
  })

  it('fires when a helper runs on a step the agent still has as pending, or a step waits in review past 5 min', () => {
    const fresh = { agentAt: now - minute, toolCalls: 3 }
    const helperOnPending = decidePlanNudge(nudge({ plan: plan({ ...fresh, steps: [step({ id: 's2', position: 2, status: 'in_progress', live: 1, liveSince: now - PLAN_HELPER_GRACE_MS })] }) }))
    expect(helperOnPending).toMatchObject({ kind: 'nudge', stale: false, reasons: ['helper-on-pending'], steps: [{ id: 's2', ask: 'in_progress' }] })
    // Inside the grace: the agent is probably about to update it.
    expect(decidePlanNudge(nudge({ plan: plan({ ...fresh, steps: [step({ id: 's2', position: 2, status: 'in_progress', live: 1, liveSince: now - 10_000 })] }) })).kind).toBe('none')
    const review = decidePlanNudge(nudge({ plan: plan({ ...fresh, steps: [step({ id: 's4', position: 4, status: 'review', agentStatus: 'in_progress', doneAt: now - PLAN_REVIEW_OVERDUE_MS })] }) }))
    expect(review).toMatchObject({ kind: 'nudge', reasons: ['review-overdue'], steps: [{ id: 's4', ask: 'verify' }] })
    expect(planNudgeText(review as Extract<typeof review, { kind: 'nudge' }>, 1)).toContain('does not match the work in progress')
  })

  it('holds a second reminder inside 15 minutes, and while no turn runs to deliver into', () => {
    expect(decidePlanNudge(nudge({ lastNudgeAt: now - PLAN_NUDGE_EVERY_MS + 1 }))).toMatchObject({ kind: 'hold', waitsOn: 'cap', until: now + 1 })
    expect(decidePlanNudge(nudge({ lastNudgeAt: now - PLAN_NUDGE_EVERY_MS })).kind).toBe('nudge')
    expect(decidePlanNudge(nudge({ turnRunning: false }))).toMatchObject({ kind: 'hold', waitsOn: 'turn' })
  })

  it('follows the work, not only the clock: many tool calls without the plan moving remind it at once, once per version of the plan', () => {
    const fresh = { agentAt: now - minute }
    // A minute old, but the agent has worked past it: no waiting for the clock nor for the 15-minute cap.
    const busy = decidePlanNudge(nudge({ plan: plan({ ...fresh, toolCalls: PLAN_BUSY_CALLS }), lastNudgeAt: now - 2 * minute }))
    expect(busy).toMatchObject({ kind: 'nudge', stale: false, reasons: ['busy'], steps: [{ id: 's1', ask: 'update' }] })
    expect(planNudgeText(busy as Extract<typeof busy, { kind: 'nudge' }>, 1, 14)).toContain('has not changed for your last 14 tool calls')
    // Fewer calls: nothing yet.
    expect(decidePlanNudge(nudge({ plan: plan({ ...fresh, toolCalls: PLAN_BUSY_CALLS - 1 }) })).kind).toBe('none')
    // Already reminded about this version of the plan: not again until it changes.
    expect(decidePlanNudge(nudge({ plan: plan({ ...fresh, toolCalls: 3 * PLAN_BUSY_CALLS }), lastNudgeAt: now - 10_000 })).kind).toBe('none')
    // Turned off, or with no turn to deliver into, it waits like any reminder.
    expect(decidePlanNudge(nudge({ plan: plan({ ...fresh, toolCalls: PLAN_BUSY_CALLS }), enabled: false })).kind).toBe('none')
    expect(decidePlanNudge(nudge({ plan: plan({ ...fresh, toolCalls: PLAN_BUSY_CALLS }), turnRunning: false }))).toMatchObject({ kind: 'hold', waitsOn: 'turn' })
  })

  it('never fires when idle (no tool calls, no live helpers), without a plan, once finished, or when turned off', () => {
    expect(decidePlanNudge(nudge({ plan: plan({ toolCalls: 0 }) }))).toEqual({ kind: 'none', stale: false })
    expect(planIsStale({ now, staleMs: PLAN_STALE_MS, plan: plan({ toolCalls: 0 }) })).toBe(false)
    expect(decidePlanNudge(nudge({ plan: null }))).toEqual({ kind: 'none', stale: false })
    expect(decidePlanNudge(nudge({ plan: plan({ steps: [step({ id: 's1', position: 1, status: 'completed', agentStatus: 'completed' })] }) })).kind).toBe('none')
    expect(decidePlanNudge(nudge({ enabled: false }))).toEqual({ kind: 'none', stale: true })
    expect(decidePlanNudge(nudge({ staleMs: 30 * minute })).kind).toBe('none')
  })
})

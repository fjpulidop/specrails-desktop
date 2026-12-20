import { afterEach, describe, expect, it, vi } from 'vitest'

vi.mock('./agent-chat-registry', () => ({
  getAgentChatManager: () => ({ upsertSystemRow: (_id: string, _row: unknown, key: string) => key }),
}))

import { forgetMissionPlan, notePlanActivity, publishMissionPlan, subagentChanged } from './mission-plan'
import { MissionPlanNudger } from './mission-plan-nudge'
import { PLAN_BUSY_CALLS, PLAN_NUDGE_EVERY_MS } from './mission-supervisor'

afterEach(() => { forgetMissionPlan(); vi.useRealTimers() })

function setup(over: { turn?: boolean; delivered?: boolean; planNudge?: boolean } = {}) {
  let clock = Date.parse('2026-12-12T10:00:00Z')
  vi.useFakeTimers({ now: clock, toFake: ['Date'] })
  const steer = vi.fn(async (_id: string, _text: string) => over.delivered ?? true)
  const nudger = new MissionPlanNudger({
    now: () => clock,
    settings: () => ({ planNudge: over.planNudge ?? true, planStaleMinutes: 10 }),
    turnRunning: () => over.turn ?? true,
    steer,
  })
  const advance = (ms: number) => { clock += ms; vi.setSystemTime(clock) }
  return { nudger, steer, advance }
}

describe('MissionPlanNudger', () => {
  it('steers the reminder as soon as the agent has worked past its plan, without waiting for the clock, once per version', async () => {
    const { nudger, steer, advance } = setup()
    publishMissionPlan('busy', { title: 'Shake', steps: [{ content: 'Read the HUD', status: 'in_progress' }, { content: 'Shake the screen', status: 'pending' }] }, 'agent')
    for (let call = 1; call < PLAN_BUSY_CALLS; call++) notePlanActivity('busy')
    await nudger.check('busy')
    expect(steer).not.toHaveBeenCalled()
    notePlanActivity('busy')
    await nudger.check('busy')
    expect(steer).toHaveBeenCalledTimes(1)
    expect(steer.mock.calls[0]![1]).toContain(`your plan has not changed for your last ${PLAN_BUSY_CALLS} tool calls`)
    expect(steer.mock.calls[0]![1]).toContain('step 1 "Read the HUD" still in progress? update its status')
    // The agent goes on without touching it: not again for this version.
    for (let call = 0; call < PLAN_BUSY_CALLS; call++) notePlanActivity('busy')
    await nudger.check('busy')
    expect(steer).toHaveBeenCalledTimes(1)
    // It updates the plan a moment later, then falls behind again: one more.
    advance(1_000)
    publishMissionPlan('busy', { title: 'Shake', steps: [{ content: 'Read the HUD', status: 'completed' }, { content: 'Shake the screen', status: 'in_progress' }] }, 'agent')
    for (let call = 0; call < PLAN_BUSY_CALLS; call++) notePlanActivity('busy')
    await nudger.check('busy')
    expect(steer).toHaveBeenCalledTimes(2)
  })

  it('steers one reminder into the running turn once the plan is stale, then holds for the cap', async () => {
    const { nudger, steer, advance } = setup()
    publishMissionPlan('m1', { title: 'Cart', steps: [{ content: 'Postures', status: 'in_progress' }, { content: 'Minecart', status: 'pending' }] }, 'todo-tool')
    notePlanActivity('m1')
    expect(nudger.ids()).toContain('m1')
    await nudger.check('m1')
    expect(steer).not.toHaveBeenCalled()
    expect(nudger.state('m1')).toBeNull()
    advance(11 * 60_000)
    subagentChanged('m1', { id: 'a', description: '[paso 2] vagoneta', phase: 'running', startedAt: new Date(Date.now() - 5 * 60_000).toISOString() })
    expect(nudger.state('m1')).toMatchObject({ stale: true, hold: null, last: null })
    await nudger.check('m1')
    expect(steer).toHaveBeenCalledTimes(1)
    expect(steer.mock.calls[0]![1]).toContain('step 2 "Minecart" has helpers running: mark it in_progress')
    expect(steer.mock.calls[0]![1]).toContain('step 1 "Postures"')
    // Inside the cap: held, visible in the state.
    advance(60_000)
    await nudger.check('m1')
    expect(steer).toHaveBeenCalledTimes(1)
    expect(nudger.state('m1')).toMatchObject({ stale: true, hold: { waitsOn: 'cap', steps: [1, 2] }, last: { reasons: ['stale', 'helper-on-pending'], steps: [1, 2] } })
    advance(PLAN_NUDGE_EVERY_MS)
    await nudger.check('m1')
    expect(steer).toHaveBeenCalledTimes(2)
  })

  it('waits for a running turn and never fires when idle or turned off', async () => {
    const idle = setup({ turn: false })
    publishMissionPlan('m2', { title: null, steps: [{ content: 'A', status: 'in_progress' }, { content: 'B', status: 'pending' }] }, 'agent')
    idle.advance(30 * 60_000)
    await idle.nudger.check('m2')
    // No tool calls and no helpers since the plan changed: nothing is going on.
    expect(idle.nudger.state('m2')).toBeNull()
    notePlanActivity('m2')
    await idle.nudger.check('m2')
    expect(idle.steer).not.toHaveBeenCalled()
    expect(idle.nudger.state('m2')).toMatchObject({ stale: true, hold: { waitsOn: 'turn' } })

    const off = setup({ planNudge: false })
    publishMissionPlan('m3', { title: null, steps: [{ content: 'A', status: 'in_progress' }] }, 'agent')
    notePlanActivity('m3')
    off.advance(30 * 60_000)
    await off.nudger.check('m3')
    expect(off.steer).not.toHaveBeenCalled()
    expect(off.nudger.state('m3')).toMatchObject({ stale: true, hold: null })
  })

  it('a reminder that could not be delivered is tried again on the next pass (no cap spent)', async () => {
    const failing = setup({ delivered: false })
    publishMissionPlan('m4', { title: null, steps: [{ content: 'A', status: 'in_progress' }] }, 'agent')
    notePlanActivity('m4')
    failing.advance(11 * 60_000)
    await failing.nudger.check('m4')
    await failing.nudger.check('m4')
    expect(failing.steer).toHaveBeenCalledTimes(2)
    expect(failing.nudger.state('m4')?.last).toBeNull()
  })
})

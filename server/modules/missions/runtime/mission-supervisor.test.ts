import { describe, expect, it } from 'vitest'

import { PARKED_PROMPT_MS, STUCK_AFTER_MS, superviseMission, type SupervisorFacts } from './mission-supervisor'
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

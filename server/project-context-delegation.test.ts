import { describe, expect, it, vi } from 'vitest'

const planCalls = vi.hoisted(() => [] as Array<{ conversationId: string; step: unknown }>)
vi.mock('./modules/missions/runtime/mission-plan', async (load) => ({
  ...(await load<typeof import('./modules/missions/runtime/mission-plan')>()),
  delegatedStepChanged: (conversationId: string, step: unknown) => { planCalls.push({ conversationId, step }); if (conversationId === 'boom') throw new Error('plan') },
}))

import { notifyPlanOfStep, orchestratorSafePoint, openDelegatedSteps, recheckRenewalOnSettled, type OrchestratorActivity } from './project-context-delegation'
import type { DelegatedStep } from './modules/delegation'

const activity = (live: { turn?: boolean; backgroundTurn?: boolean; liveSubagents?: number }, session: string | null = 'flow:f1:g2'): OrchestratorActivity => ({
  renewalSession: () => (session ? { coreSessionId: session } : null),
  renewalLiveWork: vi.fn(() => ({ turn: false, backgroundTurn: false, liveSubagents: 0, ...live })),
})
const never = () => false

describe('delegated steps and the orchestrator\'s session', () => {
  it('integrates on the CURRENT session only: a renewed session\'s old cursor never holds a step back', () => {
    const current = activity({})
    // The fallback (every cursor of the conversation) would still show the closed session busy.
    const staleCursor = () => ({ residentPhase: 'turn', liveSubagents: 0 })
    expect(orchestratorSafePoint('c1', false, current, staleCursor, never)).toEqual({ safe: true })
    expect(current.renewalLiveWork).toHaveBeenCalledWith('c1', 'flow:f1:g2')
  })

  it('waits for live sub-agents and a working orchestrator, unless it waits in specrails_wait or asked itself', () => {
    expect(orchestratorSafePoint('c1', true, activity({ liveSubagents: 1 }), () => null, never)).toEqual({ safe: false, waitingFor: 'subagents' })
    expect(orchestratorSafePoint('c1', false, activity({ turn: true }), () => null, never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
    expect(orchestratorSafePoint('c1', false, activity({ backgroundTurn: true }), () => null, never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
    expect(orchestratorSafePoint('c1', false, activity({ turn: true }), () => null, (id) => id === 'c1')).toEqual({ safe: true })
    expect(orchestratorSafePoint('c1', true, activity({ turn: true }), () => null, never)).toEqual({ safe: true })
    // Without the mission manager: the projection of every cursor.
    expect(orchestratorSafePoint('c1', false, null, () => ({ residentPhase: 'idle', liveSubagents: 0 }), never)).toEqual({ safe: true })
    expect(orchestratorSafePoint('c1', false, activity({}, null), () => ({ residentPhase: 'turn', liveSubagents: 0 }), never)).toEqual({ safe: false, waitingFor: 'orchestrator' })
  })

  it('a settled step re-checks its mission\'s pending session renewal', () => {
    const renewal = { recheck: vi.fn() }
    recheckRenewalOnSettled({ conversationId: 'c1' }, renewal)
    expect(renewal.recheck).toHaveBeenCalledWith('c1', 'step-settled')
    recheckRenewalOnSettled({ conversationId: null }, renewal)
    recheckRenewalOnSettled({ conversationId: 'c1' }, null)
    renewal.recheck.mockImplementationOnce(() => { throw new Error('disposed') })
    expect(() => recheckRenewalOnSettled({ conversationId: 'c1' }, renewal)).not.toThrow()
    expect(renewal.recheck).toHaveBeenCalledTimes(2)
  })

  it('lists an Intent\'s open steps for a session handoff', () => {
    const step = (id: string, state: DelegatedStep['state']) => ({ id, planStep: `Step ${id}`, state }) as DelegatedStep
    const list = vi.fn(() => [step('a', 'running'), step('b', 'integrated'), step('c', 'budget_exhausted')])
    const ctx = { project: { slug: 'shop' }, delegation: { list } } as never
    expect(openDelegatedSteps(ctx, 'f1')).toEqual([{ ref: 'step:shop/a', step: 'Step a', state: 'running' }, { ref: 'step:shop/c', step: 'Step c', state: 'budget_exhausted' }])
    expect(list).toHaveBeenCalledWith({ parent: { kind: 'intent', flowId: 'f1' } })
    expect(openDelegatedSteps(undefined, 'f1')).toEqual([])
  })

  it('a step\'s state change reaches its mission\'s plan (Specrails overlay) with its ref; no mission, nothing; never throws', () => {
    planCalls.length = 0
    notifyPlanOfStep({ id: 'd1', conversationId: 'c1', planStep: '[step 2] Postures', state: 'running' }, 'app', '2026-12-12T10:00:00Z')
    expect(planCalls).toEqual([{ conversationId: 'c1', step: { id: 'd1', step: '[step 2] Postures', state: 'running', at: '2026-12-12T10:00:00Z', ref: 'step:app/d1' } }])
    notifyPlanOfStep({ id: 'd2', conversationId: null, planStep: 'x', state: 'running' }, 'app')
    expect(planCalls).toHaveLength(1)
    expect(() => notifyPlanOfStep({ id: 'd3', conversationId: 'boom', planStep: 'x', state: 'failed' }, 'app')).not.toThrow()
  })
})

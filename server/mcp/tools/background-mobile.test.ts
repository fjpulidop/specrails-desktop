import { describe, expect, it, vi } from 'vitest'

const startMobileTest = vi.fn(async (..._args: unknown[]): Promise<Record<string, unknown>> => ({ ok: true as const, runId: 'run-9' }))
vi.mock('../../modules/tapflow', () => ({
  startMobileTest: (...args: unknown[]) => startMobileTest(...(args as [])),
  mobileTestRunView: (_c: unknown, runId: string) => (runId === 'run-9' ? { runId, state: 'launched', summary: 'iOS on iPhone 17 Pro', devices: [] } : null),
  mobileOfferEnv: { tapflowReady: async () => true },
  mobileTests: {
    run: (...args: unknown[]) => runTests(...(args as [])),
    get: (_c: unknown, runId: string) => (runId === 'tests-1' ? { runId, state: 'failed', summary: ['XCTest (iOS simulator): 9 of 10 passed, 1 failed'], suites: [] } : null),
  },
}))
const runTests = vi.fn((..._args: unknown[]) => ({ runId: 'tests-1', done: Promise.resolve(null) }))

import { backgroundTool } from './background'
import type { McpToolContext } from './types'

const flow = { id: 'flow-1', state: 'active', step: null as unknown, worktreePath: '/intent/w' }
const projectCtx = { project: { id: 'p1' }, flow: { getByConversation: (id: string) => (id === 'conv-1' ? flow : null) } }
const ctx = (over: Partial<McpToolContext> = {}) => ({
  registry: { getContext: (id: string) => (id === 'p1' ? projectCtx : undefined) },
  sessionState: { activeProjectId: 'p1' }, firstPartyAgent: true, originConversationId: 'conv-1', agentTierLevel: 0, ...over,
}) as unknown as McpToolContext

describe('specrails_background mobile_test (in-app agents)', () => {
  const spec = backgroundTool()

  it('[spec:mobile-device-testing/agent-runs-the-app] builds the mission\'s Intent on a device, admitted inside its own active Intent at any level', async () => {
    expect(spec.tier!({ action: 'mobile_test' } as never)).toBe('write')
    expect(spec.tierException!(ctx(), { action: 'mobile_test', platforms: ['ios'] })).toBe(true)
    // A checkout run is not covered by the Intent grant: the ladder applies.
    expect(spec.tierException!(ctx(), { action: 'mobile_test', target: 'checkout', platforms: ['ios'] })).toBe(false)
    const out = await spec.handler(ctx(), { action: 'mobile_test', platforms: ['ios'] }) as Record<string, unknown>
    expect(out).toMatchObject({ ok: true, runId: 'run-9', loopRunId: 'run-9' })
    expect(startMobileTest).toHaveBeenCalledWith(projectCtx, { target: { kind: 'mission' }, platforms: ['ios'], devices: {}, conversationId: 'conv-1' }, expect.anything())
    expect(await spec.handler(ctx(), { action: 'mobile_status', runId: 'run-9' })).toMatchObject({ state: 'launched', summary: 'iOS on iPhone 17 Pro' })
  })

  it('[spec:mobile-device-testing/agent-runs-the-app] without a target, builds the project as it is when the mission has no Intent', async () => {
    startMobileTest.mockClear()
    startMobileTest.mockResolvedValueOnce({ ok: false, status: 409, error: 'This mission has no active Intent session', code: 'no_intent_session' })
    const out = await spec.handler(ctx(), { action: 'mobile_test', platforms: ['ios'] }) as Record<string, unknown>
    expect(out).toMatchObject({ ok: true, runId: 'run-9' })
    expect(startMobileTest).toHaveBeenLastCalledWith(projectCtx, { target: { kind: 'checkout' }, platforms: ['ios'], devices: {}, conversationId: 'conv-1' }, expect.anything())
    // A target the agent named is never swapped.
    startMobileTest.mockResolvedValueOnce({ ok: false, status: 409, error: 'This mission has no active Intent session', code: 'no_intent_session' })
    await expect(spec.handler(ctx(), { action: 'mobile_test', target: 'mission', platforms: ['ios'] })).rejects.toThrow(/no active Intent/)
  })

  it('[spec:mobile-device-testing/core-could-not-be-loaded] tells the agent that Core could not be loaded, not to update it', async () => {
    startMobileTest.mockResolvedValueOnce({ ok: false, status: 409, error: 'Specrails Core could not be loaded: its runtime package is unavailable. Updating Core does not fix this; restart Specrails, and reinstall it if this repeats.', code: 'core_unavailable' })
    await expect(spec.handler(ctx(), { action: 'mobile_test', target: 'checkout', platforms: ['ios'] })).rejects.toThrow(/could not be loaded: its runtime package is unavailable\. Updating Core does not fix this/)
  })

  it('[spec:android-signing-diagnosis/temporary-signing-key] never passes a temporary signing key on an agent\'s word', async () => {
    startMobileTest.mockClear()
    await spec.handler(ctx(), { action: 'mobile_test', target: 'checkout', platforms: ['android'], temporarySigning: true })
    expect(startMobileTest.mock.calls[0]![1]).not.toHaveProperty('temporarySigning')
  })

  it('is for in-app agents, and outside an active Intent the exception does not apply', async () => {
    await expect(spec.handler(ctx({ firstPartyAgent: false }), { action: 'mobile_test', platforms: ['ios'] })).rejects.toThrow(/in-app agent/)
    flow.state = 'paused'
    expect(spec.tierException!(ctx(), { action: 'mobile_test', platforms: ['ios'] })).toBe(false)
    flow.state = 'active'
  })

  it('[spec:mobile-app-tests/agents-run-tests] runs the app\'s own tests in the mission and reads them with mobile_status', async () => {
    expect(spec.tier!({ action: 'mobile_tests' } as never)).toBe('write')
    expect(spec.tierException!(ctx(), { action: 'mobile_tests' })).toBe(true)
    const out = await spec.handler(ctx(), { action: 'mobile_tests', platforms: ['ios'], filter: { scope: 'unit' } }) as Record<string, unknown>
    expect(out).toMatchObject({ ok: true, runId: 'tests-1', hint: expect.stringContaining('file:line') })
    expect(runTests).toHaveBeenCalledWith(projectCtx, { conversationId: 'conv-1', platforms: ['ios'], scopes: ['unit'] })
    expect(await spec.handler(ctx(), { action: 'mobile_status', runId: 'tests-1' })).toMatchObject({ state: 'failed', summary: ['XCTest (iOS simulator): 9 of 10 passed, 1 failed'] })
  })
})

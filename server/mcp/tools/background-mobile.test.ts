import { describe, expect, it, vi } from 'vitest'

vi.mock('../../modules/tapflow', () => ({
  mobileTests: {
    run: (...args: unknown[]) => runTests(...(args as [])),
    get: (_c: unknown, runId: string) => (runId === 'tests-1' ? { runId, state: 'failed', summary: ['XCTest (iOS simulator): 9 of 10 passed, 1 failed'], suites: [] } : null),
  },
}))
const runTests = vi.fn((..._args: unknown[]) => ({ runId: 'tests-1', done: Promise.resolve(null) }))
// The Spec the conversation builds, and whether its build is at work.
const build = vi.hoisted(() => ({ working: true }))
vi.mock('../../modules/terminals/runtime/mission-checkout', () => ({
  missionCheckout: (_project: unknown, conversationId: string | null) => (conversationId === 'conv-1' ? { specId: 7, flowId: 'spec-7', path: '/checkouts/spec-7', repositoryId: 'primary', working: build.working } : null),
}))

import { BACKGROUND_ACTIONS, backgroundTool, unrunnableCommand } from './background'
import type { McpToolContext } from './types'

const projectCtx = { project: { id: 'p1', slug: 'app', path: '/repo' } }
const ctx = (over: Partial<McpToolContext> = {}) => ({
  registry: { getContext: (id: string) => (id === 'p1' ? projectCtx : undefined) },
  sessionState: { activeProjectId: 'p1' }, firstPartyAgent: true, originConversationId: 'conv-1', agentMode: 'live', ...over,
}) as unknown as McpToolContext

describe('specrails_background: the app\'s own tests (in-app agents)', () => {
  const spec = backgroundTool()

  it('[spec:mobile-app-tests/agents-run-tests] runs the app\'s own tests in the mission and reads them with mobile_status', async () => {
    expect(spec.tier!({ action: 'mobile_tests' } as never)).toBe('write')
    expect(spec.tier!({ action: 'mobile_status' } as never)).toBe('read')
    const out = await spec.handler(ctx(), { action: 'mobile_tests', platforms: ['ios'], filter: { scope: 'unit' } }) as Record<string, unknown>
    expect(out).toMatchObject({ ok: true, runId: 'tests-1', hint: expect.stringContaining('file:line') })
    expect(runTests).toHaveBeenCalledWith(projectCtx, { conversationId: 'conv-1', platforms: ['ios'], scopes: ['unit'] })
    expect(await spec.handler(ctx(), { action: 'mobile_status', runId: 'tests-1' })).toMatchObject({ state: 'failed', summary: ['XCTest (iOS simulator): 9 of 10 passed, 1 failed'] })
    await expect(spec.handler(ctx(), { action: 'mobile_status', runId: 'nope' })).rejects.toThrow(/No run of the app's tests/)
  })

  it('is admitted below the Autonomous level only while the conversation builds its own Spec', () => {
    expect(spec.tierException!(ctx(), { action: 'mobile_tests' })).toBe(true)
    // A stopped Spec changes nothing until its build starts again: the ladder applies.
    build.working = false
    expect(spec.tierException!(ctx(), { action: 'mobile_tests' })).toBe(false)
    build.working = true
    // A conversation that builds nothing has no grant either.
    expect(spec.tierException!(ctx({ originConversationId: 'conv-2' }), { action: 'mobile_tests' })).toBe(false)
  })

  it('no longer runs the app on a device, reads its log or runs flows: those actions do not exist', async () => {
    expect([...BACKGROUND_ACTIONS]).toEqual(['start', 'list', 'logs', 'kill', 'mobile_tests', 'mobile_status'])
    for (const action of ['mobile_test', 'mobile_logs', 'mobile_reload', 'mobile_device', 'flows', 'flows_run']) {
      await expect(spec.handler(ctx(), { action })).rejects.toThrow(/Unknown action/)
      expect(spec.tierException!(ctx(), { action })).toBe(false)
    }
  })
})

describe('a command that this system can never run', () => {
  it('is told apart before the person is asked: PowerShell calls a program with &, which cmd.exe refuses', () => {
    expect(unrunnableCommand(" & 'C:\\Program Files\\App\\app.exe' project", 'win32')).toContain('cmd.exe')
    expect(unrunnableCommand('"C:\\Program Files\\App\\app.exe" project && echo done', 'win32')).toBeNull()
    expect(unrunnableCommand('powershell -NoProfile -Command "& app.exe"', 'win32')).toBeNull()
    expect(unrunnableCommand('npm run dev &', 'darwin')).toBeNull()
  })
})

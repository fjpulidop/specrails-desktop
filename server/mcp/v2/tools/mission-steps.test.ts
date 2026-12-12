import { afterEach, describe, expect, it, vi } from 'vitest'
import type { McpServer } from '@modelcontextprotocol/sdk/server/mcp.js'
import type { CallToolResult } from '@modelcontextprotocol/sdk/types.js'
import { initDesktopDb } from '../../../desktop-db'
import { AGENT_CAPABILITY_HEADER } from '../../../modules/missions/runtime/agent-tier'
import { mintAgentCapability, _resetAgentCapabilitiesForTest } from '../../agent-capability'
import { registerTieredTool, type McpToolContext, type ToolHandlerExtra } from '../../tools/types'
import { MobileEventBus } from '../../../mobile/mobile-event-bus'
import { closeHarnesses, delegationHarness } from '../../../modules/delegation/__tests__/fixtures'
import { missionTools } from './mission'

vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'mission-steps-test-token' }))

type Handler = (args: Record<string, unknown>, extra?: ToolHandlerExtra) => Promise<CallToolResult>
const databases: Array<ReturnType<typeof initDesktopDb>> = []
afterEach(() => { _resetAgentCapabilitiesForTest(); closeHarnesses(); for (const db of databases.splice(0)) db.close() })

function setup(options: { tierLevel?: 0 | 1 | 2 | 3; intent?: boolean; conversationId?: string } = {}) {
  const h = delegationHarness()
  // The harness's parent is Intent f1 of mission c1.
  const flow = { getByConversation: (conversationId: string) => options.intent === false || conversationId !== 'c1' ? null : { id: 'f1', state: 'active', step: null, worktreePath: '/intent' } }
  const project = { project: { id: 'project-1', slug: 'shop' }, flow, delegation: h.service }
  const desktopDb = initDesktopDb(':memory:')
  databases.push(desktopDb)
  const token = mintAgentCapability({ conversationId: options.conversationId ?? 'c1', projectId: 'project-1', tierLevel: options.tierLevel ?? 3 })
  const extra = { requestInfo: { headers: { [AGENT_CAPABILITY_HEADER]: token } } }
  const ctx = {
    desktopDb, broadcast: vi.fn(), eventBus: new MobileEventBus(), desktopPort: 4299,
    registry: { getContext: (id: string) => id === 'project-1' ? project : undefined, getProjectRow: () => undefined },
  } as unknown as McpToolContext
  let call!: Handler
  const server = { registerTool: (_name: string, _config: unknown, handler: Handler) => { call = handler } } as unknown as McpServer
  registerTieredTool(server, ctx, missionTools()[0]!)
  const run = async (args: Record<string, unknown>) => {
    const reply = await call(args, extra)
    const body = JSON.parse((reply.content[0] as { text: string }).text) as { ok: boolean; summary?: string; data?: Record<string, unknown>; error?: { code: string; message: string } }
    return { reply, body }
  }
  return { h, run }
}

describe('specrails_mission delegated steps', () => {
  it('delegates a step of its own Intent and answers its ref; get, integrate and stop act on it', async () => {
    const { h, run } = setup()
    const delegated = await run({ action: 'step_delegate', step: 'Add the export', brief: 'Add a CSV export to the report page.', options: { files: ['src/report.ts'], verify: ['npm test -- report'], budgetUsd: 2 } })
    expect(delegated.body.ok).toBe(true)
    const ref = String(delegated.body.data!.ref)
    expect(ref).toMatch(/^step:shop\//)
    expect(delegated.body.data).toMatchObject({ step: 'Add the export', state: 'queued', files: ['src/report.ts'], verify: { kind: 'commands', commands: ['npm test -- report'] }, budgetUsd: 2 })
    expect(delegated.body.summary).toContain('specrails_wait')
    await h.service.idle()

    const got = await run({ action: 'step_get', ref })
    expect(got.body.data).toMatchObject({ ref, state: 'running', run: expect.stringMatching(/^run:shop\//), branch: expect.stringContaining('sr/p/step-') })
    const listed = await run({ action: 'step_get' })
    expect((listed.body.data!.steps as unknown[]).length).toBe(1)

    // Its run settles; a manual integration is the orchestrator's call.
    const runId = String(got.body.data!.run).split('/')[1]!
    h.setSafe({ safe: false, waitingFor: 'orchestrator' })
    await h.finish(runId, 'success')
    await h.service.idle()
    h.integrations.push({ outcome: 'clean', files: ['src/report.ts'], method: 'merge-tree' })
    h.setSafe({ safe: true })
    const integrated = await run({ action: 'step_integrate', ref, options: { strategy: 'auto' } })
    expect(integrated.body.data).toMatchObject({ state: 'integrated', integration: { outcome: 'clean', files: ['src/report.ts'], requested: true } })
    expect(integrated.body.summary).toContain('1 file(s) changed in your worktree')

    const second = await run({ action: 'step_delegate', step: 'Docs', brief: 'Document it.', options: { needs: [ref] } })
    expect(second.body.data).toMatchObject({ needs: [ref] })
    const stopped = await run({ action: 'step_stop', ref: second.body.data!.ref })
    expect(stopped.body.data).toMatchObject({ state: 'cancelled' })
  })

  it('retries a failed step and refuses what it cannot do, with the domain code', async () => {
    const { h, run } = setup()
    const delegated = await run({ action: 'step_delegate', step: 'Fix the parser', brief: 'Fix it.' })
    const ref = String(delegated.body.data!.ref)
    await h.service.idle()
    const runId = String((await run({ action: 'step_get', ref })).body.data!.run).split('/')[1]!
    await h.finish(runId, 'failed', { endNode: 'verification-failed', summary: 'Checks still fail' })
    await h.service.idle()
    const failed = await run({ action: 'step_get', ref })
    expect(failed.body.data).toMatchObject({ state: 'failed', error: { code: 'verification-failed', spent: true }, attention: 'failed', settled: true })
    expect(failed.body.summary).toContain('keeps its work')
    const retried = await run({ action: 'step_retry', ref })
    expect(retried.body.data).toMatchObject({ state: 'queued', attempt: 2 })
    const refused = await run({ action: 'step_integrate', ref })
    expect(refused.body).toMatchObject({ ok: false, error: { code: 'conflict', message: expect.stringContaining('step_not_ready') } })
    const bad = await run({ action: 'step_get', ref: 'run:shop/x' })
    expect(bad.body).toMatchObject({ ok: false, error: { code: 'invalid_input' } })
  })

  it('needs an active Intent of its own mission, and never reaches another mission\'s steps', async () => {
    const none = setup({ intent: false })
    expect((await none.run({ action: 'step_delegate', step: 'x', brief: 'y' })).body).toMatchObject({ ok: false, error: { message: expect.stringContaining('parent_not_active') } })
    const own = setup()
    const ref = String((await own.run({ action: 'step_delegate', step: 'x', brief: 'y' })).body.data!.ref)
    await own.h.service.idle()
    // The same project's step, read from another mission (c2).
    const other = setup({ conversationId: 'c2' })
    other.h.ports.store.insert({ ...own.h.service.get(ref.split('/')[1]!) })
    expect((await other.run({ action: 'step_get', ref })).body).toMatchObject({ ok: false, error: { code: 'not_found' } })
  })

  it('delegating spends (AI-spawn tier); reading does not', async () => {
    const { run } = setup({ tierLevel: 0 })
    const refused = await run({ action: 'step_delegate', step: 'x', brief: 'y' })
    expect(refused.body.ok).toBe(false)
    expect((await run({ action: 'step_get' })).body).toMatchObject({ ok: true, data: { steps: [] } })
  })
})

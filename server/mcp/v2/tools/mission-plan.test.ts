import { describe, expect, it, vi } from 'vitest'

const published = vi.hoisted(() => [] as Array<{ conversationId: string; plan: unknown; source: string }>)
const open = vi.hoisted(() => ({ plan: null as null | { title: string | null; steps: Array<{ content: string; status: string }> } }))
vi.mock('../../../modules/missions/runtime/mission-plan', async (load) => ({
  ...(await load<typeof import('../../../modules/missions/runtime/mission-plan')>()),
  currentMissionPlan: () => open.plan,
  publishMissionPlan: (conversationId: string, plan: unknown, source: string) => { published.push({ conversationId, plan, source }); return true },
}))

const renewal = vi.hoisted(() => ({ note: null as string | null }))
vi.mock('../../../modules/missions/runtime/agent-chat-registry', () => ({
  getAgentChatManager: () => ({ sessionRenewal: () => ({ pendingNote: () => renewal.note }) }),
}))

import { missionTools } from './mission'
import type { McpToolContext } from '../../tools/types'

const spec = missionTools()[0]!
const ctx = (over: Partial<McpToolContext> = {}) => ({ firstPartyAgent: true, originConversationId: 'conv-1', ...over }) as unknown as McpToolContext

describe('specrails_mission plan (in-app agents)', () => {
  it('[spec:mission-plan/mcp] shows the calling mission\'s plan, read-only tier, from its capability', async () => {
    expect(spec.tier!({ action: 'plan' } as never)).toBe('read')
    const out = await spec.handler(ctx(), { action: 'plan', title: 'Login', steps: [{ content: 'Form', status: 'completed' }, { content: 'Tests', status: 'in_progress' }] }) as { content: Array<{ text: string }> }
    expect(JSON.stringify(out)).toContain('1/2 done')
    expect(published).toEqual([{ conversationId: 'conv-1', source: 'agent', plan: { title: 'Login', steps: [{ content: 'Form', status: 'completed' }, { content: 'Tests', status: 'in_progress' }] } }])
  })

  it('accepts stable ids, blocked and several steps in progress; the schema refuses review (Specrails sets it)', async () => {
    published.length = 0
    open.plan = null
    const out = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ id: 'cart', content: 'Minecart', status: 'in_progress' }, { content: 'Postures', status: 'in_progress' }, { content: 'Sounds', status: 'blocked' }] }))
    expect(published[0]!.plan).toEqual({ title: null, steps: [{ id: 'cart', content: 'Minecart', status: 'in_progress' }, { content: 'Postures', status: 'in_progress' }, { content: 'Sounds', status: 'blocked' }] })
    expect(out).toContain('In progress: \\"Minecart\\", \\"Postures\\": mark each completed once verified')
    const schema = spec.inputSchema as Record<string, { safeParse(value: unknown): { success: boolean } }>
    expect(schema.steps!.safeParse([{ content: 'x', status: 'review' }]).success).toBe(false)
    expect(schema.steps!.safeParse([{ id: 'bad id', content: 'x', status: 'pending' }]).success).toBe(false)
    expect(schema.steps!.safeParse([{ id: 'step-2', content: 'x', status: 'blocked' }]).success).toBe(true)
    expect(spec.description).toContain('[step N]')
  })

  it('refuses a client that is not a mission agent, and a plan without steps', async () => {
    await expect(spec.handler(ctx({ firstPartyAgent: false }), { action: 'plan', steps: [{ content: 'x', status: 'pending' }] })).rejects.toThrow(/in-app agent/)
    await expect(spec.handler(ctx(), { action: 'plan', steps: [] })).rejects.toThrow(/needs steps/)
  })

  it('paces the agent: names the next step, and flags steps closed all at once', async () => {
    open.plan = null
    const first = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Read', status: 'in_progress' }, { content: 'Fix', status: 'pending' }, { content: 'Test', status: 'pending' }] }))
    expect(first).toContain('In progress: \\"Read\\": mark each completed once verified')
    open.plan = { title: null, steps: [{ content: 'Read', status: 'in_progress' }, { content: 'Fix', status: 'pending' }, { content: 'Test', status: 'pending' }] }
    const jump = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'completed' }, { content: 'Test', status: 'completed' }] }))
    expect(jump).toContain('3 steps closed in one call')
    const one = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'in_progress' }, { content: 'Test', status: 'pending' }] }))
    expect(one).not.toContain('closed in one call')
    expect(one).toContain('In progress: \\"Fix\\": mark each completed once verified; mark the last step completed before your final reply')
    expect(one).not.toContain('one step at a time')
    const fresh = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Read', status: 'completed' }, { content: 'Fix', status: 'pending' }] }))
    expect(fresh).toContain('Next: mark \\"Fix\\" in_progress right before its first tool call')
  })

  it('while a session renewal is pending, the plan reply tells the agent to write its handoff and end the turn', async () => {
    open.plan = null
    renewal.note = 'Specrails continues this Intent in a fresh session at this step boundary (context 72%): update .specrails/intent-handoff.md now (plan state, decisions, files touched, open questions, next step) and end your turn; do not start the next step.'
    try {
      const out = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'pending' }] }))
      expect(out).toContain('update .specrails/intent-handoff.md now')
      expect(out).toContain('end your turn')
      expect(out).not.toContain('Next: mark')
      expect(out).toContain('renewalPending')
    } finally {
      renewal.note = null
    }
  })
})

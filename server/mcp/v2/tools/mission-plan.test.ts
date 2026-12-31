import { describe, expect, it, vi } from 'vitest'

const published = vi.hoisted(() => [] as Array<{ conversationId: string; plan: unknown; source: string }>)
const open = vi.hoisted(() => ({ plan: null as null | { title: string | null; steps: Array<{ content: string; status: string }> }, done: 0 }))
vi.mock('../../../modules/missions/runtime/mission-plan', async (load) => ({
  ...(await load<typeof import('../../../modules/missions/runtime/mission-plan')>()),
  ownMissionPlan: () => open.plan,
  donePlanSteps: () => open.done,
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
    expect(JSON.stringify(out)).toContain('Shown: step 2 of 2.')
    expect(published).toEqual([{ conversationId: 'conv-1', source: 'agent', plan: { title: 'Login', steps: [{ content: 'Form', status: 'completed' }, { content: 'Tests', status: 'in_progress' }] } }])
  })

  it('accepts stable ids, blocked and several steps in progress; the schema refuses review (Specrails sets it)', async () => {
    published.length = 0
    open.plan = null
    const out = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ id: 'cart', content: 'Minecart', status: 'in_progress' }, { content: 'Postures', status: 'in_progress' }, { content: 'Sounds', status: 'blocked' }] }))
    expect(published[0]!.plan).toEqual({ title: null, steps: [{ id: 'cart', content: 'Minecart', status: 'in_progress' }, { content: 'Postures', status: 'in_progress' }, { content: 'Sounds', status: 'blocked' }] })
    const schema = spec.inputSchema as Record<string, { safeParse(value: unknown): { success: boolean } }>
    expect(schema.steps!.safeParse([{ content: 'x', status: 'review' }]).success).toBe(false)
    expect(schema.steps!.safeParse([{ id: 'bad id', content: 'x', status: 'pending' }]).success).toBe(false)
    expect(schema.steps!.safeParse([{ id: 'step-2', content: 'x', status: 'blocked' }]).success).toBe(true)
    expect(spec.description).toContain('[step N]')
  })

  it('refuses a client that is not a mission agent, and a plan without steps', async () => {
    await expect(spec.handler(ctx({ firstPartyAgent: false }), { action: 'plan', steps: [{ content: 'x', status: 'pending' }] })).rejects.toThrow(/in-app agent/)
    await expect(spec.handler(ctx(), { action: 'plan', steps: [] })).rejects.toThrow(/needs its steps first/)
  })

  it('takes the steps once, as plain lines, and then only where the agent is', async () => {
    const plan = async (args: Record<string, unknown>) => { published.length = 0; const out = await spec.handler(ctx(), { action: 'plan', ...args }) as unknown; open.plan = published[0]!.plan as typeof open.plan; return { said: JSON.stringify(out), steps: open.plan!.steps.map((step) => step.status) } }
    open.plan = null
    expect(await plan({ steps: ['Read', 'Fix', 'Test'] })).toEqual({ said: expect.stringContaining('Shown: step 1 of 3.'), steps: ['in_progress', 'pending', 'pending'] })
    expect(await plan({ now: 3 })).toEqual({ said: expect.stringContaining('Shown: step 3 of 3.'), steps: ['completed', 'completed', 'in_progress'] })
    // Nothing is asked for in return: the answer says where it is and no more.
    const { said, steps } = await plan({ now: 4 })
    expect(steps).toEqual(['completed', 'completed', 'completed'])
    expect(said).not.toMatch(/mark|completed once/)
    await expect(spec.handler(ctx(), { action: 'plan', now: 9 })).rejects.toThrow(/1 to 3, or 4 when all are done/)
    open.plan = null
    await expect(spec.handler(ctx(), { action: 'plan', now: 1 })).rejects.toThrow(/needs its steps first/)
  })

  it('answers that all is done when it already was, so that nobody writes the plan again', async () => {
    published.length = 0
    open.plan = null
    open.done = 3
    try {
      expect(JSON.stringify(await spec.handler(ctx(), { action: 'plan', now: 4 }))).toContain('Shown: every step is done.')
      // Any other step is of a plan that has not been sent.
      await expect(spec.handler(ctx(), { action: 'plan', now: 1 })).rejects.toThrow(/needs its steps first/)
      expect(published).toEqual([])
      await spec.handler(ctx(), { action: 'plan', steps: ['Read'], now: 1 })
      expect(published).toHaveLength(1)
    } finally { open.done = 0 }
  })

  it('takes where the agent is beside any other action, and that action is what counts', async () => {
    const beside = async (now: number) => { published.length = 0; return spec.handler(ctx({ acknowledgeAgentInputsRead: () => ({ read: true }) } as never), { action: 'acknowledge_inputs', inputIds: ['q1'], now }) as unknown }
    open.plan = { title: null, steps: [{ content: 'Read', status: 'in_progress' }, { content: 'Fix', status: 'pending' }] }
    expect(await beside(2)).toEqual({ read: true })
    expect(published).toMatchObject([{ conversationId: 'conv-1', plan: { steps: [{ status: 'completed' }, { status: 'in_progress' }] } }])
    // A step there is not, or a mission with no plan: nothing is shown and nothing fails.
    expect(await beside(9)).toEqual({ read: true })
    expect(published).toEqual([])
    open.plan = null
    expect(await beside(1)).toEqual({ read: true })
    expect(published).toEqual([])
  })

  it('while a session renewal is pending, the plan reply tells the agent to write its handoff and end the turn', async () => {
    open.plan = null
    renewal.note = 'Specrails continues this Intent in a fresh session at this step boundary (context 72%): update .specrails/intent-handoff.md now (plan state, decisions, files touched, open questions, next step) and end your turn; do not start the next step.'
    try {
      const out = JSON.stringify(await spec.handler(ctx(), { action: 'plan', steps: [{ content: 'Schema', status: 'completed' }, { content: 'API', status: 'pending' }] }))
      expect(out).toContain('update .specrails/intent-handoff.md now')
      expect(out).toContain('end your turn')
      expect(out).toContain('renewalPending')
    } finally {
      renewal.note = null
    }
  })
})

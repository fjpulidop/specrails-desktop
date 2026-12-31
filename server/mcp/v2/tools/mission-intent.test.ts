import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiCall = vi.fn()
vi.mock('../../tools/types', async (original) => ({ ...(await original<typeof import('../../tools/types')>()), apiCall: (...args: unknown[]) => apiCall(...args), requireProject: () => ({ project: { id: 'p1' } }) }))

import { INTENT_FORM } from '../../../modules/missions/runtime/agent-operator-prompt'
import { call, createHarness } from '../__fixtures__/harness'
import { registerV2Surface } from '../index'
import { McpApiError, type McpToolContext } from '../../tools/types'
import { specAction } from './mission-spec'

const ctx = (over: Partial<McpToolContext> = {}) => ({ firstPartyAgent: true, originConversationId: 'conv-1', ...over }) as unknown as McpToolContext
const present = async (input: Record<string, unknown>) => await specAction(ctx(), { action: 'intent', input }) as { data: Record<string, unknown>; summary: string }
const sent = () => apiCall.mock.calls[0]!.slice(1, 4)

beforeEach(() => { apiCall.mockReset() })

describe('specrails_mission(intent)', () => {
  it('sends the Intent as the agent’s, for the conversation it is in, and answers what is next', async () => {
    apiCall.mockResolvedValue({ intents: [{ id: 12, created: true, next: 'settle', marks: [{ id: 'M1', about: 'criterion', criterionId: 'C1', text: 'It cannot be told.', suggestion: 'The button is in the toolbar.' }] }], refused: [] })
    const answer = await present({ title: 'Export', criteria: [{ text: 'A button.' }] })
    expect(sent()).toEqual(['POST', '/projects/p1/spec-intents', { title: 'Export', criteria: [{ text: 'A button.' }], conversationId: 'conv-1', by: 'agent' }])
    expect(answer.data).toEqual({ specs: [{ spec: 12 }] })
    expect(answer.summary).toMatch(/^Spec 12: the user has its card\.\nMarks:\n- M1 \(C1\): It cannot be told\. Instead: "The button is in the toolbar\."\n.*Settle all of it in one more call/s)
  })
  it('has the agent say that it cannot be built yet, when that is so', async () => {
    apiCall.mockResolvedValue({ intents: [{ id: 12, created: true, next: 'done' }], refused: [], notBuildable: 'no-git' })
    expect((await present({ title: 'Export' })).summary).toContain('It cannot be built yet: the project has no Git repository')
  })
  it('sends the steps of a plan together, and says of each how it stands', async () => {
    apiCall.mockResolvedValue({ intents: [{ id: 11, step: 1, created: true, next: 'done' }], refused: [{ step: 2, reason: 'It has no title.' }], plan: { name: 'Customers in and out', members: [{ id: 11 }, { id: 12 }] } })
    const steps = [{ title: 'Export' }, {}], answer = await present({ plan: 'Customers in and out', steps })
    expect(sent()[2]).toMatchObject({ plan: 'Customers in and out', steps })
    expect(answer.data).toEqual({ specs: [{ spec: 11, step: 1 }] })
    expect(answer.summary).toContain('The plan "Customers in and out" has 2 steps')
    expect(answer.summary).toContain('Step 2 was not taken: It has no title.')
  })
  it('hands a refusal back as the reason, and a failure of Specrails labelled as such', async () => {
    apiCall.mockRejectedValueOnce(new McpApiError('x', 409, { error: 'not-an-intent', detail: 'This Spec is already saved: its criteria change only through an amendment.' }))
    await expect(present({ title: 'Other' })).rejects.toThrow(/^Rejected: This Spec is already saved/)
    apiCall.mockRejectedValueOnce(new McpApiError('x', 502, { error: 'specrails_failure', detail: 'It could not be stored.' }))
    await expect(present({ title: 'Other' })).rejects.toThrow(/failure of Specrails, not of your work/)
    apiCall.mockRejectedValueOnce(new Error('socket hang up'))
    await expect(present({ title: 'Other' })).rejects.toThrow(/failure of Specrails/)
  })
  it('is only for the agent of a mission, which is told the form when it sends nothing', async () => {
    for (const over of [{ firstPartyAgent: false }, { originConversationId: undefined }]) await expect(specAction(ctx(over), { action: 'intent', input: { title: 'T' } })).rejects.toThrow(/agent of a mission/)
    await expect(specAction(ctx(), { action: 'intent' })).rejects.toThrow(INTENT_FORM)
    expect(apiCall).not.toHaveBeenCalled()
  })
})

describe('what the agent of a mission receives of its tool', () => {
  const connected = async (inApp: boolean) => { const harness = createHarness(); registerV2Surface(harness.server, harness.ctx, { inApp }); return harness.connect() }
  it('fits what a client keeps of a description, and says what it is for', async () => {
    const client = await connected(true), tool = (await client.listTools()).tools.find(({ name }) => name === 'specrails_mission')!
    expect(tool.description).toContain('intent (define it')
    expect(tool.description!.length).toBeLessThan(2000)
    // Some clients cut what is longer.
    expect(JSON.stringify(tool.inputSchema).length + tool.description!.length).toBeLessThan(4000)
    await client.close()
  })
  it('is told whole when it asks for help, whichever action it asks about', async () => {
    const client = await connected(true)
    for (const describe of ['specrails_mission', 'specrails_mission.intent', 'specrails_mission(prove)']) {
      const { envelope, isError } = await call(client, 'specrails_system', { action: 'help', options: { describe } })
      expect(isError, describe).toBe(false)
      expect(envelope.data).toMatchObject({ tool: 'specrails_mission', actions: expect.arrayContaining(['plan', 'intent', 'deliver']) })
      expect(envelope.data.description).toContain(INTENT_FORM)
    }
    await client.close()
  })
  it('is not told of to whoever does not have it', async () => {
    const client = await connected(false)
    expect((await call(client, 'specrails_system', { action: 'help', options: { describe: 'specrails_mission' } })).isError).toBe(true)
    await client.close()
  })
})

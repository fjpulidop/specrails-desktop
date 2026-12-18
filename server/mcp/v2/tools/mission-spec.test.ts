import { beforeEach, describe, expect, it, vi } from 'vitest'

const apiCall = vi.fn()
vi.mock('../../tools/types', async (original) => ({ ...(await original<typeof import('../../tools/types')>()), apiCall: (...args: unknown[]) => apiCall(...args), requireProject: () => ({ project: { id: 'p1' } }) }))

import { McpApiError, type McpToolContext } from '../../tools/types'
import { specAction } from './mission-spec'

// `specrails_mission(intent)`: how the agent of a mission presents the Intent it is defining.

const ctx = (over: Partial<McpToolContext> = {}) => ({ firstPartyAgent: true, originConversationId: 'conv-1', ...over }) as unknown as McpToolContext
const record = { id: 12, state: 'intent', title: 'Export', criteria: [{ id: 'C1', text: 'A button.', kind: 'checkable', accepted: false }, { id: 'C2', text: 'Old.', kind: 'checkable', accepted: true, retiredBy: 'A1' }] }
const answer = async (intent: Record<string, unknown>) => await specAction(ctx(), { action: 'intent', intent }) as { data: Record<string, unknown>; summary?: string; [key: string]: unknown }
const textOf = (value: unknown): string => JSON.stringify(value)

beforeEach(() => { apiCall.mockReset() })

describe('specrails_mission(intent)', () => {
  it('presents the Intent as the agent’s, for the conversation it is in', async () => {
    apiCall.mockResolvedValue({ record, created: true, missing: ['The person has not accepted C1.'], marks: [] })
    const result = await answer({ title: 'Export', problem: 'P', criteria: [{ text: 'A button.' }] })
    expect(apiCall).toHaveBeenCalledTimes(1)
    expect(apiCall.mock.calls[0]!.slice(1, 4)).toEqual(['POST', '/projects/p1/spec-intents', { title: 'Export', problem: 'P', criteria: [{ text: 'A button.' }], conversationId: 'conv-1', by: 'agent' }])
    expect(textOf(result)).toContain('not saved yet')
    expect(textOf(result)).toContain('The person has not accepted C1.')
    // A retired criterion is not shown as part of the Intent.
    expect(textOf(result)).not.toContain('Old.')
  })

  it('has it read by a fresh reader when asked, and passes the marks on', async () => {
    apiCall.mockResolvedValueOnce({ record, created: false, missing: [], marks: [] })
    apiCall.mockResolvedValueOnce({ record, missing: [], read: true, marks: [{ id: 'M1', about: 'criterion', criterionId: 'C1', text: 'Cannot be observed.', suggestion: 'The button is in the toolbar.' }] })
    const result = await answer({ check: true })
    expect(apiCall.mock.calls[1]!.slice(1, 3)).toEqual(['POST', '/projects/p1/tickets/12/record/check'])
    expect(textOf(result)).toContain('The reader marked M1')
    expect(textOf(result)).toContain('The button is in the toolbar.')
    apiCall.mockResolvedValueOnce({ record, created: false, missing: [], marks: [] })
    apiCall.mockResolvedValueOnce({ record, missing: [], read: true, marks: [] })
    expect(textOf(await answer({ check: true }))).toContain('Saving it as a Spec is the person')
  })

  it('hands a refusal back as the reason, and a failure of Specrails labelled as such', async () => {
    apiCall.mockRejectedValueOnce(new McpApiError('x', 409, { error: 'not-an-intent', detail: 'This Spec is already saved: its criteria change only through an amendment.' }))
    await expect(answer({ title: 'Other' })).rejects.toThrow(/^Rejected: This Spec is already saved/)
    apiCall.mockRejectedValueOnce(new McpApiError('x', 502, { error: 'specrails_failure', detail: 'The Intent could not be read: provider down' }))
    await expect(answer({ title: 'Other' })).rejects.toThrow(/failure of Specrails, not of your work/)
    apiCall.mockRejectedValueOnce(new Error('socket hang up'))
    await expect(answer({ title: 'Other' })).rejects.toThrow(/failure of Specrails/)
  })

  it('is only for the agent of a mission', async () => {
    await expect(specAction(ctx({ firstPartyAgent: false }), { action: 'intent', intent: { title: 'T' } })).rejects.toThrow(/agent of a mission/)
    await expect(specAction(ctx({ originConversationId: undefined }), { action: 'intent', intent: { title: 'T' } })).rejects.toThrow(/agent of a mission/)
    await expect(specAction(ctx(), { action: 'intent' })).rejects.toThrow(/needs the Intent/)
    expect(apiCall).not.toHaveBeenCalled()
  })
})

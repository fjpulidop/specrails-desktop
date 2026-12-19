import { beforeEach, describe, expect, it, vi } from 'vitest'

const api = vi.fn()
vi.mock('../core/loopback', () => ({ api: (...args: unknown[]) => api(...args) }))

import { specRecordActions } from './spec-records'
import { V2ToolError } from '../core/envelope'
import type { V2CallContext } from '../core/registry'
import type { ProjectRow } from '../../../desktop-db'

// `specrails_specs(record)`: reading a card's Spec, and the person's changes to it.

const row = { id: 'p1', slug: 'proj', name: 'Proj' } as unknown as ProjectRow
const action = specRecordActions(() => ({ row, id: 7, ref: 'spec:proj/7' as never })).record
const ctx = (over: Record<string, unknown> = {}) => ({ v2: { t: (key: string) => key, project: () => row }, ...over }) as unknown as V2CallContext
const body = { record: { id: 7, state: 'intent' }, persisted: true, summary: { criteria: { total: 2 } }, rules: { keepTheBar: true }, changed: [] }

beforeEach(() => { api.mockReset(); api.mockResolvedValue(body) })

describe('specrails_specs(record)', () => {
  it('reads without options.op, and needs more permission the more it changes', () => {
    expect(action.tier({ ref: 'spec:proj/7' })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'edit' } })).toBe('write')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'rule' } })).toBe('destructive')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'state' } })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'deliver' } })).toBe('ai-spawn')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'take_back' } })).toBe('destructive')
    expect(action.tier({ options: { op: 'rails' } })).toBe('read')
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'discard' } })).toBe('write')
  })

  it('reads the Spec of a card, or the project rules when no card is named', async () => {
    const read = await action.handler(ctx(), { ref: 'spec:proj/7' }) as { data: Record<string, unknown> }
    expect(api).toHaveBeenCalledWith(expect.anything(), 'GET', '/projects/p1/tickets/7/record')
    expect(read.data).toMatchObject({ ref: 'spec:proj/7', persisted: true, record: { state: 'intent' }, rules: { keepTheBar: true } })
    api.mockResolvedValue({ rules: { keepTheBar: true }, changed: [], defaults: {} })
    await action.handler(ctx(), {})
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-rules')
  })

  it('sends each change to its route', async () => {
    const call = async (options: Record<string, unknown>, extra: Record<string, unknown> = {}) => { await action.handler(ctx(), { ref: 'spec:proj/7', options, ...extra }); return api.mock.calls[api.mock.calls.length - 1]!.slice(1) }
    expect(await call({ op: 'edit' }, { patch: { title: 'T' } })).toEqual(['PUT', '/projects/p1/tickets/7/record/intent', { title: 'T' }])
    expect(await call({ op: 'accept', criteria: ['C1'] })).toEqual(['POST', '/projects/p1/tickets/7/record/accept', { ids: ['C1'] }])
    expect(await call({ op: 'accept' })).toEqual(['POST', '/projects/p1/tickets/7/record/accept', {}])
    expect(await call({ op: 'dismiss', mark: 'M2' })).toEqual(['POST', '/projects/p1/tickets/7/record/marks/M2/dismiss', {}])
    expect(await call({ op: 'decide', text: 'Comma.', reason: 'Standard.' })).toEqual(['POST', '/projects/p1/tickets/7/record/decisions', { text: 'Comma.', reason: 'Standard.', criteria: undefined }])
    expect(await call({ op: 'amend', change: 'retired', criterion: 'C2', reason: 'r' })).toEqual(['POST', '/projects/p1/tickets/7/record/amendments', { change: 'retired', criterionId: 'C2', text: undefined, kind: undefined, reason: 'r' }])
    expect(await call({ op: 'answer', amendment: 'A1', accept: false })).toEqual(['POST', '/projects/p1/tickets/7/record/amendments/A1/decide', { accept: false }])
    expect(await call({ op: 'rule', rule: 'budget', value: { minutes: 60, spendUsd: null } })).toEqual(['PUT', '/projects/p1/tickets/7/record/rules/budget', { value: { minutes: 60, spendUsd: null } }])
    expect(await call({ op: 'rule', rule: 'budget' })).toEqual(['PUT', '/projects/p1/tickets/7/record/rules/budget', {}])
    expect(await call({ op: 'check' })).toEqual(['POST', '/projects/p1/tickets/7/record/check', {}])
    expect(await call({ op: 'save' })).toEqual(['POST', '/projects/p1/tickets/7/record/save', {}])
    expect(await call({ op: 'start', mode: 'alone', conversation: 'conv-1' })).toEqual(['POST', '/projects/p1/tickets/7/build/start', { mode: 'alone', conversationId: 'conv-1' }])
    expect(await call({ op: 'verify', only: ['C1'] })).toEqual(['POST', '/projects/p1/tickets/7/build/verify', { only: ['C1'], waitMs: undefined }])
    expect(await call({ op: 'deliver' })).toEqual(['POST', '/projects/p1/tickets/7/build/deliver', { byPerson: true, waitMs: undefined }])
    expect(await call({ op: 'deliver', accept: true })).toEqual(['POST', '/projects/p1/tickets/7/build/deliver', { byPerson: true, acceptOpenFindings: true, waitMs: undefined }])
    expect(await call({ op: 'review' })).toEqual(['POST', '/projects/p1/tickets/7/build/review', { waitMs: undefined }])
    expect(await call({ op: 'take_back', reason: 'Wrong branch.' })).toEqual(['POST', '/projects/p1/tickets/7/build/take-back', { reason: 'Wrong branch.' }])
    expect(await call({ op: 'state' })).toEqual(['GET', '/projects/p1/tickets/7/build/state', undefined])
    expect(await call({ op: 'discard' })).toEqual(['POST', '/projects/p1/tickets/7/record/discard', {}])
    expect(await call({ op: 'restore' })).toEqual(['POST', '/projects/p1/tickets/7/record/restore', {}])
    expect(await call({ op: 'close' })).toEqual(['POST', '/projects/p1/tickets/7/record/close', {}])
    await action.handler(ctx(), { options: { op: 'rule', rule: 'noProgress', value: null } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/spec-rules/noProgress', { value: null })
  })

  it('lists the rails of the project for anyone who asks, each with the ref of its Spec', async () => {
    api.mockResolvedValue({ rails: [{ id: 7, title: 'Export', standing: 'stopped', stop: { rule: 'budget', reason: 'Out of time.' } }], capacity: 2 })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const listed = await action.handler(caller, { options: { op: 'rails' } }) as { data: Record<string, unknown> }
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-rails')
      expect(listed.data).toEqual({ rails: [{ id: 7, title: 'Export', standing: 'stopped', stop: { rule: 'budget', reason: 'Out of time.' }, ref: 'spec:proj/7' }], capacity: 2 })
    }
  })

  it('changes one part of an Intent without sending the rest back', async () => {
    expect(action.tier({ ref: 'spec:proj/7', options: { op: 'item' } })).toBe('write')
    await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'item', criterion: 'C2', text: 'The CSV has every column.' } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/tickets/7/record/intent/item', { criterion: 'C2', text: 'The CSV has every column.' })
    await action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'item', question: 0, delegated: true } })
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'PUT', '/projects/p1/tickets/7/record/intent/item', { question: 0, delegated: true })
    await expect(action.handler(ctx({ firstPartyAgent: true }), { ref: 'spec:proj/7', options: { op: 'item', criterion: 'C1', remove: true } })).rejects.toMatchObject({ code: 'unauthorized' })
  })

  it('gives one summary per Spec of the project, or only the Spec a mission is about, to anyone who asks', async () => {
    expect(action.tier({ options: { op: 'summaries' } })).toBe('read')
    api.mockResolvedValue({ records: [{ id: 7, state: 'building', mode: 'alone', conversationId: 'conv-1' }, { id: 9, state: 'intent' }] })
    for (const caller of [ctx(), ctx({ firstPartyAgent: true })]) {
      const listed = await action.handler(caller, { options: { op: 'summaries' } }) as { data: { records: unknown[] } }
      expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/spec-records')
      expect(listed.data.records).toEqual([{ id: 7, state: 'building', mode: 'alone', conversationId: 'conv-1', ref: 'spec:proj/7' }, { id: 9, state: 'intent', ref: 'spec:proj/9' }])
    }
    api.mockResolvedValue({ id: 7, state: 'building', summary: { id: 7, state: 'building', conversationId: 'conv 1' } })
    const one = await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv 1' } }) as { data: { records: unknown[] } }
    expect(api).toHaveBeenLastCalledWith(expect.anything(), 'GET', '/projects/p1/conversations/conv%201/spec')
    expect(one.data.records).toEqual([{ id: 7, state: 'building', conversationId: 'conv 1', ref: 'spec:proj/7' }])
    // A mission that has no Spec is an answer, not a failure; anything else still fails.
    api.mockRejectedValueOnce(new V2ToolError('not_found', 'spec_not_found'))
    expect((await action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv-2' } }) as { data: { records: unknown[] } }).data.records).toEqual([])
    api.mockRejectedValueOnce(new V2ToolError('provider_unavailable', 'down'))
    await expect(action.handler(ctx(), { options: { op: 'summaries', conversation: 'conv-2' } })).rejects.toMatchObject({ code: 'provider_unavailable' })
  })

  it('refuses what it does not know before calling anything', async () => {
    await expect(action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'explode' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { ref: 'spec:proj/7', options: { op: 'dismiss' } })).rejects.toMatchObject({ code: 'invalid_input' })
    await expect(action.handler(ctx(), { options: { op: 'edit' } })).rejects.toMatchObject({ code: 'invalid_input' })
    expect(api).not.toHaveBeenCalled()
  })

  it('never lets the agent of a mission change a Spec or its rules, while it can still read it', async () => {
    const agent = ctx({ firstPartyAgent: true, originConversationId: 'conv-1' })
    for (const options of [{ op: 'rule', rule: 'budget', value: { minutes: null, spendUsd: null } }, { op: 'edit' }, { op: 'accept' }, { op: 'amend', change: 'retired', criterion: 'C1', reason: 'r' }, { op: 'answer', amendment: 'A1', accept: true }, { op: 'discard' }, { op: 'restore' }, { op: 'close' }]) {
      await expect(action.handler(agent, { ref: 'spec:proj/7', options })).rejects.toMatchObject({ code: 'unauthorized' })
    }
    await expect(action.handler(agent, { options: { op: 'rule', rule: 'budget' } })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(api).not.toHaveBeenCalled()
    for (const op of ['start', 'verify', 'deliver', 'review', 'take_back']) await expect(action.handler(agent, { ref: 'spec:proj/7', options: { op } })).rejects.toMatchObject({ code: 'unauthorized' })
    expect(api).not.toHaveBeenCalled()
    await action.handler(agent, { ref: 'spec:proj/7' })
    await action.handler(agent, { ref: 'spec:proj/7', options: { op: 'state' } })
    expect(api).toHaveBeenCalledTimes(2)
  })
})

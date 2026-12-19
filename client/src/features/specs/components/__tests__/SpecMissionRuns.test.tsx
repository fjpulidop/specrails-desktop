import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, renderHook, waitFor } from '@testing-library/react'

let wsHandlers: Map<string, (msg: unknown) => void>
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: (id: string, fn: (msg: unknown) => void) => { wsHandlers.set(id, fn) }, unregisterHandler: (id: string) => { wsHandlers.delete(id) }, connectionStatus: 'connected' }) }))
let streaming = false
vi.mock('../../../missions/context/AgentChatContext', () => ({ useAgentChat: () => ({ active: { id: 'conv-1' } }) }))
vi.mock('../../../missions/hooks/useAgentLive', () => ({ useIsStreaming: () => streaming }))
vi.mock('../spec-panel/SpecPanel', () => ({ SpecPanel: () => null }))
vi.mock('../spec-chain/PlanPanel', () => ({ PlanPanel: () => null }))

import { composeMissionExtensions, type MissionLiveRun } from '../../../missions/context/MissionExtensionsContext'
import { useSpecChainsSync } from '../../hooks/useSpecChains'
import { specChainsStore } from '../../lib/spec-chains-store'
import { specStandingStore } from '../../lib/spec-standing-store'
import { specSummariesStore } from '../../lib/spec-summaries-store'
import type { SpecChain, SpecRecord, SpecStanding } from '../../lib/spec-record'
import { SPEC_MISSION_EXTENSIONS, useSpecConversationMode, useSpecLiveRuns, useSpecRunAttention } from '../SpecMissionRuns'
import { specRecord, standingOf, summaryOf } from '../spec-panel/__tests__/spec-panel-fixtures'

let current: SpecStanding | null
let chains: SpecChain[]
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const say = (msg: unknown): void => { for (const handler of [...wsHandlers.values()]) handler(msg) }
const changed = (): void => say({ type: 'spec_record_updated', projectId: 'p1', ticketId: current!.record.id, summary: current!.summary })

beforeEach(() => {
  wsHandlers = new Map(); current = null; streaming = false; chains = []
  specStandingStore.reset(); specSummariesStore.reset(); specChainsStore.reset()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/conversations/')) return current ? json(200, { id: current.record.id, state: current.record.state, summary: current.summary }) : json(404, { error: 'spec_not_found' })
    if (url.endsWith('/build/state')) return json(200, current)
    if (url.endsWith('/spec-records')) return json(200, { records: current ? [current.summary] : [] })
    if (url.endsWith('/spec-chains')) return json(200, { chains })
    return json(200, {})
  }))
})

const runsOf = async (record: SpecRecord | null, over: Partial<SpecStanding> = {}): Promise<{ result: { current: readonly MissionLiveRun[] } }> => {
  current = record ? standingOf(record, over) : null
  const hook = renderHook(() => useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }))
  if (record) await waitFor(() => expect(hook.result.current).toHaveLength(1))
  return hook
}

describe('the Spec of a conversation in its run strip', () => {
  it('is no entry while the conversation has no Spec, and one calm entry that opens by itself once an Intent is presented', async () => {
    const none = await runsOf(null)
    await act(async () => { await Promise.resolve() })
    expect(none.result.current).toEqual([])
    current = standingOf(specRecord({ state: 'intent', savedAt: undefined }))
    act(changed)
    await waitFor(() => expect(none.result.current).toHaveLength(1))
    const [run] = none.result.current
    expect(run).toMatchObject({ key: 'spec:7', label: 'Intent', tone: 'info', state: 'review', autoOpenToken: 'intent:7', attributes: { 'data-spec-id': '7', 'data-spec-state': 'intent' } })
    expect(run!.meta).toBe('Ready to save')
  })

  it('shows the plan of a conversation as one entry, in place of its own Spec, until the plan is finished', async () => {
    const member = (id: number, state: SpecChain['members'][number]['state']) => ({ id, title: `Step ${id}`, state, criteria: { total: 1, proven: 0 }, finished: state === 'closed' })
    const plan = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Customers in and out', state: 'draft', standing: 'plan', total: 2, done: 0, current: 7, conversationId: 'conv-1', createdAt: '', updatedAt: '', members: [member(7, 'saved'), member(8, 'intent')], ...over })
    chains = [plan({}), plan({ id: 'K9', name: 'Somebody else\'s', conversationId: 'conv-other' })]
    current = standingOf(specRecord({ state: 'saved' }))
    // The window keeps the chains current (useSpecChainsSync, mounted once): here it is mounted beside the strip.
    const hook = renderHook(() => { useSpecChainsSync(); return useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }) })
    await waitFor(() => expect(hook.result.current[0]?.key).toBe('chain:K1'))
    expect(hook.result.current).toHaveLength(1)
    expect(hook.result.current[0]).toMatchObject({ label: 'Chain', tone: 'info', state: 'review', meta: '1 not saved yet', autoOpenToken: 'plan:K1:2', attributes: { 'data-chain-id': 'K1', 'data-chain-standing': 'plan' } })
    // The agent adds a step: the entry opens again. Every step saved: ready to launch.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ standing: 'ready', total: 3, members: [member(7, 'saved'), member(8, 'saved'), member(9, 'saved')] }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ state: 'queued', meta: 'Ready to launch', autoOpenToken: 'plan:K1:3' }))
    // Launched: it says how far the chain is, and asks for the person when a Spec stops.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'running', standing: 'working', done: 1, current: 8 }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'running', state: 'working', working: true, meta: '1/2 finished', autoOpenToken: null }))
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'running', standing: 'stopped', done: 1, current: 8 }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', autoOpenToken: 'chain:K1:stopped:8' }))
    // Finished: the conversation is back to its own Spec, as before any plan.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'done', standing: 'done', done: 2 }) }))
    await waitFor(() => expect(hook.result.current[0]?.key).toBe('spec:7'))
  })

  it('runs while it is built and asks for a decision the moment something waits for the person', async () => {
    const hook = await runsOf(specRecord({ state: 'building', mode: 'live' }), { gaps: [{ kind: 'verification', text: '' }], workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] }, usage: { workedMs: 65_000, spentUsd: null, turns: 1, turnLive: false, held: 'no' } })
    await waitFor(() => expect(hook.result.current[0]!.meta).toBe('0/2 shown · 1m 5s'))
    expect(hook.result.current[0]).toMatchObject({ label: 'Spec', tone: 'running', state: 'working', working: false, autoOpenToken: null })
    // Everything passes: with the person present the delivery waits for their word.
    current = standingOf(current!.record, { gaps: [] })
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.tone).toBe('decision'))
    expect(hook.result.current[0]).toMatchObject({ state: 'review', autoOpenToken: 'task:7:deliver' })
    // An amendment the agent asked for is named by its id, so a second one opens the panel again.
    current = standingOf(specRecord({ state: 'building', mode: 'live', amendments: [{ id: 'A2', change: 'retired', criterionId: 'C1', reason: 'r', at: '', by: 'agent', state: 'pending' }] }), { gaps: [{ kind: 'amendment', text: '', refs: ['A2'] }] })
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.autoOpenToken).toBe('task:7:A2'))
    expect(hook.result.current[0]!.state).toBe('needs-input')
  })

  it('speaks through its rail’s standing when it is built alone, and is a decision again when it stops', async () => {
    streaming = true
    const hook = await runsOf(specRecord({ state: 'building', mode: 'alone' }), { standing: 'paused-quota', usage: { workedMs: 1000, spentUsd: null, turns: 1, turnLive: false, held: 'quota' } })
    await waitFor(() => expect(hook.result.current[0]!.tone).toBe('paused'))
    expect(hook.result.current[0]).toMatchObject({ state: 'paused', working: true })
    current = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'r', at: '' } }))
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.tone).toBe('decision'))
    expect(hook.result.current[0]).toMatchObject({ state: 'blocked', autoOpenToken: 'task:7:stopped', working: false })
    // Closed or discarded: the conversation is free again.
    current = standingOf(specRecord({ state: 'discarded' }))
    act(changed)
    await waitFor(() => expect(hook.result.current).toEqual([]))
  })

  it('shows the branch of the Spec’s own checkout while it is built there', async () => {
    current = standingOf(specRecord({ state: 'building', mode: 'live' }), { workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] } })
    const mode = renderHook(() => useSpecConversationMode('conv-1', 'p1'))
    await waitFor(() => expect(mode.result.current).not.toBeNull())
    expect(mode.result.current).toMatchObject({ gitBranch: { branch: 'spec/7-export', label: 'Spec branch' }, interruptWhileBusy: true })
    // Stopped, the conversation still talks to its builder in that checkout.
    current = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'r', at: '' } }), { workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] } })
    act(changed)
    await waitFor(() => expect(mode.result.current).toMatchObject({ gitBranch: { branch: 'spec/7-export' } }))
    current = standingOf(specRecord({ state: 'saved' }))
    act(changed)
    await waitFor(() => expect(mode.result.current).toBeNull())
  })

  it('marks in the mission list the conversations whose Spec waits for the person', async () => {
    current = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'r', at: '' } }))
    const conversations = [{ id: 'conv-1', pinned_project_id: 'p1' }, { id: 'conv-2', pinned_project_id: 'p1' }, { id: 'home', pinned_project_id: null }]
    const hook = renderHook(() => useSpecRunAttention(conversations))
    await waitFor(() => expect(hook.result.current.size).toBe(1))
    expect([...hook.result.current.get('conv-1')!]).toEqual(['spec:7'])
    act(() => { specSummariesStore.apply('p1', summaryOf(specRecord({ state: 'building', mode: 'alone' }))) })
    await waitFor(() => expect(hook.result.current.size).toBe(0))
  })
})

describe('two mission extensions as one', () => {
  it('puts the first one’s runs first, joins what waits for the person, and lets the first one’s mode win', () => {
    const run = (key: string): MissionLiveRun => ({ key, label: key, tone: 'info', headline: key })
    const composed = composeMissionExtensions(
      { useLiveRuns: () => [run('a')], useRunAttention: () => new Map([['c1', new Set(['a'])]]), useConversationMode: () => null, describeRun: () => ({ step: 'first', failure: null }) },
      { useLiveRuns: () => [run('b')], useRunAttention: () => new Map([['c1', new Set(['b'])], ['c2', new Set(['b'])]]), useConversationMode: () => ({ hideGitStrip: true }), describeRun: () => ({ step: 'second', failure: null }), fenceCards: { tag: () => null } },
    )
    const runs = renderHook(() => composed.useLiveRuns!({ conversationId: 'c1', projectId: 'p1', inline: true }))
    expect(runs.result.current.map((item) => item.key)).toEqual(['a', 'b'])
    const attention = renderHook(() => composed.useRunAttention!([]))
    expect([...attention.result.current.get('c1')!].sort()).toEqual(['a', 'b'])
    expect([...attention.result.current.get('c2')!]).toEqual(['b'])
    expect(renderHook(() => composed.useConversationMode!('c1', 'p1')).result.current).toEqual({ hideGitStrip: true })
    expect(composed.describeRun!(((key: string) => key) as never, { loopId: null, stepId: null, codes: [] })).toEqual({ step: 'first', failure: null })
    expect(Object.keys(composed.fenceCards ?? {})).toEqual(['tag'])
    expect(SPEC_MISSION_EXTENSIONS.useLiveRuns).toBe(useSpecLiveRuns)
  })
})

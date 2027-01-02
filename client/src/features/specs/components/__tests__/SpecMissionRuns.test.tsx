import type { ReactElement } from 'react'
import { beforeEach, describe, expect, it, vi } from 'vitest'
import { act, fireEvent, render, renderHook, screen, waitFor } from '@testing-library/react'

let wsHandlers: Map<string, (msg: unknown) => void>
vi.mock('../../../../hooks/useSharedWebSocket', () => ({ useSharedWebSocket: () => ({ registerHandler: (id: string, fn: (msg: unknown) => void) => { wsHandlers.set(id, fn) }, unregisterHandler: (id: string) => { wsHandlers.delete(id) }, connectionStatus: 'connected' }) }))
let streaming = false
let messages: Array<{ role: string; content: string }> = []
let elsewhere: { computerId: string; name: string; workingSince?: string } | undefined
vi.mock('../../../missions/context/AgentChatContext', () => ({ useAgentChat: () => ({ active: { id: 'conv-1', ...(elsewhere ? { elsewhere } : {}) }, messages }) }))
vi.mock('../../../missions/hooks/useAgentLive', () => ({ useIsStreaming: () => streaming }))
vi.mock('../spec-panel/SpecPanel', () => ({ SpecPanel: () => null }))
vi.mock('../spec-chain/PlanPanel', () => ({ PlanPanel: () => null }))

import { OPEN_MISSION_EVENT } from '../../../../lib/mission-events'
import { pickStripRun, urgencyOfTone } from '../../../missions/components/mission-run-strip'
import { type MissionLiveRun } from '../../../missions/context/MissionExtensionsContext'
import { cloudStore } from '../../../cloud-profiles/lib/cloud-store'
import { useSpecChainsSync } from '../../hooks/useSpecChains'
import { specChainsStore } from '../../lib/spec-chains-store'
import { specStandingStore } from '../../lib/spec-standing-store'
import { specSummariesStore } from '../../lib/spec-summaries-store'
import { agreementStore } from '../../lib/agreement-store'
import { cardSays } from '../../lib/intent-card'
import { movedSpecs } from '../../lib/moved-specs'
import type { ConversationSpec, IntentView, SpecChain, SpecRecord, SpecStanding } from '../../lib/spec-record'
import { SPEC_MISSION_EXTENSIONS, useSpecConversationMode, useSpecLiveRuns, useSpecRunAttention } from '../SpecMissionRuns'
import { archived, intentRecord, intentStanding } from '../intent-card/__tests__/intent-fixtures'
import { specRecord, standingOf, summaryOf } from '../spec-panel/__tests__/spec-panel-fixtures'

let current: SpecStanding | null
let chains: SpecChain[]
/** The plan that went with it to another mission, as the host says it. */
let planGone: ConversationSpec['plan']
/** The other Intents that the conversation is defining. */
let beside: SpecStanding[]
const json = (status: number, body: unknown): Response => new Response(JSON.stringify(body), { status, headers: { 'content-type': 'application/json' } })
const say = (msg: unknown): void => { for (const handler of [...wsHandlers.values()]) handler(msg) }
const changed = (): void => say({ type: 'spec_record_updated', projectId: 'p1', ticketId: current!.record.id, summary: current!.summary })

beforeEach(() => {
  wsHandlers = new Map(); current = null; streaming = false; elsewhere = undefined; chains = []; planGone = undefined; beside = []; messages = []
  specStandingStore.reset(); specSummariesStore.reset(); specChainsStore.reset(); cloudStore.reset(); agreementStore.reset(); movedSpecs.reset()
  vi.stubGlobal('fetch', vi.fn(async (input: RequestInfo | URL) => {
    const url = String(input)
    if (url.includes('/conversations/')) return current && [current.record.conversationId, ...current.record.cameFrom ?? []].includes('conv-1') ? json(200, { id: current.record.id, state: current.record.state, summary: current.summary, ...(planGone ? { plan: planGone } : {}), ...(beside.length ? { beside: beside.map(({ summary }) => summary) } : {}) }) : json(200, null)
    if (url.endsWith('/build/state')) return json(200, current)
    if (url.endsWith('/spec-records')) return json(200, { records: current ? [current.summary] : [] })
    if (url.endsWith('/spec-chains')) return json(200, { chains })
    return json(200, {})
  }))
})

const runsOf = async (record: SpecRecord | null, over: Partial<SpecStanding> = {}): Promise<{ result: { current: readonly MissionLiveRun[] }; rerender: () => void }> => {
  current = record ? standingOf(record, over) : null
  const hook = renderHook(() => useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }))
  if (record) await waitFor(() => expect(hook.result.current).toHaveLength(1))
  return hook
}

const text = (node: unknown): string => { const { container, unmount } = render(<>{node as never}</>), said = container.textContent!; unmount(); return said }
/** The entry the strip shows while nobody uses it. */
const inFront = (runs: readonly MissionLiveRun[]): string | undefined => pickStripRun(runs.map(({ key, tone }) => ({ key, urgency: urgencyOfTone(tone) })), null)?.key
/** The words of the entry, read without touching the page: they are waited for. */
const says = (run: MissionLiveRun | undefined): string => (run!.headline as ReactElement<{ children: string }>).props.children
/** The host says how the Intent of the conversation is now. */
const intent = (record: SpecRecord, view: Partial<IntentView>): void => { current = intentStanding(record, view); act(changed) }

describe('the Spec of a conversation in its run strip', () => {
  it('is no entry while the conversation has no Spec, and one calm entry that opens by itself once an Intent is presented', async () => {
    const none = await runsOf(null)
    await act(async () => { await Promise.resolve() })
    expect(none.result.current).toEqual([])
    intent(intentRecord(), { stage: 'ready' })
    await waitFor(() => expect(none.result.current).toHaveLength(1))
    const [run] = none.result.current
    expect(run).toMatchObject({ key: 'spec:7', label: 'Intent', title: `#7 ${intentRecord().title}`, tone: 'info', state: 'review', autoOpenToken: 'intent:7', wantsPrimary: true, attributes: { 'data-spec-id': '7', 'data-spec-state': 'intent' } })
    expect(says(run)).toBe('Ready. Auto Check has read it')
    expect(run!.meta).toBeUndefined()
  })

  it('has nothing to open or to press while an Intent has no criteria', async () => {
    const { result } = await runsOf(null)
    intent(intentRecord({ criteria: [], outcome: '' }), { stage: 'incomplete' })
    await waitFor(() => expect(result.current).toHaveLength(1))
    expect(result.current[0]).toMatchObject({ autoOpenToken: null, wantsPrimary: false })
    expect(says(result.current[0])).toBe('Defining the Intent')
  })

  it('says of an Intent what its card says, and opens it again when a question comes up that waits for them', async () => {
    const { result } = await runsOf(null)
    intent(intentRecord({ reading: { state: 'reading', round: 1, startedAt: '' } }), { stage: 'checking' })
    await waitFor(() => expect(says(result.current[0])).toBe('Auto Check is reading it with fresh eyes'))
    expect(result.current[0]).toMatchObject({ state: 'working', working: false, tone: 'info', autoOpenToken: 'intent:7' })
    intent(intentRecord({ autoCheck: { state: 'running', pass: 2, maxPasses: 2, startedAt: '', changes: [] } }), { stage: 'checking' })
    await waitFor(() => expect(says(result.current[0])).toBe('Auto Check · pass 2 of 2'))
    intent(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', asks: 1 })
    await waitFor(() => expect(says(result.current[0])).toBe('One question waits for you'))
    expect(result.current[0]).toMatchObject({ state: 'needs-input', tone: 'info' })
    await waitFor(() => expect(result.current[0]!.autoOpenToken).toBe(`intent:7:asks:${archived().question}`))
    // Answered, and another one comes: they have folded the card by then, and it is put in front of them again.
    intent(intentRecord({ openQuestions: [archived({ answer: 'All of them', settledBy: 'person' }), archived({ question: 'Who can export?' })] }), { stage: 'asks', asks: 1 })
    await waitFor(() => expect(result.current[0]!.autoOpenToken).toBe('intent:7:asks:Who can export?'))
  })

  it('is the same entry while the agent writes and nothing else changes', async () => {
    streaming = true
    const { result, rerender } = await runsOf(null)
    intent(intentRecord(), { stage: 'ready' })
    await waitFor(() => expect(result.current).toHaveLength(1))
    const before = result.current
    rerender()
    expect(result.current).toBe(before)
  })

  it('is read again when its agent ends its turn: only then is it known where to see what it built', async () => {
    streaming = true
    const { rerender } = await runsOf(specRecord({ state: 'building', mode: 'live' }))
    const reads = (): number => vi.mocked(fetch).mock.calls.filter(([url]) => String(url).endsWith('/build/state')).length
    await waitFor(() => expect(reads()).toBe(1))
    rerender()
    expect(reads()).toBe(1)
    streaming = false
    rerender()
    await waitFor(() => expect(reads()).toBe(2))
  })

  it('goes on saying what they pressed while the card is folded, and opens it when it could not go on', async () => {
    const { result } = await runsOf(null)
    intent(intentRecord({ reading: { state: 'reading', round: 1, startedAt: '' } }), { stage: 'checking' })
    await waitFor(() => expect(result.current).toHaveLength(1))
    act(() => agreementStore.set('p1', 7, { state: 'left', press: 'one', then: 'live', seen: cardSays(intentRecord()), by: '' }))
    expect(result.current[0]).toMatchObject({ meta: 'Build it now · As soon as it is read', autoOpenToken: 'intent:7' })
    act(() => agreementStore.set('p1', 7, { state: 'changed', at: 5 }))
    expect(result.current[0]).toMatchObject({ meta: 'It has just changed. Read it again before you go on', autoOpenToken: 'intent:7:changed:5' })
    act(() => agreementStore.set('p1', 7, { state: 'marks', at: 6 }))
    expect(result.current[0]).toMatchObject({ meta: undefined, autoOpenToken: 'intent:7:marks:6' })
    act(() => agreementStore.set('p1', 7, { state: 'unwritten', at: 7 }))
    expect(result.current[0]).toMatchObject({ meta: 'Your last change was not saved. Look at it before you go on', autoOpenToken: 'intent:7:unwritten:7' })
  })

  it('says only what they pressed when nothing has to be read first', async () => {
    const { result } = await runsOf(null)
    intent(intentRecord(), { stage: 'ready' })
    await waitFor(() => expect(result.current).toHaveLength(1))
    act(() => agreementStore.set('p1', 7, { state: 'sending', press: 'one', then: 'live', seen: cardSays(intentRecord()), by: '' }))
    expect(result.current[0]).toMatchObject({ meta: 'Build it now' })
  })

  it('says that it goes on by itself when they said yes on the phone, or in words, while it was being read', async () => {
    const { result } = await runsOf(null)
    current = intentStanding(intentRecord({ reading: { state: 'reading', round: 1, startedAt: '' } }), { stage: 'checking' }, { kept: { then: 'alone' } })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ meta: 'Leave it to build alone · As soon as it is read' }))
    // It could not be, and it is read again by itself.
    current = intentStanding(intentRecord({ reading: { state: 'failed', round: 1, startedAt: '', why: 'network' } }), { stage: 'failed' }, { kept: { then: 'alone', why: 'network', again: '2026-12-22T10:01:00.000Z' } })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ state: 'blocked', meta: 'Leave it to build alone · As soon as it is read' }))
  })

  it('says that a yes that waited did not go ahead, and opens it for them, once, until they press something else', async () => {
    const { result } = await runsOf(null), lapsed = { then: 'live' as const, why: 'changed' as const, at: '2026-12-22T10:01:00.000Z' }
    current = intentStanding(intentRecord(), { stage: 'ready' }, { lapsed })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ state: 'review', meta: '“Build it now” did not go ahead', autoOpenToken: 'intent:7:lapsed:2026-12-22T10:01:00.000Z' }))
    act(() => agreementStore.set('p1', 7, { state: 'sending', press: 'one', then: 'save', seen: cardSays(intentRecord()), by: '' }))
    expect(result.current[0]).toMatchObject({ meta: 'Just save it', autoOpenToken: 'intent:7' })
  })

  it('goes on showing, calm, the Spec that was left to build alone in a conversation of its own', async () => {
    const { result } = await runsOf(intentRecord())
    // The conversation is free: its Spec is built somewhere else.
    current = standingOf(specRecord({ state: 'building', mode: 'alone', conversationId: 'conv-9' }), { standing: 'working' })
    act(() => { movedSpecs.set('p1', 'conv-1', 7); changed() })
    await waitFor(() => expect(says(result.current[0])).toBe('On a rail · Working alone'))
    expect(result.current[0]).toMatchObject({ key: 'spec:7', tone: 'info', working: false, autoOpenToken: null, wantsPrimary: false })
    // Whatever it asks is asked where it is built.
    current = standingOf(specRecord({ state: 'stopped', mode: 'alone', conversationId: 'conv-9', stop: { rule: 'budget', reason: 'r', at: '' } }))
    act(changed)
    await waitFor(() => expect(says(result.current[0])).toBe('Stopped'))
    expect(result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null })
  })

  it('says of an Intent that another mission took up where it went, and nothing of it waits here', async () => {
    const asks = { openQuestions: [archived()] }, went = { ...asks, conversationId: 'conv-9', cameFrom: ['conv-1'] }
    const { result } = await runsOf(intentRecord(asks), intentStanding(intentRecord(asks), { stage: 'asks' }))
    await waitFor(() => expect(result.current[0]).toMatchObject({ key: 'spec:7', wantsPrimary: true, autoOpenToken: expect.stringContaining('asks') }))
    intent(intentRecord(went), { stage: 'asks' })
    await waitFor(() => expect(says(result.current[0])).toBe('Goes on in another mission'))
    expect(result.current[0]).toMatchObject({ key: 'spec:7', tone: 'info', state: 'queued', working: false, autoOpenToken: null, wantsPrimary: false, meta: undefined })
    const opened: string[] = [], hear = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
    window.addEventListener(OPEN_MISSION_EVENT, hear)
    render(<>{result.current[0]!.panel}</>)
    expect(screen.getByTestId('spec-went-on')).toHaveTextContent('#7Export the customersThis Intent goes on in another mission: read it, change it and agree to it there.')
    fireEvent.click(screen.getByRole('button', { name: 'Open mission' }))
    window.removeEventListener(OPEN_MISSION_EVENT, hear)
    expect(opened).toEqual(['conv-9'])
  })

  it('says of a plan that another mission took up where it went, by its name, also while it is built there', async () => {
    const step = intentRecord({ openQuestions: [archived()], conversationId: 'conv-9', cameFrom: ['conv-1'] })
    planGone = { id: 'K1', name: 'Customers in and out', conversationId: 'conv-9' }
    const { result } = await runsOf(step)
    const went = { key: 'chain:K1', label: 'Chain', title: 'Customers in and out', tone: 'info', state: 'queued', working: false, autoOpenToken: null, wantsPrimary: false }
    expect(result.current).toMatchObject([went])
    expect([says(result.current[0]), result.current[0]!.meta]).toEqual(['Goes on in another mission', undefined])
    const opened: string[] = [], hear = ((event: CustomEvent<{ conversationId: string }>) => { opened.push(event.detail.conversationId) }) as EventListener
    window.addEventListener(OPEN_MISSION_EVENT, hear)
    render(<>{result.current[0]!.panel}</>)
    expect(screen.getByTestId('spec-went-on')).toHaveTextContent(/^Customers in and outThis plan goes on in another mission, with all its steps\.Open mission$/)
    // Its first step is built in a conversation of its own by then: the plan is where it was taken.
    current = standingOf(specRecord({ state: 'building', mode: 'alone', conversationId: 'conv-3', cameFrom: ['conv-1'] }))
    act(changed)
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50) }) })
    expect(result.current).toMatchObject([went])
    fireEvent.click(screen.getByRole('button', { name: 'Open mission' }))
    window.removeEventListener(OPEN_MISSION_EVENT, hear)
    expect(opened).toEqual(['conv-9'])
  })

  it('asks nothing of a Spec that another mission builds, also when the window has just opened', async () => {
    const { result } = await runsOf(specRecord({ state: 'stopped', mode: 'alone', conversationId: 'conv-9', cameFrom: ['conv-1'], stop: { rule: 'budget', reason: 'r', at: '' } }))
    await waitFor(() => expect(says(result.current[0])).toBe('Stopped'))
    expect(result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null, wantsPrimary: false })
    // Nor is its branch where this mission works.
    current = standingOf(specRecord({ state: 'building', mode: 'alone', conversationId: 'conv-9', cameFrom: ['conv-1'] }), { workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] } })
    const mode = renderHook(() => useSpecConversationMode('conv-1', 'p1'))
    await act(async () => { await new Promise((resolve) => { setTimeout(resolve, 50) }) })
    expect(mode.result.current).toBeNull()
  })

  it('of one that another computer builds says which one, that it works while it does, and leaves nothing to decide here', async () => {
    const there = (minutesAgo: number) => ({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt: new Date(Date.now() - minutesAgo * 60_000).toISOString() } }] }) as unknown as Parameters<typeof cloudStore.apply>[0]
    cloudStore.apply(there(0))
    streaming = true
    // With every criterion shown a live build waits for the person's word: on the computer that has it.
    const usage = { workedMs: 60_000, spentUsd: null, turns: 1, turnLive: true, held: 'no' as const, total: { workedMs: 360_000, spentUsd: null, turns: 3 } }
    const { result } = await runsOf(specRecord({ state: 'building', mode: 'live' }), { usage })
    await waitFor(() => expect(text(result.current[0]!.meta)).toContain('6m 0s'))
    expect(result.current[0]).toMatchObject({ tone: 'info', state: 'working', working: true, autoOpenToken: null })
    const headline = result.current[0]!.headline as { props: { children: string } }
    expect(headline.props.children).toBe('Being built on Studio')
    act(() => cloudStore.apply(there(20)))
    expect(result.current[0]).toMatchObject({ state: 'queued', working: false })
  })

  const pending = [{ id: 'A2', change: 'retired' as const, criterionId: 'C1', reason: 'r', at: '', by: 'agent' as const, state: 'pending' as const }]

  it('of one whose computer is not in the account any more asks here what it asked there, and never to deliver what is only there', async () => {
    const left = (...ids: string[]) => ({ enabled: true, session: 'in', left: ids, builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt: null } }] })
    cloudStore.apply(left())
    const { result } = await runsOf(specRecord({ state: 'stopped', mode: 'live', stop: { rule: 'budget', reason: 'r', at: '' } }))
    await waitFor(() => expect(result.current[0]!.state).toBe('blocked'))
    expect(result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null })
    act(() => cloudStore.apply(left('d2')))
    expect(result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', autoOpenToken: 'task:7:stopped' })
    // Every criterion shown: what a delivery would take out is on that computer. Nobody goes on with it, and that is what is said.
    current = standingOf(specRecord({ state: 'building', mode: 'live' }), { gaps: [] })
    act(changed)
    await waitFor(() => expect(result.current[0]!.autoOpenToken).toBe('task:7:abandoned'))
    expect(result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', working: false })
    expect(text(result.current[0]!.headline)).toBe('Nobody is building it any more: you can continue it here')
    current = standingOf(specRecord({ state: 'building', mode: 'live', amendments: pending }), { gaps: [{ kind: 'amendment', text: '', refs: ['A2'] }] })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ tone: 'decision', state: 'needs-input', autoOpenToken: 'task:7:A2' }))
    expect(text(result.current[0]!.headline)).toBe('The agent asks to amend a criterion')
    // Delivered, nothing is asked: and nobody watches its checks.
    current = standingOf(specRecord({ state: 'delivered', mode: 'alone' }), { standing: 'watching-ci' })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ tone: 'info', working: false, autoOpenToken: null }))
    expect(text(result.current[0]!.headline)).toBe('Delivered')
  })

  it('shows the plan of a conversation as one entry, in place of its own Spec, also when it is finished', async () => {
    const member = (id: number, state: SpecChain['members'][number]['state']) => ({ id, title: `Step ${id}`, state, criteria: { total: 1, proven: 0 }, finished: state === 'closed' })
    const plan = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Customers in and out', state: 'draft', standing: 'plan', total: 2, done: 0, current: 7, conversationId: 'conv-1', createdAt: '', updatedAt: '', members: [member(7, 'saved'), member(8, 'intent')], intent: { stage: 'ready', asks: 0, small: false, looked: true, version: 'p1' }, ...over })
    chains = [plan({}), plan({ id: 'K9', name: 'Somebody else\'s', conversationId: 'conv-other' })]
    current = standingOf(specRecord({ state: 'saved' }))
    // The window keeps the chains current (useSpecChainsSync, mounted once): here it is mounted beside the strip.
    const hook = renderHook(() => { useSpecChainsSync(); return useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }) })
    await waitFor(() => expect(hook.result.current[0]?.key).toBe('chain:K1'))
    expect(hook.result.current).toHaveLength(1)
    expect(hook.result.current[0]).toMatchObject({ label: 'Chain', tone: 'info', state: 'review', meta: undefined, autoOpenToken: 'plan:K1:2', wantsPrimary: true, attributes: { 'data-chain-id': 'K1', 'data-chain-standing': 'plan' } })
    const says = (): string => text(hook.result.current[0]!.headline)
    expect(says()).toBe('Plan of 2 Specs · Ready. Auto Check has read it')
    // What they pressed on the plan, and what stops it, as on an Intent.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ intent: { stage: 'checking', asks: 0, small: false, looked: true, version: 'p2' } }) }))
    act(() => agreementStore.set('p1', 'K1', { state: 'left', press: 'one', then: 'live', seen: new Map(), by: '' }))
    expect(hook.result.current[0]).toMatchObject({ state: 'working', meta: 'Build the plan · As soon as it is read' })
    act(() => agreementStore.set('p1', 'K1', null))
    expect([hook.result.current[0]!.meta, says()]).toEqual([undefined, 'Plan of 2 Specs · Auto Check is reading it with fresh eyes'])
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ intent: { stage: 'checking', asks: 0, small: false, looked: true, version: 'p2' }, kept: { then: 'live' } }) }))
    expect(hook.result.current[0]).toMatchObject({ meta: 'Build the plan · As soon as it is read' })
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ kept: null, lapsed: { then: 'alone', why: 'changed', at: '2026-12-22T10:01:00.000Z' } }) }))
    expect(hook.result.current[0]).toMatchObject({ meta: '“Leave it to build alone” did not go ahead', autoOpenToken: 'plan:K1:2:lapsed:2026-12-22T10:01:00.000Z' })
    chains = [plan({ intent: { stage: 'asks', asks: 1, small: false, looked: true, version: 'p3' } })]
    current = intentStanding(intentRecord({ openQuestions: [archived()] }), { stage: 'asks', asks: 1 })
    act(changed)
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ state: 'needs-input', autoOpenToken: `plan:K1:2:asks:${archived().question}` }))
    expect(says()).toBe('Plan of 2 Specs · One question waits for you')
    // Built with them it starts with the first: what a later one asks waits for its turn, and stops nothing.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ intent: { stage: 'asks', asks: 1, small: false, looked: true, version: 'p4', first: { id: 7, stage: 'ready', asks: 0 } } }) }))
    expect(hook.result.current[0]).toMatchObject({ state: 'review', autoOpenToken: 'plan:K1:2' })
    expect(says()).toBe('Plan of 2 Specs · Ready. Auto Check has read it')
    // The agent adds a step: the entry opens again. Every step saved: it can be built.
    chains = [plan({ standing: 'ready', total: 3, members: [member(7, 'saved'), member(8, 'saved'), member(9, 'saved')], intent: undefined })]
    current = standingOf(specRecord({ state: 'saved' }))
    act(changed)
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ state: 'queued', meta: 'Saved', autoOpenToken: 'plan:K1:3', wantsPrimary: false }))
    // Launched: it says how far the chain is, and asks for the person when a Spec stops.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'running', standing: 'working', done: 1, current: 8 }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'running', state: 'working', working: true, meta: '1/2 finished', autoOpenToken: null }))
    // The one it is at waits: nothing of it works, and the strip says for what.
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'running', standing: 'working', done: 1, current: 8, members: [member(7, 'closed'), { ...member(8, 'building'), standing: 'paused-signin' }] }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'paused', state: 'paused', working: false, autoOpenToken: null }))
    expect(render(<>{hook.result.current[0]!.headline}</>).container).toHaveTextContent('Customers in and out · Paused: sign-in needed')
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'running', standing: 'stopped', done: 1, current: 8 }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', autoOpenToken: 'chain:K1:stopped:8' }))
    // Finished: how it ended is said where it was defined, and what waits.
    const finish = (state: 'delivered' | 'closed'): void => {
      chains = [plan({ state: 'done', standing: 'done', done: 2, current: undefined, members: [member(7, state), member(8, state)] })]
      act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: chains[0] }))
    }
    finish('delivered')
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ key: 'chain:K1', tone: 'info', state: 'done', meta: '2/2 finished · not merged yet', autoOpenToken: null, wantsPrimary: false }))
    expect(text(hook.result.current[0]!.headline)).toBe('Customers in and out · Done')
    finish('closed')
    await waitFor(() => expect(hook.result.current).toMatchObject([{ key: 'chain:K1', meta: '2/2 finished' }]))
    // The conversation goes on with something else: that is in front, and the plan beside it while something of it waits.
    current = intentStanding(intentRecord({ id: 20 }), { stage: 'ready' })
    act(changed)
    await waitFor(() => expect(hook.result.current.map(({ key }) => key)).toEqual(['spec:20']))
    finish('delivered')
    await waitFor(() => expect(hook.result.current.map(({ key }) => key)).toEqual(['chain:K1', 'spec:20']))
    expect(inFront(hook.result.current)).toBe('spec:20')
    // What it had delivered before the plan is not what it goes on with.
    current = standingOf(specRecord({ id: 3, state: 'delivered' }))
    act(changed)
    await waitFor(() => expect(hook.result.current.map(({ key }) => key)).toEqual(['chain:K1']))
  })

  it('has an entry for each Intent that the conversation is defining, by its number', async () => {
    const { result } = await runsOf(intentRecord(), {})
    expect(result.current[0]!.label).toBe('Intent')
    // Another mission's Intent is taken up here: it is what is in front, and the one that was here has its card still.
    beside = [intentStanding(intentRecord(), { stage: 'asks', asks: 1 })]
    current = intentStanding(intentRecord({ id: 20, title: 'Import the customers' }), { stage: 'ready' })
    act(changed)
    await waitFor(() => expect(result.current.map(({ key, label }) => [key, label])).toEqual([['spec:7', 'Intent #7'], ['spec:20', 'Intent #20']]))
    expect(inFront(result.current)).toBe('spec:20')
    expect(result.current[0]).toMatchObject({ title: `#7 ${intentRecord().title}`, tone: 'info', state: 'needs-input', wantsPrimary: true, autoOpenToken: 'intent:7', attributes: { 'data-spec-id': '7', 'data-spec-state': 'intent' } })
    expect(text(result.current[0]!.headline)).toBe('One question waits for you')
    // It goes on in another one: it is not here any more.
    beside = []
    act(() => say({ type: 'spec_record_updated', projectId: 'p1', ticketId: 7, summary: { ...summaryOf(intentRecord()), conversationId: 'conv-9' } }))
    await waitFor(() => expect(result.current.map(({ key, label }) => [key, label])).toEqual([['spec:20', 'Intent']]))
  })

  it('has beside a plan that is not finished what the conversation defines meanwhile, with its card and its presses', async () => {
    const member = (id: number, state: SpecChain['members'][number]['state']) => ({ id, title: `Step ${id}`, state, criteria: { total: 1, proven: 0 }, finished: false })
    const plan = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Customers in and out', state: 'running', standing: 'working', total: 2, done: 0, current: 7, conversationId: 'conv-1', createdAt: '', updatedAt: '', members: [member(7, 'building'), member(8, 'saved')], ...over })
    // Left to build alone, and they go on here.
    chains = [plan({})]
    current = intentStanding(intentRecord({ id: 20 }), { stage: 'ready' })
    const hook = renderHook(() => { useSpecChainsSync(); return useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }) })
    const keys = (): string[] => hook.result.current.map(({ key }) => key)
    await waitFor(() => expect(keys()).toEqual(['chain:K1', 'spec:20']))
    expect(hook.result.current[1]).toMatchObject({ label: 'Intent', autoOpenToken: 'intent:20', wantsPrimary: true })
    current = standingOf(specRecord({ id: 20, state: 'building', mode: 'live' }), { gaps: [{ kind: 'verification', text: '' }] })
    act(changed)
    await waitFor(() => expect(hook.result.current[1]).toMatchObject({ key: 'spec:20', tone: 'running' }))
    // Still to be agreed to, beside one that its agent took up from another mission: older than the plan, and theirs to decide here.
    chains = [plan({ state: 'draft', standing: 'plan', members: [member(7, 'intent'), member(8, 'intent')], intent: { stage: 'ready', asks: 0, small: false, looked: true, version: 'p1' } })]
    current = intentStanding(intentRecord({ id: 3 }), { stage: 'ready' })
    act(() => { say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: chains[0] }); changed() })
    await waitFor(() => expect(keys()).toEqual(['chain:K1', 'spec:3']))
    expect(inFront(hook.result.current)).toBe('spec:3')
    // One of its own steps is in the plan.
    current = intentStanding(intentRecord({ id: 7 }), { stage: 'ready' })
    act(changed)
    await waitFor(() => expect(keys()).toEqual(['chain:K1']))
    // While it builds that one here, what it defines has its card all the same.
    beside = [intentStanding(intentRecord({ id: 20 }), { stage: 'ready' }), intentStanding(intentRecord({ id: 8 }), { stage: 'ready' })]
    chains = [plan({ members: [member(7, 'building'), member(8, 'intent')] })]
    current = standingOf(specRecord({ id: 7, state: 'building', mode: 'live' }))
    act(() => { say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: chains[0] }); changed() })
    await waitFor(() => expect(keys()).toEqual(['chain:K1', 'spec:20']))
    expect(hook.result.current[1]).toMatchObject({ label: 'Intent', autoOpenToken: 'intent:20' })
  })

  it('says that a plan is being started, and folds its card when it is built with them', async () => {
    const member = (id: number, over: Partial<SpecChain['members'][number]> = {}) => ({ id, title: `Step ${id}`, state: 'saved' as const, criteria: { total: 1, proven: 0 }, finished: false, ...over })
    const plan = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Customers', state: 'draft', standing: 'ready', total: 2, done: 0, current: 7, conversationId: 'conv-1', createdAt: '', updatedAt: '', members: [member(7), member(8)], ...over })
    const tell = (over: Partial<SpecChain>): void => act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan(over) }))
    chains = [plan({})]
    current = standingOf(specRecord({ state: 'saved' }))
    const hook = renderHook(() => { useSpecChainsSync(); return useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }) })
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ autoOpenToken: 'plan:K1:2', autoFoldToken: null }))
    tell({ starting: 'live' })
    expect(hook.result.current[0]).toMatchObject({ tone: 'launching', state: 'working', autoOpenToken: null, autoFoldToken: 'live:K1', wantsPrimary: false })
    expect(text(hook.result.current[0]!.headline)).toBe('Customers · Starting')
    tell({ state: 'running', standing: 'working', members: [member(7, { state: 'building', mode: 'live', conversationId: 'conv-1' }), member(8)] })
    expect(hook.result.current[0]).toMatchObject({ tone: 'running', autoFoldToken: 'live:K1' })
    // Alone it is built somewhere else: nothing of it is in the conversation behind.
    tell({ starting: 'alone' })
    expect(hook.result.current[0]).toMatchObject({ tone: 'launching', autoFoldToken: null })
    tell({ state: 'running', standing: 'working', members: [member(7, { state: 'building', mode: 'alone', conversationId: 'conv-9' }), member(8)] })
    expect(hook.result.current[0]).toMatchObject({ tone: 'running', autoFoldToken: null })
    // It could not start: the card says why, and is put in front of them again.
    current = standingOf(specRecord({ state: 'saved', notStarted: { mode: 'live', at: '2026-12-22T10:02:00.000Z', reason: 'r' } }))
    act(changed)
    tell({})
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ autoOpenToken: 'chain:K1:not-started:2026-12-22T10:02:00.000Z' }))
  })

  it('says from the first moment that its building is being started, and folds the card when it is built with them', async () => {
    const saved = (over: Partial<SpecRecord> = {}, starting?: 'live' | 'alone'): void => { current = standingOf(specRecord({ state: 'saved', ...over })); if (starting) current = { ...current, summary: { ...current.summary, starting } }; act(changed) }
    const { result } = await runsOf(specRecord({ state: 'saved' }))
    expect(result.current[0]).toMatchObject({ tone: 'info', wantsPrimary: true, autoOpenToken: null, autoFoldToken: null })
    saved({}, 'live')
    await waitFor(() => expect(says(result.current[0])).toBe('Starting'))
    expect(result.current[0]).toMatchObject({ tone: 'launching', state: 'working', wantsPrimary: false, autoOpenToken: null, autoFoldToken: 'live:7' })
    // The same yes: it does not fold what they open meanwhile a second time.
    current = standingOf(specRecord({ state: 'building', mode: 'live' }), { gaps: [{ kind: 'verification', text: '' }] })
    act(changed)
    await waitFor(() => expect(result.current[0]).toMatchObject({ tone: 'running', autoFoldToken: 'live:7' }))
    saved({}, 'alone')
    await waitFor(() => expect(result.current[0]).toMatchObject({ tone: 'launching', autoFoldToken: null }))
    saved({ notStarted: { mode: 'alone', at: '2026-12-22T10:02:00.000Z', reason: 'r' } })
    await waitFor(() => expect(result.current[0]).toMatchObject({ tone: 'info', wantsPrimary: true, autoOpenToken: 'spec:7:not-started:2026-12-22T10:02:00.000Z' }))
  })

  it('the plan of a chain that another computer builds, or that waits for a Spec of another one, opens nothing here', async () => {
    const member = (id: number, state: SpecChain['members'][number]['state']) => ({ id, title: `Step ${id}`, state, criteria: { total: 1, proven: 0 }, finished: state === 'closed' })
    const plan = (over: Partial<SpecChain>): SpecChain => ({ id: 'K1', name: 'Customers', state: 'running', standing: 'stopped', total: 2, done: 0, current: 7, conversationId: 'conv-1', createdAt: '', updatedAt: '', members: [member(7, 'stopped'), member(8, 'saved')], ...over } as SpecChain)
    const there = (item: object, lastSeenAt: string | null = new Date().toISOString()) => ({ enabled: true, session: 'in', builds: [{ projectId: 'p1', item, computer: { id: 'd2', name: 'Studio', here: false, lastSeenAt } }] })
    const headline = (): string => { const { container, unmount } = render(<>{hook.result.current[0]!.headline}</>), text = container.textContent!; unmount(); return text }
    chains = [plan({})]
    cloudStore.apply(there({ chain: 'K1' }))
    const hook = renderHook(() => { useSpecChainsSync(); return useSpecLiveRuns({ conversationId: 'conv-1', projectId: 'p1', inline: true }) })
    await waitFor(() => expect(hook.result.current[0]?.key).toBe('chain:K1'))
    expect(hook.result.current[0]).toMatchObject({ tone: 'info', working: false, autoOpenToken: null })
    // Of this computer, and stopped at a Spec that the other one has by itself.
    act(() => cloudStore.apply(there({ spec: 7 })))
    expect(hook.result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null })
    act(() => cloudStore.apply(there({ spec: 8 })))
    expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', autoOpenToken: 'chain:K1:stopped:7' })
    // Held there by Specrails is decided there too; and it is lit only while that computer is seen.
    act(() => { cloudStore.apply(there({ chain: 'K1' })); say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ state: 'held', standing: 'held', heldReason: 'No room.' }) }) })
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null, attributes: { 'data-chain-standing': 'held' } }))
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({ standing: 'working' }) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'info', state: 'working', working: true }))
    expect(headline()).toBe('Customers · Being built on Studio')
    act(() => cloudStore.apply(there({ chain: 'K1' }, null)))
    expect(hook.result.current[0]).toMatchObject({ state: 'queued', working: false })
    // That computer is not in the account any more: nobody goes on with the chain, and what stops it is asked here.
    const left = (item: object) => ({ ...there(item, null), left: ['d2'] })
    act(() => cloudStore.apply(left({ chain: 'K1' })))
    expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', working: false, autoOpenToken: 'chain:K1:abandoned' })
    expect(headline()).toBe('Customers · Nobody is building it any more: you can continue it here')
    act(() => say({ type: 'spec_chain_updated', projectId: 'p1', chainId: 'K1', chain: plan({}) }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'blocked', autoOpenToken: 'chain:K1:stopped:7' }))
    act(() => cloudStore.apply(left({ spec: 7 })))
    expect(hook.result.current[0]).toMatchObject({ tone: 'decision', autoOpenToken: 'chain:K1:stopped:7' })
  })

  it('says the step its agent is on, as its plan moves, until the proofs are there and no step is left', async () => {
    streaming = true
    const planned = (...statuses: string[]) => [{ role: 'system', content: JSON.stringify({ kind: 'mission-plan', steps: statuses.map((status, index) => ({ content: `Step ${index}`, status })) }) }]
    const usage = (number?: number) => ({ workedMs: 65_000, spentUsd: null, turns: 1, turnLive: true, held: 'no' as const, ...(number ? { step: { number, of: 3, text: 'Write it' } } : {}) })
    const shows = (proven: number, number?: number): void => { const { record } = current!; current = standingOf(record, { usage: usage(number), summary: { ...current!.summary, criteria: { ...current!.summary.criteria, total: 2, proven } } }) }
    messages = planned('in_progress', 'pending', 'pending')
    const hook = await runsOf(specRecord({ state: 'building', mode: 'live' }), { usage: usage(1) }), meta = (): string => text(hook.result.current[0]!.meta)
    await waitFor(() => expect(meta()).toBe('step 1 of 3 · 1m 5s'))
    // No frame says that it moved: its plan does.
    shows(0, 2); messages = planned('completed', 'in_progress', 'pending'); hook.rerender()
    await waitFor(() => expect(meta()).toBe('step 2 of 3 · 1m 5s'))
    const reads = vi.mocked(fetch).mock.calls.length
    messages = [...messages, { role: 'assistant', content: 'Half of it is written.' }]; hook.rerender()
    await act(async () => { await Promise.resolve() })
    expect(vi.mocked(fetch).mock.calls).toHaveLength(reads)
    for (const [proven, number, said] of [[1, 2, 'step 2 of 3'], [0, 3, 'step 3 of 3'], [2, 3, '2/2 shown'], [0, undefined, '0/2 shown']] as const) {
      shows(proven, number); act(changed)
      await waitFor(() => expect(meta()).toBe(`${said} · 1m 5s`))
    }
    // Delivered, it says what was shown.
    current = standingOf({ ...current!.record, state: 'delivered' }, { usage: usage(2) }); act(changed)
    await waitFor(() => expect(meta()).toBe('0/2 shown'))
  })

  it('runs while it is built and asks for a decision the moment something waits for the person', async () => {
    const hook = await runsOf(specRecord({ state: 'building', mode: 'live' }), { gaps: [{ kind: 'verification', text: '' }], workspace: { repositories: [{ id: 'app', name: 'App', path: '/wt', branch: 'spec/7-export' }] }, usage: { workedMs: 65_000, spentUsd: null, turns: 1, turnLive: false, held: 'no' } })
    await waitFor(() => expect(text(hook.result.current[0]!.meta)).toBe('0/2 shown · 1m 5s'))
    expect(hook.result.current[0]).toMatchObject({ label: 'Spec', tone: 'running', state: 'working', working: false, autoOpenToken: null })
    // Everything passes: with the person present the delivery waits for their word. The agent asks for it beside where to
    // see it, so the card does not cover that; its button is on the strip.
    current = standingOf(current!.record, { gaps: [] })
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.tone).toBe('decision'))
    expect(hook.result.current[0]).toMatchObject({ state: 'review', autoOpenToken: null, wantsPrimary: true })
    expect(says(hook.result.current[0])).toBe('Ready to deliver: it waits for your go-ahead')
    // An amendment the agent asked for is named by its id, so a second one opens the panel again.
    current = standingOf(specRecord({ state: 'building', mode: 'live', amendments: [{ id: 'A2', change: 'retired', criterionId: 'C1', reason: 'r', at: '', by: 'agent', state: 'pending' }] }), { gaps: [{ kind: 'amendment', text: '', refs: ['A2'] }] })
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.autoOpenToken).toBe('task:7:A2'))
    expect(hook.result.current[0]!.state).toBe('needs-input')
  })

  it('goes on counting the time while its agent works, without waiting for news of it', async () => {
    const usage = { workedMs: 5_000, spentUsd: null, turns: 1, turnLive: true, held: 'no' as const, workingSince: new Date().toISOString() }
    const hook = await runsOf(specRecord({ state: 'building', mode: 'live' }), { usage })
    await waitFor(() => expect(text(hook.result.current[0]!.meta)).toContain('5s'))
    vi.useFakeTimers()
    try {
      const { container } = render(<>{hook.result.current[0]!.meta}</>)
      act(() => { vi.advanceTimersByTime(3_000) })
      expect(container.textContent).toBe('0/2 shown · 8s')
    } finally { vi.useRealTimers() }
  })

  it.each(['paused-provider', 'paused-signin', 'paused-engine', 'paused-limit'] as const)('is paused while its rail waits, whatever it waits for: %s', async (standing) => {
    const hook = await runsOf(specRecord({ state: 'building', mode: 'alone' }), { standing })
    await waitFor(() => expect(hook.result.current[0]!.tone).toBe('paused'))
    // Nothing of it waits for the person in the mission: the inbox tells them once for all that wait for the same.
    expect(hook.result.current[0]).toMatchObject({ state: 'paused', working: false, autoOpenToken: null })
  })

  it('until it is read how its rail stands, one built alone is on a rail, not built with them', async () => {
    const answer = vi.mocked(fetch).getMockImplementation()!
    vi.mocked(fetch).mockImplementation((input, init) => String(input).endsWith('/build/state') ? new Promise(() => {}) : answer(input, init))
    const { result } = await runsOf(specRecord({ state: 'building', mode: 'alone' }))
    expect(says(result.current[0])).toBe('On a rail')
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

  it('asks, once it is delivered, for what only the person can give', async () => {
    const empty = { id: 'D1', text: 'The address of the shop is empty.', reason: 'Nobody gave it.', at: '', by: 'agent' as const, beforePublishing: true as const }
    const hook = await runsOf(specRecord({ state: 'delivered', mode: 'alone', decisions: [empty] }))
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'decision', state: 'needs-input', autoOpenToken: 'task:7:fill-in' }))
    expect(text(hook.result.current[0]!.headline)).toBe('Something only you can give is still empty')
    current = standingOf(specRecord({ state: 'delivered', mode: 'alone', decisions: [{ ...empty, filledIn: { at: '' } }] }))
    act(changed)
    await waitFor(() => expect(hook.result.current[0]!.tone).not.toBe('decision'))
  })

  it('is calm in a mission that another computer has: it runs and waits for the person there', async () => {
    cloudStore.apply({ enabled: true, session: 'in', computers: [{ id: 'tower', name: 'Tower', platform: 'linux', state: 'approved', here: false, lastSeenAt: new Date().toISOString() }] })
    elsewhere = { computerId: 'tower', name: 'Tower', workingSince: '2026-12-23T10:00:00Z' }
    const hook = await runsOf(specRecord({ state: 'stopped', mode: 'live', stop: { rule: 'budget', reason: 'r', at: '' } }))
    await waitFor(() => expect(hook.result.current[0]!.state).toBe('blocked'))
    expect(hook.result.current[0]).toMatchObject({ tone: 'info', working: false, autoOpenToken: null, wantsPrimary: false })
    render(<>{hook.result.current[0]!.headline}{hook.result.current[0]!.meta}</>)
    expect(screen.getByTestId('spec-strip-headline')).toHaveTextContent('Stopped')
    expect(screen.getByTestId('mission-elsewhere')).toHaveAttribute('title', 'Working on Tower')
    // Once that computer is not in the account any more nobody answers there: it is asked here, and still named.
    act(() => cloudStore.apply({ enabled: true, session: 'in', left: ['tower'] }))
    expect(hook.result.current[0]).toMatchObject({ tone: 'decision', working: false, autoOpenToken: 'task:7:stopped' })
    expect(text(hook.result.current[0]!.meta)).toContain('On Tower')
    // What waits for nobody stays calm: it is not built from here until the mission is.
    current = standingOf(specRecord({ state: 'saved' }))
    act(changed)
    await waitFor(() => expect(hook.result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null, wantsPrimary: false }))
  })

  it('stays calm in a mission of a computer nobody can name', async () => {
    cloudStore.apply({ enabled: true, session: 'in', left: [] })
    elsewhere = { computerId: '', name: '' }
    const hook = await runsOf(specRecord({ state: 'stopped', mode: 'live', stop: { rule: 'budget', reason: 'r', at: '' } }))
    await waitFor(() => expect(hook.result.current[0]!.state).toBe('blocked'))
    expect(hook.result.current[0]).toMatchObject({ tone: 'info', autoOpenToken: null })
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

  it('knows when they last decided what its agent may have asked them, whichever way they did', async () => {
    const mode = renderHook(() => useSpecConversationMode('conv-1', 'p1'))
    await act(() => specSummariesStore.ensure('p1'))
    const agreed = { at: '2026-12-22T10:00:00.000Z', via: 'app' as const, then: 'live' as const }, now = async (record: SpecRecord, over: Partial<SpecStanding>, answeredAt: number): Promise<void> => {
      current = standingOf(record, over)
      // Whoever holds the window keeps the summaries current (`useSpecSummariesSync`).
      act(() => { specSummariesStore.apply('p1', current!.summary); changed() })
      await waitFor(() => expect(mode.result.current?.answeredAt).toBe(answeredAt))
    }
    // Nothing of what they agreed to is a branch to work in yet, nor a turn to cut.
    await now(specRecord({ state: 'saved', agreed }), {}, Date.parse(agreed.at))
    expect(mode.result.current).toEqual({ answeredAt: Date.parse(agreed.at) })
    const summary = standingOf(specRecord({ state: 'saved', agreed })).summary
    await now(specRecord({ state: 'saved', agreed }), { summary: { ...summary, starting: 'live' } }, Infinity)
    await now(specRecord({ state: 'building', mode: 'live', agreed }), { delivering: true }, Infinity)
    const delivery = { deliveredAt: '2026-12-22T11:00:00.000Z', commits: ['a'] }
    await now(specRecord({ state: 'delivered', mode: 'live', agreed, delivery }), {}, Date.parse(delivery.deliveredAt))
    // Merged, the conversation is about no Spec any more: what was asked of that one is not asked again.
    const merged = standingOf(specRecord({ state: 'closed', mode: 'live', agreed, delivery, updatedAt: '2026-12-22T12:00:00.000Z' })).summary
    current = null
    act(() => { specSummariesStore.apply('p1', merged); say({ type: 'spec_record_updated', projectId: 'p1', ticketId: merged.id, summary: merged }) })
    await waitFor(() => expect(mode.result.current).toEqual({ answeredAt: Date.parse('2026-12-22T12:00:00.000Z') }))
  })

  it('marks in the mission list the conversations whose Spec waits for the person', async () => {
    current = standingOf(specRecord({ state: 'stopped', mode: 'alone', stop: { rule: 'budget', reason: 'r', at: '' } }))
    const conversations = [{ id: 'conv-1', pinned_project_id: 'p1' }, { id: 'conv-2', pinned_project_id: 'p1' }, { id: 'home', pinned_project_id: null }]
    const hook = renderHook(() => useSpecRunAttention(conversations))
    await waitFor(() => expect(hook.result.current.size).toBe(1))
    expect([...hook.result.current.get('conv-1')!]).toEqual(['spec:7'])
    // Another computer builds it: it is asked there, until it is of this one again.
    const there = (here: boolean, left: string[] = [], lastSeenAt: string | null = new Date().toISOString()) => ({ enabled: true, session: 'in', left, builds: [{ projectId: 'p1', item: { spec: 7 }, computer: { id: 'd2', name: 'Studio', here, lastSeenAt } }] })
    act(() => cloudStore.apply(there(false)))
    expect(hook.result.current.size).toBe(0)
    // Asleep for a day, or with nobody asked yet who is in the account, it is still asked there; once it is known to have left, here.
    act(() => cloudStore.apply(there(false, [], '2026-12-01T10:00:00Z')))
    expect(hook.result.current.size).toBe(0)
    act(() => cloudStore.apply(there(false, [], null)))
    expect(hook.result.current.size).toBe(0)
    act(() => cloudStore.apply(there(false, ['d2'], null)))
    expect([...hook.result.current.keys()]).toEqual(['conv-1'])
    act(() => cloudStore.apply(there(false)))
    expect(hook.result.current.size).toBe(0)
    act(() => cloudStore.apply(there(true)))
    expect(hook.result.current.size).toBe(1)
    act(() => { specSummariesStore.apply('p1', summaryOf(specRecord({ state: 'building', mode: 'alone' }))) })
    await waitFor(() => expect(hook.result.current.size).toBe(0))
    // Being built, it waits for nobody, until its computer leaves: then nobody goes on with it.
    act(() => cloudStore.apply(there(false)))
    expect(hook.result.current.size).toBe(0)
    act(() => cloudStore.apply(there(false, ['d2'], null)))
    expect([...hook.result.current.keys()]).toEqual(['conv-1'])
  })
})


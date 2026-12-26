import { describe, it, expect } from 'vitest'

import type { AgentSubagent } from '../agent-api'
import {
  MAX_LIVE_EVENTS_PER_SUBAGENT,
  applySessionMessage,
  applySessionSnapshot,
  dismissSessionNotice,
  isInterruptedSubagent,
  isLiveSubagent,
  placeSubagents,
  settleMissingSessions,
  type MissionSessionsState,
} from '../mission-sessions'

const node = (over: Partial<AgentSubagent> = {}): AgentSubagent => ({
  subagentId: 'sa-1', parentId: null, kind: 'background', agentType: 'Explore', description: 'Scan the repo',
  phase: 'running', reason: null, restarts: 0, startedAt: '2026-10-07T10:00:00.000Z', endedAt: null,
  usage: null, toolUses: null, durationMs: null, resultSummary: null, launchedInTurnId: 't1', ...over,
})

const empty: MissionSessionsState = new Map()

describe('applySessionMessage', () => {
  it('ignores messages without a conversation or of unrelated types', () => {
    expect(applySessionMessage(empty, { type: 'agent_resident_state' })).toBe(empty)
    expect(applySessionMessage(empty, { type: 'agent_done', conversationId: 'c1' })).toBe(empty)
  })

  it('tracks resident state and keeps unspecified fields', () => {
    let state = applySessionMessage(empty, { type: 'agent_resident_state', conversationId: 'c1', phase: 'background', processAlive: true, liveSubagents: 2 })
    expect(state.get('c1')).toMatchObject({ residentPhase: 'background', processAlive: true, liveSubagents: 2 })
    state = applySessionMessage(state, { type: 'agent_resident_state', conversationId: 'c1', phase: 'idle' })
    expect(state.get('c1')).toMatchObject({ residentPhase: 'idle', processAlive: true, liveSubagents: 2 })
  })

  it('upserts sub-agents by id', () => {
    let state = applySessionMessage(empty, { type: 'agent_subagent', conversationId: 'c1', subagent: node() })
    state = applySessionMessage(state, { type: 'agent_subagent', conversationId: 'c1', subagent: node({ phase: 'idle', resultSummary: 'done' }) })
    expect(Object.values(state.get('c1')!.subagents)).toEqual([node({ phase: 'idle', resultSummary: 'done' })])
    expect(applySessionMessage(state, { type: 'agent_subagent', conversationId: 'c1' })).toBe(state)
  })

  it('appends live events, dedupes by seq and keeps the tail bounded', () => {
    let state = empty
    for (let seq = 1; seq <= MAX_LIVE_EVENTS_PER_SUBAGENT + 5; seq++) {
      state = applySessionMessage(state, { type: 'agent_subagent_event', conversationId: 'c1', subagentId: 'sa-1', seq, channel: 'text', delta: `d${seq}` })
    }
    const duplicate = applySessionMessage(state, { type: 'agent_subagent_event', conversationId: 'c1', subagentId: 'sa-1', seq: MAX_LIVE_EVENTS_PER_SUBAGENT + 5, channel: 'text', delta: 'again' })
    const events = duplicate.get('c1')!.liveEvents['sa-1']
    expect(events).toHaveLength(MAX_LIVE_EVENTS_PER_SUBAGENT)
    expect(events[0].seq).toBe(6)
    expect(events.at(-1)).toMatchObject({ seq: MAX_LIVE_EVENTS_PER_SUBAGENT + 5, delta: `d${MAX_LIVE_EVENTS_PER_SUBAGENT + 5}` })
    expect(applySessionMessage(state, { type: 'agent_subagent_event', conversationId: 'c1', subagentId: 'sa-1', channel: 'text' })).toBe(state)
  })

  it('tracks a turn Core runs for a message steered in while the agent worked on its own (origin user)', () => {
    // Desktop's own user turns never broadcast agent_turn_started; this one has no Desktop turn behind it.
    let state = applySessionMessage(empty, { type: 'agent_turn_started', conversationId: 'c1', turnId: 'u1', origin: 'user' })
    expect(state.get('c1')!.backgroundTurn).toEqual({ turnId: 'u1', origin: 'user', triggeredBy: [] })
    state = applySessionMessage(state, { type: 'agent_turn_done', conversationId: 'c1', turnId: 'u1' })
    expect(state.get('c1')!.backgroundTurn).toBeNull()
    expect(applySessionMessage(empty, { type: 'agent_turn_started', conversationId: 'c1', turnId: 'x', origin: 'other' as never })).toBe(empty)
  })

  it('knows of a background turn until it is done, but not what it says; turns without an id are not tracked', () => {
    expect(applySessionMessage(empty, { type: 'agent_turn_started', conversationId: 'c1', origin: 'subagent' })).toBe(empty)
    let state = applySessionMessage(empty, { type: 'agent_turn_started', conversationId: 'c1', turnId: 'bg', origin: 'subagent', triggeredBy: ['sa-1'] })
    expect(applySessionMessage(state, { type: 'agent_stream', conversationId: 'c1', turnId: 'bg', delta: 'Hello' })).toBe(state)
    expect(state.get('c1')!.backgroundTurn).toEqual({ turnId: 'bg', origin: 'subagent', triggeredBy: ['sa-1'] })
    state = applySessionMessage(state, { type: 'agent_turn_done', conversationId: 'c1', turnId: 'other' })
    expect(state.get('c1')!.backgroundTurn).not.toBeNull()
    state = applySessionMessage(state, { type: 'agent_turn_done', conversationId: 'c1', turnId: 'bg' })
    expect(state.get('c1')!.backgroundTurn).toBeNull()
  })

  it('accumulates deferred settings and clears them once applied', () => {
    let state = applySessionMessage(empty, { type: 'agent_session_updated', conversationId: 'c1', outcome: 'deferred', changes: { model: 'opus' } })
    state = applySessionMessage(state, { type: 'agent_session_updated', conversationId: 'c1', outcome: 'deferred', changes: { effort: 'high' } })
    expect(state.get('c1')!.deferredChanges).toEqual({ model: 'opus', effort: 'high' })
    state = applySessionMessage(state, { type: 'agent_session_updated', conversationId: 'c1', outcome: 'applied' })
    expect(state.get('c1')!.deferredChanges).toBeNull()
  })
})

describe('snapshots and reconnect', () => {
  it('marks a mission loaded without a session', () => {
    expect(applySessionSnapshot(empty, 'c1', null).get('c1')).toMatchObject({ loaded: true, subagents: {} })
  })

  it('merges snapshot rows over existing ones', () => {
    let state = applySessionMessage(empty, { type: 'agent_subagent', conversationId: 'c1', subagent: node({ subagentId: 'old', phase: 'idle' }) })
    state = applySessionSnapshot(state, 'c1', { residentPhase: 'background', processAlive: true, liveSubagents: 1, subagents: [node()] })
    const view = state.get('c1')!
    expect(view).toMatchObject({ residentPhase: 'background', liveSubagents: 1, loaded: true })
    expect(Object.keys(view.subagents).sort()).toEqual(['old', 'sa-1'])
  })

  it('settles missions the server no longer reports as live', () => {
    let state = applySessionMessage(empty, { type: 'agent_resident_state', conversationId: 'c1', phase: 'background', liveSubagents: 1 })
    state = applySessionMessage(state, { type: 'agent_resident_state', conversationId: 'c2', phase: 'background', liveSubagents: 1 })
    state = applySessionMessage(state, { type: 'agent_resident_state', conversationId: 'c3', phase: 'idle', liveSubagents: 0 })
    const settled = settleMissingSessions(state, new Set(['c2']))
    expect(settled.get('c1')).toMatchObject({ residentPhase: 'idle', liveSubagents: 0 })
    expect(settled.get('c2')).toBe(state.get('c2'))
    expect(settled.get('c3')).toBe(state.get('c3'))
    const idle = applySessionMessage(empty, { type: 'agent_resident_state', conversationId: 'c3', phase: 'idle' })
    expect(settleMissingSessions(idle, new Set())).toBe(idle)
  })
})

describe('phases', () => {
  it('classifies phases', () => {
    expect(isLiveSubagent(node())).toBe(true)
    expect(isLiveSubagent(node({ phase: 'idle' }))).toBe(false)
    expect(['interrupted', 'stopped', 'killed'].every((phase) => isInterruptedSubagent(node({ phase: phase as AgentSubagent['phase'] })))).toBe(true)
    expect(isInterruptedSubagent(node({ phase: 'failed' }))).toBe(false)
  })
})

describe('session notices', () => {
  const notice = (code: string, scope?: string, timestamp = 't1') => ({ type: 'agent_session_notice', conversationId: 'c1', level: 'warning' as const, code, message: `raw ${code}`, ...(scope ? { scope } : {}), timestamp })

  it('keeps one notice per code, bounded, and lets the user dismiss them', () => {
    let state = applySessionMessage(empty, notice('host_degraded', 'acme'))
    state = applySessionMessage(state, notice('host_degraded', 'acme', 't2'))
    expect(state.get('c1')!.notices).toEqual([{ id: 'host_degraded:t2', code: 'host_degraded', level: 'warning', message: 'raw host_degraded', scope: 'acme' }])
    for (let index = 0; index < 8; index++) state = applySessionMessage(state, notice(`code-${index}`))
    expect(state.get('c1')!.notices).toHaveLength(5)
    const [first] = state.get('c1')!.notices
    state = dismissSessionNotice(state, 'c1', first!.id)
    expect(state.get('c1')!.notices).toHaveLength(4)
    expect(dismissSessionNotice(state, 'c1', 'missing')).toBe(state)
    expect(applySessionMessage(state, { type: 'agent_session_notice', conversationId: 'c1' })).toBe(state)
  })

  it('leaves out the pieces of an answer that could not be read, which say nothing to a person', () => {
    expect(applySessionMessage(empty, notice('provider.unparseable'))).toBe(empty)
    expect(applySessionMessage(empty, notice('provider.line_too_large')).get('c1')!.notices).toHaveLength(1)
  })

  it('clears host notices of a scope when its host is ready again', () => {
    let state = applySessionMessage(empty, notice('host_degraded', 'acme'))
    state = applySessionMessage(state, { ...notice('journal_locked', 'other'), conversationId: 'c2' })
    state = applySessionMessage(state, notice('policy.subagent_blocked'))
    expect(applySessionMessage(state, { type: 'agent_sessions_host', scope: 'acme', status: 'degraded' })).toBe(state)
    const ready = applySessionMessage(state, { type: 'agent_sessions_host', scope: 'acme', status: 'ready' })
    expect(ready.get('c1')!.notices.map((item) => item.code)).toEqual(['policy.subagent_blocked'])
    expect(ready.get('c2')).toBe(state.get('c2'))
    expect(applySessionMessage(ready, { type: 'agent_sessions_host', scope: 'nobody', status: 'ready' })).toBe(ready)
  })
})

describe('placeSubagents', () => {
  const second = (value: number): string => new Date(Date.UTC(2026, 9, 7, 10, 0, value)).toISOString()
  const viewOf = (...agents: AgentSubagent[]) =>
    agents.reduce((state, subagent) => applySessionMessage(state, { type: 'agent_subagent', conversationId: 'c1', subagent }), empty).get('c1')
  const agent = (at: number, turn: string | null, id: string, more: Partial<AgentSubagent> = {}) => node({ subagentId: id, launchedInTurnId: turn, startedAt: second(at), phase: 'idle', ...more })
  const item = (key: string, at: number, core_turn_id?: string) => ({ key, row: { created_at: second(at), ...(core_turn_id ? { core_turn_id } : {}) } })
  // One turn that said something, worked, and said something else.
  const items = [item('u1', 0), item('said', 5, 't1'), item('work', 10, 't1'), item('end', 40, 't1'), item('u2', 60)]
  const ids = (groups: Iterable<[string, AgentSubagent[]]>) => [...groups].map(([key, group]) => [key, group.map((one) => one.subagentId)])

  it('draws the agents once, under what the agent was doing when it launched them', () => {
    const { under, atEnd } = placeSubagents(viewOf(agent(12, 't1', 'b'), agent(11, 't1', 'a')), items, new Set())
    expect(ids(under)).toEqual([['work', ['a', 'b']]])
    expect(atEnd).toEqual([])
  })

  it('keeps them at the end while they work for the turn that runs, and only then', () => {
    const working = viewOf(agent(12, 't1', 'a', { phase: 'running' }))
    expect(placeSubagents(working, items, new Set(['t1'])).atEnd.map((group) => group.map((one) => one.subagentId))).toEqual([['a']])
    expect(ids(placeSubagents(working, items, new Set()).under)).toEqual([['work', ['a']]])
  })

  it('goes by the time of an agent whose turn is not among what is drawn', () => {
    expect(ids(placeSubagents(viewOf(agent(61, 'gone', 'late'), agent(3, null, 'early')), items, new Set()).under)).toEqual([['u1', ['early']], ['u2', ['late']]])
  })

  it('keeps an agent of an agent with the one that launched it, and one older than everything in sight', () => {
    const view = viewOf(agent(12, 't1', 'a'), agent(61, null, 'a1', { parentId: 'a' }), node({ subagentId: 'old', launchedInTurnId: null, startedAt: '2026-10-07T09:00:00.000Z' }))
    const { under, atEnd } = placeSubagents(view, items, new Set())
    expect(ids(under)).toEqual([['work', ['a', 'a1']]])
    expect(atEnd.map((group) => group.map((one) => one.subagentId))).toEqual([['old']])
  })

  it('says what launched the agents that have a card, wherever it is; a command in the background is not one', () => {
    const view = viewOf(agent(6, 't1', 'sh', { agentType: 'shell', kind: 'background' }), agent(12, 't1', 'a', { phase: 'running' }))
    expect([...placeSubagents(view, items, new Set(['t1'])).launchedFrom]).toEqual(['work'])
    expect([...placeSubagents(view, items, new Set()).launchedFrom]).toEqual(['work'])
  })

  it('leaves the commands of a turn to its line, and draws the ones left running', () => {
    const shell = (id: string, more: Partial<AgentSubagent>) => agent(12, 't1', id, { agentType: 'shell', kind: 'foreground', ...more })
    const view = viewOf(shell('done', {}), shell('left', { phase: 'running' }), shell('behind', { kind: 'background' }))!
    const drawn = (residentPhase: 'turn' | 'background' | 'idle') => ids(placeSubagents({ ...view, residentPhase }, items, new Set()).under)
    expect([drawn('turn'), drawn('background'), drawn('idle')]).toEqual([[['work', ['behind']]], [['work', ['left', 'behind']]], [['work', ['behind']]]])
  })

  it('has nowhere to put none', () => {
    expect(placeSubagents(undefined, items, new Set())).toEqual({ under: new Map(), atEnd: [], launchedFrom: new Set() })
  })
})

import { beforeEach, describe, expect, it, vi } from 'vitest'

const plans = vi.hoisted(() => [] as Array<{ conversationId: string; plan: unknown; source: string }>)
const helpers = vi.hoisted(() => ({ seen: [] as Array<{ id: string; description: string; phase: string }>, activity: 0 }))
vi.mock('./mission-plan', async (load) => ({
  ...(await load<typeof import('./mission-plan')>()),
  publishMissionPlan: (conversationId: string, plan: unknown, source: string) => { plans.push({ conversationId, plan, source }); return true },
  // The plan links each sub-agent to the step its marker names (here: step 2 of a plan "Cart").
  subagentChanged: (_conversationId: string, subagent: { id: string; description: string; phase: string }) => {
    helpers.seen.push({ id: subagent.id, description: subagent.description, phase: subagent.phase })
    return subagent.description.startsWith('[step 2]') ? { title: 'Cart', step: 'Postures' } : null
  },
  notePlanActivity: () => { helpers.activity += 1 },
}))

import { initDesktopDb } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { initialProjection, reduceEnvelope, type ProjectionState, type SessionEvent } from '../../agent-sessions'
import { createAgentConversation, listAgentMessages, updateAgentConversation } from '../../agents/runtime/agent-store'
import { ensureSessionCursor, getSessionContextUsage, getSessionCursor, listSubagents, pageSubagentEvents, resetSessionProjection } from './agent-session-store'
import { liveTurnEnded, liveTurnOf } from './mission-live'
import { MissionSessionProjector } from './mission-session-projector'

const at = (second: number) => `2026-10-07T10:00:${String(second).padStart(2, '0')}.000Z`
const usage = (costUsd: number | null) => ({ inputTokens: 10, outputTokens: 5, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd, costEstimated: false, model: 'haiku' })

describe('MissionSessionProjector', () => {
  let db: DbInstance
  let conversationId: string
  let broadcasts: Array<Record<string, unknown>>
  let ended: string[]
  let projector: MissionSessionProjector
  let state: ProjectionState

  function feed(events: Array<Omit<SessionEvent, 'at'>>) {
    for (const event of events) {
      const seq = state.lastSeq + 1
      const result = reduceEnvelope(state, { sessionId: conversationId, seq, event: { ...event, at: at(seq) } as SessionEvent })
      if (result.status !== 'applied') throw new Error(result.status)
      projector.apply(conversationId, seq, result.ops)
      state = result.state
    }
  }

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    ensureSessionCursor(db, conversationId, conversationId, 'global')
    broadcasts = []
    ended = []
    projector = new MissionSessionProjector(conversationId, { db, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter, onProcessEnded: (id) => ended.push(id) })
    state = initialProjection(conversationId)
  })

  describe('context per Core session (automatic session renewal)', () => {
    it('records each session\'s own context after a turn closes, keeps the window, and reports idle', () => {
      ensureSessionCursor(db, conversationId, 'flow:f1', 'global')
      const idle: string[] = []
      projector = new MissionSessionProjector(conversationId, { db, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter, onSessionIdle: (_conversation, sessionId) => idle.push(sessionId) }, { coreSessionId: 'flow:f1', surface: 'flow' })
      let flowState = initialProjection('flow:f1')
      const feedFlow = (events: Array<Omit<SessionEvent, 'at'>>) => {
        for (const event of events) {
          const seq = flowState.lastSeq + 1
          const result = reduceEnvelope(flowState, { sessionId: 'flow:f1', seq, event: { ...event, at: at(seq) } as SessionEvent })
          if (result.status !== 'applied') throw new Error(result.status)
          projector.apply('flow:f1', seq, result.ops)
          flowState = result.state
        }
      }
      feedFlow([
        { type: 'session.phase', phase: 'turn' },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['i1'] },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'built', usage: usage(0.1), context: { usedTokens: 130_000, windowTokens: 200_000, model: 'haiku' } },
      ] as Array<Omit<SessionEvent, 'at'>>)
      expect(getSessionContextUsage(db, conversationId, 'flow:f1')).toMatchObject({ provider: 'claude', usedTokens: 130_000, windowTokens: 200_000, percent: 65 })
      // The mission's own session is a different record: untouched.
      expect(getSessionContextUsage(db, conversationId, conversationId)).toBeNull()
      // A later measurement without a window keeps the one this session already reported.
      feedFlow([
        { type: 'turn.started', turnId: 't2', origin: 'subagent', inputIds: [], triggeredBy: ['s1'] },
        { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'more', usage: usage(0.1), context: { usedTokens: 150_000, windowTokens: null, model: 'haiku' } },
      ] as Array<Omit<SessionEvent, 'at'>>)
      expect(getSessionContextUsage(db, conversationId, 'flow:f1')).toMatchObject({ usedTokens: 150_000, windowTokens: 200_000, percent: 75 })
      expect(idle).toEqual([])
      feedFlow([{ type: 'session.phase', phase: 'idle' }] as Array<Omit<SessionEvent, 'at'>>)
      expect(idle).toEqual(['flow:f1'])
      // A rebuild drops it with the rest of the projection (the journal replay restores it).
      resetSessionProjection(db, conversationId, 'flow:f1')
      expect(getSessionContextUsage(db, conversationId, 'flow:f1')).toBeNull()
    })
  })

  describe('inputs no runner follows', () => {
    let detached: Set<string>
    let inputStates: Array<{ inputId: string; state: string }>
    beforeEach(() => {
      detached = new Set()
      inputStates = []
      projector = new MissionSessionProjector(conversationId, {
        db, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
        detachedInput: (_session, inputId) => detached.has(inputId),
        onInputState: (_conversation, _session, input) => inputStates.push(input),
      })
    })

    it('projects a user turn that runs only a steered input like a background turn (reply and spend)', () => {
      detached.add('steer-1')
      feed([
        { type: 'input.accepted', inputId: 'steer-1', delivery: 'steer', text: 'Hola?' },
        { type: 'turn.started', turnId: 'u1', origin: 'user', inputIds: ['steer-1'] },
        { type: 'turn.output', turnId: 'u1', channel: 'text', delta: 'Sí' },
        { type: 'turn.completed', turnId: 'u1', status: 'completed', text: 'Sí', usage: usage(0.01) },
        { type: 'input.state', inputId: 'steer-1', state: 'completed', turnId: 'u1' },
      ])
      expect(broadcasts.find((message) => message.type === 'agent_turn_started')).toMatchObject({ turnId: 'u1', origin: 'user' })
      expect(listAgentMessages(db, conversationId)).toMatchObject([{ role: 'assistant', content: 'Sí', turn_origin: 'user', core_turn_id: 'u1' }])
      expect(db.prepare('SELECT origin, total_cost_usd FROM agent_invocations WHERE conversation_id = ?').all(conversationId)).toEqual([{ origin: 'user', total_cost_usd: 0.01 }])
      expect(inputStates).toEqual([{ inputId: 'steer-1', state: 'accepted', turnId: null }, { inputId: 'steer-1', state: 'completed', turnId: 'u1' }])
    })

    it('records a user turn its runner released before Core completed it, once, without a second reply', () => {
      feed([
        { type: 'turn.started', turnId: 'u2', origin: 'user', inputIds: ['in-2'] },
        { type: 'turn.output', turnId: 'u2', channel: 'text', delta: 'Working' },
      ])
      // The runner let go (healed, or a stop Core never confirmed) before Core completed the turn.
      detached.add('in-2')
      feed([{ type: 'turn.completed', turnId: 'u2', status: 'completed', text: 'Working… done', usage: usage(0.5) }])
      expect(db.prepare('SELECT origin, total_cost_usd FROM agent_invocations WHERE conversation_id = ?').all(conversationId)).toEqual([{ origin: 'user', total_cost_usd: 0.5 }])
      expect(listAgentMessages(db, conversationId)).toMatchObject([{ content: 'Working… done', core_turn_id: 'u2' }])
      // One whose runner followed it to its end is written and counted here like all the rest: only the end is the manager's to say.
      feed([
        { type: 'turn.started', turnId: 'u3', origin: 'user', inputIds: ['in-3'] },
        { type: 'turn.completed', turnId: 'u3', status: 'completed', text: 'mine', usage: usage(0.1) },
      ])
      expect(listAgentMessages(db, conversationId).map(({ content }) => content)).toEqual(['Working… done', 'mine'])
      expect(db.prepare('SELECT total_cost_usd FROM agent_invocations WHERE conversation_id = ?').pluck().all(conversationId)).toEqual([0.5, 0.1])
      expect(broadcasts.filter((message) => message.type === 'agent_turn_done').map((message) => message.turnId)).toEqual(['u2'])
    })
  })

  it('prices the turns it records by how long their requests were, never by what they add up to', () => {
    conversationId = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.2-sol' }).id
    ensureSessionCursor(db, conversationId, conversationId, 'global')
    state = initialProjection(conversationId)
    projector = new MissionSessionProjector(conversationId, { db, broadcast: () => undefined, adapterFor: getAdapter, detachedInput: () => true })
    const million = { inputTokens: 1_000_000, outputTokens: 0, cacheReadTokens: 0, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: 'gpt-6.2-sol' }
    const turn = (turnId: string, origin: 'user' | 'subagent', context: { usedTokens: number; windowTokens: number; model: string } | undefined) => [
      { type: 'turn.started', turnId, origin, inputIds: origin === 'user' ? [`in-${turnId}`] : [], ...(origin === 'subagent' ? { trigger: { subagentIds: [] } } : {}) },
      { type: 'turn.completed', turnId, status: 'completed', text: 'ok', usage: million, ...(context ? { context } : {}) },
    ] as Array<Omit<SessionEvent, 'at'>>
    const context = (usedTokens: number) => ({ usedTokens, windowTokens: 475_000, model: 'gpt-6.2-sol' })
    // $2 per 1M up to 272K tokens of prompt and $4 past them.
    feed(turn('short', 'user', context(172_000)))
    feed(turn('crosses', 'subagent', context(372_000)))
    feed(turn('long', 'user', context(400_000)))
    feed(turn('not-measured', 'subagent', undefined))
    expect(db.prepare('SELECT total_cost_usd AS usd, total_cost_usd_estimated AS estimated FROM agent_invocations WHERE conversation_id = ? ORDER BY rowid').all(conversationId))
      .toEqual([{ usd: 2, estimated: 1 }, { usd: 3, estimated: 1 }, { usd: 4, estimated: 1 }, { usd: 2, estimated: 1 }])
  })

  it('counts a turn with the provider that ran it, also when the mission has gone to another one meanwhile', () => {
    feed([
      { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
    ] as Array<Omit<SessionEvent, 'at'>>)
    updateAgentConversation(db, conversationId, { provider: 'codex', model: null })
    feed([{ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Done', usage: usage(0.02) }])
    expect(db.prepare('SELECT provider, model FROM agent_invocations').all()).toEqual([{ provider: 'claude', model: 'haiku' }])
  })

  it('persists sub-agents and what every turn says and spends, and advances the cursor atomically', () => {
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Run bash' },
      { type: 'turn.output', turnId: 't1', channel: 'text', delta: 'LAUNCHED' },
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'LAUNCHED', usage: usage(0.02) },
      { type: 'session.phase', phase: 'background' },
      { type: 'subagent.output', subagentId: 'a1', channel: 'text', delta: 'working…' },
      { type: 'subagent.output', subagentId: 'a1', channel: 'tool', tool: { toolUseId: 'x', name: 'Bash', phase: 'started' } },
      { type: 'subagent.result', subagentId: 'a1', summary: 'SUBDONE' },
      { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 't2', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['a1'] } },
      { type: 'turn.output', turnId: 't2', channel: 'text', delta: 'Sub-agent finished: SUBDONE' },
      { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Sub-agent finished: SUBDONE', usage: usage(0.03) },
      { type: 'subagents.settled', settled: true, live: 0 },
      { type: 'session.phase', phase: 'idle' },
    ])

    expect(getSessionCursor(db, conversationId)).toMatchObject({ lastSeq: 17, residentPhase: 'idle', processAlive: true, liveSubagents: 0 })
    const messages = listAgentMessages(db, conversationId)
    expect(messages).toHaveLength(2)
    expect(messages[0]).toMatchObject({ role: 'assistant', content: 'LAUNCHED', turn_origin: 'user', core_turn_id: 't1' })
    expect(messages[1]).toMatchObject({ role: 'assistant', content: 'Sub-agent finished: SUBDONE', turn_origin: 'subagent', core_turn_id: 't2' })
    const [subagent] = listSubagents(db, conversationId)
    expect(subagent).toMatchObject({ subagentId: 'a1', phase: 'idle', resultSummary: 'SUBDONE', launchedInTurnId: 't1', agentType: 'general-purpose' })
    expect(pageSubagentEvents(db, conversationId, 'a1', 0, 10)).toMatchObject({ hasMore: false, events: [{ channel: 'text', delta: 'working…' }, { channel: 'tool', tool: { name: 'Bash' } }] })
    const invocation = db.prepare('SELECT origin, status, total_cost_usd, total_cost_usd_estimated, provider FROM agent_invocations WHERE conversation_id = ?').all(conversationId)
    expect(invocation).toEqual([['user', 0.02], ['subagent', 0.03]].map(([origin, total_cost_usd]) => ({ origin, status: 'success', total_cost_usd, total_cost_usd_estimated: 0, provider: 'claude' })))

    const types = broadcasts.map((message) => message.type)
    expect(types).toContain('agent_subagent')
    expect(types).toContain('agent_subagent_event')
    expect(broadcasts.filter((message) => message.type === 'agent_turn_started')).toEqual([expect.objectContaining({ turnId: 't2', origin: 'subagent', triggeredBy: ['a1'] })])
    expect(broadcasts.filter((message) => message.type === 'agent_stream').map((message) => [message.turnId, message.origin, message.messageId])).toEqual([['t1', 'user', messages[0]!.id], ['t2', 'subagent', messages[1]!.id]])
    expect(broadcasts.filter((message) => message.type === 'agent_turn_done')).toEqual([expect.objectContaining({ turnId: 't2', messageId: messages[1]!.id, status: 'completed' })])
  })

  it('keeps what a turn says before and after a tool call as two messages with the work between them, live and saved', () => {
    feed([
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 't2', origin: 'subagent', inputIds: [], trigger: { subagentIds: [] } },
      { type: 'turn.output', turnId: 't2', channel: 'text', delta: 'Checking it.' },
      { type: 'turn.tool', turnId: 't2', toolUseId: 'x', name: 'Read', phase: 'started' },
      { type: 'turn.tool', turnId: 't2', toolUseId: 'x', name: 'Read', phase: 'completed', output: 'ok' },
      { type: 'turn.output', turnId: 't2', channel: 'text', delta: 'All ' },
      { type: 'turn.output', turnId: 't2', channel: 'text', delta: 'good.' },
      { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Checking it.All good.', usage: usage(0.01) },
    ])
    const rows = listAgentMessages(db, conversationId)
    expect(rows.map(({ role, content }) => role === 'assistant' ? content : JSON.parse(content).kind)).toEqual(['Checking it.', 'turn-work', 'All good.'])
    expect(JSON.parse(rows[1]!.content)).toMatchObject({ turnId: 't2', calls: 1, running: 0, did: [{ do: 'read', n: 1 }], session: conversationId, seq: [4, 5] })
    expect(broadcasts.filter((message) => message.type === 'agent_stream').map(({ messageId, offset, delta }) => [messageId, offset, delta])).toEqual([[rows[0]!.id, 0, 'Checking it.'], [rows[2]!.id, 0, 'All '], [rows[2]!.id, 4, 'good.']])
    expect(broadcasts.filter((message) => message.type === 'agent_message').map((message) => (message.message as { id: string }).id)).toEqual(rows.map(({ id }) => id))
    expect(broadcasts.find((message) => message.type === 'agent_turn_done')).toMatchObject({ fullText: 'Checking it.\n\nAll good.', messageId: rows[2]!.id })
  })

  it('rolls back rows and cursor together when a write fails, and broadcasts nothing', () => {
    feed([{ type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', description: 'x' }])
    const before = broadcasts.length
    db.exec('DROP TABLE agent_subagent_events')
    const result = reduceEnvelope(state, { sessionId: conversationId, seq: 2, event: { type: 'subagent.output', subagentId: 'a1', channel: 'text', delta: 'x', at: at(2) } })
    expect(() => projector.apply(conversationId, 2, result.ops)).toThrow()
    expect(getSessionCursor(db, conversationId)?.lastSeq).toBe(1)
    expect(broadcasts.length).toBe(before)
  })

  it('reports the end of the provider process once and surfaces warnings and deferred updates', () => {
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'session.updated', changes: { model: 'opus' }, outcome: 'deferred' },
      { type: 'provider.diagnostic', level: 'warning', code: 'illegal_transition', message: 'x' },
      { type: 'session.process', state: 'retired', generation: 1, reason: 'idle' },
      { type: 'session.process', state: 'retired', generation: 1, reason: 'idle' },
    ])
    expect(ended).toEqual([conversationId])
    expect(broadcasts.find((message) => message.type === 'agent_session_updated')).toMatchObject({ outcome: 'deferred', changes: { model: 'opus' } })
    expect(broadcasts.find((message) => message.type === 'agent_session_notice')).toMatchObject({ level: 'warning', code: 'illegal_transition' })
  })

  it('keeps that the provider is being tried again, for whoever opens the mission meanwhile, until it answers', () => {
    feed([{ type: 'turn.started', turnId: 'u1', origin: 'user', inputIds: ['i1'] }, { type: 'provider.diagnostic', level: 'warning', code: 'illegal_transition', message: 'x' }])
    expect(liveTurnOf(conversationId, 'person')?.isRetrying).toBe(false)
    feed([{ type: 'provider.diagnostic', level: 'warning', code: 'provider.retrying', message: 'Reconnecting... 2/5' }])
    expect(liveTurnOf(conversationId, 'person')?.isRetrying).toBe(true)
    feed([{ type: 'turn.output', turnId: 'u1', channel: 'text', delta: 'Back' }])
    expect(liveTurnOf(conversationId, 'person')?.isRetrying).toBe(false)
    liveTurnEnded(conversationId, 'person')
  })

  it('ignores output for unknown sub-agents and continuation turns of a deleted conversation', () => {
    feed([{ type: 'subagent.output', subagentId: 'ghost', channel: 'text', delta: 'x' }])
    db.prepare('DELETE FROM agent_conversations WHERE id = ?').run(conversationId)
    expect(() => feed([
      { type: 'turn.started', turnId: 'bg', origin: 'subagent', inputIds: [] },
      { type: 'turn.completed', turnId: 'bg', status: 'completed', text: 'late', usage: usage(null) },
    ])).not.toThrow()
    expect(listAgentMessages(db, conversationId)).toEqual([])
  })

  it('records a replayed continuation turn once', () => {
    const turn: Array<Omit<SessionEvent, 'at'>> = [
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 'bg', origin: 'subagent', inputIds: [], trigger: { subagentIds: [] } },
      { type: 'turn.completed', turnId: 'bg', status: 'completed', text: '', usage: usage(0.01) },
    ]
    feed(turn)
    state = initialProjection(conversationId)
    broadcasts = []
    feed(turn)
    expect(listAgentMessages(db, conversationId)).toHaveLength(0)
    expect(db.prepare('SELECT id FROM agent_invocations WHERE conversation_id = ?').all(conversationId)).toEqual([{ id: `core-turn:${conversationId}:bg` }])
    // Clients still see the replayed turn close (no message to append).
    expect(broadcasts.find((message) => message.type === 'agent_turn_done')).toEqual(expect.not.objectContaining({ messageId: expect.anything() }))
  })

  it('records a delegated sub-agent spend once, on its own provider', () => {
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'session.phase', phase: 'turn' },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'subagent.started', subagentId: 'child-1', parentId: null, kind: 'background', agentType: 'codex:gpt-5.6-terra', description: 'Review', delegated: { driver: 'codex', model: 'gpt-5.6-terra' } },
      { type: 'subagent.usage', subagentId: 'child-1', usage: { ...usage(null), model: null }, billing: 'separate' },
      // Native breakdowns are never recorded as spend.
      { type: 'subagent.started', subagentId: 'native-1', parentId: null, kind: 'background', description: 'Native' },
      { type: 'subagent.usage', subagentId: 'native-1', usage: usage(0.5), billing: 'included' },
    ])
    const rows = db.prepare("SELECT id, origin, provider, status FROM agent_invocations WHERE conversation_id = ?").all(conversationId) as Array<{ id: string; origin: string; provider: string; status: string }>
    expect(rows).toEqual([{ id: `core-subagent:${conversationId}:child-1:5`, origin: 'subagent', provider: 'codex', status: 'success' }])
    expect(listSubagents(db, conversationId).find((node) => node.subagentId === 'child-1')?.delegated).toEqual({ driver: 'codex', model: 'gpt-5.6-terra' })
    expect(broadcasts.some((message) => message.type === 'spending.invalidated')).toBe(false)
  })

  it('records mission and sub-agent tool starts in the pinned project audit, after commit', () => {
    const pinned = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'p1' }).id
    ensureSessionCursor(db, pinned, pinned, 'p1')
    const recorded: Array<Record<string, unknown>> = []
    const lookups: string[] = []
    conversationId = pinned
    state = initialProjection(pinned)
    projector = new MissionSessionProjector(pinned, {
      db, broadcast: () => {}, adapterFor: getAdapter,
      agentAudit: (projectId) => { lookups.push(projectId); return { record: (rows) => { recorded.push(...(rows as Array<Record<string, unknown>>)) } } },
    })
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'started', input: { file_path: 'README.md' } },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'completed', output: 'contents' },
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'x' },
      { type: 'subagent.output', subagentId: 'a1', channel: 'tool', tool: { toolUseId: 'b', name: 'Bash', phase: 'started', input: { command: 'npm test' } } },
    ])
    expect(lookups.every((id) => id === 'p1')).toBe(true)
    expect(recorded).toEqual([
      expect.objectContaining({ runId: pinned, role: 'mission', kind: 'read', target: 'README.md', source: 'core-session' }),
      expect.objectContaining({ runId: pinned, role: 'subagent', kind: 'exec', target: 'npm test', source: 'core-session' }),
    ])
  })

  it('[spec:mission-plan/todo-tool] the agent\'s TodoWrite list becomes the mission\'s plan', () => {
    const pinned = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'p1' }).id
    ensureSessionCursor(db, pinned, pinned, 'p1')
    conversationId = pinned
    state = initialProjection(pinned)
    plans.length = 0
    projector = new MissionSessionProjector(pinned, { db, broadcast: () => {}, adapterFor: getAdapter })
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'td', name: 'TodoWrite', phase: 'started', input: { todos: [{ content: 'Read the screen', status: 'completed', activeForm: 'Reading' }, { content: 'Add the form', status: 'in_progress', activeForm: 'Adding' }] } },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'started', input: { file_path: 'README.md' } },
    ])
    expect(plans).toEqual([{ conversationId: pinned, source: 'todo-tool', plan: { title: null, steps: [{ content: 'Read the screen', status: 'completed' }, { content: 'Add the form', status: 'in_progress' }] } }])
  })

  it('links each sub-agent to its plan step (the overlay), attributes its cost to that step and counts the agent\'s tool calls as activity', () => {
    helpers.seen.length = 0
    helpers.activity = 0
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'started', input: { file_path: 'README.md' } },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'td', name: 'TodoWrite', phase: 'started', input: { todos: [{ content: 'Minecart', status: 'in_progress' }] } },
      { type: 'subagent.started', subagentId: 'sh1', parentId: null, kind: 'foreground', agentType: 'shell', description: 'npm test' },
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', agentType: 'general-purpose', description: '[step 2] Build the poses' },
      { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
    ])
    expect(helpers.seen).toEqual([{ id: 'a1', description: '[step 2] Build the poses', phase: 'running' }, { id: 'a1', description: '[step 2] Build the poses', phase: 'idle' }])
    // Read counts; the todo tool itself is the plan, not activity.
    expect(helpers.activity).toBe(1)
    expect(db.prepare('SELECT plan_title, plan_step FROM agent_subagents WHERE subagent_id = ?').get('a1')).toEqual({ plan_title: 'Cart', plan_step: 'Postures' })
  })

  it('a Core tool call denied by the policy hook is audited and handed to the transcript', () => {
    const pinned = createAgentConversation(db, { provider: 'claude', model: 'haiku', pinnedProjectId: 'p1' }).id
    ensureSessionCursor(db, pinned, pinned, 'p1')
    const recorded: Array<Record<string, unknown>> = []
    const denials: Array<{ conversationId: string; denial: Record<string, unknown> }> = []
    conversationId = pinned
    state = initialProjection(pinned)
    projector = new MissionSessionProjector(pinned, {
      db, broadcast: () => {}, adapterFor: getAdapter,
      agentAudit: () => ({ record: (rows) => { recorded.push(...(rows as Array<Record<string, unknown>>)) } }),
      onPolicyDenial: (id, denial) => { denials.push({ conversationId: id, denial: denial as unknown as Record<string, unknown> }) },
    })
    const reason = 'Blocked by Specrails policy: Credentials are off limits to agents. Do not retry it another way; continue without it or explain what you need. [specrails-policy:secret-access]'
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'started', input: { file_path: '/Users/u/.ssh/id_rsa' } },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'completed', output: reason, isError: true },
      // A failed command that merely prints the marker is not a denial.
      { type: 'turn.tool', turnId: 't1', toolUseId: 'b', name: 'Bash', phase: 'completed', output: `Exit code 1\n${reason}`, isError: true },
    ])
    expect(recorded).toContainEqual(expect.objectContaining({ runId: pinned, kind: 'read', source: 'policy-hook', target: 'denied by policy (secret-access): /Users/u/.ssh/id_rsa' }))
    expect(denials).toEqual([{ conversationId: pinned, denial: { rule: 'secret-access', reason: 'Credentials are off limits to agents.', tool: 'Read', toolUseId: 'r' } }])
  })

  it('a throwing audit sink never affects the projection', () => {
    conversationId = createAgentConversation(db, { provider: 'claude', pinnedProjectId: 'p1' }).id
    ensureSessionCursor(db, conversationId, conversationId, 'p1')
    state = initialProjection(conversationId)
    projector = new MissionSessionProjector(conversationId, { db, broadcast: () => {}, adapterFor: getAdapter, agentAudit: () => { throw new Error('no project') } })
    expect(() => feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['u1'] },
      { type: 'turn.tool', turnId: 't1', toolUseId: 'r', name: 'Read', phase: 'started', input: { file_path: 'a' } },
    ])).not.toThrow()
    expect(getSessionCursor(db, conversationId)?.lastSeq).toBe(3)
  })

  it('[spec:mission-archive/closed-session] settles a closed session to idle without ending the mission capability', () => {
    feed([
      { type: 'session.process', state: 'started', generation: 1 },
      { type: 'session.phase', phase: 'turn' },
      { type: 'session.closed', reason: 'flow_handed_off' },
    ])

    expect(getSessionCursor(db, conversationId)).toMatchObject({ lastSeq: 3, residentPhase: 'idle', processAlive: false, liveSubagents: 0 })
    expect(broadcasts.filter((message) => message.type === 'agent_resident_state').at(-1)).toMatchObject({ phase: 'idle', processAlive: false, liveSubagents: 0 })
    expect(ended).toEqual([])
  })

  it('keeps each image that a turn generated as a thing it said, skipping unusable files', () => {
    const imported: string[] = []
    projector = new MissionSessionProjector(conversationId, {
      db, broadcast: (message) => broadcasts.push(message), adapterFor: getAdapter,
      importGeneratedImage: (_conversation, path) => { imported.push(path); return path.endsWith('missing.png') ? null : `att:${path}` },
    })
    feed([
      { type: 'turn.started', turnId: 't9', origin: 'subagent', inputIds: [] },
      { type: 'turn.image', turnId: 't9', imageId: 'img-1', path: '/g/earth.png', mimeType: 'image/png' },
      { type: 'turn.image', turnId: 't9', imageId: 'img-2', path: '/g/missing.png', mimeType: 'image/png' },
      { type: 'turn.completed', turnId: 't9', status: 'completed', text: '', usage: usage(null) },
    ])

    expect(imported).toEqual(['/g/earth.png', '/g/missing.png'])
    const messages = listAgentMessages(db, conversationId)
    expect(messages).toMatchObject([{ role: 'assistant', content: '', attachment_ids: ['att:/g/earth.png'], core_turn_id: 't9' }])
    expect(broadcasts.filter((m) => m.type === 'agent_message').map((m) => (m.message as { id: string }).id)).toEqual([messages[0]!.id])
    expect(broadcasts.find((m) => m.type === 'agent_turn_done')).toMatchObject({ messageId: messages[0]!.id })
  })

  it('saves and restores the projected state through the pump (a restart replays only what is newer)', async () => {
    const { SessionEventPump, PROJECTION_SNAPSHOT_VERSION } = await import('../../agent-sessions')
    feed([
      { type: 'subagent.started', subagentId: 'a1', parentId: null, kind: 'background', description: 'Search' },
      { type: 'subagent.phase', subagentId: 'a1', phase: 'idle' },
    ])
    projector.saveSnapshot(conversationId, { version: PROJECTION_SNAPSHOT_VERSION, state })
    expect(projector.loadSnapshot(conversationId)).toEqual({ version: PROJECTION_SNAPSHOT_VERSION, state })
    const requests: number[] = []
    const client = {
      async request<T>(_method: string, params?: Record<string, unknown>): Promise<T> { requests.push(Number(params?.afterSeq)); return { events: [], hasMore: false } as T },
      onEvent: () => () => {}, onLagged: () => () => {}, onClose: () => () => {}, async close() {},
    }
    const pump = new SessionEventPump(conversationId, client, projector)
    await pump.attach()
    expect(requests).toEqual([2])
    expect(pump.projection.subagents.a1).toMatchObject({ phase: 'idle' })
  })
})

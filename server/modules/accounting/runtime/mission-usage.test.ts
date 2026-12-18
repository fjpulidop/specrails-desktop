import { beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb, recordAgentInvocation } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { initialProjection, reduceEnvelope, type ProjectionState, type SessionEvent, type Usage } from '../../agent-sessions'
import { createAgentConversation, setAgentConversationContextUsage } from '../../agents/runtime/agent-store'
import { ensureSessionCursor, setSessionContextUsage } from '../../missions/runtime/agent-session-store'
import { MissionSessionProjector } from '../../missions/runtime/mission-session-projector'
import type { Ev } from './__fixtures__/dunes-session'
import { flowOfSession, inputIncludesCacheReads, missionUsage, type AgentUsageEntry } from './mission-usage'

const none: Usage = { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: null }
const claudeUsage = (inputTokens: number, cacheWriteTokens: number, cacheReadTokens: number, outputTokens: number, costUsd: number, allAgents?: [number, number, number, number]): Usage => ({
  inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens: null, costUsd, costEstimated: false, model: 'claude-haiku-4-5-20251001',
  ...(allAgents ? { allAgents: { inputTokens: allAgents[0], cacheReadTokens: allAgents[1], cacheWriteTokens: allAgents[2], outputTokens: allAgents[3] } } : {}),
})
const counts = (inputTokens: number | null, cacheReadTokens: number | null, cacheWriteTokens: number | null, outputTokens: number | null) => ({ inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens })

/**
 * Core 5.26 events of the recorded `claude-bg-complete` session (specrails-core
 * fixtures): three turns, one background sub-agent across them, a nested shell.
 * Every figure is the one the recorded CLI reported, through Core's translator.
 */
const claudeSession = (agentPhase: 'running' | 'idle'): Ev[] => [
  { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
  { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
  { type: 'subagent.started', subagentId: 'bg', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Run the build' },
  { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'Launched', usage: claudeUsage(18, 10_073, 53_117, 360, 0.0272757, [18, 53_117, 10_073, 360]), context: { usedTokens: 32_449, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
  { type: 'subagent.usage', subagentId: 'bg', usage: { ...none, totalTokens: 22_462 }, toolUses: 2, consumed: counts(18, 20_396, 22_260, null), context: { usedTokens: 22_462, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
  { type: 'subagent.started', subagentId: 'sh', parentId: 'bg', kind: 'foreground', agentType: 'shell', description: 'sleep 30' },
  { type: 'turn.started', turnId: 't2', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['bg'] } },
  { type: 'turn.completed', turnId: 't2', status: 'completed', text: 'Status', usage: claudeUsage(10, 540, 32_449, 182, 0.068064 - 0.0272757, [36, 75_105, 23_178, 773]) },
  { type: 'subagent.usage', subagentId: 'bg', usage: { ...none, totalTokens: 23_482 }, toolUses: 3, consumed: counts(44, 88_370, 23_336, null), context: { usedTokens: 23_482, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
  ...(agentPhase === 'idle' ? [{ type: 'subagent.phase', subagentId: 'bg', phase: 'idle' } as Ev] : []),
  { type: 'turn.started', turnId: 't3', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['bg'] } },
  { type: 'turn.completed', turnId: 't3', status: 'completed', text: 'Done', usage: claudeUsage(10, 591, 32_989, 108, 0.0798575 - 0.068064, [28, 78_703, 1_289, 368]), context: { usedTokens: 33_590, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
]

describe('consumption by agent', () => {
  let db: DbInstance
  let conversationId: string
  let seq = 0

  function feed(coreSessionId: string, events: Ev[], surface: 'agent-chat' | 'flow' = 'agent-chat'): void {
    let state: ProjectionState = initialProjection(coreSessionId)
    const projector = new MissionSessionProjector(conversationId, { db, broadcast: () => undefined, adapterFor: getAdapter }, { coreSessionId, surface })
    events.forEach((event, index) => {
      const at = new Date(Date.UTC(2026, 11, 13, 10, 0, ++seq)).toISOString()
      const result = reduceEnvelope(state, { sessionId: coreSessionId, seq: index + 1, event: { ...event, at } as SessionEvent })
      if (result.status !== 'applied') throw new Error(`${event.type}: ${result.status}`)
      projector.apply(coreSessionId, index + 1, result.ops)
      state = result.state
    })
  }
  const byId = (agents: AgentUsageEntry[]) => Object.fromEntries(agents.map((entry) => [entry.id, entry]))

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    seq = 0
  })

  describe('a Claude mission (Core 5.26)', () => {
    beforeEach(() => {
      conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
      ensureSessionCursor(db, conversationId, conversationId, 'mission')
    })

    it('itemizes the main agent and the sub-agent, and adds what Claude never itemized up to its exact total', () => {
      feed(conversationId, claudeSession('idle'))
      const usage = missionUsage(db, { conversationId }, { limit: null })
      const agents = byId(usage.agents)

      expect(agents.main).toMatchObject({ role: 'main', provider: 'claude', tokens: counts(38, 118_555, 11_204, 650), itemized: 'full', state: 'idle' })
      expect(agents.bg).toMatchObject({ role: 'subagent', description: 'Run the build', tokens: counts(44, 88_370, 23_336, null), itemized: 'prompt-only', state: 'done', context: null })
      // Sub-agent output and auxiliary calls: the rest of Claude's all-agents total.
      expect(agents.unitemized).toMatchObject({ role: 'unitemized', tokens: counts(0, 0, 0, 851) })
      // The totals equal the sum of the three all-agents deltas: the provider's own figure.
      expect(usage.totals.tokens).toEqual(counts(82, 206_925, 34_540, 1_501))
      expect(usage.totals.processedTokens).toBe(82 + 34_540 + 1_501)
      expect(usage.totals.allTokens).toBe(82 + 206_925 + 34_540 + 1_501)
      expect(usage.coverage).toEqual({ tokens: 'complete', notes: [] })
      // A shell that calls no model is not an agent of the list.
      expect(agents.sh).toBeUndefined()
      expect(usage.agents.map((entry) => entry.role)).toEqual(['main', 'subagent', 'unitemized'])
    })

    it('shows a running sub-agent\'s own context window and the main agent\'s', () => {
      feed(conversationId, claudeSession('running'))
      const usage = missionUsage(db, { conversationId })
      const agents = byId(usage.agents)
      expect(agents.bg?.state).toBe('running')
      expect(agents.bg?.context).toEqual({ usedTokens: 23_482, windowTokens: 200_000, percent: 12, level: 'normal', model: 'claude-haiku-4-5-20251001' })
      expect(usage.counts).toEqual({ subagents: 1, running: 1, listed: 1 })
    })

    it('fills a running sub-agent\'s missing window from the main agent on the same model', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: claudeUsage(5, 100, 1_000, 10, 0.01, [5, 1_000, 100, 10]), context: { usedTokens: 1_105, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
        { type: 'subagent.started', subagentId: 'fg', parentId: null, kind: 'foreground', agentType: 'general-purpose', description: 'Look' },
        { type: 'subagent.usage', subagentId: 'fg', usage: { ...none, totalTokens: 50_000 }, context: { usedTokens: 50_000, windowTokens: null, model: 'claude-haiku-4-5-20251001' } },
      ])
      expect(byId(missionUsage(db, { conversationId }).agents).fg?.context).toMatchObject({ usedTokens: 50_000, windowTokens: 200_000, percent: 25 })
    })

    it('warns from the main agent\'s own window, like the ring did', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: claudeUsage(5, 100, 1_000, 10, 0.01, [5, 1_000, 100, 10]), context: { usedTokens: 184_000, windowTokens: 200_000, model: 'claude-haiku-4-5-20251001' } },
      ])
      expect(missionUsage(db, { conversationId }).mainContext).toMatchObject({ usedTokens: 184_000, windowTokens: 200_000, percent: 92, level: 'danger' })
    })

    it('keeps turns recorded before Core 5.26 honest: no remainder, coverage partial', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'subagent.started', subagentId: 'old', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Older Core' },
        { type: 'subagent.usage', subagentId: 'old', usage: { ...none, totalTokens: 40_000 }, toolUses: 1 },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: claudeUsage(5, 100, 1_000, 10, 0.5) },
      ])
      const usage = missionUsage(db, { conversationId })
      const agents = byId(usage.agents)
      // An older Claude progress total is a context size, not a consumption: never shown as tokens.
      expect(agents.old).toMatchObject({ tokens: counts(null, null, null, null), itemized: 'none', processedTokens: null })
      expect(agents.unitemized).toBeUndefined()
      expect(usage.totals.tokens).toEqual(counts(5, 1_000, 100, 10))
      expect(usage.coverage).toEqual({ tokens: 'partial', notes: ['legacy-turns', 'unreported-subagents'] })
    })

    it('lists a delegated sub-agent with its own provider\'s figures and billed cost', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'subagent.started', subagentId: 'cx', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Sound design', delegated: { driver: 'codex', model: 'gpt-6.1-sol' } },
        // Codex counts cached input inside inputTokens.
        { type: 'subagent.usage', subagentId: 'cx', usage: { ...none, inputTokens: 9_000, cacheReadTokens: 6_000, outputTokens: 800, costUsd: 0.42, model: 'gpt-6.1-sol' }, billing: 'separate' },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: claudeUsage(5, 100, 1_000, 10, 0.5, [5, 1_000, 100, 10]) },
      ])
      const usage = missionUsage(db, { conversationId })
      expect(byId(usage.agents).cx).toMatchObject({ role: 'delegated', provider: 'codex', model: 'gpt-6.1-sol', tokens: counts(3_000, 6_000, null, 800), itemized: 'full', costUsd: 0.42, costEstimated: false })
      // The delegated child is not part of the parent's all-agents total: no remainder is invented from it.
      expect(byId(usage.agents).unitemized).toBeUndefined()
      expect(usage.totals.tokens).toEqual(counts(3_005, 7_000, 100, 810))
    })

    it('folds the sub-agents past the limit into one row, keeping every running one', () => {
      const events: Ev[] = [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
      ]
      for (const [id, size] of [['a', 100], ['b', 300], ['c', 200], ['live', 50]] as const) {
        events.push({ type: 'subagent.started', subagentId: id, parentId: null, kind: 'background', agentType: 'general-purpose', description: id })
        events.push({ type: 'subagent.usage', subagentId: id, usage: { ...none, totalTokens: size }, consumed: counts(size, 0, 0, null) })
        if (id !== 'live') events.push({ type: 'subagent.phase', subagentId: id, phase: 'idle' })
      }
      events.push({ type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: claudeUsage(1, 0, 0, 1, 0.01, [651, 0, 0, 9]) })
      feed(conversationId, events)
      const usage = missionUsage(db, { conversationId }, { limit: 1 })
      expect(usage.agents.map((entry) => entry.id)).toEqual(['main', 'live', 'b', 'others', 'unitemized'])
      expect(byId(usage.agents).others).toMatchObject({ count: 2, tokens: counts(300, 0, 0, null) })
      expect(usage.counts).toEqual({ subagents: 4, running: 1, listed: 2 })
      expect(missionUsage(db, { conversationId }, { limit: null }).agents).toHaveLength(6)
      // Folding never changes the totals.
      expect(missionUsage(db, { conversationId }, { limit: 1 }).totals).toEqual(missionUsage(db, { conversationId }, { limit: null }).totals)
    })

    it('reports the mission cost as the ledger has it: billed plus rate-card estimates', () => {
      feed(conversationId, claudeSession('idle'))
      // The projector already recorded the two background turns' own ledger rows.
      const background = (db.prepare('SELECT SUM(total_cost_usd) AS usd FROM agent_invocations').get() as { usd: number }).usd
      expect(background).toBeCloseTo(0.0798575 - 0.0272757, 10)
      recordAgentInvocation(db, { id: 'i1', conversation_id: conversationId, provider: 'claude', surface: 'agent-chat', status: 'success', started_at: '2026-12-13T10:00:00Z', finished_at: '2026-12-13T10:01:00Z', total_cost_usd: 0.08, model: 'haiku' })
      recordAgentInvocation(db, { id: 'i2', conversation_id: conversationId, provider: 'codex', surface: 'agent-chat', status: 'success', started_at: '2026-12-13T10:02:00Z', finished_at: '2026-12-13T10:03:00Z', total_cost_usd: 0.02, total_cost_usd_estimated: 1, model: 'gpt' })
      const { totals } = missionUsage(db, { conversationId })
      expect(totals.costUsd).toBeCloseTo(background + 0.1, 10)
      expect(totals.costEstimated).toBe(true)
    })
  })

  describe('a Codex mission', () => {
    beforeEach(() => {
      conversationId = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.1-sol' }).id
      ensureSessionCursor(db, conversationId, conversationId, 'mission')
    })

    it('takes cached input out of the main thread\'s input and adds each child thread', () => {
      const codex = (input: number, cached: number, output: number): Usage => ({ ...none, inputTokens: input, cacheReadTokens: cached, outputTokens: output, totalTokens: input + output, model: 'gpt-6.1-sol' })
      feed(conversationId, [
        { type: 'session.opened', driver: 'codex', model: 'gpt-6.1-sol', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'subagent.started', subagentId: 'child', parentId: null, kind: 'background', agentType: 'codex-agent', description: 'agent b' },
        { type: 'subagent.usage', subagentId: 'child', usage: codex(53_262, 50_048, 95), consumed: counts(3_214, 50_048, 0, 95), context: { usedTokens: 17_841, windowTokens: 258_400, model: null } },
        { type: 'subagent.phase', subagentId: 'child', phase: 'idle' },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: codex(80_714, 74_240, 168), context: { usedTokens: 16_315, windowTokens: 258_400, model: 'gpt-6.1-sol' } },
      ])
      const usage = missionUsage(db, { conversationId })
      const agents = byId(usage.agents)
      expect(agents.main).toMatchObject({ provider: 'codex', tokens: counts(6_474, 74_240, null, 168) })
      expect(agents.child).toMatchObject({ provider: 'codex', tokens: counts(3_214, 50_048, 0, 95), itemized: 'full' })
      expect(agents.unitemized).toBeUndefined()
      expect(usage.totals.tokens).toEqual(counts(9_688, 124_288, 0, 263))
      expect(usage.coverage.tokens).toBe('complete')
    })

    it('reads a child thread\'s totals from an older Core\'s usage (no consumed)', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'codex', model: 'gpt-6.1-sol', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
        { type: 'subagent.started', subagentId: 'child', parentId: null, kind: 'background', agentType: 'codex-agent', description: 'agent a' },
        { type: 'subagent.usage', subagentId: 'child', usage: { ...none, inputTokens: 35_423, cacheReadTokens: 17_536, outputTokens: 45, totalTokens: 35_468 } },
        { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: none },
      ])
      expect(byId(missionUsage(db, { conversationId }).agents).child?.tokens).toEqual(counts(17_887, 17_536, null, 45))
    })
  })

  describe('Intents', () => {
    beforeEach(() => {
      conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
      ensureSessionCursor(db, conversationId, conversationId, 'mission')
      ensureSessionCursor(db, conversationId, 'flow:f1', 'mission')
    })

    it('gives each Intent\'s agent its own row in the mission, and only its sessions in the Intent scope', () => {
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'm1', origin: 'user', inputIds: ['in-1'] },
        { type: 'turn.completed', turnId: 'm1', status: 'completed', text: 'ok', usage: claudeUsage(1, 10, 100, 5, 0.01, [1, 100, 10, 5]) },
      ])
      feed('flow:f1', [
        { type: 'session.opened', driver: 'claude', model: 'haiku', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'f1', origin: 'user', inputIds: ['in-2'] },
        { type: 'subagent.started', subagentId: 'impl', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Implement' },
        { type: 'subagent.usage', subagentId: 'impl', usage: { ...none, totalTokens: 900 }, consumed: counts(9, 800, 90, null) },
        { type: 'turn.completed', turnId: 'f1', status: 'completed', text: 'ok', usage: claudeUsage(2, 20, 200, 6, 0.02, [11, 1_000, 110, 50]) },
      ], 'flow')

      const mission = byId(missionUsage(db, { conversationId }).agents)
      expect(mission.main?.tokens).toEqual(counts(1, 100, 10, 5))
      expect(mission['intent:f1']).toMatchObject({ role: 'intent', flowId: 'f1', tokens: counts(2, 200, 20, 6) })
      expect(mission.impl).toMatchObject({ flowId: 'f1', tokens: counts(9, 800, 90, null) })

      // The Intent worked last: its window is the one that matters now.
      expect(missionUsage(db, { conversationId }).mainContext).toBeNull()
      expect(missionUsage(db, { conversationId }).mainContextAgent).toBeNull()
      const intent = missionUsage(db, { conversationId, flowId: 'f1' }, { billedUsd: 0.02 })
      expect(intent.agents.map((entry) => entry.id)).toEqual(['main', 'impl', 'unitemized'])
      expect(byId(intent.agents).main).toMatchObject({ role: 'main', flowId: 'f1', tokens: counts(2, 200, 20, 6) })
      expect(byId(intent.agents).unitemized?.tokens).toEqual(counts(0, 0, 0, 44))
      expect(intent.totals.tokens).toEqual(counts(11, 1_000, 110, 50))
      expect(intent.totals.costUsd).toBeCloseTo(0.02, 10)
    })
  })

  it('leads with tokens on a plan and with the cost when a provider bills per token', () => {
    conversationId = createAgentConversation(db, { provider: 'claude', model: 'haiku' }).id
    ensureSessionCursor(db, conversationId, conversationId, 'mission')
    feed(conversationId, claudeSession('idle'))
    const plan = missionUsage(db, { conversationId }, { billing: () => ({ billing: 'plan', plan: 'Max' }) })
    expect(plan.billing).toEqual([{ provider: 'claude', billing: 'plan', plan: 'Max' }])
    expect(plan.headline).toBe('tokens')
    expect(missionUsage(db, { conversationId }, { billing: () => ({ billing: 'api', plan: null }) }).headline).toBe('cost')
    const unknown = missionUsage(db, { conversationId }, { billing: () => { throw new Error('not observed') } })
    expect(unknown).toMatchObject({ headline: 'tokens', billing: [{ provider: 'claude', billing: 'unknown', plan: null }] })
  })

  describe('the main agent\'s memory (the pill\'s warning)', () => {
    const snapshot = (usedTokens: number, measuredAt: string) => ({ provider: 'claude', model: 'claude-opus-5-5', usedTokens, windowTokens: 1_000_000, percent: Math.round(usedTokens / 10_000), source: 'response' as const, measuredAt })

    beforeEach(() => {
      conversationId = createAgentConversation(db, { provider: 'claude', model: 'opus' }).id
      ensureSessionCursor(db, conversationId, conversationId, 'mission')
      feed(conversationId, [
        { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'm1', origin: 'user', inputIds: ['in-1'] },
        { type: 'turn.completed', turnId: 'm1', status: 'completed', text: 'ok', usage: claudeUsage(1, 10, 100, 5, 0.01) },
      ])
    })

    it('falls back to the conversation\'s snapshot when the mission\'s own session has none (measured before per-session snapshots)', () => {
      setSessionContextUsage(db, conversationId, conversationId, null)
      setAgentConversationContextUsage(db, conversationId, snapshot(256_163, '2026-12-11T15:12:06.000Z'))
      const usage = missionUsage(db, { conversationId })
      expect(usage.agents.find((entry) => entry.role === 'main')?.context).toMatchObject({ usedTokens: 256_163, percent: 26 })
      expect(usage.mainContext).toMatchObject({ usedTokens: 256_163, percent: 26 })
      expect(usage.mainContextAgent).toBe(usage.agents.find((entry) => entry.role === 'main')?.id)
    })

    it('is the Intent agent\'s while the mission works in an Intent, not the mission agent\'s older one (mission ce702085)', () => {
      setAgentConversationContextUsage(db, conversationId, snapshot(256_163, '2026-12-11T15:12:06.000Z'))
      ensureSessionCursor(db, conversationId, 'flow:f1:g2', 'mission')
      feed('flow:f1:g2', [
        { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'f1', origin: 'user', inputIds: ['in-2'] },
        { type: 'turn.completed', turnId: 'f1', status: 'completed', text: 'ok', usage: claudeUsage(2, 20, 200, 6, 0.02), context: { usedTokens: 60_920, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
      ], 'flow')
      const usage = missionUsage(db, { conversationId })
      expect(usage.mainContext).toMatchObject({ usedTokens: 60_920, percent: 6 })
      // And the view says whose window that is, so the panel can name it.
      expect(usage.agents.find((entry) => entry.id === usage.mainContextAgent)?.role).toBe('intent')
      // Each agent keeps its own window in the list.
      expect(usage.agents.find((entry) => entry.role === 'main')?.context).toMatchObject({ usedTokens: 256_163 })
      expect(usage.agents.find((entry) => entry.role === 'intent')?.context).toMatchObject({ usedTokens: 60_920 })
    })
  })

  describe('several providers (a mission moved from Claude to Codex)', () => {
    const codexUsage = (input: number, cached: number, output: number): Usage => ({ ...none, inputTokens: input, cacheReadTokens: cached, outputTokens: output, totalTokens: input + output, model: 'gpt-6.3-astra' })
    const snapshotOf = (coreSessionId: string, driver: string) => db.prepare(`INSERT INTO agent_session_snapshots (conversation_id, core_session_id, version, last_seq, state_json, updated_at) VALUES (?, ?, 1, 1, ?, datetime('now'))`)
      .run(conversationId, coreSessionId, JSON.stringify({ driver }))

    beforeEach(() => {
      // The mission is on Codex now; its Intent ran on Claude first (session g1), then on Codex (g2).
      conversationId = createAgentConversation(db, { provider: 'codex', model: 'gpt-6.3-astra' }).id
      ensureSessionCursor(db, conversationId, conversationId, 'mission')
      ensureSessionCursor(db, conversationId, 'flow:f1:g1', 'mission')
      ensureSessionCursor(db, conversationId, 'flow:f1:g2', 'mission')
      feed('flow:f1:g1', [
        { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'c1', origin: 'user', inputIds: ['in-1'] },
        { type: 'subagent.started', subagentId: 'old-claude', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Rhino boss' },
        { type: 'subagent.usage', subagentId: 'old-claude', usage: { ...none, totalTokens: 9_000 } },
        { type: 'subagent.phase', subagentId: 'old-claude', phase: 'idle' },
        { type: 'turn.completed', turnId: 'c1', status: 'completed', text: 'ok', usage: { ...claudeUsage(100, 50_000, 5_000_000, 200_000, 250), model: 'claude-opus-5-5' }, context: { usedTokens: 60_920, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
      ], 'flow')
      feed('flow:f1:g2', [
        { type: 'session.opened', driver: 'codex', model: 'gpt-6.3-astra', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'x1', origin: 'user', inputIds: ['in-2'] },
        { type: 'turn.completed', turnId: 'x1', status: 'completed', text: 'ok', usage: codexUsage(40_000, 30_000, 900), context: { usedTokens: 110_000, windowTokens: 1_000_000, model: 'gpt-6.3-astra' } },
      ], 'flow')
      snapshotOf('flow:f1:g1', 'claude')
      snapshotOf('flow:f1:g2', 'codex')
    })

    it('gives each provider its own row: Claude\'s work stays Claude\'s after the switch to Codex', () => {
      const usage = missionUsage(db, { conversationId }, { limit: null })
      const intents = usage.agents.filter((entry) => entry.role === 'intent')
      expect(intents.map((entry) => [entry.id, entry.provider, entry.model])).toEqual([
        ['intent:f1', 'codex', 'gpt-6.3-astra'],
        ['intent:f1:claude', 'claude', 'claude-opus-5-5'],
      ])
      expect(intents[0]).toMatchObject({ tokens: counts(10_000, 30_000, null, 900), costUsd: null, context: { usedTokens: 110_000 } })
      expect(intents[1]).toMatchObject({ tokens: counts(100, 5_000_000, 50_000, 200_000), context: { usedTokens: 60_920 } })
      // Claude's $250 turn stays Claude's: the agent's own share plus its Claude sub-agent's carved share.
      const subagent = usage.agents.find((entry) => entry.id === 'old-claude')!
      expect(intents[1]!.costUsd! + subagent.costUsd!).toBeCloseTo(250, 6)
      expect(subagent).toMatchObject({ provider: 'claude', costEstimated: true })
      // The window that matters now is the provider working now.
      expect(usage.mainContext).toMatchObject({ usedTokens: 110_000 })
    })

    it('names a sub-agent\'s provider from its session, not from the mission\'s provider now', () => {
      const old = missionUsage(db, { conversationId }, { limit: null }).agents.find((entry) => entry.id === 'old-claude')
      expect(old).toMatchObject({ provider: 'claude', role: 'subagent' })
    })

    it('reads a session\'s provider from the projection even before it records a turn', () => {
      ensureSessionCursor(db, conversationId, 'flow:f1:g0', 'mission')
      feed('flow:f1:g0', [
        { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
        { type: 'turn.started', turnId: 'z1', origin: 'user', inputIds: ['in-3'] },
        { type: 'subagent.started', subagentId: 'no-turn', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Lion forms' },
      ], 'flow')
      snapshotOf('flow:f1:g0', 'claude')
      expect(missionUsage(db, { conversationId }, { limit: null }).agents.find((entry) => entry.id === 'no-turn')?.provider).toBe('claude')
    })

    it('never shows the conversation\'s snapshot of another provider as the mission agent\'s window', () => {
      setAgentConversationContextUsage(db, conversationId, { provider: 'claude', model: 'claude-opus-5-5', usedTokens: 256_163, windowTokens: 1_000_000, percent: 26, source: 'response', measuredAt: '2026-12-11T15:12:06.000Z' })
      const main = missionUsage(db, { conversationId }).agents.find((entry) => entry.role === 'main')
      expect(main?.provider).toBe('codex')
      expect(main?.context).toBeNull()
    })
  })

  it('names the Intent of a Core session and the providers that count cache inside input', () => {
    expect(flowOfSession('flow:abc')).toBe('abc')
    expect(flowOfSession('flow:abc:2')).toBe('abc')
    expect(flowOfSession('c-1')).toBeNull()
    expect(inputIncludesCacheReads('claude', 'claude-opus-5-5')).toBe(false)
    expect(inputIncludesCacheReads('claude', null)).toBe(false)
    expect(inputIncludesCacheReads('codex', 'gpt-6.1-sol')).toBe(true)
  })
})

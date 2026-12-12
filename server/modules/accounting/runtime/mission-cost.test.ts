import { beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb, recordAgentInvocation } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { initialProjection, reduceEnvelope, type ProjectionState, type SessionEvent, type Usage } from '../../agent-sessions'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { ensureSessionCursor, resetSessionProjection } from '../../missions/runtime/agent-session-store'
import { MissionSessionProjector } from '../../missions/runtime/mission-session-projector'
import { toMicros } from '../domain/cost-attribution'
import { costBreakdown, missionCost } from './mission-cost'
import { estimateCostUsd } from './pricing'

/**
 * A scaled-down Intent session shaped like mission ce702085 (Dec 11-12): a
 * user turn with no sub-agents, a user turn whose reported cost ($108.15) holds
 * four background Opus sub-agents, a 0-second continuation turn reporting $23.16
 * for 74,745 cache-read tokens, a stopped turn the provider never priced and the
 * next turn that carries its window. Token and cost figures are the real ones.
 */
const FLOW = 'flow:f-dunes'
type Ev = Omit<SessionEvent, 'at'>
const usage = (inputTokens: number, outputTokens: number, cacheReadTokens: number, cacheWriteTokens: number, costUsd: number): Usage =>
  ({ inputTokens, outputTokens, cacheReadTokens, cacheWriteTokens, totalTokens: null, costUsd, costEstimated: false, model: 'claude-opus-5-5' })
const none: Usage = { inputTokens: null, outputTokens: null, cacheReadTokens: null, cacheWriteTokens: null, totalTokens: null, costUsd: null, costEstimated: false, model: null }
const tick = (subagentId: string, totalTokens: number): Ev => ({ type: 'subagent.usage', subagentId, usage: { ...none, totalTokens }, toolUses: 1 })
const tool = (turnId: string, toolUseId: string, name: string, phase: 'started' | 'completed', input?: unknown): Ev => ({ type: 'turn.tool', turnId, toolUseId, name, phase, ...(input ? { input } : {}) })
const plan = (turnId: string, id: string, statuses: [string, string]): Ev[] => [
  tool(turnId, id, 'mcp__specrails__specrails_mission', 'started', { action: 'plan', title: 'Las dunas', steps: [{ content: 'Dunes playable', status: statuses[0] }, { content: 'The anthill', status: statuses[1] }] }),
  tool(turnId, id, 'mcp__specrails__specrails_mission', 'completed'),
]
const agent = (subagentId: string, description: string): Ev => ({ type: 'subagent.started', subagentId, parentId: null, kind: 'background', agentType: 'general-purpose', description })

const REPORTED = { tA: 1.6599505999999984, tB: 108.14750279999998, tC: 23.158222199999955, tE: 23.158399400000405 }

const fixture: Ev[] = [
  { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
  { type: 'session.process', state: 'started', generation: 1 },
  // A: one request, no sub-agents. The 2x (1-hour) cache-write tier explains it exactly.
  { type: 'turn.started', turnId: 'tA', origin: 'user', inputIds: ['in-a'] },
  ...plan('tA', 'p1', ['in_progress', 'pending']),
  { type: 'turn.completed', turnId: 'tA', status: 'completed', text: 'Ready', usage: usage(12, 1588, 732633, 185202, REPORTED.tA), context: { usedTokens: 185204, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  // B: launches sub-agents in two plan steps; a shell helper reports no usage.
  { type: 'turn.started', turnId: 'tB', origin: 'user', inputIds: ['in-b'] },
  tool('tB', 'b1', 'Bash', 'started'), tool('tB', 'b1', 'Bash', 'completed'),
  tool('tB', 'b2', 'Agent', 'started'), tool('tB', 'b3', 'Agent', 'started'), tool('tB', 'b2', 'Agent', 'completed'), tool('tB', 'b3', 'Agent', 'completed'),
  agent('g-beetle', 'Beetle boss, twin, exit'),
  agent('g-bears', 'Bears as puppets'),
  { type: 'subagent.started', subagentId: 'sh-1', parentId: null, kind: 'foreground', agentType: 'shell', description: 'godot --import' },
  tick('g-beetle', 40_993), tick('g-beetle', 49_516), tick('g-bears', 51_023), tick('g-beetle', 94_525),
  ...plan('tB', 'p2', ['completed', 'in_progress']),
  agent('g-bat', 'Bat enemy and fusion'),
  { type: 'subagent.started', subagentId: 'g-codex', parentId: null, kind: 'background', agentType: 'general-purpose', description: 'Sound design', delegated: { driver: 'codex', model: 'gpt-6.1-sol' } },
  tick('g-bat', 121_672), tick('g-bears', 133_231), tick('g-beetle', 156_014), tick('g-bat', 213_059),
  { type: 'subagent.usage', subagentId: 'g-codex', usage: { ...none, inputTokens: 9000, outputTokens: 800, costUsd: 0.42 }, billing: 'separate' },
  { type: 'turn.completed', turnId: 'tB', status: 'interrupted', text: 'Underway', usage: usage(470, 246880, 46155010, 544342, REPORTED.tB), context: { usedTokens: 179526, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  // C: a continuation turn of 100 output tokens that settles the sub-agents' spend since B.
  tick('g-beetle', 272_946), tick('g-bears', 120_332), tick('g-bat', 203_278),
  { type: 'turn.started', turnId: 'tC', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['g-beetle'] } },
  { type: 'turn.completed', turnId: 'tC', status: 'completed', text: 'Beetle done', usage: usage(4, 100, 74745, 1323, REPORTED.tC), context: { usedTokens: 76072, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
  { type: 'subagent.phase', subagentId: 'g-beetle', phase: 'idle' },
  // D: stopped before the provider priced it: its window stays open.
  { type: 'turn.started', turnId: 'tD', origin: 'subagent', inputIds: [], trigger: { subagentIds: ['g-bat'] } },
  tick('g-bat', 251_775), tick('g-bears', 295_701),
  { type: 'turn.completed', turnId: 'tD', status: 'stopped', text: '', usage: none },
  // E: a fresh process; its reported delta also holds D's window.
  tick('g-bears', 166_316),
  { type: 'turn.started', turnId: 'tE', origin: 'user', inputIds: ['in-e'] },
  { type: 'turn.completed', turnId: 'tE', status: 'completed', text: 'Back', usage: usage(4, 1828, 0, 253137, REPORTED.tE), context: { usedTokens: 253141, windowTokens: 1_000_000, model: 'claude-opus-5-5' } },
]

const ceiling = (i: number, o: number, cr: number, cw: number) => estimateCostUsd('claude', 'claude-opus-5-5', { tokens_in: i, tokens_out: o, tokens_cache_read: cr, tokens_cache_create: cw }, { cacheWrites: 'longest-ttl' })!

describe('Core turn cost attribution (fixture shaped like mission ce702085)', () => {
  let db: DbInstance
  let conversationId: string

  function feed(events: Ev[]): void {
    let state: ProjectionState = initialProjection(FLOW)
    const projector = new MissionSessionProjector(conversationId, { db, broadcast: () => undefined, adapterFor: getAdapter }, { coreSessionId: FLOW, surface: 'flow' })
    events.forEach((event, index) => {
      const seq = index + 1
      const result = reduceEnvelope(state, { sessionId: FLOW, seq, event: { ...event, at: new Date(Date.UTC(2026, 11, 11, 21, 0, seq * 10)).toISOString() } as SessionEvent })
      if (result.status !== 'applied') throw new Error(result.status)
      projector.apply(FLOW, seq, result.ops)
      state = result.state
    })
  }
  const turns = () => db.prepare('SELECT turn_id, outcome, reported_micros, own_micros, subagent_micros, api_calls FROM agent_turn_costs ORDER BY seq').all() as Array<{ turn_id: string; outcome: string; reported_micros: number | null; own_micros: number | null; subagent_micros: number; api_calls: number | null }>
  const shares = () => db.prepare('SELECT subagent_id, source, micros, estimated, tokens, calls FROM agent_subagent_costs ORDER BY source, subagent_id').all() as Array<{ subagent_id: string; source: string; micros: number; estimated: number; tokens: number; calls: number }>

  beforeEach(() => {
    db = initDesktopDb(':memory:')
    conversationId = createAgentConversation(db, { provider: 'claude', model: 'opus' }).id
    ensureSessionCursor(db, conversationId, FLOW, 'zorrito')
    feed(fixture)
    // The user turns' ledger rows, as the mission manager records them (random ids, reported cost).
    for (const [turn, cost] of [['tA', REPORTED.tA], ['tB', REPORTED.tB], ['tE', REPORTED.tE]] as const) {
      const finished = (db.prepare('SELECT completed_at FROM agent_turn_costs WHERE turn_id = ?').get(turn) as { completed_at: string }).completed_at
      recordAgentInvocation(db, { id: `manager-${turn}`, conversation_id: conversationId, provider: 'claude', surface: 'flow', status: 'success', started_at: finished, finished_at: new Date(Date.parse(finished) + 900).toISOString(), total_cost_usd: cost, model: 'claude-opus-5-5' })
    }
  })

  it('splits each reported turn cost into its own share and its sub-agents\' shares, reconciling to the micro-dollar', () => {
    const rows = turns()
    expect(rows.map((row) => [row.turn_id, row.outcome])).toEqual([['tA', 'no-subagents'], ['tB', 'carved'], ['tC', 'carved'], ['tD', 'unreported'], ['tE', 'carved']])
    for (const row of rows.filter((entry) => entry.reported_micros !== null)) {
      expect(row.own_micros! + row.subagent_micros).toBe(row.reported_micros)
      const carved = shares().filter((share) => share.source === row.turn_id).reduce((sum, share) => sum + share.micros, 0)
      expect(carved).toBe(row.subagent_micros)
    }
    // The main thread keeps what its own tokens cost; the 0-second continuation turn keeps ~3 cents of its $23.16.
    expect(rows[0].own_micros).toBe(toMicros(REPORTED.tA))
    expect(rows[1].own_micros).toBe(toMicros(ceiling(470, 246880, 46155010, 544342)))
    expect(rows[2].own_micros).toBe(toMicros(ceiling(4, 100, 74745, 1323)))
    expect(rows[2].own_micros).toBeLessThan(30_000)
    // Requests counted from the tool rounds: B made a Bash, an Agent and a plan round, then its answer.
    expect(rows[1].api_calls).toBe(4)
  })

  it('weights shares by the tokens each sub-agent reported in the window, carries an unpriced window and never splits separately billed usage', () => {
    const tB = shares().filter((share) => share.source === 'tB')
    expect(tB.map((share) => [share.subagent_id, share.tokens, share.calls])).toEqual([['g-bat', 334_731, 2], ['g-bears', 184_254, 2], ['g-beetle', 341_048, 4]])
    expect(tB.find((share) => share.subagent_id === 'g-beetle')!.micros).toBeGreaterThan(tB.find((share) => share.subagent_id === 'g-bears')!.micros)
    // D was stopped unpriced: E settles both windows (g-bat 251,775; g-bears 295,701 + 166,316).
    expect(shares().filter((share) => share.source === 'tE').map((share) => [share.subagent_id, share.tokens, share.calls])).toEqual([['g-bat', 251_775, 1], ['g-bears', 462_017, 2]])
    expect(shares().filter((share) => share.source === 'tD')).toEqual([])
    // The delegated sub-agent is billed by its own provider: recorded as billed, outside every carve-out.
    expect(shares().filter((share) => share.subagent_id === 'g-codex')).toEqual([{ subagent_id: 'g-codex', source: 'billed:29', micros: 420_000, estimated: 0, tokens: 9800, calls: 1 }])
    // The shell helper spent no provider tokens of its own.
    expect(shares().some((share) => share.subagent_id === 'sh-1')).toBe(false)
  })

  it('reads the breakdown back: own vs sub-agents, by sub-agent, by plan step, per turn and linked to the ledger', () => {
    const ledger = db.prepare('SELECT SUM(total_cost_usd) AS total FROM agent_invocations WHERE conversation_id = ?').get(conversationId) as { total: number }
    const view = missionCost(db, conversationId)
    // The ledger is untouched: the background continuation still reports its provider figure.
    expect(db.prepare('SELECT total_cost_usd FROM agent_invocations WHERE id LIKE ?').get('core-turn:%:tC')).toEqual({ total_cost_usd: REPORTED.tC })
    expect(view.costUsd).toBeCloseTo(ledger.total, 9)
    const reported = REPORTED.tA + REPORTED.tB + REPORTED.tC + REPORTED.tE
    expect(view.breakdown.attributed.reportedUsd).toBeCloseTo(reported, 6)
    expect(view.breakdown.attributed.ownUsd + view.breakdown.attributed.subagentsUsd).toBeCloseTo(view.breakdown.attributed.reportedUsd, 9)
    expect(view.breakdown.attributed.billedSubagentsUsd).toBeCloseTo(0.42, 9)
    expect(view.breakdown.attributed.estimated).toBe(true)

    const bySubagent = Object.fromEntries(view.breakdown.subagents.map((entry) => [entry.subagentId, entry]))
    expect(Object.keys(bySubagent).sort()).toEqual(['g-bat', 'g-bears', 'g-beetle', 'g-codex'])
    expect(bySubagent['g-beetle']).toMatchObject({ planStep: 'Dunes playable', planTitle: 'Las dunas', estimated: true, calls: 5 })
    expect(bySubagent['g-bat']).toMatchObject({ planStep: 'The anthill', estimated: true })
    expect(bySubagent['g-codex']).toMatchObject({ estimated: false, costUsd: 0.42, delegated: { provider: 'codex', model: 'gpt-6.1-sol' } })
    const carved = view.breakdown.subagents.filter((entry) => entry.estimated).reduce((sum, entry) => sum + entry.costUsd!, 0)
    expect(carved).toBeCloseTo(view.breakdown.attributed.subagentsUsd, 9)
    const stepSum = view.breakdown.planSteps.reduce((sum, entry) => sum + entry.costUsd, 0)
    expect(stepSum).toBeCloseTo(carved + 0.42, 9)
    expect(view.breakdown.planSteps.map((entry) => entry.step).sort()).toEqual(['Dunes playable', 'The anthill'])

    const tB = view.breakdown.turns.find((turn) => turn.turnId === 'tB')!
    expect(tB).toMatchObject({ origin: 'user', status: 'interrupted', estimated: true, invocationId: 'manager-tB' })
    expect(tB.ownUsd! + tB.subagentsUsd).toBeCloseTo(REPORTED.tB, 6)
    expect(view.breakdown.turns.find((turn) => turn.turnId === 'tC')!.invocationId).toMatch(/^core-turn:.*:tC$/)
    expect(view.breakdown.turns.find((turn) => turn.turnId === 'tD')).toMatchObject({ reportedUsd: null, ownUsd: null, subagentsUsd: 0 })
  })

  it('replays the journal into the same rows (projection rebuild)', () => {
    const before = { turns: turns(), shares: shares() }
    resetSessionProjection(db, conversationId, FLOW)
    feed(fixture)
    expect(turns()).toEqual(before.turns)
    expect(shares()).toEqual(before.shares)
    const meters = db.prepare('SELECT subagent_id, metered_calls, settled_calls FROM agent_subagents WHERE metered_calls > 0 ORDER BY subagent_id').all()
    expect(meters).toEqual([
      { subagent_id: 'g-bat', metered_calls: 4, settled_calls: 4 },
      { subagent_id: 'g-bears', metered_calls: 5, settled_calls: 5 },
      { subagent_id: 'g-beetle', metered_calls: 4 + 1, settled_calls: 5 },
    ])
  })

  it('measures the efficiency metrics of the scope', () => {
    const stamp = (iso: string) => iso.replace('T', ' ').replace(/\.\d+Z$/, '')
    const insert = db.prepare("INSERT INTO agent_messages (id, conversation_id, role, content, created_at, turn_origin) VALUES (?, ?, ?, ?, ?, ?)")
    insert.run('m1', conversationId, 'user', 'Sigue con las dunas', stamp('2026-12-11T21:00:00.000Z'), null)
    insert.run('m2', conversationId, 'assistant', 'Hecho', stamp('2026-12-11T21:01:40.000Z'), 'user')
    insert.run('m3', conversationId, 'user', 'Y el hormiguero', stamp('2026-12-11T21:02:00.000Z'), null)
    insert.run('m4', conversationId, 'assistant', 'Sub-agent done', stamp('2026-12-11T21:03:00.000Z'), 'subagent')
    insert.run('m5', conversationId, 'assistant', 'Hecho también', stamp('2026-12-11T21:12:00.000Z'), 'user')
    insert.run('m6', conversationId, 'system', JSON.stringify({ kind: 'mission-plan', title: 'Las dunas', steps: [{ content: 'Dunes playable', status: 'completed' }, { content: 'The anthill', status: 'in_progress' }] }), stamp('2026-12-11T21:00:05.000Z'), null)

    const { metrics } = costBreakdown(db, { conversationId, flowId: 'f-dunes' }, 156.12)
    // Requests: A 2 (plan round + answer), B 4, C 1, E 1; D reported no usage → main-thread context over them.
    expect(metrics.apiCalls).toBe(8)
    const context = (12 + 732633 + 185202) + (470 + 46155010 + 544342) + (4 + 74745 + 1323) + (4 + 0 + 253137)
    expect(metrics.avgContextTokensPerCall).toBe(Math.round(context / 8))
    // The context fell from 179,526 to 76,072 tokens after B: a detected compaction.
    expect(metrics.compactions).toEqual({ count: 1, reported: 0, detected: 1, estimated: true })
    expect(metrics.completedPlanSteps).toBe(1)
    expect(metrics.costPerCompletedStepUsd).toBeCloseTo(156.12, 9)
    expect(metrics.replyLatency).toEqual({ samples: 2, medianMs: 350_000, p90Ms: 550_000 })
    // Scoped to another Intent: none of these turns.
    expect(costBreakdown(db, { conversationId, flowId: 'other' }, 0).breakdown.attributed.turns).toBe(0)
  })
})

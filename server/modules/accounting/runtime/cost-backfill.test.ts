import fs from 'fs'
import os from 'os'
import path from 'path'
import { afterEach, beforeEach, describe, expect, it } from 'vitest'

import { initDesktopDb, recordAgentInvocation } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import '../../../providers'
import { getAdapter } from '../../../providers/registry'
import { initialProjection, reduceEnvelope, type ProjectionState } from '../../agent-sessions'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { ensureSessionCursor } from '../../missions/runtime/agent-session-store'
import { MissionSessionProjector, missionCostRebuildHooks } from '../../missions/runtime/mission-session-projector'
import { CostBackfill, openSessionJournal, type CostBackfillDeps, type SessionJournal } from './cost-backfill'
import { readBackfillMarker } from './cost-backfill-store'
import { costBreakdown, missionCost } from './mission-cost'
import { FLOW, REPORTED, fixture, stamped, tick, tool, usage, writeCoreJournal, type Ev } from './__fixtures__/dunes-session'

/**
 * The rebuild of cost attribution from Core's journal: a session an older
 * Desktop projected (sub-agents, ledger and cursor, no attribution) must end up
 * exactly as live projection of the same events leaves it.
 */

const SCOPE = 'zorrito'
let home: string

beforeEach(() => { home = fs.mkdtempSync(path.join(os.tmpdir(), 'cost-backfill-')) })
afterEach(() => { fs.rmSync(home, { recursive: true, force: true }) })

interface Mission { db: DbInstance; conversationId: string }

function mission(): Mission {
  const db = initDesktopDb(':memory:')
  const conversationId = createAgentConversation(db, { provider: 'claude', model: 'opus' }).id
  ensureSessionCursor(db, conversationId, FLOW, SCOPE)
  return { db, conversationId }
}

/** Live projection of events (from `from`, 1-based seq) by one projector, as the missions host does it. */
function project(m: Mission, events: readonly Ev[], from = 1, until = events.length): void {
  let state: ProjectionState = initialProjection(FLOW, from - 1)
  // The reducer's sub-agent state of the events before `from` (a projector restored from its snapshot).
  for (let seq = 1; seq < from; seq++) state = (reduceEnvelope({ ...state, lastSeq: seq - 1 }, { sessionId: FLOW, seq, event: stamped(events[seq - 1]!, seq) }) as { state: ProjectionState }).state
  const projector = new MissionSessionProjector(m.conversationId, { db: m.db, broadcast: () => undefined, adapterFor: getAdapter }, { coreSessionId: FLOW, surface: 'flow' })
  for (let seq = from; seq <= until; seq++) {
    const result = reduceEnvelope(state, { sessionId: FLOW, seq, event: stamped(events[seq - 1]!, seq) })
    if (result.status !== 'applied') throw new Error(`${result.status} at ${seq}`)
    projector.apply(FLOW, seq, result.ops)
    state = result.state
  }
}

/** What a Desktop older than cost attribution left: the same projection without any attribution. */
function stripAttribution(m: Mission): void {
  m.db.exec(`DELETE FROM agent_turn_costs; DELETE FROM agent_subagent_costs;
    UPDATE agent_subagents SET metered_tokens = 0, metered_calls = 0, settled_tokens = 0, settled_calls = 0, meter_seq = NULL, plan_title = NULL, plan_step = NULL;`)
}

/** The user turns' ledger rows, as an older version recorded them (random ids, reported cost). */
function recordUserTurns(m: Mission): void {
  const at = (seq: number) => stamped(fixture[seq - 1]!, seq).at
  const closing = (turnId: string) => fixture.findIndex((event) => event.type === 'turn.completed' && event.turnId === turnId) + 1
  for (const [turn, cost] of [['tA', REPORTED.tA], ['tB', REPORTED.tB], ['tE', REPORTED.tE]] as const) {
    const finished = at(closing(turn))
    recordAgentInvocation(m.db, { id: `manager-${turn}`, conversation_id: m.conversationId, provider: 'claude', surface: 'flow', status: 'success', started_at: finished, finished_at: new Date(Date.parse(finished) + 900).toISOString(), total_cost_usd: cost, model: 'claude-opus-5-5' })
  }
}

/** Everything attribution writes, comparable across databases. */
function attribution(m: Mission) {
  return {
    turns: m.db.prepare(`SELECT core_session_id, turn_id, seq, origin, status, outcome, provider, model, started_at, completed_at, reported_micros, cost_estimated, own_micros,
        subagent_micros, own_ceiling_micros, tokens_in, tokens_out, tokens_cache_read, tokens_cache_create, api_calls, context_tokens, context_window, compacted,
        all_tokens_in, all_tokens_out, all_tokens_cache_read, all_tokens_cache_create,
        CASE WHEN invocation_id IS NULL THEN NULL ELSE replace(invocation_id, conversation_id, '<c>') END AS invocation_id
      FROM agent_turn_costs ORDER BY seq`).all(),
    shares: m.db.prepare('SELECT core_session_id, subagent_id, source, micros, estimated, tokens, calls, provider, model, at FROM agent_subagent_costs ORDER BY source, subagent_id').all(),
    meters: m.db.prepare('SELECT subagent_id, metered_tokens, metered_calls, settled_tokens, settled_calls, meter_seq, plan_title, plan_step FROM agent_subagents ORDER BY subagent_id').all(),
  }
}

/** A service whose slices run when the test says so. */
function manual(m: Mission, deps: CostBackfillDeps = {}) {
  const tasks: Array<() => void> = []
  const service = new CostBackfill(m.db, { home, ...missionCostRebuildHooks, schedule: (task) => { tasks.push(task); return () => { const i = tasks.indexOf(task); if (i >= 0) tasks.splice(i, 1) } }, ...deps })
  return {
    service,
    /** Runs one pending slice; false when there was none. */
    slice: () => { const task = tasks.shift(); task?.(); return !!task },
    drain: () => { let n = 0; while (tasks.length) { tasks.shift()!(); if (++n > 10_000) throw new Error('runaway') } return n },
  }
}

describe('cost attribution rebuild from the Core journal', () => {
  it('derives exactly what live projection of the same events writes (turns, shares, meters, plan steps)', () => {
    const live = mission()
    project(live, fixture)
    const old = mission()
    project(old, fixture)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])

    const run = manual(old)
    expect(run.service.start()).toBe(1)
    run.drain()

    expect(attribution(old)).toEqual(attribution(live))
    expect(attribution(old).turns.map((row) => (row as { outcome: string }).outcome)).toEqual(['no-subagents', 'carved', 'carved', 'unreported', 'carved'])
    expect(readBackfillMarker(old.db, old.conversationId, FLOW)).toMatchObject({ state: 'done', checkedSeq: fixture.length, rebuiltTurns: 5 })
  })

  it('rebuilds a Core 5.26 turn\'s all-agents tokens exactly as live projection records them', () => {
    // The same session with each turn's all-agents total (Core 5.26), as Claude reports it.
    let n = 0
    const withAll: Ev[] = fixture.map((event) => event.type === 'turn.completed' && event.usage.inputTokens !== null
      ? { ...event, usage: { ...event.usage, allAgents: { inputTokens: 100 + ++n, cacheReadTokens: 1_000 * n, cacheWriteTokens: 10 * n, outputTokens: 500 + n } } }
      : event)
    const live = mission()
    project(live, withAll)
    const old = mission()
    project(old, withAll)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: withAll }])
    const run = manual(old)
    run.service.start()
    run.drain()
    expect(attribution(old)).toEqual(attribution(live))
    const all = old.db.prepare('SELECT all_tokens_in AS i, all_tokens_out AS o FROM agent_turn_costs WHERE all_tokens_in IS NOT NULL ORDER BY seq').all()
    expect(all).toEqual([{ i: 101, o: 501 }, { i: 102, o: 502 }, { i: 103, o: 503 }, { i: 104, o: 504 }])
  })

  it('reconciles with the provider-billed ledger and flags what it rebuilt', () => {
    const old = mission()
    old.db.prepare('UPDATE agent_session_cursors SET transcript_seq = ?').run(fixture.length)
    project(old, fixture)
    stripAttribution(old)
    recordUserTurns(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])

    const before = missionCost(old.db, old.conversationId)
    expect(before.breakdown.attribution).toMatchObject({ status: 'partial', attributedUsd: 0, uncheckedSessions: 1, rebuiltTurns: 0 })
    expect(before.breakdown.attribution.unattributedUsd).toBeCloseTo(before.breakdown.attribution.billedUsd, 6)

    const run = manual(old)
    run.service.request(old.conversationId)
    expect(missionCost(old.db, old.conversationId).breakdown.attribution).toMatchObject({ status: 'rebuilding', rebuild: { state: 'queued', sessions: 1, done: 0 } })
    run.drain()

    const view = missionCost(old.db, old.conversationId)
    const reported = REPORTED.tA + REPORTED.tB + REPORTED.tC + REPORTED.tE
    expect(view.breakdown.attribution).toMatchObject({ status: 'complete', unattributedUsd: 0, uncheckedSessions: 0, rebuiltTurns: 5, rebuild: null })
    expect(view.breakdown.attribution.attributedUsd).toBeCloseTo(reported + 0.42, 6)
    expect(view.breakdown.attribution.billedUsd).toBeCloseTo(view.costUsd, 9)
    expect(view.breakdown.attributed.reportedUsd).toBeCloseTo(reported, 6)
    expect(view.breakdown.attributed.ownUsd + view.breakdown.attributed.subagentsUsd).toBeCloseTo(view.breakdown.attributed.reportedUsd, 9)
    for (const turn of view.breakdown.turns.filter((entry) => entry.reportedUsd !== null)) expect(turn.ownUsd! + turn.subagentsUsd).toBeCloseTo(turn.reportedUsd!, 9)
    const carved = view.breakdown.subagents.filter((entry) => entry.estimated).reduce((sum, entry) => sum + entry.costUsd!, 0)
    expect(carved).toBeCloseTo(view.breakdown.attributed.subagentsUsd, 9)
    expect(view.breakdown.turns.every((turn) => turn.rebuilt === true)).toBe(true)
    expect(view.breakdown.turns.find((turn) => turn.turnId === 'tB')).toMatchObject({ invocationId: 'manager-tB' })
    // Request counts of rebuilt turns are reconstructed: flagged as estimates.
    expect(view.metrics).toMatchObject({ apiCalls: 8, estimated: true, rebuiltTurns: 4 })
    expect(costBreakdown(old.db, { conversationId: old.conversationId, flowId: 'f-dunes' }, view.costUsd).breakdown.attribution.status).toBe('complete')
  })

  it('is idempotent: a second pass and a pass over a live-attributed session change nothing', () => {
    const old = mission()
    project(old, fixture)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])
    const run = manual(old)
    run.service.start()
    run.drain()
    const once = attribution(old)
    run.service.request(old.conversationId)
    run.drain()
    expect(attribution(old)).toEqual(once)
    expect(old.db.prepare('SELECT COUNT(*) AS n FROM agent_turn_cost_rebuilds').get()).toEqual({ n: 5 })
    expect(readBackfillMarker(old.db, old.conversationId, FLOW)).toMatchObject({ state: 'done', rebuiltTurns: 5 })

    const live = mission()
    project(live, fixture)
    const attributed = attribution(live)
    const liveRun = manual(live)
    liveRun.service.start()
    liveRun.drain()
    expect(attribution(live)).toEqual(attributed)
    expect(readBackfillMarker(live.db, live.conversationId, FLOW)).toMatchObject({ state: 'done', rebuiltTurns: 0 })
    expect(missionCost(live.db, live.conversationId).metrics.estimated).toBe(false)
  })

  it('finishes a rebuild interrupted by a restart (resumable)', () => {
    const live = mission()
    project(live, fixture)
    const old = mission()
    project(old, fixture)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])
    // One unit per slice: stop once some rows are written, before the meters and the marker.
    let clock = 0
    const first = manual(old, { now: () => (clock += 1), sliceBudgetMs: 1 })
    first.service.start()
    while (first.slice() && (old.db.prepare('SELECT COUNT(*) AS n FROM agent_turn_costs').get() as { n: number }).n === 0) { /* run */ }
    first.service.stop()
    expect((old.db.prepare('SELECT COUNT(*) AS n FROM agent_turn_costs').get() as { n: number }).n).toBeGreaterThan(0)
    expect(readBackfillMarker(old.db, old.conversationId, FLOW)).toBeNull()

    const second = manual(old)
    expect(second.service.start()).toBe(1)
    second.drain()
    expect(attribution(old)).toEqual(attribution(live))
  })

  it('catches up with a session projected live while it rebuilds, and ends where live projection does', () => {
    const live = mission()
    project(live, fixture)
    const old = mission()
    // The older Desktop projected up to the middle of the window that C settles (two of three ticks).
    const k = fixture.findIndex((event) => event.type === 'subagent.usage' && event.subagentId === 'g-bears' && (event.usage.totalTokens === 120_332)) + 1
    project(old, fixture, 1, k)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])
    let clock = 0
    const run = manual(old, { now: () => (clock += 1), sliceBudgetMs: 2 })
    run.service.start()
    for (let i = 0; i < 4; i++) run.slice()
    // Meanwhile this Desktop projects the rest, attributing C and E from meters that miss the older events.
    project(old, fixture, k + 1)
    expect(old.db.prepare("SELECT COUNT(*) AS n FROM agent_subagent_costs WHERE source = 'tC'").get()).toEqual({ n: 1 })
    // Live projection of C split its residual to g-bat alone; from the first event it is three sub-agents' window.
    expect(live.db.prepare("SELECT COUNT(*) AS n FROM agent_subagent_costs WHERE source = 'tC'").get()).toEqual({ n: 3 })
    run.drain()
    expect(attribution(old)).toEqual(attribution(live))
  })

  it('runs in slices bounded by its budget, adapting the journal reads to their cost', () => {
    // A long session: 40 sub-agents reporting 3,000 times, priced turns every 300 events.
    const events: Ev[] = [{ type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null }]
    for (let i = 0; i < 40; i++) events.push({ type: 'subagent.started', subagentId: `s${i}`, parentId: null, kind: 'background', agentType: 'general-purpose', description: `helper ${i}` })
    for (let turn = 0; turn < 10; turn++) {
      events.push({ type: 'turn.started', turnId: `t${turn}`, origin: 'subagent', inputIds: [] })
      for (let i = 0; i < 300; i++) events.push(tick(`s${(turn * 7 + i) % 40}`, 1000 + i))
      events.push({ type: 'turn.completed', turnId: `t${turn}`, status: 'completed', text: 'ok', usage: { inputTokens: 10, outputTokens: 100, cacheReadTokens: 1000, cacheWriteTokens: 10, totalTokens: null, costUsd: 2 + turn, costEstimated: false, model: 'claude-opus-5-5' } })
    }
    const live = mission()
    project(live, events)
    const old = mission()
    project(old, events)
    stripAttribution(old)
    const file = writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events }])

    // Each event read costs 0.05 ms of the (fake) clock; every other step 0.01 ms.
    let clock = 0
    const costly = (journal: SessionJournal): SessionJournal => ({
      closedTurns: (...args) => { const rows = journal.closedTurns(...args); clock += rows.length * 0.05; return rows },
      events: (...args) => { const rows = journal.events(...args); clock += rows.length * 0.05; return rows },
      close: () => journal.close(),
    })
    const run = manual(old, { now: () => (clock += 0.01), sliceBudgetMs: 8, openJournal: () => costly(openSessionJournal(file)!) })
    run.service.start()
    const slices = run.drain()
    const stats = run.service.stats
    expect(slices).toBeGreaterThan(3)
    expect(stats.slices).toBe(slices)
    // A slice stops after the unit that crosses its budget; units stay small (a quarter of a slice, give or take one halving).
    expect(stats.maxUnitMs).toBeLessThan(8)
    expect(stats.maxSliceMs).toBeLessThan(16)
    expect(stats.over20Ms).toBe(0)
    expect(attribution(old)).toEqual(attribution(live))
  })

  it('links each rebuilt sub-agent to its plan step with plan v2\'s rules (marker, single step in progress, else the first in progress)', () => {
    const steps = (a: string, b: string, c: string) => [{ content: 'Dunes playable', status: a }, { content: 'The anthill', status: b }, { content: 'The beetle', status: c }]
    const say = (turnId: string, id: string, list: Array<{ content: string; status: string }>): Ev[] => [
      tool(turnId, id, 'mcp__specrails__specrails_mission', 'started', { action: 'plan', title: 'Las dunas', steps: list }),
      tool(turnId, id, 'mcp__specrails__specrails_mission', 'completed'),
    ]
    const launch = (subagentId: string, description: string): Ev => ({ type: 'subagent.started', subagentId, parentId: null, kind: 'background', agentType: 'general-purpose', description })
    const events: Ev[] = [
      { type: 'session.opened', driver: 'claude', model: 'opus', resumed: false, providerSessionRef: null },
      { type: 'turn.started', turnId: 't1', origin: 'user', inputIds: ['in-1'] },
      ...say('t1', 'p1', steps('in_progress', 'pending', 'pending')),
      launch('a-plain', 'Map the forest'),
      launch('a-marked', '[step 3] Beetle boss'),
      launch('a-unknown', '[step 9] Nowhere'),
      ...say('t1', 'p2', steps('in_progress', 'in_progress', 'pending')),
      launch('a-parallel', 'Ant tunnels'),
      tick('a-plain', 1000), tick('a-marked', 2000), tick('a-parallel', 3000),
      { type: 'turn.completed', turnId: 't1', status: 'completed', text: 'ok', usage: usage(10, 1000, 200_000, 10_000, 9.5) },
    ]
    const old = mission()
    project(old, events)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events }])
    const run = manual(old)
    run.service.start()
    run.drain()
    expect(old.db.prepare('SELECT subagent_id, plan_step FROM agent_subagents ORDER BY subagent_id').all()).toEqual([
      { subagent_id: 'a-marked', plan_step: 'The beetle' },
      // Two steps in progress, or a marker naming no step: no link, so the first step in progress stands in (as live projection does).
      { subagent_id: 'a-parallel', plan_step: 'Dunes playable' },
      { subagent_id: 'a-plain', plan_step: 'Dunes playable' },
      { subagent_id: 'a-unknown', plan_step: 'Dunes playable' },
    ])
    const view = missionCost(old.db, old.conversationId)
    expect(view.breakdown.planSteps.map((entry) => entry.step).sort()).toEqual(['Dunes playable', 'The beetle'])
  })

  it('marks a session whose journal is gone, and the view says the rest cannot be split', () => {
    const old = mission()
    project(old, fixture)
    stripAttribution(old)
    recordUserTurns(old)
    const run = manual(old)
    run.service.start()
    run.drain()
    expect(readBackfillMarker(old.db, old.conversationId, FLOW)).toMatchObject({ state: 'no-journal' })
    expect(missionCost(old.db, old.conversationId).breakdown.attribution).toMatchObject({ status: 'partial', uncheckedSessions: 0, rebuiltTurns: 0 })
  })

  it('waits for a requested rebuild with the real scheduler', async () => {
    const old = mission()
    project(old, fixture)
    stripAttribution(old)
    writeCoreJournal(home, SCOPE, [{ sessionId: FLOW, conversationId: old.conversationId, events: fixture }])
    const service = new CostBackfill(old.db, { home, ...missionCostRebuildHooks })
    expect(service.request(old.conversationId)).toMatchObject({ state: 'queued', sessions: 1 })
    expect(await service.whenSettled(old.conversationId, 10_000)).toEqual({ state: 'idle', sessions: 1, done: 1, rebuiltTurns: 5 })
    expect(service.busy).toBe(false)
    service.stop()
  })
})

import { describe, expect, it } from 'vitest'
import { initDesktopDb } from './desktop-db'
import { estimateCostUsd } from './modules/accounting/runtime/pricing'
import { specModelCallRecorder } from './spec-model-calls'

const call = { specId: 7, provider: 'codex', model: 'm-1', startedAt: '2026-12-19T10:00:00.000Z', durationMs: 12_400, tokensIn: 1000, tokensOut: 50, tokensCacheRead: 800, costUsd: 0.02, costEstimated: true }

describe('the accounts of the models Specrails calls for a Spec', () => {
  it('keeps each call as a row of its own kind under the Spec\'s conversation, and never as a turn', () => {
    const db = initDesktopDb(':memory:')
    const note = specModelCallRecorder(db, 'p1')
    note({ ...call, kind: 'reader', conversationId: 'conv-1', ok: true })
    note({ ...call, kind: 'reviewer', conversationId: 'conv-1', costUsd: 0.4, costEstimated: false, ok: false })
    // A provider that reports no cost: priced from its tokens when its model is known, and said to be an estimate; left unknown otherwise.
    note({ ...call, kind: 'reviewer', conversationId: 'conv-2', provider: 'claude', model: 'claude-sonnet-5-5', costUsd: null, costEstimated: false, ok: true })
    note({ ...call, kind: 'reviewer', conversationId: 'conv-2', provider: 'claude', model: 'a-model-nobody-priced', costUsd: null, costEstimated: false, ok: true })
    const priced = db.prepare("SELECT total_cost_usd, total_cost_usd_estimated FROM agent_invocations WHERE conversation_id = 'conv-2' ORDER BY rowid").all() as Array<{ total_cost_usd: number | null; total_cost_usd_estimated: number }>
    expect(priced[0]!.total_cost_usd).toBeGreaterThan(0)
    expect(priced[0]!.total_cost_usd_estimated).toBe(1)
    expect(priced[1]).toEqual({ total_cost_usd: null, total_cost_usd_estimated: 0 })
    db.prepare("DELETE FROM agent_invocations WHERE conversation_id = 'conv-2'").run()
    // A Spec defined without a mission has no conversation to sit under.
    note({ ...call, kind: 'reader', ok: true })
    const rows = db.prepare('SELECT conversation_id, project_id, provider, surface, model, status, started_at, finished_at, duration_ms, tokens_in, tokens_cache_read, total_cost_usd, total_cost_usd_estimated, origin FROM agent_invocations ORDER BY rowid').all()
    expect(rows).toEqual([
      { conversation_id: 'conv-1', project_id: 'p1', provider: 'codex', surface: 'spec-reader', model: 'm-1', status: 'success', started_at: '2026-12-19T10:00:00.000Z', finished_at: '2026-12-19T10:00:12.400Z', duration_ms: 12400, tokens_in: 1000, tokens_cache_read: 800, total_cost_usd: 0.02, total_cost_usd_estimated: 1, origin: 'system' },
      { conversation_id: 'conv-1', project_id: 'p1', provider: 'codex', surface: 'spec-review', model: 'm-1', status: 'failed', started_at: '2026-12-19T10:00:00.000Z', finished_at: '2026-12-19T10:00:12.400Z', duration_ms: 12400, tokens_in: 1000, tokens_cache_read: 800, total_cost_usd: 0.4, total_cost_usd_estimated: 0, origin: 'system' },
      expect.objectContaining({ conversation_id: null, surface: 'spec-reader' }),
    ])
    // What a rail spent counts them; its turns and its time worked are the agent's own.
    db.prepare("INSERT INTO agent_invocations (id, conversation_id, provider, surface, status, started_at, finished_at, duration_ms, total_cost_usd) VALUES ('t1', 'conv-1', 'codex', 'flow', 'success', '2026-12-19T10:01:00.000Z', '2026-12-19T10:06:00.000Z', 300000, 0.5)").run()
    const totals = db.prepare("SELECT COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN 1 ELSE 0 END), 0) AS turns, COALESCE(SUM(CASE WHEN surface IN ('agent-chat', 'flow') THEN duration_ms ELSE 0 END), 0) AS worked, SUM(total_cost_usd) AS spent FROM agent_invocations WHERE conversation_id = ? AND started_at >= ? AND finished_at IS NOT NULL").get('conv-1', '2026-12-19T00:00:00.000Z') as { turns: number; worked: number; spent: number }
    expect(totals.turns).toBe(1)
    expect(totals.worked).toBe(300000)
    expect(totals.spent).toBeCloseTo(0.92)
  })

  it('prices a review by how long its requests were, and at the standard rates when nobody says it', () => {
    const db = initDesktopDb(':memory:'), note = specModelCallRecorder(db, 'p1'), model = 'gpt-6.2-sol'
    const used = { tokens_in: 900_000, tokens_out: 4_000, tokens_cache_read: 600_000 }, reviewed = { ...call, kind: 'reviewer' as const, conversationId: 'conv-1', model, tokensIn: used.tokens_in, tokensOut: used.tokens_out, tokensCacheRead: used.tokens_cache_read, costUsd: null, costEstimated: false, ok: true }
    for (const usedTokens of [undefined, null, 60_000, 400_000]) note({ ...reviewed, ...(usedTokens === undefined ? {} : { context: { usedTokens, windowTokens: 1_050_000 } }) })
    const costs = (db.prepare('SELECT total_cost_usd AS cost FROM agent_invocations ORDER BY rowid').all() as Array<{ cost: number }>).map(({ cost }) => cost)
    // All its requests together are far past where the long price begins, and that says nothing of how long any was.
    const standard = estimateCostUsd('codex', model, used)!
    expect(costs.slice(0, 3)).toEqual([standard, standard, standard])
    expect(costs[3]).toBeCloseTo(estimateCostUsd('codex', model, { ...used, prompt_range: { first: 0, largest: 400_000 } })!, 10)
    expect(costs[3]).toBeGreaterThan(standard)
  })
})

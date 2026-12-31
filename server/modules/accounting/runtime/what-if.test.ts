import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { initDb, type DbInstance } from '../../../db'
import { initDesktopDb, recordAgentInvocation } from '../../../desktop-db'
import { createAgentConversation } from '../../agents/runtime/agent-store'
import { recordInvocation } from './ai-invocations'
import { clampDays, computeWhatIf, hasPricing, listPricedModels } from './what-if'

let db: DbInstance
let desktopDb: DbInstance
beforeEach(() => { db = initDb(':memory:'); desktopDb = initDesktopDb(':memory:') })
afterEach(() => { db.close(); desktopDb.close() })

const NOW = new Date('2026-10-25T12:00:00.000Z')
const day = (n: number) => new Date(NOW.getTime() - n * 86_400_000).toISOString()
const usage = { tokens_in: 1_000_000, tokens_out: 200_000, tokens_cache_read: 0, tokens_cache_create: 0 }

let agentSeq = 0
/** One agent turn (a mission or a Spec it builds) in the desktop ledger. */
function agentTurn(over: { conversation?: string; project?: string | null; provider?: string; model: string | null; at: string; cost?: number | null; usage?: Partial<typeof usage> | null }) {
  recordAgentInvocation(desktopDb, {
    id: `turn-${++agentSeq}`, conversation_id: over.conversation ?? 'c1', project_id: over.project === undefined ? 'p1' : over.project, provider: over.provider ?? 'claude',
    model: over.model, status: 'success', started_at: over.at, total_cost_usd: over.cost === undefined ? 1 : over.cost,
    ...(over.usage === null ? {} : { ...usage, ...over.usage }),
  })
}

function record(over: { provider?: string; model: string | null; at: string; cost?: number | null; usage?: Partial<typeof usage> }) {
  recordInvocation(db, {
    project_id: 'p1', provider: over.provider ?? 'claude', surface: 'loop', status: 'success', started_at: over.at,
    model: over.model, total_cost_usd: over.cost === undefined ? 1 : over.cost, ...usage, ...over.usage,
  })
}

describe('what-if pricing', () => {
  it('lists the models seen in the window with their rate-card status, newest window only', () => {
    record({ model: 'sonnet', at: day(2), cost: 3 })
    record({ model: 'sonnet', at: day(40), cost: 100 }) // outside 30 days
    record({ provider: 'local', model: 'qwen3-coder', at: day(1), cost: null })
    const overview = computeWhatIf(db, 'p1', 30, null, { now: NOW })
    expect(overview.result).toBeNull()
    expect(overview.sources).toEqual([
      expect.objectContaining({ provider: 'claude', model: 'sonnet', invocations: 1, recordedUsd: 3, priced: true }),
      expect.objectContaining({ provider: 'local', model: 'qwen3-coder', invocations: 1, recordedUsd: null, priced: false }),
    ])
    expect(overview.targets.length).toBe(listPricedModels().length)
  })

  it('re-prices recorded tokens on the other model; both sides are estimates and the delta is their difference', () => {
    record({ model: 'sonnet', at: day(3) })
    record({ model: 'sonnet', at: day(5) })
    const { result } = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW })
    // sonnet 2.00/10.00 per 1M: 1M in + 0.2M out = 2 + 2 = 4 per run; haiku 0.10/0.50: 0.1 + 0.1 = 0.2 per run.
    expect(result).toMatchObject({ invocations: 2, repriced: 2, skipped: 0, estimateCurrentUsd: 8, estimateWhatIfUsd: 0.4, deltaUsd: -7.6, noPricing: null })
    expect(result?.tokens).toEqual({ in: 2_000_000, out: 400_000, cacheRead: 0, cacheCreate: 0 })
    expect(result?.recordedUsd).toBe(2) // recorded cost is reported apart, never part of the delta
  })

  it('says there is no pricing instead of guessing', () => {
    record({ model: 'sonnet', at: day(1) })
    record({ provider: 'local', model: 'qwen3-coder', at: day(1), cost: null })
    const toUnknown = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'codex', model: 'gpt-9-imaginary' } }, { now: NOW }).result
    expect(toUnknown).toMatchObject({ estimateWhatIfUsd: null, deltaUsd: null, noPricing: { side: 'to', provider: 'codex', model: 'gpt-9-imaginary' } })
    const fromUnknown = computeWhatIf(db, 'p1', 30, { from: { provider: 'local', model: 'qwen3-coder' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW }).result
    expect(fromUnknown).toMatchObject({ estimateCurrentUsd: null, deltaUsd: null, noPricing: { side: 'from', model: 'qwen3-coder' } })
    expect(hasPricing({ provider: 'claude', model: 'claude-sonnet-5-5' })).toBe(true)
    expect(hasPricing({ provider: 'local', model: 'x' })).toBe(false)
  })

  it('skips invocations without token usage and keeps other projects out', () => {
    record({ model: 'sonnet', at: day(1) })
    record({ model: 'sonnet', at: day(1), usage: { tokens_in: 0, tokens_out: 0 } })
    recordInvocation(db, { project_id: 'other', provider: 'claude', surface: 'loop', status: 'success', started_at: day(1), model: 'sonnet', total_cost_usd: 50, ...usage })
    const { result } = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW })
    expect(result).toMatchObject({ invocations: 2, repriced: 1, skipped: 1, estimateCurrentUsd: 4, estimateWhatIfUsd: 0.2 })
  })

  it('never takes what a run adds up to for the size of its requests', () => {
    record({ provider: 'gemini', model: 'gemini-2.5-pro', at: day(1), usage: { tokens_in: 2_000_000, tokens_out: 0 } })
    const { result } = computeWhatIf(db, 'p1', 30, { from: { provider: 'gemini', model: 'gemini-2.5-pro' }, to: { provider: 'gemini', model: 'gemini-2.5-flash' } }, { now: NOW })
    // How long its requests were is not known: 1.25 per 1M, not the 2.50 of a prompt over 200k.
    expect(result?.estimateCurrentUsd).toBe(2.5)
  })

  it('applies a long-context tier to an agent turn by how full it left its context', () => {
    const conversation = createAgentConversation(desktopDb, { provider: 'claude', model: 'sonnet' }).id
    const measure = (turn: string, tokens: typeof usage, context: number, window: number) => desktopDb.prepare(`INSERT INTO agent_turn_costs (conversation_id, core_session_id, turn_id, seq, origin, status, outcome, started_at, completed_at,
      tokens_in, tokens_out, tokens_cache_read, tokens_cache_create, context_tokens, context_window) VALUES (?, 's1', ?, 1, 'user', 'completed', 'own', ?, ?, ?, ?, ?, ?, ?, ?)`)
      .run(conversation, turn, day(1), day(1), tokens.tokens_in, tokens.tokens_out, tokens.tokens_cache_read, tokens.tokens_cache_create, context, window)
    const long = { ...usage, tokens_in: 2_000_000 }
    agentTurn({ conversation, model: 'sonnet', at: day(1), usage: long })
    measure('long', long, 150_000, 1_000_000)
    // The last answer counts in the context: no prompt was longer than the window.
    agentTurn({ conversation, model: 'sonnet', at: day(1) })
    measure('short', usage, 100_400, 100_000)
    const { result } = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW, agentLedgerDb: desktopDb })
    // haiku: the first at its >100k tier (2M at 0.50 + 0.2M at 2.50 = 1.5), the second at 0.10/0.50 (0.2). sonnet has one price: 6 + 4.
    expect(result).toMatchObject({ repriced: 2, estimateCurrentUsd: 10, estimateWhatIfUsd: 1.7 })
  })

  it('re-prices the agent turns pinned to the project with its own invocations', () => {
    record({ model: 'sonnet', at: day(3) })
    agentTurn({ model: 'sonnet', at: day(2), cost: 5 })
    agentTurn({ model: 'sonnet', at: day(1), cost: 5 })
    agentTurn({ model: 'sonnet', at: day(1), project: 'other' }) // pinned elsewhere
    agentTurn({ model: 'sonnet', at: day(1), project: null }) // Home chat
    agentTurn({ model: 'sonnet', at: day(40) }) // outside the window
    const overview = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW, agentLedgerDb: desktopDb })
    expect(overview.agentLedger).toBe('included')
    expect(overview.sources).toEqual([expect.objectContaining({ provider: 'claude', model: 'sonnet', invocations: 3, agentInvocations: 2, recordedUsd: 11 })])
    expect(overview.result).toMatchObject({ invocations: 3, agentInvocations: 2, repriced: 3, skipped: 0, recordedUsd: 11, estimateCurrentUsd: 12, estimateWhatIfUsd: 0.6, deltaUsd: -11.4 })
  })

  it('counts agent turns it cannot re-price apart, never as zero', () => {
    agentTurn({ model: 'sonnet', at: day(1) })
    agentTurn({ model: 'sonnet', at: day(1), usage: null, cost: 2 }) // no recorded tokens
    agentTurn({ model: null, at: day(1), cost: 3 }) // no model
    record({ model: null, at: day(1), cost: 4 })
    const overview = computeWhatIf(db, 'p1', 30, { from: { provider: 'claude', model: 'sonnet' }, to: { provider: 'claude', model: 'haiku' } }, { now: NOW, agentLedgerDb: desktopDb })
    expect(overview.unattributed).toEqual({ invocations: 2, agentInvocations: 1, recordedUsd: 7 })
    expect(overview.result).toMatchObject({ invocations: 2, agentInvocations: 2, repriced: 1, skipped: 1, estimateCurrentUsd: 4, estimateWhatIfUsd: 0.2 })
  })

  it('says when the agent ledger was not read', () => {
    record({ model: 'sonnet', at: day(1) })
    expect(computeWhatIf(db, 'p1', 30, null, { now: NOW }).agentLedger).toBe('unavailable')
    const closed = initDesktopDb(':memory:')
    closed.close()
    const overview = computeWhatIf(db, 'p1', 30, null, { now: NOW, agentLedgerDb: closed })
    expect(overview.agentLedger).toBe('unavailable')
    expect(overview.sources).toEqual([expect.objectContaining({ invocations: 1, agentInvocations: 0 })])
  })

  it('clamps the window', () => {
    expect(clampDays('7')).toBe(7)
    expect(clampDays('0')).toBe(30)
    expect(clampDays('abc')).toBe(30)
    expect(clampDays('9999')).toBe(365)
  })
})

import { describe, it, expect, vi } from 'vitest'
import { finaliseInvocationResult } from './result-event'
import '../../../providers' // register claude+codex adapters
import { getAdapter } from '../../../providers/registry'
import type { AdapterEvent } from '../../../providers/types'

describe('finaliseInvocationResult (new adapter-aware API)', () => {
  it('fills missing provider duration from wall time without overwriting native duration', () => {
    const kimi = getAdapter('kimi')
    expect(finaliseInvocationResult(kimi, [], { durationMs: 321 }).result.duration_ms)
      .toBe(321)

    const claude = getAdapter('claude')
    const events: AdapterEvent[] = [{
      kind: 'result',
      payload: { type: 'result', duration_ms: 42 },
    }]
    expect(finaliseInvocationResult(claude, events, { durationMs: 999 }).result.duration_ms)
      .toBe(42)
  })

  it('claude: passes through native total_cost_usd, estimated=false', () => {
    const adapter = getAdapter('claude')
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'S1' },
      {
        kind: 'result',
        payload: {
          type: 'result',
          session_id: 'S1',
          total_cost_usd: 0.0123,
          num_turns: 1,
          model: 'claude-sonnet-4-6',
          usage: { input_tokens: 100, output_tokens: 50 },
        },
      },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBe(0.0123)
    expect(result.tokens_in).toBe(100)
    expect(result.tokens_out).toBe(50)
    expect(result.model).toBe('claude-sonnet-4-6')
  })

  it('codex: estimates cost from pricing table when model is in catalog', () => {
    const adapter = getAdapter('codex')
    // Use the parser to build the events array from a realistic JSONL fragment
    const lines = [
      '{"type":"thread.started","thread_id":"T1"}',
      '{"type":"item.completed","item":{"type":"agent_message","text":"hi"}}',
      '{"type":"turn.completed","usage":{"input_tokens":1000000,"output_tokens":500000,"cached_input_tokens":200000,"reasoning_output_tokens":0}}',
    ]
    const events = lines
      .map((l) => adapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const { result, estimated } = finaliseInvocationResult(adapter, events, {
      fallbackModel: 'gpt-5.4-mini',
    })
    expect(estimated).toBe(true)
    // codex:gpt-5.4-mini → input 0.25, output 2.00, cache_read 0.025 per 1M
    // input_tokens (1M) INCLUDES cached_input_tokens (200K), so fresh input = 800K.
    // cost = 800K*0.25 + 500K*2.00 + 200K*0.025 / 1M = 0.20 + 1.00 + 0.005 = 1.205
    expect(result.total_cost_usd).toBeCloseTo(1.205, 5)
    expect(result.model).toBe('gpt-5.4-mini')
    expect(result.tokens_in).toBe(1_000_000)
    expect(result.tokens_out).toBe(500_000)
    expect(result.tokens_cache_read).toBe(200_000)
    expect(result.session_id).toBe('T1')
  })

  it('codex: no estimation when model is not in pricing table', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'T' },
      {
        kind: 'result',
        payload: {
          type: 'turn.completed',
          usage: { input_tokens: 100, output_tokens: 50, cached_input_tokens: 0 },
        },
      },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events, {
      fallbackModel: 'gpt-99-future-model',
    })
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBeUndefined()
    expect(result.model).toBe('gpt-99-future-model')
    expect(result.tokens_in).toBe(100)
  })

  it('codex: warns once when a known model id has no pricing-table entry', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'result', payload: { type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 50 } } },
    ]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      finaliseInvocationResult(adapter, events, { fallbackModel: 'gpt-99-future-model' })
      expect(warn).toHaveBeenCalledTimes(1)
      expect(warn.mock.calls[0][0]).toContain('codex:gpt-99-future-model')
    } finally {
      warn.mockRestore()
    }
  })

  it('codex: does NOT warn when no model could be resolved (different failure mode)', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'result', payload: { type: 'turn.completed', usage: { input_tokens: 100, output_tokens: 50 } } },
    ]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      finaliseInvocationResult(adapter, events) // no fallbackModel → model undefined
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('codex: no estimation when no fallbackModel and adapter cannot derive', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'T' },
      {
        kind: 'result',
        payload: {
          type: 'turn.completed',
          usage: { input_tokens: 100, output_tokens: 50 },
        },
      },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(false)
    expect(result.model).toBeUndefined()
    expect(result.total_cost_usd).toBeUndefined()
  })

  it('codex: aborted turn with a priced model but EMPTY usage leaves cost NULL (no $0 estimate)', () => {
    // BUG-ANALYTICS-05: a codex turn that ends without a usage block (abort/
    // crash before turn.completed) must NOT estimate $0. With a known pricing
    // model the estimator would otherwise return the number 0 → persisted
    // total_cost_usd=0, estimated=1, diverging from the claude failed-row NULL.
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [{ kind: 'session-started', sessionId: 'T' }]
    const warn = vi.spyOn(console, 'warn').mockImplementation(() => {})
    try {
      const { result, estimated } = finaliseInvocationResult(adapter, events, {
        fallbackModel: 'gpt-5.4-mini', // a model that IS in PRICING
      })
      expect(estimated).toBe(false)
      expect(result.total_cost_usd).toBeUndefined()
      expect(result.model).toBe('gpt-5.4-mini')
      // No usage → no estimation attempt → no misleading "no rate-card" warn.
      expect(warn).not.toHaveBeenCalled()
    } finally {
      warn.mockRestore()
    }
  })

  it('codex: all-zero usage tokens with a priced model also leaves cost NULL', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      {
        kind: 'result',
        payload: { type: 'turn.completed', usage: { input_tokens: 0, output_tokens: 0, cached_input_tokens: 0 } },
      },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events, {
      fallbackModel: 'gpt-5.4-mini',
    })
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBeUndefined()
  })

  it('codex: bills reasoning tokens once, inside output_tokens', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'T' },
      {
        kind: 'result',
        payload: {
          type: 'turn.completed',
          usage: {
            input_tokens: 100,
            output_tokens: 10,
            reasoning_output_tokens: 5, // 5 of those 10
            cached_input_tokens: 20,
          },
        },
      },
    ]
    const { result } = finaliseInvocationResult(adapter, events, { fallbackModel: 'gpt-5.4-mini' })
    expect(result.tokens_out).toBe(10)
    // 80 fresh at 0.25, 20 cached at 0.025 and 10 out at 2.00 per 1M
    expect(result.total_cost_usd).toBeCloseTo((80 * 0.25 + 20 * 0.025 + 10 * 2) / 1e6, 12)
  })

  it('codex exec: only reports sums, so a run past 272K in all is priced at the standard rates', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'result', payload: { type: 'turn.completed', usage: { input_tokens: 400_000, cached_input_tokens: 300_000, output_tokens: 2_000 } } },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events, { fallbackModel: 'gpt-6.2-sol' })
    expect(result.prompt_range).toBeUndefined()
    expect(result.total_cost_usd).toBeCloseTo(0.2 + 0.03 + 0.02, 6)
    expect(estimated).toBe(true)
  })

  it('honours the estimator hook for testing', () => {
    const adapter = getAdapter('codex')
    const events: AdapterEvent[] = [
      { kind: 'result', payload: { type: 'turn.completed', usage: { input_tokens: 1, output_tokens: 1 } } },
    ]
    const estimator = () => 0.42
    const { result, estimated } = finaliseInvocationResult(adapter, events, {
      fallbackModel: 'gpt-5.4-mini',
      estimator,
    })
    expect(estimated).toBe(true)
    expect(result.total_cost_usd).toBe(0.42)
  })

  it('empty events array returns the adapter default + estimated=false', () => {
    const adapter = getAdapter('claude')
    const { result, estimated } = finaliseInvocationResult(adapter, [])
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBeUndefined()
  })

  it('claude: killed before result event ESTIMATES cost from aggregated assistant usage (CRIT-1)', () => {
    // A claude spawn interrupted before its terminal `result` frame carries
    // per-assistant-event usage only. finaliseInvocationResult must estimate its
    // cost from the rate card even though claude declares nativeCostUsd:true —
    // the native cost is simply ABSENT for this run.
    const adapter = getAdapter('claude')
    const lines = [
      '{"type":"system","subtype":"init","session_id":"S-KILL"}',
      '{"type":"assistant","message":{"id":"msg_1","model":"claude-sonnet-4-6","usage":{"input_tokens":1000,"output_tokens":200,"cache_read_input_tokens":500,"cache_creation_input_tokens":100},"content":[{"type":"text","text":"hi"}]}}',
    ]
    const events = lines
      .map((l) => adapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(true)
    // claude:sonnet → input 3.00, output 15.00, cache_read 0.30, cache_write 3.75
    // input billed as-is (Anthropic semantics): 1000*3 + 200*15 + 500*0.30 + 100*3.75 /1M
    // = 3000 + 3000 + 150 + 375 = 6525 → 0.006525
    expect(result.total_cost_usd).toBeCloseTo(0.006525, 8)
    expect(result.model).toBe('claude-sonnet-4-6')
    expect(result.tokens_in).toBe(1000)
    expect(result.tokens_out).toBe(200)
    expect(result.tokens_cache_read).toBe(500)
    expect(result.tokens_cache_create).toBe(100)
    expect(result.session_id).toBe('S-KILL')
  })

  it('claude: WITH a result event stays byte-identical — native cost passes through, estimated=false', () => {
    // The estimation branch must never fire when the terminal result carries a
    // native total_cost_usd, even if per-assistant usage was also captured.
    const adapter = getAdapter('claude')
    const lines = [
      '{"type":"assistant","message":{"id":"msg_1","model":"claude-sonnet-4-6","usage":{"input_tokens":1000,"output_tokens":200},"content":[{"type":"text","text":"hi"}]}}',
      '{"type":"result","session_id":"S1","total_cost_usd":0.0164211,"num_turns":1,"model":"claude-sonnet-4-6","usage":{"input_tokens":1000,"output_tokens":200,"cache_read_input_tokens":50,"cache_creation_input_tokens":10}}',
    ]
    const events = lines
      .map((l) => adapter.parseStreamLine(l))
      .filter((e): e is AdapterEvent => e !== null)
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBe(0.0164211)
    expect(result.tokens_in).toBe(1000)
    expect(result.tokens_cache_read).toBe(50)
    expect(result.tokens_cache_create).toBe(10)
  })

  it('claude: native cost of exactly 0 passes through as authoritative (estimated=false)', () => {
    // Native non-null cost — including a genuine numeric 0 — is authoritative and
    // is never overwritten by an estimate (refuted-#2 shape preserved).
    const adapter = getAdapter('claude')
    const events: AdapterEvent[] = [
      { kind: 'result', payload: { type: 'result', total_cost_usd: 0, usage: { input_tokens: 1000, output_tokens: 200 } } },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBe(0)
  })

  it('claude: killed run with NO usage anywhere leaves cost NULL (nothing to estimate)', () => {
    const adapter = getAdapter('claude')
    const events: AdapterEvent[] = [
      { kind: 'session-started', sessionId: 'S' },
      { kind: 'text-delta', text: 'partial' },
    ]
    const { result, estimated } = finaliseInvocationResult(adapter, events)
    expect(estimated).toBe(false)
    expect(result.total_cost_usd).toBeUndefined()
    expect(result.session_id).toBe('S')
  })
})

describe('finaliseNormalisedResult (Core session usage)', () => {
  it('applies the same estimation and null semantics as the event-based path', async () => {
    const { finaliseNormalisedResult } = await import('./result-event')
    const { getAdapter } = await import('../../../providers/registry')
    const codex = getAdapter('codex')
    // A billed cost passes through untouched.
    expect(finaliseNormalisedResult(codex, { total_cost_usd: 0.02, tokens_in: 10 }, { fallbackModel: 'gpt-5.6-luna' })).toEqual({ result: { total_cost_usd: 0.02, tokens_in: 10, model: 'gpt-5.6-luna' }, estimated: false })
    // No usage at all stays null, never an estimated zero.
    expect(finaliseNormalisedResult(codex, {}, { fallbackModel: 'gpt-5.6-luna', durationMs: 5 })).toEqual({ result: { model: 'gpt-5.6-luna', duration_ms: 5 }, estimated: false })
    // Tokens without a native cost are estimated exactly like extracted results.
    const viaEvents = finaliseNormalisedResult(codex, { tokens_in: 1000, tokens_out: 500, model: 'gpt-5.6-luna' })
    expect(viaEvents.result.tokens_in).toBe(1000)
    expect(typeof viaEvents.estimated).toBe('boolean')
  })

  it('prices the estimate by how long the requests were, and leaves a reported cost alone', async () => {
    const { finaliseNormalisedResult } = await import('./result-event')
    const { getAdapter } = await import('../../../providers/registry')
    const run = { tokens_in: 600_000, tokens_out: 10_000, model: 'gpt-6.2-sol' }
    const cost = (extra: object) => finaliseNormalisedResult(getAdapter('codex'), { ...run, ...extra }).result.total_cost_usd
    expect(cost({ prompt_range: { first: 280_000, largest: 320_000 } })).toBeCloseTo(2.4 + 0.15, 6)
    expect(cost({ prompt_range: { first: 20_000, largest: 60_000 } })).toBeCloseTo(1.2 + 0.1, 6)
    expect(cost({ prompt_range: { first: 280_000, largest: 320_000 }, total_cost_usd: 0.5 })).toBe(0.5)
  })
})

import { describe, it, expect } from 'vitest'
import { PRICING, estimateCostUsd, resolvePriceEntry } from './pricing'
// Import the providers barrel so claude+codex are registered for the helper-
// behind-adapter test cases below.
import '../../../providers'

/** A run of a single request with this prompt (cached tokens included). */
const oneRequest = (prompt: number) => ({ prompt_range: { first: prompt, largest: prompt } })

describe('pricing.PRICING — table sanity', () => {
  it('has at least one codex entry', () => {
    const codexKeys = Object.keys(PRICING).filter((k) => k.startsWith('codex:'))
    expect(codexKeys.length).toBeGreaterThan(0)
  })

  it('every entry has all four required fields with sane shapes', () => {
    for (const [key, entry] of Object.entries(PRICING)) {
      expect(entry.inputPer1M, `${key}.inputPer1M`).toBeGreaterThanOrEqual(0)
      expect(entry.outputPer1M, `${key}.outputPer1M`).toBeGreaterThanOrEqual(0)
      expect(entry.cacheReadPer1M, `${key}.cacheReadPer1M`).toBeGreaterThanOrEqual(0)
      expect(entry.lastReviewedAt, `${key}.lastReviewedAt`).toMatch(/^\d{4}-\d{2}-\d{2}$/)
    }
  })

  it('output prices are always >= input prices (per OpenAI rate card structure)', () => {
    for (const [key, entry] of Object.entries(PRICING)) {
      expect(entry.outputPer1M, `${key} output should be ≥ input`).toBeGreaterThanOrEqual(entry.inputPer1M)
    }
  })

  it('cache-read prices are always <= input prices (caching is a discount)', () => {
    for (const [key, entry] of Object.entries(PRICING)) {
      expect(entry.cacheReadPer1M, `${key} cache-read should be ≤ input`).toBeLessThanOrEqual(entry.inputPer1M)
    }
  })
})

describe('estimateCostUsd', () => {
  it('bills cached tokens at cache rate only: ((in-cache)*p_in + out*p_out + cache*p_cache) / 1M', () => {
    // codex:gpt-5.4-mini → input 0.25, output 2.00, cache_read 0.025
    const cost = estimateCostUsd('codex', 'gpt-5.4-mini', {
      tokens_in: 100_000,        // TOTAL prompt tokens (includes the cached subset)
      tokens_out: 50_000,
      tokens_cache_read: 20_000, // subset already inside tokens_in
    })
    // fresh input = 100000 - 20000 = 80000
    // 80000 * 0.25  / 1M = 0.020
    // 50000 * 2.00  / 1M = 0.100
    // 20000 * 0.025 / 1M = 0.0005
    // Total ≈ 0.1205  (NOT 0.1255 — the cached 20k is not charged at full input rate)
    expect(cost).toBeCloseTo(0.1205, 4)
  })

  it('does not double-charge cached tokens (cache subset billed once, at the cache rate)', () => {
    // All input is cached → input portion is 0; only the cache-read rate applies.
    const cost = estimateCostUsd('codex', 'gpt-5.4-mini', {
      tokens_in: 50_000,
      tokens_cache_read: 50_000,
    })
    // fresh input = 0; cache = 50000 * 0.025 / 1M = 0.00125
    expect(cost).toBeCloseTo(0.00125, 6)
  })

  it('clamps fresh input at 0 when reported cache subset exceeds the total (malformed payload)', () => {
    const cost = estimateCostUsd('codex', 'gpt-5.4-mini', {
      tokens_in: 10_000,
      tokens_cache_read: 30_000, // larger than tokens_in — must not go negative
    })
    // fresh input = max(0, 10000-30000) = 0; cache = 30000 * 0.025 / 1M = 0.00075
    expect(cost).toBeCloseTo(0.00075, 6)
  })

  it('returns null when usage is entirely empty (no billable usage to price)', () => {
    // BUG-ANALYTICS-05: an all-empty usage breakdown (e.g. a codex/gemini turn
    // aborted before its usage block) must price to NULL, not the number 0, so
    // failed non-native-cost rows stay NULL like the equivalent claude row.
    expect(estimateCostUsd('codex', 'gpt-5.4-mini', {})).toBeNull()
  })

  it('returns null when every token field is explicitly 0', () => {
    expect(
      estimateCostUsd('codex', 'gpt-5.4-mini', {
        tokens_in: 0,
        tokens_out: 0,
        tokens_cache_read: 0,
      }),
    ).toBeNull()
  })

  it('returns null when only non-billable cache_create tokens are present', () => {
    // cache_create is never billed, so a cache-create-only payload has no
    // billable usage → null (not 0).
    expect(estimateCostUsd('codex', 'gpt-5.4-mini', { tokens_cache_create: 500_000 })).toBeNull()
  })

  it('still prices when any single billable field is > 0', () => {
    expect(estimateCostUsd('codex', 'gpt-5.4-mini', { tokens_out: 1 })).toBeGreaterThan(0)
  })

  it('treats missing usage fields as zero', () => {
    const cost = estimateCostUsd('codex', 'gpt-5.4-mini', { tokens_in: 1_000_000 })
    // 1M * 0.25 / 1M = 0.25 USD, no output or cache
    expect(cost).toBeCloseTo(0.25, 6)
  })

  it('ignores tokens_cache_create silently (no separate tier modelled)', () => {
    const withCacheCreate = estimateCostUsd('codex', 'gpt-5.4-mini', {
      tokens_in: 1_000_000,
      tokens_cache_create: 500_000,
    })
    const withoutCacheCreate = estimateCostUsd('codex', 'gpt-5.4-mini', {
      tokens_in: 1_000_000,
    })
    expect(withCacheCreate).toBe(withoutCacheCreate)
  })

  it('prices the GPT-5.6 family at the 2026-12-22 rate cards and never bills cache creation', () => {
    // Sol: $5 in / $30 out / $0.50 cache-read per 1M. The Codex adapter
    // reports no cache-creation tokens and no write tier is modelled, so a
    // cache-create figure (if one ever arrived) is ignored.
    const sol = estimateCostUsd('codex', 'gpt-5.6-sol', {
      tokens_in: 250_000,
      tokens_out: 25_000,
      tokens_cache_read: 100_000, // subset of tokens_in (OpenAI semantics)
      tokens_cache_create: 50_000,
    })
    // fresh input 150k*$5 + cache-read 100k*$0.50 + out 25k*$30
    expect(sol).toBeCloseTo(0.75 + 0.05 + 0.75, 6)
    // Luna: $0.20 / $1.20 — cheapest 5.6 tier still prices.
    const luna = estimateCostUsd('codex', 'gpt-5.6-luna', { tokens_in: 200_000 })
    expect(luna).toBeCloseTo(0.04, 6)
    expect(estimateCostUsd('codex', 'gpt-5.6-terra', { tokens_in: 200_000 })).toBeCloseTo(0.4, 6)
  })

  it('prices the GPT-6 family at the 2026-12-22 standard-tier rate cards', () => {
    const cases: Array<[string, number, number]> = [
      // model, $/1M input, $/1M output
      ['gpt-6.1-sol', 2.0, 10.0],
      ['gpt-6.1-terra', 1.0, 5.0],
      ['gpt-6-astra', 10.0, 50.0],
      ['gpt-6.2-astra', 8.0, 40.0],
      ['gpt-6.3-astra', 8.0, 40.0],
      ['gpt-6-sol', 2.0, 10.0],
      ['gpt-6-luna', 0.1, 0.5],
    ]
    for (const [model, inp, out] of cases) {
      expect(estimateCostUsd('codex', model, { tokens_in: 200_000, tokens_out: 200_000 })).toBeCloseTo((inp + out) * 0.2, 6)
    }
    // Cached input is a subset of tokens_in: Astra 100k of 200k cached at $1.00.
    expect(estimateCostUsd('codex', 'gpt-6-astra', { tokens_in: 200_000, tokens_cache_read: 100_000 })).toBeCloseTo(1.0 + 0.1, 6)
    expect(estimateCostUsd('codex', 'gpt-6.3-astra', { tokens_in: 200_000, tokens_cache_read: 200_000 })).toBeCloseTo(0.08, 6)
    expect(estimateCostUsd('codex', 'gpt-6.3-astra', { tokens_in: 300_000, tokens_out: 100_000, ...oneRequest(300_000) })).toBeCloseTo(4.8 + 6, 6)
    expect(estimateCostUsd('codex', 'gpt-6-sol', { tokens_in: 200_000, tokens_cache_read: 200_000 })).toBeCloseTo(0.04, 6)
  })

  it('re-rates the whole Codex request above the 272K long-context threshold', () => {
    expect(estimateCostUsd('codex', 'gpt-6.1-sol', { tokens_in: 272_000, tokens_out: 100_000, ...oneRequest(272_000) })).toBeCloseTo(0.544 + 1.0, 6)
    expect(estimateCostUsd('codex', 'gpt-6.1-sol', { tokens_in: 272_001, tokens_out: 100_000, ...oneRequest(272_001) })).toBeCloseTo(272_001 * 4 / 1e6 + 1.5, 6)
    expect(estimateCostUsd('codex', 'gpt-6-luna', { tokens_in: 300_000, tokens_cache_read: 100_000, tokens_out: 100_000, ...oneRequest(300_000) })).toBeCloseTo(0.04 + 0.002 + 0.075, 6)
  })

  it('returns null when model is null', () => {
    expect(estimateCostUsd('codex', null, { tokens_in: 100 })).toBeNull()
  })

  it('returns null when model is undefined', () => {
    expect(estimateCostUsd('codex', undefined, { tokens_in: 100 })).toBeNull()
  })

  it('returns null when model is empty string', () => {
    expect(estimateCostUsd('codex', '', { tokens_in: 100 })).toBeNull()
  })

  it('returns null for unknown providerId', () => {
    expect(estimateCostUsd('ghost', 'gpt-5.4-mini', { tokens_in: 100 })).toBeNull()
  })

  it('returns null for unknown model under a known provider', () => {
    expect(estimateCostUsd('codex', 'gpt-99-future', { tokens_in: 100 })).toBeNull()
  })

  it('computes deterministic cost for each table entry', () => {
    const tokens_in = 1_500_000       // 1M fresh + 500k cached (default semantics)
    const tokens_out = 1_000_000
    const tokens_cache_read = 500_000 // subset of tokens_in under default semantics
    for (const [key, entry] of Object.entries(PRICING)) {
      const [providerId, model] = key.split(':')
      // Mirror estimateCostUsd's own branching so the property holds across the
      // semantics in the table: default OpenAI/Google (input includes cache
      // reads), claude (input billed as-is, inputIncludesCacheReads:false), and
      // the long-context tier of the entries that have one (a single request).
      const freshInput =
        entry.inputIncludesCacheReads === false
          ? tokens_in
          : Math.max(0, tokens_in - tokens_cache_read)
      for (const rates of entry.longContext ? [entry, entry.longContext] : [entry]) {
        const cost = estimateCostUsd(providerId!, model!, { tokens_in, tokens_out, tokens_cache_read, ...(rates === entry ? {} : oneRequest(tokens_in)) })
        const expected =
          (freshInput * rates.inputPer1M +
            tokens_out * rates.outputPer1M +
            tokens_cache_read * rates.cacheReadPer1M) /
          1_000_000
        expect(cost, key).toBeCloseTo(expected, 6)
      }
    }
  })
})

describe('estimateCostUsd — a run of many requests', () => {
  // Recorded Codex turns (gpt-6.2-sol, codex-cli 0.177.4): what their requests add up to, and the first and the largest prompt.
  const recorded = [
    { turn: 'a build, 60 requests', tokens_in: 4_087_850, tokens_cache_read: 4_008_752, tokens_out: 31_265, prompt_range: { first: 16_615, largest: 89_855 }, usd: 0.871721 },
    { turn: 'a correction in a thread that was open, 10 requests', tokens_in: 593_131, tokens_cache_read: 583_068, tokens_out: 2_945, prompt_range: { first: 53_226, largest: 62_912 }, usd: 0.107883 },
    { turn: 'a review, 10 requests', tokens_in: 497_321, tokens_cache_read: 448_583, tokens_out: 5_042, prompt_range: { first: 31_435, largest: 59_975 }, usd: 0.192754 },
  ]

  it.each(recorded)('prices $turn at the standard rates: together they pass 272K, none of them does', (run) => {
    // Fresh input at $2, cached at $0.10 and output at $10 per 1M.
    expect(estimateCostUsd('codex', 'gpt-6.2-sol', run)).toBeCloseTo(run.usd, 6)
  })

  it('never takes the sums for the size of a request when that is not known', () => {
    const usage = { tokens_in: 4_087_850, tokens_cache_read: 4_008_752, tokens_out: 31_265 }
    expect(estimateCostUsd('codex', 'gpt-6.2-sol', usage)).toBeCloseTo(0.871721, 6)
    expect(estimateCostUsd('gemini', 'gemini-2.5-pro', { tokens_in: 900_000 })).toBeCloseTo(900_000 * 1.25 / 1e6, 6)
    expect(estimateCostUsd('claude', 'haiku', { tokens_in: 10, tokens_cache_read: 900_000 })).toBeCloseTo(0.000001 + 0.009, 6)
  })

  it('prices the whole run at the long tier when it started past the threshold', () => {
    const usage = { tokens_in: 3_000_000, tokens_cache_read: 2_900_000, tokens_out: 10_000 }
    expect(estimateCostUsd('codex', 'gpt-6.2-sol', { ...usage, prompt_range: { first: 280_000, largest: 320_000 } })).toBeCloseTo(0.4 + 0.58 + 0.15, 6)
  })

  it('charges the run that crosses the threshold for the part of its growth past it, with no jump at the line', () => {
    const usage = { tokens_in: 3_000_000, tokens_cache_read: 2_900_000, tokens_out: 10_000 }
    const upTo = (largest: number) => estimateCostUsd('codex', 'gpt-6.2-sol', { ...usage, prompt_range: { first: 172_000, largest } })!
    const standard = 0.2 + 0.29 + 0.1, long = 0.4 + 0.58 + 0.15
    expect(upTo(272_000)).toBeCloseTo(standard, 6)
    expect(upTo(272_001)).toBeCloseTo(standard, 4)
    expect(upTo(372_000)).toBeCloseTo((standard + long) / 2, 6)
    expect(upTo(472_000)).toBeCloseTo(standard + (long - standard) * 2 / 3, 6)
  })
})

describe('estimateCostUsd — claude cache-write tier + Anthropic usage semantics (CRIT-1 / refuted-#3)', () => {
  it('bills tokens_cache_create at cacheWritePer1M (1.25x input) for claude', () => {
    // Sonnet 5.6: input 2.00, output 10.00, cache_read 0.10, cache_write 2.50
    const cost = estimateCostUsd('claude', 'sonnet', { tokens_cache_create: 1_000_000 })
    // Only cache-write tokens present → 1M * 2.50 / 1M = 2.50
    expect(cost).toBeCloseTo(2.5, 6)
  })

  it('cache-create-only payload IS billable for claude (opposite of codex/gemini null)', () => {
    // For providers WITHOUT a cache-write tier a cache-create-only payload
    // prices to null; claude models a cache-write tier so it must price > 0.
    expect(estimateCostUsd('claude', 'opus', { tokens_cache_create: 500_000 })).toBeGreaterThan(0)
  })

  it('bills input as-is under Anthropic semantics (does NOT subtract cache reads)', () => {
    // claude:sonnet inputIncludesCacheReads:false → input_tokens EXCLUDES cache
    // reads, so tokens_in is billed whole and cache reads add on top.
    const cost = estimateCostUsd('claude', 'sonnet', {
      tokens_in: 1_000_000,
      tokens_cache_read: 1_000_000,
    })
    // 1M * 2.00 input + 1M * 0.10 cache read = 2.10
    expect(cost).toBeCloseTo(2.1, 6)
  })

  it('sums input + output + cache-read + cache-write for a full claude breakdown', () => {
    const cost = estimateCostUsd('claude', 'sonnet', {
      tokens_in: 100_000,
      tokens_out: 20_000,
      tokens_cache_read: 500_000,
      tokens_cache_create: 40_000,
    })
    // 100k*2.00 + 20k*10.00 + 500k*0.10 + 40k*2.50 all /1M = 0.55
    expect(cost).toBeCloseTo(0.55, 6)
  })

  it('preserves historical Sonnet estimates when upgrading the alias', () => {
    const viaFull = estimateCostUsd('claude', 'claude-sonnet-4-6', { tokens_in: 1_000_000 })
    const viaAlias = estimateCostUsd('claude', 'sonnet', { tokens_in: 1_000_000 })
    expect(viaAlias).toBeCloseTo(2.0, 6)
    expect(estimateCostUsd('claude', 'claude-sonnet-5-6', { tokens_in: 1_000_000 })).toBe(viaAlias)
    expect(estimateCostUsd('claude', 'claude-sonnet-5-5', { tokens_in: 1_000_000 })).toBe(viaAlias)
    expect(viaFull).toBeCloseTo(3.0, 6)
  })

  it('prices the Claude lineup at the 2026-12-22 rate cards (legacy ids keep their own card)', () => {
    const cr = (m: string) => estimateCostUsd('claude', m, { tokens_cache_read: 1_000_000 })
    expect(cr('fable')).toBeCloseTo(0.2, 6)
    expect(cr('claude-fable-5-2')).toBeCloseTo(0.2, 6)
    expect(cr('claude-fable-5-1')).toBeCloseTo(0.25, 6)
    expect(cr('claude-fable-5')).toBeCloseTo(1.0, 6)
    expect(cr('claude-sonnet-5-6')).toBeCloseTo(0.1, 6)
    expect(cr('claude-sonnet-5-5')).toBeCloseTo(0.1, 6)
    expect(cr('claude-sonnet-5')).toBeCloseTo(0.2, 6)
    expect(cr('claude-opus-5-6')).toBeCloseTo(0.2, 6)
    expect(cr('claude-opus-5-5')).toBeCloseTo(0.2, 6)
    expect(cr('claude-opus-5')).toBeCloseTo(0.5, 6)
    const io = (m: string) => estimateCostUsd('claude', m, { tokens_in: 1_000_000, tokens_out: 1_000_000 })
    expect(io('claude-sonnet-5')).toBeCloseTo(12, 6)
    expect(io('claude-sonnet-4-6')).toBeCloseTo(18, 6)
    expect(io('claude-haiku-4-5-20251001')).toBeCloseTo(6, 6)
    expect(io('fable')).toBeCloseTo(48, 6)
    expect(io('claude-fable-5-2')).toBeCloseTo(48, 6)
    expect(io('claude-fable-5-1')).toBeCloseTo(60, 6)
    expect(estimateCostUsd('claude', 'fable', { tokens_cache_create: 1_000_000 })).toBeCloseTo(10, 6)
  })

  it('bills a Haiku 5.5 request at the >100K-prompt tier, cache writes included', () => {
    // 100K prompt exactly: base tier 0.10 / 0.50.
    expect(estimateCostUsd('claude', 'haiku', { tokens_in: 100_000, tokens_out: 100_000, ...oneRequest(100_000) })).toBeCloseTo(0.01 + 0.05, 6)
    // tokens_in alone is small, but input + cache read + cache write = 110K > 100K
    // => whole request at 0.50 in / 2.50 out / 0.05 read / 0.625 write.
    const cost = estimateCostUsd('claude', 'claude-haiku-5-5', {
      tokens_in: 10_000, tokens_out: 10_000, tokens_cache_read: 90_000, tokens_cache_create: 10_000, ...oneRequest(110_000),
    })
    expect(cost).toBeCloseTo(0.005 + 0.025 + 0.0045 + 0.00625, 6)
  })
})

describe('estimateCostUsd — Gemini Pro long-context threshold tier (LOW-5)', () => {
  it('uses base rates at/below the 200k threshold', () => {
    const cost = estimateCostUsd('gemini', 'gemini-3.1-pro-preview', { tokens_in: 200_000, ...oneRequest(200_000) })
    // base input 2.00 → 200k * 2.00 / 1M = 0.40
    expect(cost).toBeCloseTo(0.4, 6)
  })

  it('re-rates the WHOLE request at long-context rates above the threshold', () => {
    const cost = estimateCostUsd('gemini', 'gemini-3.1-pro-preview', { tokens_in: 200_001, ...oneRequest(200_001) })
    // 200_001 > 200k → longContext input 4.00 over the ENTIRE prompt (not just the excess)
    expect(cost).toBeCloseTo((200_001 * 4.0) / 1_000_000, 6)
  })

  it('applies long-context output + cache-read tiers together on a large prompt', () => {
    const cost = estimateCostUsd('gemini', 'gemini-3.1-pro-preview', {
      tokens_in: 500_000,
      tokens_out: 100_000,
      tokens_cache_read: 100_000,
      ...oneRequest(500_000),
    })
    // >200k → longContext: input 4.00 / output 18.00 / cache_read 0.40
    // fresh input = 500k - 100k = 400k (default gemini semantics)
    // 400k*4.00 + 100k*18.00 + 100k*0.40 /1M = 1.60 + 1.80 + 0.04 = 3.44
    expect(cost).toBeCloseTo(3.44, 6)
  })

  it('flat (non-long-context) gemini models never switch tiers', () => {
    const cost = estimateCostUsd('gemini', 'gemini-3.5-flash', { tokens_in: 5_000_000, ...oneRequest(5_000_000) })
    // no longContext entry → base input 1.50 regardless of size
    expect(cost).toBeCloseTo((5_000_000 * 1.5) / 1_000_000, 6)
  })
})

describe('Opus 5.6 and 5.5 pricing', () => {
  it.each(['opus', 'claude-opus-5-6', 'claude-opus-5-5'])('prices %s with independent cache rates', model => {
    expect(estimateCostUsd('claude', model, { tokens_in: 1_000_000, tokens_out: 1_000_000, tokens_cache_read: 1_000_000, tokens_cache_create: 1_000_000 })).toBeCloseTo(29.2)
  })
  it.each(['claude-opus-5', 'claude-opus-4-8'])('preserves historical estimates for %s', model => {
    expect(estimateCostUsd('claude', model, { tokens_in: 1_000_000, tokens_out: 1_000_000 })).toBe(30)
  })
})

describe('estimateCostUsd — ceiling (cost attribution)', () => {
  const turn = { tokens_in: 12, tokens_out: 1588, tokens_cache_read: 732633, tokens_cache_create: 185202 }
  it('prices Anthropic cache writes at the 1-hour tier (2x input), matching a Core turn Claude Code reported', () => {
    // Reported by the claude CLI for this Opus 5.5 turn: $1.6599506.
    expect(estimateCostUsd('claude', 'claude-opus-5-5', turn, { ceiling: true })).toBeCloseTo(1.6599506, 7)
    expect(estimateCostUsd('claude', 'claude-opus-5-5', turn)).toBeCloseTo(1.1043446, 7)
  })
  it('leaves providers without a cache-write tier unchanged', () => {
    const usage = { tokens_in: 1000, tokens_out: 100, tokens_cache_read: 400, tokens_cache_create: 50 }
    expect(estimateCostUsd('codex', 'gpt-6.1-sol', usage, { ceiling: true })).toBe(estimateCostUsd('codex', 'gpt-6.1-sol', usage))
  })
  it('takes the long-context tier when the sums pass its threshold, cached tokens included: some request may have', () => {
    const usage = { tokens_in: 10_000, tokens_out: 10_000, tokens_cache_read: 90_000, tokens_cache_create: 10_000 }
    // 110K in all: 0.50 in / 2.50 out / 0.05 read, and writes at twice the input rate.
    expect(estimateCostUsd('claude', 'haiku', usage, { ceiling: true })).toBeCloseTo(0.005 + 0.025 + 0.0045 + 0.01, 6)
    expect(estimateCostUsd('claude', 'haiku', { ...usage, tokens_cache_read: 80_000 }, { ceiling: true })).toBeCloseTo(0.001 + 0.005 + 0.0008 + 0.002, 6)
  })
})

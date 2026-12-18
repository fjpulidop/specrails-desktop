import { describe, expect, it } from 'vitest'

import { NO_TOKENS, addTokens, allTokens, contextLevel, contextPercentOf, hasTokens, normalizeTokens, parseTokenCounts, processedTokens, unitemizedTokens } from './agent-usage'

const t = (inputTokens: number | null, cacheReadTokens: number | null, cacheWriteTokens: number | null, outputTokens: number | null) => ({ inputTokens, cacheReadTokens, cacheWriteTokens, outputTokens })

describe('tokens by kind', () => {
  it('sums by kind, a kind staying unknown only when every part is', () => {
    expect(addTokens(t(1, null, 3, null), t(2, null, null, null), null)).toEqual(t(3, null, 3, null))
    expect(addTokens()).toEqual(NO_TOKENS)
    expect(hasTokens(NO_TOKENS)).toBe(false)
    expect(hasTokens(t(0, null, null, null))).toBe(true)
  })

  it('headlines the work beyond cache reads, and counts everything apart', () => {
    expect(processedTokens(t(10, 1_000, 100, 5))).toBe(115)
    expect(processedTokens(t(null, 1_000, null, null))).toBeNull()
    expect(allTokens(t(10, 1_000, 100, 5))).toBe(1_115)
    expect(allTokens(NO_TOKENS)).toBeNull()
  })

  it('takes cached input out of a provider that counts it inside input, never below zero', () => {
    expect(normalizeTokens({ inputTokens: 80_714, cacheReadTokens: 74_240, outputTokens: 168 }, true)).toEqual(t(6_474, 74_240, null, 168))
    expect(normalizeTokens({ inputTokens: 18, cacheReadTokens: 53_117, cacheWriteTokens: 10_073, outputTokens: 360 }, false)).toEqual(t(18, 53_117, 10_073, 360))
    expect(normalizeTokens({ inputTokens: 5, cacheReadTokens: 9 }, true).inputTokens).toBe(0)
    expect(normalizeTokens({ inputTokens: -1, cacheReadTokens: Number.NaN }, true)).toEqual(NO_TOKENS)
  })

  it('validates stored counts', () => {
    expect(parseTokenCounts({ inputTokens: 44, cacheReadTokens: 88_370, cacheWriteTokens: 23_336, outputTokens: null })).toEqual(t(44, 88_370, 23_336, null))
    expect(parseTokenCounts({ inputTokens: 'x' })).toBeNull()
    expect(parseTokenCounts(null)).toBeNull()
  })
})

describe('what a provider never itemized', () => {
  it('is the total minus the main agent and the itemized sub-agents, by kind', () => {
    expect(unitemizedTokens(t(82, 206_925, 34_540, 1_501), t(38, 118_555, 11_204, 650), t(44, 88_370, 23_336, null))).toEqual(t(0, 0, 0, 851))
  })

  it('is never negative (a live sub-agent itemized before its turn closed) and unknown where the total is', () => {
    expect(unitemizedTokens(t(10, null, 5, 5), t(8, 1, 1, 1), t(9, 0, 0, null))).toEqual(t(0, null, 4, 4))
  })
})

describe('context levels', () => {
  it('warns at 75% and is at risk at 90%, like the composer ring', () => {
    expect(contextLevel(74)).toBe('normal')
    expect(contextLevel(75)).toBe('warning')
    expect(contextLevel(90)).toBe('danger')
    expect(contextLevel(null)).toBe('unknown')
    expect(contextPercentOf(184_000, 200_000)).toBe(92)
    expect(contextPercentOf(1, 0)).toBeNull()
    expect(contextPercentOf(null, 200_000)).toBeNull()
  })
})

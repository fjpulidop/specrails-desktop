import { describe, expect, it } from 'vitest'
import { attributeTurnCost, countCompactions, replyLatencies, toMicros } from './cost-attribution'

describe('attributeTurnCost', () => {
  const windows = [
    { subagentId: 'a', tokens: 300, calls: 3 },
    { subagentId: 'b', tokens: 100, calls: 1 },
  ]

  it('carves the residual the main thread cannot have spent, by reported tokens, summing exactly to the reported cost', () => {
    const result = attributeTurnCost({ reportedCostUsd: 108.1475028, costEstimated: false, ownCeilingUsd: 18.52532, windows })
    expect(result.outcome).toBe('carved')
    expect(result.ownMicros).toBe(toMicros(18.52532))
    expect(result.shares.map((share) => share.micros)).toEqual([67_216_637, 22_405_546])
    expect(result.ownMicros! + result.shares.reduce((sum, share) => sum + share.micros, 0)).toBe(result.reportedMicros)
    expect(result.settlesWindow).toBe(true)
  })

  it('keeps the whole cost on the turn when nothing can be carved', () => {
    expect(attributeTurnCost({ reportedCostUsd: 1.66, costEstimated: false, ownCeilingUsd: 1.66, windows: [] })).toMatchObject({ outcome: 'no-subagents', ownMicros: 1_660_000, shares: [], settlesWindow: true })
    expect(attributeTurnCost({ reportedCostUsd: 1.66, costEstimated: false, ownCeilingUsd: 1.7, windows })).toMatchObject({ outcome: 'no-residual', ownMicros: 1_660_000, shares: [] })
    expect(attributeTurnCost({ reportedCostUsd: 1.66, costEstimated: false, ownCeilingUsd: null, windows })).toMatchObject({ outcome: 'unpriced', ownMicros: 1_660_000, shares: [] })
    expect(attributeTurnCost({ reportedCostUsd: 1.66, costEstimated: true, ownCeilingUsd: 0.1, windows })).toMatchObject({ outcome: 'estimated', ownMicros: 1_660_000, shares: [] })
    expect(attributeTurnCost({ reportedCostUsd: 1, costEstimated: false, ownCeilingUsd: 0.5, windows: [{ subagentId: 'idle', tokens: 0, calls: 0 }] })).toMatchObject({ outcome: 'no-subagents', shares: [] })
  })

  it('leaves the window open when the provider reported no cost (the next priced turn carries it)', () => {
    expect(attributeTurnCost({ reportedCostUsd: null, costEstimated: false, ownCeilingUsd: null, windows })).toEqual({ outcome: 'unreported', reportedMicros: null, ownMicros: null, shares: [], settlesWindow: false })
  })

  it('splits evenly when the sub-agents reported calls but no size', () => {
    const result = attributeTurnCost({ reportedCostUsd: 0.000003, costEstimated: false, ownCeilingUsd: 0, windows: [{ subagentId: 'a', tokens: 0, calls: 1 }, { subagentId: 'b', tokens: 0, calls: 2 }] })
    expect(result.shares.map((share) => share.micros)).toEqual([2, 1])
  })
})

describe('replyLatencies', () => {
  it('pairs every waiting user message with the next reply of a user turn', () => {
    const at = (s: number) => s * 1000
    expect(replyLatencies([
      { role: 'user', origin: null, atMs: at(0) },
      { role: 'assistant', origin: 'user', atMs: at(10) },
      { role: 'user', origin: null, atMs: at(20) },
      { role: 'user', origin: null, atMs: at(25) },
      { role: 'assistant', origin: 'subagent', atMs: at(30) },
      { role: 'system', origin: null, atMs: at(31) },
      { role: 'assistant', origin: null, atMs: at(45) },
      { role: 'user', origin: null, atMs: at(50) },
    ])).toEqual([10_000, 25_000, 20_000])
  })
})

describe('countCompactions', () => {
  it('counts Core flags and detects a shrunken context per session', () => {
    expect(countCompactions([
      { coreSessionId: 's', contextTokens: 180_000, compacted: null },
      { coreSessionId: 's', contextTokens: 95_000, compacted: null },
      { coreSessionId: 'other', contextTokens: 20_000, compacted: null },
      { coreSessionId: 's', contextTokens: 120_000, compacted: null },
      { coreSessionId: 's', contextTokens: 30_000, compacted: true },
      { coreSessionId: 's', contextTokens: 10_000, compacted: false },
      { coreSessionId: 's', contextTokens: null, compacted: null },
    ])).toEqual({ reported: 1, detected: 1 })
  })
})

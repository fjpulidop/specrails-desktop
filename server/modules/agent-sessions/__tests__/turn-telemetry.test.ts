import { describe, expect, it } from 'vitest'
import { CONTEXT_DELEGATE_PERCENT, buildTurnTelemetryLine, formatElapsed } from '../domain/turn-telemetry'

describe('turn telemetry line', () => {
  const now = '2026-12-12T10:30:00.000Z'

  it('is compact and carries elapsed turn time, mission cost, context and live sub-agents', () => {
    const line = buildTurnTelemetryLine({
      now,
      turnStartedAt: '2026-12-12T10:17:56.000Z',
      missionCostUsd: 41.2,
      contextTokens: 126_000,
      contextWindowTokens: 200_000,
      liveSubagents: 2,
    })
    expect(line).toBe('Telemetry: turn 12m 4s | mission $41.20 | context 63% (126k/200k) over half: delegate | sub-agents 2 live')
    expect(line!.length).toBeLessThan(120)
  })

  it('omits what is unknown and returns null when nothing is', () => {
    expect(buildTurnTelemetryLine({ now })).toBeNull()
    expect(buildTurnTelemetryLine({ now, missionCostUsd: null, contextPercent: null, liveSubagents: 0 })).toBeNull()
    expect(buildTurnTelemetryLine({ now, contextPercent: 12 })).toBe('Telemetry: context 12%')
    expect(buildTurnTelemetryLine({ now, missionCostUsd: 0.4, costEstimated: true })).toBe('Telemetry: mission ~$0.40')
  })

  it('tells the agent to delegate from half of the context window', () => {
    expect(buildTurnTelemetryLine({ now, contextPercent: CONTEXT_DELEGATE_PERCENT - 1 })).not.toContain('delegate')
    expect(buildTurnTelemetryLine({ now, contextPercent: CONTEXT_DELEGATE_PERCENT })).toContain('over half: delegate')
    expect(buildTurnTelemetryLine({ now, contextTokens: 1_500_000, contextWindowTokens: 2_000_000 })).toBe('Telemetry: context 75% (1.5M/2M) over half: delegate')
  })

  it('formats elapsed time like a person reads it', () => {
    expect(formatElapsed(45_000)).toBe('45s')
    expect(formatElapsed(724_000)).toBe('12m 4s')
    expect(formatElapsed(3 * 3_600_000 + 2 * 60_000)).toBe('3h 2m')
    expect(formatElapsed(-5)).toBe('0s')
  })

  it('ignores invalid timestamps and negative costs', () => {
    expect(buildTurnTelemetryLine({ now, turnStartedAt: 'not a date' })).toBeNull()
    expect(buildTurnTelemetryLine({ now, missionCostUsd: -1 })).toBeNull()
  })
})

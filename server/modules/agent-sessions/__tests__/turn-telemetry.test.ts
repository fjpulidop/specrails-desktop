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
    expect(line).toBe('Telemetry: turn 12m | mission $41 | context 60% of 200k over half: delegate | sub-agents 2 live')
    expect(line!.length).toBeLessThan(120)
  })

  it('rounds the volatile values so consecutive turns repeat the same bytes (prompt caching)', () => {
    const at = (minutes: number, cost: number, used: number) => buildTurnTelemetryLine({ now, turnStartedAt: new Date(Date.parse(now) - minutes * 60_000 - 17_000), missionCostUsd: cost, contextTokens: used, contextWindowTokens: 200_000 })
    expect(at(12, 41.2, 126_000)).toBe(at(12, 41.4, 128_000))
    expect(buildTurnTelemetryLine({ now, turnStartedAt: new Date(Date.parse(now) - 40_000) })).toBe('Telemetry: turn <1m')
    expect(buildTurnTelemetryLine({ now, turnStartedAt: new Date(Date.parse(now) - 3 * 3_600_000 - 2 * 60_000) })).toBe('Telemetry: turn 3h 2m')
    expect(buildTurnTelemetryLine({ now, missionCostUsd: 0.414 })).toBe('Telemetry: mission $0.41')
    expect(buildTurnTelemetryLine({ now, missionCostUsd: 3.24 })).toBe('Telemetry: mission $3.2')
    expect(buildTurnTelemetryLine({ now, missionCostUsd: 41.6 })).toBe('Telemetry: mission $42')
  })

  it('omits what is unknown and returns null when nothing is', () => {
    expect(buildTurnTelemetryLine({ now })).toBeNull()
    expect(buildTurnTelemetryLine({ now, missionCostUsd: null, contextPercent: null, liveSubagents: 0 })).toBeNull()
    expect(buildTurnTelemetryLine({ now, contextPercent: 12 })).toBe('Telemetry: context 10%')
    expect(buildTurnTelemetryLine({ now, missionCostUsd: 0.4, costEstimated: true })).toBe('Telemetry: mission ~$0.40')
  })

  it('tells the agent to delegate from half of the context window', () => {
    expect(buildTurnTelemetryLine({ now, contextPercent: CONTEXT_DELEGATE_PERCENT - 1 })).not.toContain('delegate')
    expect(buildTurnTelemetryLine({ now, contextPercent: CONTEXT_DELEGATE_PERCENT })).toContain('over half: delegate')
    // The shown share is rounded down to 5%, never across the threshold.
    expect(buildTurnTelemetryLine({ now, contextPercent: 49.4 })).toBe('Telemetry: context 45%')
    expect(buildTurnTelemetryLine({ now, contextTokens: 1_500_000, contextWindowTokens: 2_000_000 })).toBe('Telemetry: context 75% of 2M over half: delegate')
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

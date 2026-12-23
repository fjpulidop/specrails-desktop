import { describe, expect, it } from 'vitest'
import type { DesktopAnalyticsResponse, Spent } from '../../../../types'
import type { SpendingResponse } from '../../types/spending'
import { appWithElsewhere, withElsewhere } from '../elsewhere'

const spent = (costUsd: number, count: number, rest: Partial<Spent> = {}): Spent => ({ costUsd, estimatedCostUsd: 0, count, unpricedCount: 0, tokens: 0, ...rest })
const split = (rest: Partial<Record<'implementation' | 'missions' | 'specs' | 'code' | 'support', number>>) => ({ implementation: 0, missions: 0, specs: 0, code: 0, support: 0, ...rest })
const day = (date: string, implementation: number) => ({ date, jobsCostUsd: implementation, quickCostUsd: 0, exploreCostUsd: 0, aiEditCostUsd: 0, totalCostUsd: implementation, byCategory: split({ implementation }) })

const project = (rest: Partial<SpendingResponse> = {}): SpendingResponse => ({
  summary: { totalCostUsd: 4, totalEstimatedCostUsd: 1, totalRuns: 3, failureRate: 0, prevTotalCostUsd: 2, deltaPct: 100, avgCostPerRun: 1, totalTokens: 100, pricedRuns: 3, unpricedRuns: 0, prevUnpricedRuns: 0, usageReportedRuns: 3 },
  bySurface: [], scatter: [], topTickets: [], trackingStartedAt: '2026-10-04T10:00:00.000Z', rangeFrom: '', rangeTo: '',
  byCategory: [{ category: 'implementation', ...spent(4, 3, { estimatedCostUsd: 1, tokens: 100 }), surfaces: [{ surface: 'job', costUsd: 4, count: 3, tokens: 100 }] }],
  byProvider: [{ provider: 'claude', count: 2, costUsd: 3, estimatedCostUsd: 0, pricedCount: 2, unpricedCount: 0 }, { provider: 'codex', count: 1, costUsd: 0, estimatedCostUsd: 1, pricedCount: 1, unpricedCount: 0 }],
  byModel: [{ provider: 'claude', model: 'opus', count: 2, costUsd: 3, estimatedCostUsd: 0 }, { provider: 'codex', model: 'gpt', count: 1, costUsd: 1, estimatedCostUsd: 1 }],
  dailyTimeline: [day('2026-10-04', 3), day('2026-10-05', 1)],
  ...rest,
} as SpendingResponse)
const elsewhere: NonNullable<SpendingResponse['elsewhere']> = {
  ...spent(10, 5, { estimatedCostUsd: 2, unpricedCount: 1, tokens: 900 }), prev: spent(4, 2),
  computers: [{ id: 'b', name: 'Tower', ...spent(10, 5, { estimatedCostUsd: 2, unpricedCount: 1, tokens: 900 }) }],
  byDay: [{ date: '2026-10-01', ...spent(8, 3), byCategory: split({ missions: 8 }) }, { date: '2026-10-05', ...spent(2, 2, { unpricedCount: 1 }), byCategory: split({ implementation: 2 }) }],
  byCategory: [{ category: 'missions', ...spent(8, 3) }, { category: 'implementation', ...spent(2, 2, { estimatedCostUsd: 2, unpricedCount: 1, tokens: 900 }) }],
  byProvider: [{ provider: 'gemini', ...spent(8, 3) }, { provider: 'codex', ...spent(2, 2, { estimatedCostUsd: 2, unpricedCount: 1 }) }],
  byModel: [{ provider: 'gemini', model: 'pro', ...spent(8, 3) }, { provider: 'codex', model: 'gpt', ...spent(2, 2, { estimatedCostUsd: 2, unpricedCount: 1 }) }],
}

describe('the spending of a project with what the other computers spent', () => {
  it('is what it was when nobody else spent anything', () => {
    const mine = project()
    expect(withElsewhere(mine)).toBe(mine)
  })

  it('adds up the total, and every breakdown adds up to it', () => {
    const all = withElsewhere(project({ elsewhere }))
    expect(all.summary).toMatchObject({ totalCostUsd: 14, totalEstimatedCostUsd: 3, totalRuns: 8, pricedRuns: 7, unpricedRuns: 1, totalTokens: 1000, prevTotalCostUsd: 6 })
    const sum = (values: number[]) => values.reduce((total, value) => total + value, 0)
    expect(sum(all.byCategory!.map(({ costUsd }) => costUsd))).toBe(14)
    // Of a provider, `costUsd` is only what it said itself; of a model, both.
    expect(sum(all.byProvider.map(({ costUsd, estimatedCostUsd }) => costUsd + estimatedCostUsd))).toBe(14)
    expect(sum(all.byModel.map(({ costUsd }) => costUsd))).toBe(14)
    expect(sum(all.dailyTimeline.map(({ totalCostUsd }) => totalCostUsd))).toBe(14)
    expect(sum(all.dailyTimeline.flatMap(({ byCategory }) => Object.values(byCategory!)))).toBe(14)
  })

  it('puts the costliest first, with the engines and models this computer never used', () => {
    const all = withElsewhere(project({ elsewhere }))
    expect(all.byCategory!.map(({ category, costUsd, elsewhere: theirs }) => [category, costUsd, theirs?.costUsd])).toEqual([['missions', 8, 8], ['implementation', 6, 2]])
    expect(all.byProvider).toEqual([
      { provider: 'gemini', count: 3, costUsd: 8, estimatedCostUsd: 0, pricedCount: 3, unpricedCount: 0 },
      { provider: 'claude', count: 2, costUsd: 3, estimatedCostUsd: 0, pricedCount: 2, unpricedCount: 0 },
      { provider: 'codex', count: 3, costUsd: 0, estimatedCostUsd: 3, pricedCount: 2, unpricedCount: 1 },
    ])
    expect(all.byModel.map(({ model, costUsd, estimatedCostUsd, unpricedCount }) => [model, costUsd, estimatedCostUsd, unpricedCount])).toEqual([['pro', 8, 0, undefined], ['opus', 3, 0, undefined], ['gpt', 3, 3, 1]])
    // Their surfaces are not known: the ones listed stay of this computer.
    expect(all.byCategory![1]!.surfaces).toEqual([{ surface: 'job', costUsd: 4, count: 3, tokens: 100 }])
  })

  it('begins with the first day of any of them, and no day is missing', () => {
    const all = withElsewhere(project({ elsewhere }))
    expect(all.dailyTimeline.map(({ date, totalCostUsd, unpricedCount }) => [date, totalCostUsd, unpricedCount])).toEqual([['2026-10-01', 8, undefined], ['2026-10-02', 0, undefined], ['2026-10-03', 0, undefined], ['2026-10-04', 3, undefined], ['2026-10-05', 3, 1]])
    expect(withElsewhere(project({ dailyTimeline: [], elsewhere })).dailyTimeline).toHaveLength(5)
  })

  it('compares with the period before only when every cost of both is known', () => {
    expect(withElsewhere(project({ elsewhere })).summary.deltaPct).toBeNull()
    expect(withElsewhere(project({ elsewhere: { ...elsewhere, unpricedCount: 0 } })).summary.deltaPct).toBeCloseTo((14 - 6) / 6 * 100)
  })

  it('leaves what this computer spent as it was', () => {
    const mine = project({ elsewhere }), before = structuredClone(mine)
    withElsewhere(mine)
    expect(mine).toEqual(before)
  })
})

describe('the spending of the app with what the other computers spent', () => {
  const app: DesktopAnalyticsResponse = {
    period: { label: 'Last 7 days', from: null, to: null },
    kpi: { totalCostUsd: 5, estimatedCostUsd: 0, includesEstimated: false, pricedRuns: 2, unpricedRuns: 0, costToday: 1, estimatedCostToday: 0, pricedTodayRuns: 1, unpricedTodayRuns: 0 },
    projectBreakdown: [{ projectId: 'shop', projectName: 'Shop', totalCostUsd: 4 }, { projectId: 'notes', projectName: 'Notes', totalCostUsd: 1, agentTurns: 3 }],
    costTimeline: [{ date: '2026-10-04', costUsd: 4 }, { date: '2026-10-05', costUsd: 1 }],
    byCategory: [{ category: 'implementation', ...spent(5, 2) }],
  } as DesktopAnalyticsResponse

  it('adds them to the total, to today, to each project and to each day', () => {
    const { byProvider: _, byModel: __, prev: ___, ...theirs } = elsewhere
    const all = appWithElsewhere({ ...app, elsewhere: { ...theirs, today: spent(2, 2, { estimatedCostUsd: 2, unpricedCount: 1 }), byProject: [{ projectId: 'notes', ...spent(10, 5, { estimatedCostUsd: 2, unpricedCount: 1 }) }] } })
    expect(all.kpi).toEqual({ totalCostUsd: 15, estimatedCostUsd: 2, includesEstimated: true, pricedRuns: 6, unpricedRuns: 1, costToday: 3, estimatedCostToday: 2, pricedTodayRuns: 2, unpricedTodayRuns: 1 })
    expect(all.projectBreakdown.map(({ projectId, totalCostUsd }) => [projectId, totalCostUsd])).toEqual([['notes', 11], ['shop', 4]])
    expect(all.projectBreakdown[0]!.agentTurns).toBeUndefined()
    expect(all.costTimeline.map(({ date, costUsd }) => [date, costUsd])).toEqual([['2026-10-01', 8], ['2026-10-04', 4], ['2026-10-05', 3]])
    expect(all.byCategory!.map(({ category, costUsd }) => [category, costUsd])).toEqual([['missions', 8], ['implementation', 7]])
    expect(appWithElsewhere(app)).toBe(app)
  })
})

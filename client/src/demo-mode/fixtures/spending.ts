/**
 * Spend of the demo project and of the app: `/spending`, `/invocations` and
 * `GET /api/analytics`, in the shapes of `features/analytics/types/spending`
 * and `DesktopAnalyticsResponse`.
 */
import type { InvocationsResponse, SpendingResponse, DailyEntry } from '../../features/analytics/types/spending'
import type { DesktopAnalyticsResponse } from '../../types'

const day = (offset: number): string => new Date(Date.now() - offset * 86_400_000).toISOString().slice(0, 10)
const DAYS = [0.42, 0.8, 1.15, 0.36, 1.9, 2.4, 1.3, 0.95, 1.6, 2.1, 0.7, 1.4, 1.8, 1.2]

const timeline: DailyEntry[] = DAYS.map((total, index) => {
  const missions = +(total * 0.35).toFixed(2)
  const implementation = +(total * 0.5).toFixed(2)
  const specs = +(total - missions - implementation).toFixed(2)
  return {
    date: day(DAYS.length - 1 - index),
    jobsCostUsd: 0, quickCostUsd: 0, exploreCostUsd: 0, aiEditCostUsd: 0, smashCostUsd: 0, fileSummaryCostUsd: 0, loopCostUsd: 0,
    missionCostUsd: missions,
    totalCostUsd: total,
    byCategory: { implementation, missions, specs, code: 0, support: 0 },
  }
})
const total = +DAYS.reduce((sum, value) => sum + value, 0).toFixed(2)

export const demoSpending: SpendingResponse = {
  summary: { totalCostUsd: total, totalEstimatedCostUsd: 0, totalTokens: 4_820_000, totalRuns: 96, pricedRuns: 96, unpricedRuns: 0, failureRate: 0.03, prevTotalCostUsd: 14.2, deltaPct: 31.2, avgCostPerRun: +(total / 96).toFixed(3) },
  bySurface: [
    { surface: 'mission', count: 58, costUsd: +(total * 0.35).toFixed(2) },
    { surface: 'flow', count: 22, costUsd: +(total * 0.5).toFixed(2) },
    { surface: 'file-summary', count: 16, costUsd: +(total * 0.15).toFixed(2) },
  ],
  byCategory: [
    { category: 'implementation', costUsd: +(total * 0.5).toFixed(2), estimatedCostUsd: 0, count: 22, tokens: 2_600_000, unpricedCount: 0, surfaces: [{ surface: 'flow', costUsd: +(total * 0.5).toFixed(2), count: 22, tokens: 2_600_000 }] },
    { category: 'missions', costUsd: +(total * 0.35).toFixed(2), estimatedCostUsd: 0, count: 58, tokens: 1_900_000, unpricedCount: 0, surfaces: [{ surface: 'mission', costUsd: +(total * 0.35).toFixed(2), count: 58, tokens: 1_900_000 }] },
    { category: 'code', costUsd: +(total * 0.15).toFixed(2), estimatedCostUsd: 0, count: 16, tokens: 320_000, unpricedCount: 0, surfaces: [{ surface: 'file-summary', costUsd: +(total * 0.15).toFixed(2), count: 16, tokens: 320_000 }] },
  ],
  byModel: [
    { model: 'claude-sonnet-4-5', provider: 'claude', count: 71, costUsd: +(total * 0.78).toFixed(2), estimatedCostUsd: 0 },
    { model: 'claude-haiku-4-5', provider: 'claude', count: 25, costUsd: +(total * 0.22).toFixed(2), estimatedCostUsd: 0 },
  ],
  byProvider: [{ provider: 'claude', count: 96, costUsd: total, estimatedCostUsd: 0, pricedCount: 96, unpricedCount: 0 }],
  dailyTimeline: timeline,
  scatter: [],
  scatterTotal: 0,
  scatterTruncated: false,
  topTickets: [
    { ticketId: 3, ticketTitle: 'Build real-time job streaming via WebSocket', totalCostUsd: 3.31, totalRuns: 9, bySurface: {} as SpendingResponse['topTickets'][number]['bySurface'] },
    { ticketId: 18, ticketTitle: 'Surface slow test offenders in the pipeline summary', totalCostUsd: 2.04, totalRuns: 6, bySurface: {} as SpendingResponse['topTickets'][number]['bySurface'] },
    { ticketId: 9, ticketTitle: 'Stream tool-use events to activity feed', totalCostUsd: 1.12, totalRuns: 4, bySurface: {} as SpendingResponse['topTickets'][number]['bySurface'] },
  ],
  trackingStartedAt: day(60),
  rangeFrom: day(29),
  rangeTo: day(0),
}

export const demoInvocations: InvocationsResponse = { rows: [], total: 0, truncated: false, totalAvailable: 0 }

export const demoDesktopAnalytics: DesktopAnalyticsResponse = {
  period: { label: 'Last 7 days', from: day(6), to: day(0) },
  kpi: { totalCostUsd: 10.95, estimatedCostUsd: 0, includesEstimated: false, pricedRuns: 61, unpricedRuns: 0, costToday: 1.8, estimatedCostToday: 0, pricedTodayRuns: 9, unpricedTodayRuns: 0 },
  projectBreakdown: [
    { projectId: 'demo-project-001', projectName: 'my-saas-app', totalCostUsd: 9.4, estimatedCostUsd: 0, pricedRuns: 52, unpricedRuns: 0, agentTurns: 34 },
    { projectId: 'app:no-project', projectName: 'Without a project', kind: 'app', totalCostUsd: 1.55, estimatedCostUsd: 0, pricedRuns: 9, unpricedRuns: 0, agentTurns: 9 },
  ],
  costTimeline: DAYS.slice(-7).map((costUsd, index) => ({ date: day(6 - index), costUsd })),
  byCategory: [
    { category: 'implementation', costUsd: 5.5, estimatedCostUsd: 0, count: 14, tokens: 1_700_000, unpricedCount: 0 },
    { category: 'missions', costUsd: 4.2, estimatedCostUsd: 0, count: 39, tokens: 1_300_000, unpricedCount: 0 },
    { category: 'code', costUsd: 1.25, estimatedCostUsd: 0, count: 8, tokens: 160_000, unpricedCount: 0 },
  ],
}

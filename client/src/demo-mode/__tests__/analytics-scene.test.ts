import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { fetchBudgetOverview } from '../../features/analytics/lib/budget'
import type { InvocationsResponse, SpendingResponse } from '../../features/analytics/types/spending'
import type { DesktopAnalyticsResponse } from '../../types'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'

const original = window.fetch
const base = `/api/projects/${DEMO_PROJECT.id}`
const get = async <Body>(url: string): Promise<Body> => (await fetch(url)).json() as Promise<Body>
const spending = (query: string) => get<SpendingResponse>(`${base}/spending?${query}`)
const sum = (list: Array<{ costUsd: number }>): number => list.reduce((total, item) => total + item.costUsd, 0)

describe('the Analytics scene', () => {
  beforeEach(() => { installDemoFetchInterceptor(); demoServer.open(sceneFor('analytics', 'es')!) })
  afterEach(() => { window.fetch = original })

  it('adds up the same however it is looked at', async () => {
    const all = await spending('period=30d'), { totalCostUsd } = all.summary
    expect(totalCostUsd).toBeGreaterThan(10)
    expect(sum(all.byCategory!)).toBeCloseTo(totalCostUsd, 1)
    expect(sum(all.byModel)).toBeCloseTo(totalCostUsd, 1)
    expect(all.byProvider.reduce((total, item) => total + item.costUsd + item.estimatedCostUsd, 0)).toBeCloseTo(totalCostUsd, 1)
    expect(all.dailyTimeline.reduce((total, day) => total + day.totalCostUsd, 0)).toBeCloseTo(totalCostUsd, 1)
    expect(all.dailyTimeline).toHaveLength(30)
  })

  it('answers the period and the filters', async () => {
    const month = await spending('period=30d'), week = await spending('period=7d'), missions = await spending('period=30d&category=missions')
    expect(week.summary.totalRuns).toBeLessThan(month.summary.totalRuns)
    expect(missions.summary.totalCostUsd).toBeCloseTo(month.byCategory!.find(item => item.category === 'missions')!.costUsd, 1)
    const { rows, totalAvailable } = await get<InvocationsResponse>(`${base}/invocations?period=30d&sortBy=cost&limit=5`)
    expect(rows).toHaveLength(5)
    expect(totalAvailable).toBe(month.summary.totalRuns)
    expect(rows[0]!.total_cost_usd!).toBeGreaterThanOrEqual(rows[4]!.total_cost_usd!)
  })

  it('puts the projects together', async () => {
    const together = await get<DesktopAnalyticsResponse>('/api/analytics?period=7d')
    expect(together.projectBreakdown.map(item => item.projectName).sort()).toEqual(['help-center', 'my-saas-app', 'shop-web'])
    expect(together.projectBreakdown.reduce((total, item) => total + item.totalCostUsd, 0)).toBeCloseTo(together.kpi.totalCostUsd, 1)
  })

  it('keeps the limits the person sets', async () => {
    expect((await fetchBudgetOverview(base))!.config).toEqual({ day: null, week: 40, month: 140 })
    await fetch(`${base}/budget`, { method: 'PATCH', body: JSON.stringify({ weeklyBudgetUsd: null, dailyBudgetUsd: 5 }) })
    const { config, caps } = (await fetchBudgetOverview(base))!
    expect(config).toEqual({ day: 5, week: null, month: 140 })
    expect(caps.map(cap => cap.period)).toEqual(['day', 'month'])
  })
})

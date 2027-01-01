import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { fetchBudgetOverview } from '../../features/analytics/lib/budget'
import type { InvocationsResponse, SpendingResponse } from '../../features/analytics/types/spending'
import { specApi } from '../../features/specs/lib/spec-record-api'
import type { DesktopAnalyticsResponse } from '../../types'
import { installDemoFetchInterceptor } from '../demo-api'
import { demoServer } from '../world/demo-server'
import { DEMO_PROJECT } from '../world/project'
import { sceneFor } from '../world/scenes'
import { spendingWorld } from '../world/spending-world'

const original = window.fetch
const base = `/api/projects/${DEMO_PROJECT.id}`
const get = async <Body>(url: string): Promise<Body> => (await fetch(url)).json() as Promise<Body>
const spending = (query: string) => get<SpendingResponse>(`${base}/spending?${query}`)
const sum = (list: Array<{ costUsd: number }>): number => list.reduce((total, item) => total + item.costUsd, 0)

describe('the Analytics scene', () => {
  beforeEach(() => { installDemoFetchInterceptor(); demoServer.open(sceneFor('analytics', 'es')) })
  afterEach(() => { window.fetch = original; vi.useRealTimers(); vi.unstubAllEnvs() })

  it('adds up the same however it is looked at', async () => {
    const all = await spending('period=30d'), { totalCostUsd } = all.summary
    expect(totalCostUsd).toBeGreaterThan(10)
    expect(sum(all.byCategory!)).toBeCloseTo(totalCostUsd, 1)
    expect(sum(all.byModel)).toBeCloseTo(totalCostUsd, 1)
    expect(all.byProvider.reduce((total, item) => total + item.costUsd + item.estimatedCostUsd, 0)).toBeCloseTo(totalCostUsd, 1)
    expect(all.dailyTimeline.reduce((total, day) => total + day.totalCostUsd, 0)).toBeCloseTo(totalCostUsd, 1)
    expect(all.dailyTimeline).toHaveLength(30)
  })

  it('has spent on each Spec what the Spec says, and only on those that were built', async () => {
    const scene = sceneFor('analytics', 'es')
    for (const { id: project } of scene.projects!) {
      const own = scene.records.filter(({ id }) => scene.homes![id] === project), built = own.filter(({ state }) => state !== 'saved')
      expect(built.length).toBeLessThan(own.length)
      const { topTickets } = await get<SpendingResponse>(`/api/projects/${project}/spending?period=90d`)
      expect(topTickets.map(({ ticketId }) => ticketId).sort()).toEqual(built.map(({ id }) => id).sort())
      for (const { ticketId, totalCostUsd } of topTickets) {
        const { record, usage } = await specApi.standing(project, ticketId), { rows } = await get<InvocationsResponse>(`/api/projects/${project}/invocations?period=90d&ticketId=${ticketId}`)
        expect(totalCostUsd).toBeCloseTo(usage!.spentUsd!, 5)
        expect(rows.every(row => row.started_at >= record.savedAt! && row.started_at < record.delivery!.deliveredAt)).toBe(true)
      }
    }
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

  it('exports what the screen shows, as sums or turn by turn', async () => {
    const all = await spending('period=30d')
    const file = async (query: string) => { const answer = await fetch(`${base}/analytics/export?period=30d&${query}`); return { name: /filename="([^"]+)"/.exec(answer.headers.get('Content-Disposition') ?? '')?.[1], text: await answer.text() } }
    const sums = await file('mode=summary&format=csv')
    expect(sums.name).toMatch(/^my-saas-app-analytics-30d-\d{4}-\d\d-\d\d\.csv$/)
    expect(sums.text.split('\n').slice(0, 3)).toEqual(['# Totals', 'totalCostUsd,totalRuns,prevTotalCostUsd,deltaPct', expect.stringMatching(new RegExp(`^${all.summary.totalCostUsd},${all.summary.totalRuns},`))])
    for (const { ticketId } of all.topTickets) expect(sums.text).toContain(`\n${ticketId},`)
    const turns = await file('mode=raw&format=csv&category=missions'), missions = all.byCategory!.find(item => item.category === 'missions')!
    expect(turns.name).toMatch(/^my-saas-app-invocations-30d-.*\.csv$/)
    expect(turns.text.split('\n')).toHaveLength(missions.count + 1)
    expect(JSON.parse((await file('mode=summary&format=json')).text)).toMatchObject({ summary: { totalRuns: all.summary.totalRuns } })
    expect(JSON.parse((await file('mode=raw&format=json')).text)).toMatchObject({ totalAvailable: all.summary.totalRuns })
  })

  it('keeps the limits the person sets', async () => {
    expect((await fetchBudgetOverview(base))!.config).toEqual({ day: null, week: 40, month: 140 })
    await fetch(`${base}/budget`, { method: 'PATCH', body: JSON.stringify({ weeklyBudgetUsd: null, dailyBudgetUsd: 5 }) })
    const { config, caps } = (await fetchBudgetOverview(base))!
    expect(config).toEqual({ day: 5, week: null, month: 140 })
    expect(caps.map(cap => cap.period)).toEqual(['day', 'month'])
  })

  it('keeps those of the whole app, which every project sees', async () => {
    // On the first day of a month nothing has been spent in it yet.
    vi.useFakeTimers({ now: new Date('2026-11-20T10:00:00Z'), toFake: ['Date'] })
    spendingWorld.reset(sceneFor('analytics', 'en').spending)
    expect((await fetchBudgetOverview(null))!.config).toEqual({ day: null, week: null, month: null })
    await fetch('/api/budget', { method: 'PATCH', body: JSON.stringify({ desktopMonthlyBudgetUsd: 200 }) })
    expect((await fetchBudgetOverview(null))!.config).toEqual({ day: null, week: null, month: 200 })
    const project = (await fetchBudgetOverview(base))!, whole = project.caps.find(cap => cap.scope === 'desktop')!
    expect(project.config).toEqual({ day: null, week: 40, month: 140 })
    expect(whole).toMatchObject({ period: 'month', budgetUsd: 200 })
    expect(whole.spentUsd).toBeGreaterThan(project.spend.month.usd)
  })

  // One day has 23 hours and another has 25 where the clocks change.
  it.each([['spring', new Date('2026-04-10T10:00:00Z')], ['autumn', new Date('2026-11-05T10:00:00Z')]])('has every day of the period once after the clocks change in %s', (_season, now) => {
    vi.stubEnv('TZ', 'Europe/Madrid')
    vi.useFakeTimers({ now, toFake: ['Date'] })
    spendingWorld.reset(sceneFor('analytics', 'en').spending)
    const days = spendingWorld.spending(DEMO_PROJECT.id, new URLSearchParams('period=30d')).dailyTimeline.map(({ date }) => date)
    expect(days).toHaveLength(30)
    expect(new Set(days).size).toBe(30)
    expect(days[29]).toBe(now.toISOString().slice(0, 10))
  })
})

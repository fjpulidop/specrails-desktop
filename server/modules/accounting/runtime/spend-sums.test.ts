import { afterEach, beforeEach, describe, expect, it } from 'vitest'
import { inZone, testLedgers, zoneCanChange, type TestLedgers } from './__fixtures__/ledgers'
import type { ProjectRegistry } from '../../../project-registry'
import type { SpendSum } from '../domain/spend-sum'
import { getDesktopAnalytics } from './desktop-analytics'
import { getSpending } from './spending'
import { monthSpent, runsAround, spendingMark, spendingMonths } from './spend-sums'

let here: TestLedgers
beforeEach(() => { here = testLedgers() })
afterEach(() => { here.close() })
const sum = (rows: readonly SpendSum[], of: (row: SpendSum) => number): number => rows.reduce((total, row) => total + of(row), 0)
const cost = ({ usd, estimatedUsd }: SpendSum): number => usd + estimatedUsd

describe('what a project spent, added up', () => {
  /** A bit of everything both ledgers can hold. */
  function work(): void {
    here.run('job', { at: '2026-12-03T10:00:00.000Z', usd: 1.25, model: 'opus' })
    here.run('job', { at: '2026-12-03T11:00:00.000Z', usd: 0.1 }); here.run('loop', { at: '2026-12-03T12:00:00.000Z', usd: 0.2 })
    here.run('ai-edit', { at: '2026-12-04T10:00:00.000Z', usd: 0.333333, provider: 'codex', model: 'gpt', estimated: true })
    here.run('file-summary', { at: '2026-12-04T10:00:00.000Z', usd: null, provider: 'kimi', model: null }); here.run('setup', { at: '2026-12-05T10:00:00.000Z', usd: 0 })
    here.turn('agent-chat', { at: '2026-12-04T09:00:00.000Z', usd: 2, model: 'opus' }); here.turn('flow', { at: '2026-12-04T09:30:00.000Z', usd: 4, model: 'opus' })
    here.turn('spec-review', { at: '2026-12-05T09:30:00.000Z', usd: null, model: 'opus' }); here.turn('flow', { at: '2026-12-05T10:00:00.000Z', usd: 0.7, estimated: true, provider: 'codex', model: 'gpt' })
  }

  it('says the same as the analytics of the project for the same days, whichever way it is looked at', () => {
    inZone('UTC', () => {
      work()
      const { rows } = monthSpent(here, '2026-12'), page = getSpending(here.db, 'shop', { period: 'custom', from: '2026-12-01', to: '2026-12-31' }, undefined, here.agentDb)
      expect([sum(rows, cost), sum(rows, row => row.estimatedUsd), sum(rows, row => row.runs), sum(rows, row => row.unpriced)].map(value => Number(value.toFixed(6)))).toEqual([page.summary.totalCostUsd, page.summary.totalEstimatedCostUsd, page.summary.totalRuns, page.summary.unpricedRuns].map(value => Number(value!.toFixed(6))))
      expect(sum(rows, row => row.tokensIn + row.tokensOut + row.cacheRead + row.cacheCreate)).toBe(page.summary.totalTokens)
      for (const { category, costUsd, estimatedCostUsd, count, unpricedCount } of page.byCategory) {
        const mine = rows.filter(row => row.category === category)
        expect([category, sum(mine, row => row.runs), sum(mine, row => row.unpriced)]).toEqual([category, count, unpricedCount])
        expect(sum(mine, cost)).toBeCloseTo(costUsd, 6); expect(sum(mine, row => row.estimatedUsd)).toBeCloseTo(estimatedCostUsd, 6)
      }
      for (const { provider, costUsd, estimatedCostUsd, count } of page.byProvider) {
        const mine = rows.filter(row => row.provider === provider)
        expect(sum(mine, row => row.runs)).toBe(count); expect(sum(mine, row => row.usd)).toBeCloseTo(costUsd, 6); expect(sum(mine, row => row.estimatedUsd)).toBeCloseTo(estimatedCostUsd, 6)
      }
      for (const { provider, model, costUsd, count } of page.byModel) { const mine = rows.filter(row => row.provider === provider && row.model === model); expect(sum(mine, row => row.runs)).toBe(count); expect(sum(mine, cost)).toBeCloseTo(costUsd, 6) }
      for (const day of page.dailyTimeline) for (const [category, spent] of [...Object.entries(day.byCategory), ['', day.totalCostUsd] as const]) expect(sum(rows.filter(row => row.day === day.date && (!category || row.category === category)), cost)).toBeCloseTo(spent, 6)
    })
  })
  it('only counts the project, with a row for each day, category, provider and model', () => {
    inZone('UTC', () => {
      const other = testLedgers('notes', here.agentDb)
      other.turn('agent-chat', { at: '2026-12-03T10:00:00.000Z', usd: 50 })
      here.run('job', { at: '2026-12-03T10:00:00.000Z', usd: 1 }); here.turn('flow', { at: '2026-12-03T10:00:00.000Z', usd: 2 }); here.turn('agent-chat', { at: '2026-12-03T10:00:00.000Z', usd: 4 })
      expect(monthSpent(here, '2026-12').rows.map(({ day, category, provider, model, usd, runs, workedMs }) => ({ day, category, provider, model, usd, runs, workedMs }))).toEqual([
        { day: '2026-12-03', category: 'implementation', provider: 'claude', model: 'sonnet', usd: 3, runs: 2, workedMs: 2000 },
        { day: '2026-12-03', category: 'missions', provider: 'claude', model: 'sonnet', usd: 4, runs: 1, workedMs: 1000 },
      ])
      other.db.close()
    })
  })
  it('a sum is the same in whatever order its runs are, and has six decimals', () => {
    const others = testLedgers('shop'), costs = Array.from({ length: 200 }, (_, at) => 0.1 + at / 3e4)
    for (const usd of costs) here.run('job', { at: '2026-12-10T12:00:00.000Z', usd })
    for (const usd of [...costs].reverse()) others.run('job', { at: '2026-12-10T12:00:00.000Z', usd })
    const [mine, theirs] = [here, others].map(ledgers => monthSpent(ledgers, '2026-12').rows)
    expect(mine).toEqual(theirs)
    expect(mine![0]!.usd).toBe(Number(mine![0]!.usd.toFixed(6))); expect(mine![0]!.usd).toBeCloseTo(costs.reduce((a, b) => a + b), 5)
    others.close()
  })
  it('a day is the one the clock of this computer shows, next to midnight and when the hour changes too', () => {
    const shown = (at: string): string => { const day = new Date(at), two = (value: number): string => String(value).padStart(2, '0'); return `${day.getFullYear()}-${two(day.getMonth() + 1)}-${two(day.getDate())}` }
    const expected = new Map<string, number>()
    for (const day of ['2026-01-01', '2026-03-08', '2026-03-29', '2026-07-01', '2026-10-25', '2026-11-01', '2026-12-31']) for (let half = 0; half < 96; half++) {
      const at = new Date(Date.parse(`${day}T00:00:00.000Z`) + half * 30 * 60_000).toISOString()
      here.run('job', { at }); expected.set(shown(at), (expected.get(shown(at)) ?? 0) + 1)
    }
    const counted = [...spendingMonths(here).keys()].flatMap(month => monthSpent(here, month).rows.map(({ day, runs }): [string, number] => [day, runs]))
    expect(counted).toEqual([...expected].sort(([a], [b]) => (a < b ? -1 : 1)))
  })
  it.skipIf(!zoneCanChange)('a day is the one of the clock of the computer, as in the analytics of the app', () => {
    // 23:30 in Madrid on the 30th, half past midnight of the 1st, and the last hours of the 31st in Los Angeles.
    here.run('job', { at: '2026-11-30T22:30:00.000Z', usd: 1 }); here.turn('agent-chat', { at: '2026-11-30T23:30:00.000Z', usd: 2 }); here.run('job', { at: '2027-01-01T05:00:00.000Z', usd: 4 })
    const days = (zone: string): Array<[string, number]> => inZone(zone, () => [...spendingMonths(here).keys()].flatMap(month => monthSpent(here, month).rows.map(({ day, usd }): [string, number] => [day, usd])))
    expect(days('Europe/Madrid')).toEqual([['2026-11-30', 1], ['2026-12-01', 2], ['2027-01-01', 4]])
    expect(days('America/Los_Angeles')).toEqual([['2026-11-30', 1], ['2026-11-30', 2], ['2026-12-31', 4]])
    expect(days('Pacific/Auckland')).toEqual([['2026-12-01', 1], ['2026-12-01', 2], ['2027-01-01', 4]])
    inZone('Pacific/Auckland', () => {
      const registry = { desktopDb: here.agentDb, listContexts: () => [{ project: { id: 'shop', name: 'Shop' }, db: here.db }] } as unknown as ProjectRegistry
      expect(getDesktopAnalytics(registry, { period: 'all' }).costTimeline.map(({ date, costUsd }) => [date, costUsd])).toEqual([['2026-12-01', 3], ['2027-01-01', 4]])
    })
  })
})

describe('knowing what changed', () => {
  it('a run, a cost that is corrected and another clock change it; asking again does not', () => {
    const marks = new Set<string>(), note = (): number => marks.add(`${spendingMark(here)}`).size
    expect(note()).toBe(1)
    const id = here.run('job', { at: '2026-12-10T12:00:00.000Z', usd: null })
    expect([note(), note()]).toEqual([2, 2])
    here.turn('flow', { at: '2026-12-10T12:00:00.000Z', usd: 1 }); expect(note()).toBe(3)
    here.db.prepare('UPDATE ai_invocations SET total_cost_usd = 0.5, total_cost_usd_estimated = 1 WHERE id = ?').run(id); expect(note()).toBe(4)
    here.db.prepare('UPDATE ai_invocations SET total_cost_usd_estimated = 0 WHERE id = ?').run(id); expect(note()).toBe(5)
    inZone(Intl.DateTimeFormat().resolvedOptions().timeZone === 'Pacific/Auckland' ? 'UTC' : 'Pacific/Auckland', () => { expect(note()).toBe(6) })
  })
  it('only the month it is in', () => {
    here.run('job', { at: '2026-10-10T12:00:00.000Z' }); here.turn('flow', { at: '2026-11-10T12:00:00.000Z' })
    const before = spendingMonths(here)
    here.run('job', { at: '2026-11-11T12:00:00.000Z' })
    const after = spendingMonths(here)
    expect([...after.keys()]).toEqual(['2026-10', '2026-11']); expect(after.get('2026-10')).toBe(before.get('2026-10')); expect(after.get('2026-11')).not.toBe(before.get('2026-11'))
  })
  it.skipIf(!zoneCanChange)('the last run of each ledger is the last that started, and the ones of a month are found whatever clock it was counted with', () => {
    here.run('job', { id: 'late', at: '2026-12-31T23:30:00.000Z' }); here.run('job', { id: 'early', at: '2026-12-01T00:30:00.000Z' })
    inZone('UTC', () => { expect(monthSpent(here, '2026-12').last).toEqual(['late', null]) })
    expect(runsAround(here, '2027-01').map(ids => ids.sort())).toEqual([['late'], []]); expect(runsAround(here, '2026-12')[0]!.sort()).toEqual(['early', 'late'])
  })
})

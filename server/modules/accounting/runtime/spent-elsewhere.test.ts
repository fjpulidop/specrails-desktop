import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import type { ProjectRegistry } from '../../../project-registry'
import { inZone, testLedgers, type TestLedgers } from './__fixtures__/ledgers'
import type { SpendSum } from '../domain/spend-sum'
import { getDesktopAnalytics } from './desktop-analytics'
import { getSpending } from './spending'
import { bindSpentElsewhere, limitsReach, spentElsewhereOn, wholeDays, type ComputerSpend } from './spent-elsewhere'

const row = (day: string, change: Partial<SpendSum> = {}): SpendSum => ({ day, category: 'implementation', provider: 'claude', model: 'opus', usd: 1, estimatedUsd: 0, unpriced: 0, runs: 1, workedMs: 0, tokensIn: 100, tokensOut: 0, cacheRead: 0, cacheCreate: 0, ...change })
const tower = (rows: SpendSum[]): ComputerSpend => ({ id: 'tower', name: 'Tower', here: false, rows }), laptop = (rows: SpendSum[]): ComputerSpend => ({ id: 'laptop', name: '', here: false, rows })
/** By project, what the others spent in it. Only what is asked for is given, as whoever has it does. */
const given = (spends: Record<string, ComputerSpend[]>): void => bindSpentElsewhere({
  isShared: id => id in spends,
  between: (id, from, to) => (spends[id] ?? []).map(spend => ({ ...spend, rows: spend.rows.filter(({ day }) => day >= from && day <= to) })).filter(({ rows }) => rows.length),
})
const DECEMBER = { period: 'custom', from: '2026-12-01', to: '2026-12-31' } as const

let here: TestLedgers
beforeEach(() => { here = testLedgers() })
afterEach(() => { bindSpentElsewhere(null); here.close(); vi.useRealTimers(); vi.restoreAllMocks() })
const page = (filters: Parameters<typeof getSpending>[2] = DECEMBER) => getSpending(here.db, 'shop', filters, undefined, here.agentDb)

describe('the analytics of a project', () => {
  it('are the same as ever when nobody else spent anything, or the project is only here', () => {
    here.run('job', { at: '2026-12-10T12:00:00.000Z' })
    const alone = page()
    expect(alone).not.toHaveProperty('elsewhere'); expect(alone).not.toHaveProperty('elsewhereLeftOut')
    given({ notes: [tower([row('2026-12-10')])] }); expect(page()).toEqual(alone)
    given({ shop: [tower([row('2026-10-10')])] }); expect(page()).toEqual(alone)
  })
  it('compare with what everybody spent before, also when nobody else spends now', () => {
    here.run('job', { at: '2026-12-10T12:00:00.000Z', usd: 10 }); here.run('job', { at: '2026-11-10T12:00:00.000Z', usd: 5 })
    given({ shop: [tower([row('2026-11-10', { usd: 100 })])] })
    const { summary, elsewhere } = page()
    expect(summary).toMatchObject({ totalCostUsd: 10, prevTotalCostUsd: 5 })
    expect(elsewhere).toEqual({ costUsd: 0, estimatedCostUsd: 0, count: 0, unpricedCount: 0, tokens: 0, prev: { costUsd: 100, estimatedCostUsd: 0, count: 1, unpricedCount: 0, tokens: 100 }, computers: [], byDay: [], byCategory: [], byProvider: [], byModel: [] })
    // Nothing of this period is missing, so nothing is said to be.
    const filtered = page({ ...DECEMBER, status: 'success' })
    expect([filtered.elsewhere, filtered.elsewhereLeftOut]).toEqual([undefined, undefined])
  })
  it('say apart what the others spent: how much of each computer, and by day, category, provider and model', () => {
    here.run('job', { at: '2026-12-10T12:00:00.000Z', usd: 7 })
    const alone = page()
    given({ shop: [
      tower([row('2026-12-10', { usd: 2 }), row('2026-12-10', { category: 'missions', provider: 'codex', model: 'gpt', usd: 0, estimatedUsd: 0.5 }), row('2026-12-12', { model: null, usd: 0, unpriced: 2, runs: 2, tokensOut: 5 })]),
      laptop([row('2026-12-11', { usd: 4, category: 'of a newer version' })]),
    ] })
    const { elsewhere, ...rest } = page()
    expect(rest).toEqual(alone)
    expect(elsewhere).toMatchObject({
      costUsd: 6.5, estimatedCostUsd: 0.5, count: 5, unpricedCount: 2, tokens: 405, prev: { costUsd: 0, count: 0 },
      computers: [{ id: 'laptop', name: '', costUsd: 4 }, { id: 'tower', name: 'Tower', costUsd: 2.5, estimatedCostUsd: 0.5, count: 4, unpricedCount: 2 }],
      byDay: [{ date: '2026-12-10', costUsd: 2.5, byCategory: { implementation: 2, missions: 0.5, specs: 0, code: 0, support: 0 } }, { date: '2026-12-11', costUsd: 4, byCategory: { support: 4 } }, { date: '2026-12-12', costUsd: 0, unpricedCount: 2 }],
      byCategory: [{ category: 'support', costUsd: 4 }, { category: 'implementation', costUsd: 2, count: 3 }, { category: 'missions', costUsd: 0.5 }],
      byProvider: [{ provider: 'claude', costUsd: 6, count: 4 }, { provider: 'codex', costUsd: 0.5, estimatedCostUsd: 0.5 }],
      byModel: [{ provider: 'claude', model: 'opus', costUsd: 6, count: 2 }, { provider: 'codex', model: 'gpt', costUsd: 0.5 }],
    })
    expect(elsewhere!.computers.some(computer => 'here' in computer)).toBe(false)
  })
  it('filter them by what they say, and say that they are left out by what they do not', () => {
    given({ shop: [tower([row('2026-12-10', { usd: 2 }), row('2026-12-10', { category: 'missions', provider: 'codex', model: 'opus', usd: 8 })])] })
    const cost = (filters: Parameters<typeof getSpending>[2]): number | undefined => page({ ...DECEMBER, ...filters }).elsewhere?.costUsd
    expect([cost({ category: ['missions'] }), cost({ provider: ['claude'] }), cost({ model: ['opus'] }), cost({ modelKeys: [{ provider: 'codex', model: 'opus' }] }), cost({ category: ['code'] }), cost({ minCostUsd: 0 })]).toEqual([8, 2, 10, 8, undefined, 10])
    for (const filters of [{ surface: ['job'] }, { status: 'failed' }, { minCostUsd: 1 }, { ticketId: 4 }] as const) {
      const answer = page({ ...DECEMBER, ...filters } as Parameters<typeof getSpending>[2])
      expect([answer.elsewhere, answer.elsewhereLeftOut]).toEqual([undefined, true])
    }
    expect(page({ ...DECEMBER, category: ['code'], ticketId: 4 })).not.toHaveProperty('elsewhereLeftOut')
  })
  it('two periods in a row never count a day twice, nor leave one out', () => {
    vi.useFakeTimers({ now: new Date('2026-12-20T09:15:00.000Z') })
    given({ shop: [tower(Array.from({ length: 40 }, (_, at) => row(new Date(Date.UTC(2026, 11, 22 - at)).toISOString().slice(0, 10))))] })
    // The 21st, where somebody already is, is told with today; the 22nd is nowhere yet.
    const week = page({ period: '7d' }).elsewhere!
    expect([week.byDay[0]!.date, week.byDay.at(-1)!.date, week.byDay.length, week.count, week.prev.count]).toEqual(['2026-12-14', '2026-12-20', 7, 8, 7])
    const custom = page({ period: 'custom', from: '2026-12-10', to: '2026-12-12' }).elsewhere!
    expect([custom.byDay.map(({ date }) => date), custom.prev.count]).toEqual([['2026-12-10', '2026-12-11', '2026-12-12'], 3])
    expect(page({ period: 'all' }).elsewhere!).toMatchObject({ count: 39, prev: { count: 0 } })
  })
  it('what a computer further east spends in its tomorrow is of today, wherever today is counted', () => {
    inZone('America/New_York', () => {
      vi.useFakeTimers({ now: new Date('2026-12-23T01:00:00.000Z') }) // eight in the evening of the 22nd
      given({ shop: [tower([row('2026-12-22', { usd: 2 }), row('2026-12-23', { usd: 40 }), row('2026-12-24', { usd: 1000 })])] })
      const days = (filters: Parameters<typeof getSpending>[2]): Array<[string, number]> => (page({ ...filters, tzOffsetMinutes: -300 }).elsewhere?.byDay ?? []).map(({ date, costUsd }) => [date, costUsd])
      const today = { period: 'custom', from: '2026-12-22T05:00:00.000Z', to: '2026-12-23T05:00:00.000Z' } as const
      for (const filters of [{ period: 'all' }, { period: '7d' }, today, { period: 'custom', from: '2026-12-01', to: '2026-12-22' }] as const) expect(days(filters), JSON.stringify(filters)).toEqual([['2026-12-22', 42]])
      // One that ended before does not have it, nor one that is still to come.
      expect(days({ period: 'custom', from: '2026-12-01', to: '2026-12-21' })).toEqual([]); expect(days({ period: 'custom', from: '2026-12-23', to: '2026-12-23' })).toEqual([])
    })
  })
  it('a day is whole although the clock was changed after it', () => {
    inZone('Europe/Madrid', () => {
      const at = (from: string, to: string, offset: number) => Object.values(wholeDays(from, to, offset))
      // Two days after the change to summer time: the month, and the one before it, which ends where it begins.
      expect(at('2027-02-28T23:00:00.000Z', '2027-03-31T22:00:00.000Z', 120)).toEqual(['2027-03-01', '2027-03-31'])
      expect(at('2027-01-29T00:00:00.000Z', '2027-02-28T23:00:00.000Z', 120)).toEqual(['2027-01-30', '2027-02-28'])
      // The day of the change itself.
      expect(at('2027-03-27T23:00:00.000Z', '2027-03-28T22:00:00.000Z', 120)).toEqual(['2027-03-28', '2027-03-28'])
      // Dates that were chosen come with the clock of now, whatever it was then.
      expect(at('2027-02-28T22:00:00.000Z', '2027-03-10T21:59:59.999Z', 120)).toEqual(['2027-03-01', '2027-03-10'])
      expect(at('2026-09-30T23:00:00.000Z', '2026-10-10T22:59:59.999Z', 60)).toEqual(['2026-10-01', '2026-10-10'])
      vi.useFakeTimers({ now: new Date('2027-03-30T10:00:00.000Z') })
      here.run('job', { at: '2027-03-01T12:00:00.000Z', usd: 1 }); given({ shop: [tower([row('2027-03-01', { usd: 40 }), row('2027-03-20', { usd: 2 })])] })
      expect(page({ period: 'custom', from: '2027-02-28T23:00:00.000Z', to: '2027-03-31T22:00:00.000Z', tzOffsetMinutes: 120 })).toMatchObject({ summary: { totalCostUsd: 1 }, elsewhere: { costUsd: 42, prev: { count: 0 } } })
    })
  })
  it('the days are the ones of whoever looks', () => {
    const at = (from: string, to: string, offset: number) => Object.values(wholeDays(from, to, offset))
    expect(at('2026-12-10T00:00:00.000Z', '2026-12-13T00:00:00.000Z', 0)).toEqual(['2026-12-10', '2026-12-12'])
    expect(at('2026-12-09T23:00:00.000Z', '2026-12-12T22:59:59.999Z', 60)).toEqual(['2026-12-10', '2026-12-12'])
    expect(at('2026-12-10T01:00:00.000Z', '2026-12-13T01:00:00.000Z', -300)).toEqual(['2026-12-10', '2026-12-12'])
  })
  it('go on without them when they cannot be known', () => {
    const said = vi.spyOn(console, 'error').mockImplementation(() => {})
    here.run('job', { at: '2026-12-10T12:00:00.000Z', usd: 7 })
    bindSpentElsewhere({ isShared: () => true, between: () => { throw new Error('broken') } })
    expect(page().summary.totalCostUsd).toBe(7); expect(page()).not.toHaveProperty('elsewhere'); expect(said).toHaveBeenCalled()
  })
})

describe('the analytics of the app', () => {
  const notes = (): TestLedgers => testLedgers('notes', here.agentDb)
  function app(others: TestLedgers) {
    const registry = { desktopDb: here.agentDb, listContexts: () => [here, others].map(({ projectId, db }) => ({ project: { id: projectId, name: projectId }, db })) } as unknown as ProjectRegistry
    return (opts: Parameters<typeof getDesktopAnalytics>[1]) => getDesktopAnalytics(registry, opts)
  }
  it('add up all the projects, by computer and by project, and what was spent today', () => {
    inZone('Europe/Madrid', () => {
      vi.useFakeTimers({ now: new Date('2026-12-19T23:30:00.000Z') }) // the 20th in Madrid
      const others = notes(), ask = app(others)
      here.run('job', { at: '2026-12-19T12:00:00.000Z', usd: 7 })
      const alone = ask({ period: '7d' })
      expect(alone).not.toHaveProperty('elsewhere')
      given({
        shop: [tower([row('2026-12-20', { usd: 2 }), row('2026-12-13', { usd: 4 }), row('2026-12-12', { usd: 100 })]), { ...laptop([row('2026-12-14', { usd: 1 })]), name: 'Laptop' }],
        notes: [tower([row('2026-12-15', { usd: 8, estimatedUsd: 1 })]), { ...tower([]), id: 'gone' }],
      })
      const { elsewhere, ...rest } = ask({ period: '7d' })
      expect(rest).toEqual(alone)
      expect(elsewhere).toMatchObject({
        costUsd: 16, estimatedCostUsd: 1, count: 4, today: { costUsd: 2, count: 1 },
        computers: [{ id: 'tower', name: 'Tower', costUsd: 15 }, { id: 'laptop', name: 'Laptop', costUsd: 1 }],
        byProject: [{ projectId: 'shop', costUsd: 7 }, { projectId: 'notes', costUsd: 9 }], byCategory: [{ category: 'implementation', costUsd: 16 }],
      })
      expect(elsewhere!.byDay.map(({ date, costUsd }) => [date, costUsd])).toEqual([['2026-12-13', 4], ['2026-12-14', 1], ['2026-12-15', 9], ['2026-12-20', 2]])
      expect(ask({ period: 'custom', from: '2026-12-14', to: '2026-12-15' }).elsewhere).toMatchObject({ costUsd: 10, today: { costUsd: 2 } })
      expect(ask({ period: 'custom', from: '2026-12-13T23:00:00.000Z', to: '2026-12-15T23:00:00.000Z' }).elsewhere).toMatchObject({ costUsd: 10 })
      expect(ask({ period: 'all' }).elsewhere).toMatchObject({ costUsd: 116 })
      others.db.close()
    })
  })
  it('have what is spent in the tomorrow of a computer further east, in the same periods as those of a project', () => {
    inZone('America/New_York', () => {
      vi.useFakeTimers({ now: new Date('2026-12-23T01:00:00.000Z') })
      const others = notes(), ask = app(others)
      given({ shop: [tower([row('2026-12-22', { usd: 2 }), row('2026-12-23', { usd: 40 })])] })
      for (const period of ['7d', '30d', 'all'] as const) expect(ask({ period }).elsewhere, period).toMatchObject({ costUsd: 42, today: { costUsd: 42 }, byDay: [{ date: '2026-12-22', costUsd: 42 }], byProject: [{ projectId: 'shop', costUsd: 42 }] })
      expect(ask({ period: 'custom', from: '2026-12-01', to: '2026-12-21' }).elsewhere).toMatchObject({ costUsd: 0, today: { costUsd: 42 }, computers: [] })
      others.db.close()
    })
  })
  it('say that they are of the whole app, which counts what is left of a project under the id it had; a project does not', () => {
    const others = notes(), asked: Array<[string, boolean]> = []
    bindSpentElsewhere({ isShared: () => true, between: (id, _from, _to, inApp) => { asked.push([id, inApp === true]); return [] } })
    app(others)({ period: '7d' }); spentElsewhereOn(['shop', 'notes'], '2026-12-10', true)
    expect(asked).toEqual([['shop', true], ['notes', true], ['shop', true], ['notes', true]])
    asked.length = 0; page(); spentElsewhereOn(['shop'], '2026-12-10')
    expect(asked).toEqual([['shop', false], ['shop', false]]); others.db.close()
  })
  it('what limits say of themselves, and what was spent on another computer today', () => {
    expect([limitsReach(['shop']), spentElsewhereOn(['shop'], '2026-12-10')]).toEqual([{}, {}])
    given({ shop: [tower([row('2026-12-10', { usd: 2 }), row('2026-12-12')])] })
    expect(limitsReach(['notes'])).toEqual({}); expect(limitsReach(['notes', 'shop'])).toEqual({ onlyThisComputer: true })
    expect(spentElsewhereOn(['shop', 'notes'], '2026-12-10')).toEqual({ elsewhereToday: { costUsd: 2, estimatedCostUsd: 0, count: 1, unpricedCount: 0, tokens: 100 } })
    given({ shop: [tower([row('2026-12-10', { usd: 2 }), row('2026-12-11', { usd: 3 }), row('2026-12-12')])] })
    expect(spentElsewhereOn(['shop'], '2026-12-10').elsewhereToday).toMatchObject({ costUsd: 5, count: 2 })
  })
  it('of what is told today, how much was spent on this same computer', () => {
    given({ shop: [tower([row('2026-12-10', { usd: 2 })]), { ...laptop([row('2026-12-10', { usd: 4, estimatedUsd: 1 })]), here: true }], notes: [{ ...laptop([row('2026-12-10', { usd: 8 })]), here: true }] })
    expect(spentElsewhereOn(['shop', 'notes'], '2026-12-10').elsewhereToday).toMatchObject({ costUsd: 15, count: 3, hereBefore: { costUsd: 13, estimatedCostUsd: 1, count: 2 } })
    given({ shop: [tower([row('2026-12-10')])] }); expect(spentElsewhereOn(['shop'], '2026-12-10').elsewhereToday).not.toHaveProperty('hereBefore')
  })
})

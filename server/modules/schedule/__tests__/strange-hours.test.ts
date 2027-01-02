import { describe, expect, it } from 'vitest'
import { instantIn } from '../domain/hours'
import { joinGaps } from '../domain/limits'
import { iso } from '../domain/schedule'
import { MADRID, MINUTE, at, settle, world } from '../__fixtures__/world'

const started = (w: ReturnType<typeof world>): string[] => w.starts.map(({ spec }) => spec)

describe('when its hour comes and nobody is there', () => {
  it('begins as soon as Specrails is open again, if there is still time', async () => {
    const w = world(); w.has(41); await w.leave([41])
    await w.until(at('22:50')); await w.sleeps(at('2:10'), true)
    await w.until(at('2:15'))
    expect(w.starts).toEqual([{ spec: 'shop/41', at: at('2:15'), by: 'schedule' }])
  })
  it('begins nothing once its hour limit has passed, and says how long Specrails was closed', async () => {
    const w = world(); for (const id of [41, 42]) w.has(id)
    await w.leave([41, 42]); await w.until(at('23:10'))
    await w.sleeps(at('8:05'), true); await w.until(at('8:20'))
    expect(w.starts).toEqual([])
    expect(w.group()).toMatchObject({ moment: 'over', counts: { missed: 2 }, hold: { code: 'closed', from: at('23:10'), to: at('8:05') }, endedAt: null })
    expect(w.group().items).toMatchObject([{ state: 'missed', waits: true, reason: { code: 'closed', from: at('23:10'), to: at('8:05') } }, { state: 'missed', waits: true }])
    // It waits for the person: the next night it does not begin by itself.
    await w.until(at('9:00', 27), 30)
    expect(w.starts).toEqual([])
  })
  it('says that the computer was asleep, from when to when, also when it woke up now and then for a moment', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:10'))
    for (const [wakes, sleeps] of [[at('1:00'), at('1:01')], [at('4:00'), at('4:01')]] as const) { await w.sleeps(wakes); await w.until(sleeps, 1) }
    await w.sleeps(at('7:30')); await w.until(at('7:35'))
    expect(w.starts).toEqual([])
    expect(w.group()).toMatchObject({ hold: { code: 'slept', from: at('23:10'), to: at('7:30') }, items: [{ reason: { code: 'asleep', from: at('23:10'), to: at('7:30') } }] })
  })
  it('does not begin anything in the first minutes after a sleep', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:20')); await w.sleeps(at('3:00'))
    await w.until(at('3:01'), 1)
    expect(w.starts).toEqual([])
    expect(w.group().hold).toEqual({ code: 'justAwake' })
    await w.until(at('3:02'), 1)
    expect(started(w)).toEqual(['shop/41'])
  })
  it('has closed what ended in the sleep for whoever looks first, also before its first round', async () => {
    const w = world(); for (const id of [41, 42]) w.has(id)
    await w.leave([41, 42]); await w.until(at('23:10')); await w.sleeps(at('8:00'))
    const { groups: [group], tell } = w.schedule.view()
    expect(group).toMatchObject({ moment: 'over', counts: { missed: 2, waiting: 0 }, hold: { code: 'slept', from: at('23:10'), to: at('8:00') }, items: [{ state: 'missed', waits: true }, { state: 'missed', waits: true }] })
    expect(tell).toMatchObject([{ kind: 'night', counts: { missed: 2 }, gap: { from: at('23:10'), to: at('8:00') } }])
    // The dialog, too: what did not begin can have another hour.
    const v = world(); v.has(41); await v.leave([41]); await v.until(at('23:10')); await v.sleeps(at('8:00'))
    expect(v.schedule.choices()).toMatchObject({ projects: [{ items: [{ what: { spec: 41 } }] }], notYet: [] })
  })
  it('asks for nothing when somebody only looks, although a place is free by then', async () => {
    const w = world({ places: 1 }); w.has(41, { minutes: 600 }); w.has(42); await w.leave([41, 42]); await w.until(at('6:50'))
    await w.schedule.act({ do: 'launch', ids: [w.row(42).id] }); await w.until(at('6:55')); w.most = 2; w.goTo(at('7:00'))
    expect(w.schedule.view().groups.map(({ moment }) => moment)).toEqual(['working', 'over'])
    expect([w.row(42).state, w.starts.length]).toEqual(['waiting', 1])
    await w.round(); expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('says nothing of a night until its projects are open and how it went can be read', async () => {
    const w = world(); w.has(41, { minutes: 20 }); w.has(42); await w.leave([41]); await w.leave([42], { from: at('3:00') }); await w.until(at('23:35')); await w.sleeps(at('8:05'), true); w.isOpen = false; await w.until(at('8:06'), 1)
    expect(w.schedule.view().tell).toEqual([]); expect(w.items.map(({ state }) => state)).toEqual(['launched', 'waiting'])
    w.isOpen = true; await w.until(at('8:35'), 5)
    expect(w.items.map(({ state }) => state)).toEqual(['launched', 'missed']); expect(w.schedule.view().tell).toMatchObject([{ kind: 'night', counts: { delivered: 1, missed: 1 } }])
  })
  it('begins at once what the person launches when they have just opened the computer, and keeps the night as it was', async () => {
    const w = world(); for (const id of [41, 42]) w.has(id)
    await w.leave([41, 42]); await w.until(at('23:10')); await w.sleeps(at('8:00')); await w.schedule.act({ do: 'launch', ids: w.items.map(({ id }) => id) }); await settle()
    expect(w.starts.slice(0, 1)).toEqual([{ spec: 'shop/41', at: at('8:00'), by: 'schedule' }])
    expect(w.group(w.groups[0]!.id)).toMatchObject({ moment: 'over', counts: { missed: 2 } }); expect(w.rows(41).map(({ state }) => state)).toEqual(['missed', 'launched'])
    // Later in the day the lid is closed, and a short awakening is nobody's: what was left waits as anything else.
    const v = world({ places: 1 }); v.has(41, { minutes: 10 }); v.has(42); await v.leave([41, 42]); await v.schedule.act({ do: 'launch', ids: v.items.map(({ id }) => id) }); await v.until(at('18:05')); await v.sleeps(at('19:00')); await v.until(at('19:01'), 1)
    expect(started(v)).toEqual(['shop/41'])
  })
  it('blames the sleep when there was no time left to begin after it', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:20')); await w.sleeps(at('6:58'))
    await w.until(at('7:05'), 1)
    expect(w.row(41).reason).toMatchObject({ code: 'asleep', to: at('6:58') })
  })
  it('says that its turn did not come when the others took the night, and blames a sleep only if it took half of it', async () => {
    for (const [wakes, code] of [[at('1:00'), 'time'], [at('4:30'), 'asleep']] as const) {
      const w = world({ places: 1 }); w.has(41, { minutes: 600 }); w.has(42)
      await w.leave([41, 42]); await w.until(at('23:35')); await w.sleeps(wakes); await w.until(at('7:05'))
      expect(w.row(42)).toMatchObject({ state: 'missed', reason: { code } })
    }
  })
  it('lets the one that is halfway finish after the hour limit, and begins no other', async () => {
    const w = world({ places: 1 }); w.has(41, { minutes: 500 }); w.has(42); await w.leave([41, 42])
    await w.until(at('7:05'))
    expect(w.group()).toMatchObject({ moment: 'over', counts: { working: 1, missed: 1 }, hold: { code: 'hourPassed' }, endedAt: null })
    await w.until(at('9:00'))
    expect(w.group()).toMatchObject({ counts: { delivered: 1, missed: 1 }, hold: null, endedAt: at('7:50') })
    expect(started(w)).toEqual(['shop/41'])
  })
  it('takes the wakes of one sleep as one, by what it was for longer', () => {
    const gap = (from: string, to: string, closed?: true) => ({ from: at(from), to: at(to), ...(closed ? { closed } : {}) })
    expect(joinGaps([gap('3:00', '7:30'), gap('23:10', '2:55')])).toEqual([gap('23:10', '7:30')])
    expect(joinGaps([gap('23:10', '1:00'), gap('1:30', '7:30')])).toHaveLength(2)
    expect(joinGaps([gap('23:10', '23:30'), gap('23:31', '7:30', true)])).toEqual([gap('23:10', '7:30', true)])
    expect(joinGaps([gap('23:10', '7:30', true), gap('0:00', '1:00')])).toEqual([gap('23:10', '7:30', true)])
  })
})

describe('when the clock changes', () => {
  it.each([['forward', '2027-03-28'], ['back', '2026-10-25']] as const)('begins once in the night that it goes %s', async (_, day) => {
    const [year, month, date] = day.split('-').map(Number) as [number, number, number], hour = (h: number, minute: number, days = 0): string => iso(instantIn(MADRID, { year, month, day: date + days, hour: h, minute }))
    const w = world({ now: hour(22, 0, -1) }); w.has(41)
    await w.leave([41], { from: hour(2, 30), to: hour(7, 0) })
    await w.until(hour(8, 0), 10)
    expect(w.starts).toHaveLength(1)
    expect(Date.parse(w.starts[0]!.at) - Date.parse(hour(2, 30))).toBeLessThan(10 * MINUTE)
  })
  it('begins nothing again when somebody puts the clock of the computer back', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41, 42]); await w.until(at('23:40'))
    w.goTo(at('22:40')); await w.until(at('7:05'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('begins at the same instant wherever the person has travelled', async () => {
    // 23:30 in Madrid is 17:30 in New York: the instant is what is kept, and the hours of its night are the ones of Madrid.
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:31'), 1)
    expect(w.starts).toMatchObject([{ at: at('23:30') }])
    expect(w.group()).toMatchObject({ startsAt: '2026-12-25T22:30:00.000Z', timeZone: MADRID, night: '2026-12-26' })
  })
})

describe('two lists whose hours overlap', () => {
  it('gives the places to the first one, and to the next as soon as one is free', async () => {
    const w = world(); for (const id of [41, 42, 43, 51, 52]) w.has(id, { minutes: 100 })
    await w.leave([51, 52], { from: at('0:30') }); await w.leave([41, 42, 43])
    await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42', 'shop/43', 'shop/51', 'shop/52'])
  })
  it('keeps each one with its own limits', async () => {
    const w = world({ places: 4 }); for (const id of [41, 42, 51, 52]) w.has(id, { minutes: 60, usd: 6 })
    w.estimateUsd = 6
    await w.leave([41, 42], { spendUsd: 7 }); await w.leave([51, 52], { from: at('23:45'), to: at('1:00'), spendUsd: 20 })
    await w.until(at('7:05'))
    expect(w.row(42)).toMatchObject({ state: 'missed', reason: { code: 'limit', detail: 'fits', usd: 7 } })
    expect([w.row(51).state, w.row(52).state]).toEqual(['launched', 'launched'])
    expect(w.schedule.view().groups.map(({ spentUsd }) => Math.round(spentUsd))).toEqual([12, 6])
  })
  it('is one list when the hour is the same', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41], { spendUsd: 20 }); await w.leave([42], { spendUsd: 30 })
    await settle()
    expect(w.groups).toHaveLength(1)
    expect(w.group()).toMatchObject({ spendUsd: 30, items: [{ what: { spec: 41 } }, { what: { spec: 42 } }] })
  })
})

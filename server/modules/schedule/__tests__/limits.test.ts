import { describe, expect, it } from 'vitest'
import { estimateOf, planSpentOf } from '../domain/limits'
import type { Lack } from '../domain/schedule'
import { MINUTE, at, settle, world } from '../__fixtures__/world'

const started = (w: ReturnType<typeof world>): string[] => w.starts.map(({ spec }) => spec)
const quota = (until?: string, since = at('0:10')): Lack => ({ code: 'quota', detail: 'Claude', since, ...(until ? { until } : {}) })

describe('how many at once', () => {
  it.each([1, 2, 3, 4])('has %i at work at most, and takes the number as it is at each moment', async most => {
    const w = world({ places: most }), ids = [41, 42, 43, 44, 45, 46]
    for (const id of ids) w.has(id, { minutes: 50 })
    await w.leave(ids)
    let highest = 0
    while (w.clock() < at('7:00')) { await w.until(new Date(Date.parse(w.clock()) + 5 * MINUTE).toISOString()); highest = Math.max(highest, w.moment().places.running) }
    expect([highest, w.starts.length]).toEqual([most, 6])
  })
  it('lets what the person launches by hand go first', async () => {
    const w = world(); for (const id of [41, 42, 43]) w.has(id, { minutes: 60 }); w.has(90, { minutes: 200 }); w.has(91, { minutes: 200 })
    w.goTo(at('23:00')); await w.leave([41, 42, 43]); w.byHand(90); w.byHand(91)
    await w.until(at('1:00'))
    expect(started(w)).toEqual(['shop/90', 'shop/91'])
    expect(w.group()).toMatchObject({ hold: { code: 'slow' }, counts: { waiting: 3 } })
    expect(w.schedule.view().byHand.map(({ specs }) => specs[0]!.id)).toEqual([90, 91])
    await w.until(at('4:30'))
    expect(started(w).slice(2)).toEqual(['shop/41', 'shop/42', 'shop/43'])
  })
  it('counts what was asked for as if it had begun, while nobody answers', async () => {
    const w = world({ places: 1 }); w.has(41); w.has(42); await w.leave([41, 42])
    let answer = (): void => {}
    w.door.push((_, launch) => new Promise(resolve => { answer = () => resolve(launch()) }))
    await w.until(at('23:38'), 1)
    expect([w.row(41).state, w.row(42).state]).toEqual(['launching', 'waiting'])
    answer(); await settle(); await w.until(at('23:45'), 1)
    expect([started(w), w.row(41).state, w.row(42).state]).toEqual([['shop/41'], 'launched', 'waiting'])
  })
})

describe('what all of them may spend', () => {
  it('begins another only if it still fits with what the others are expected to spend', async () => {
    const w = world(); w.estimateUsd = 6; for (const id of [41, 42, 43, 44]) w.has(id, { usd: 6, minutes: 60 })
    await w.leave([41, 42, 43, 44], { spendUsd: 20 }); await w.until(at('7:05'))
    expect(started(w)).toEqual(['shop/41', 'shop/42', 'shop/43'])
    expect(w.row(44)).toMatchObject({ state: 'missed', reason: { code: 'limit', detail: 'fits', usd: 20 } })
  })
  it('says that one more does not fit once nothing works', async () => {
    const w = world(); w.estimateUsd = 6; for (const id of [41, 42]) w.has(id, { usd: 6, minutes: 60 })
    await w.leave([41, 42], { spendUsd: 7 }); await w.until(at('0:00'))
    expect(w.group().hold).toBeNull()
    await w.until(at('2:00'))
    expect(w.group().hold).toEqual({ code: 'spend', detail: 'fits' })
  })
  it('always begins the first one, however little the limit is', async () => {
    const w = world(); w.estimateUsd = 12; w.has(41); w.has(42); await w.leave([41, 42], { spendUsd: 5 }); await w.until(at('1:00'))
    expect(started(w)).toEqual(['shop/41'])
    // A chain is launched, and its first Spec starts a little later: it is the first one all the same.
    const v = world(); v.estimateUsd = 12; for (const id of [41, 42, 43]) v.has(id); v.hasChain('K1', [41, 42]); await v.leave(['K1', 43], { spendUsd: 5 }); await v.until(at('3:00'))
    expect(started(v)).toEqual(['shop/41'])
  })
  it('counts what was asked for and has not begun, however long it takes to', async () => {
    const w = world(); w.estimateUsd = 6; for (const id of [41, 42]) w.has(id, { usd: 6, minutes: 60 })
    let answer = (): void => undefined
    w.door.push((_item, launch) => new Promise(resolve => { answer = () => resolve(launch()) }))
    await w.leave([41, 42], { spendUsd: 7 }); await w.until(at('23:36'), 1)
    expect([w.row(41).state, w.row(42).state, w.group().hold]).toEqual(['launching', 'waiting', null])
    answer(); await settle(); await w.until(at('3:00'))
    expect(started(w)).toEqual(['shop/41'])
  })
  it('sets nothing aside for what is finished and only waits to go out', async () => {
    const w = world({ places: 1 }); w.estimateUsd = 6; w.has(41); w.has(42); w.noWayOut = 'network'
    await w.leave([41, 42], { spendUsd: 9 }); await w.until(at('1:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('only stops at the limit itself when nobody knows what a Spec costs', async () => {
    const w = world({ places: 1 }); for (const id of [41, 42, 43]) w.has(id, { usd: 4, minutes: 60 })
    await w.leave([41, 42, 43], { spendUsd: 7 }); await w.until(at('7:05'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('pauses the ones at work when they reach it, and they go on as soon as the person raises it', async () => {
    const w = world(); for (const id of [41, 42, 43]) w.has(id, { usd: 20, minutes: 100 })
    await w.leave([41, 42, 43], { spendUsd: 10 }); await w.until(at('1:00'))
    expect([w.spec(41).standing, w.spec(42).standing]).toEqual(['paused-limit', 'paused-limit'])
    expect(w.group()).toMatchObject({ hold: { code: 'spend' }, counts: { paused: 2, waiting: 1 } })
    await w.schedule.act({ do: 'change', groupId: w.group().id, spendUsd: 100 })
    await w.until(at('7:00'))
    expect(w.group().counts).toMatchObject({ delivered: 3 })
  })
  it('leaves for the person, in the morning, what the limit had on hold: it goes on when they raise it, and what had not begun waits', async () => {
    const w = world(); for (const id of [41, 42, 43]) w.has(id, { usd: 20, minutes: 100 })
    await w.leave([41, 42, 43], { spendUsd: 10 }); await w.until(at('8:05'))
    expect(w.group()).toMatchObject({ counts: { needsYou: 2, missed: 1 }, items: [{ heldAt: at('7:00'), waits: true, reason: { code: 'limit', usd: 10 } }, { heldAt: at('7:00') }, { state: 'missed', reason: { code: 'limit', usd: 10 } }] })
    expect(w.group().items[2]!.reason).not.toHaveProperty('detail')
    await w.schedule.act({ do: 'change', groupId: w.group().id, spendUsd: 60 }); await w.until(at('11:00'))
    expect([w.spec(41).standing, w.spec(42).standing, w.spec(43).standing]).toEqual(['delivered', 'delivered', 'saved'])
  })
  it('counts what each Spec has spent since the list launched it, and nothing of what the person does with it afterwards', async () => {
    const w = world(); w.has(41, { usd: 3, spent: [{ at: at('12:00', 24), usd: 9 }], ends: { rule: 'noProgress', reason: 'It does not move.' } })
    await w.leave([41], { spendUsd: 20 }); await w.until(at('7:05'))
    w.byHand(41); await w.until(at('9:00'))
    expect(w.group().spentUsd).toBeCloseTo(3)
  })
  it('says who does not tell what it costs', async () => {
    const w = world(); w.has(41, { agent: 'Codex' }); await w.leave([41]); await w.until(at('23:30'))
    expect(w.group().silent).toBe('Codex')
  })
  it('takes the mean of the last ten, and says nothing with less than three', () => {
    expect(estimateOf([1, 2])).toBeNull()
    expect(estimateOf([1, 2, 3])).toBe(2)
    expect(estimateOf([...Array.from({ length: 10 }, () => 2), 100])).toBe(2)
  })
})

describe('the limits there already are', () => {
  it('waits without counting a try while the spending limit of the day is used up', async () => {
    const w = world(); w.has(41); await w.leave([41]); w.waits.set('*', { code: 'limit', since: at('22:00'), until: at('0:00') })
    await w.until(at('23:59'))
    expect(w.starts).toEqual([])
    expect(w.group().items[0]).toMatchObject({ state: 'waiting', lacks: [{ code: 'limit', person: false, until: at('0:00') }] })
    w.waits.clear(); await w.until(at('0:05'))
    expect(started(w)).toEqual(['shop/41'])
  })
  it('waits, too, when it is whoever launches it that says so', async () => {
    const w = world(); w.has(41); await w.leave([41]); w.door.push(async () => ({ is: 'limit', lack: { code: 'limit', until: at('0:00') } }))
    await w.until(at('23:30'))
    expect(w.row(41)).toMatchObject({ state: 'waiting', tries: 0, lacks: [{ code: 'limit', since: at('23:30') }] })
    await w.until(at('23:40'))
    expect(started(w)).toEqual(['shop/41'])
  })
  it('does not launch what its plan would leave waiting, and begins it when the plan is back', async () => {
    const w = world(); w.has(41); w.has(42, { agent: 'Codex' }); w.waits.set('Claude', quota(at('3:00'))); await w.leave([41, 42]); await w.until(at('2:55'))
    expect(started(w)).toEqual(['shop/42'])
    w.waits.clear(); await w.until(at('3:05'))
    expect(started(w)).toEqual(['shop/42', 'shop/41'])
  })
  it('says once that everything waits for the plan, and when it is back', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41, 42]); await w.until(at('0:10'))
    w.waits.set('Claude', quota(at('3:00'))); await w.until(at('0:20'))
    expect(w.group()).toMatchObject({ hold: { code: 'quota', agent: 'Claude', since: at('0:10'), until: at('3:00') }, counts: { paused: 2 } })
    w.waits.set('Claude', quota()); await w.until(at('0:30'))
    expect(w.group().hold).toMatchObject({ code: 'quotaNoHour', agent: 'Claude' })
    w.waits.set('Claude', { code: 'signin', detail: 'Claude', since: at('0:30') }); await w.until(at('0:40'))
    expect(w.group().hold).toMatchObject({ code: 'signin', agent: 'Claude' })
  })
  it('leaves for the person what waits for its plan at the hour limit, with the hour at which it is back', async () => {
    const w = world(); w.has(41, { minutes: 100 }); w.has(42); await w.leave([41, 42]); await w.until(at('0:10')); w.waits.set('Claude', quota(at('8:00'))); w.spec(42).standing = 'saved'; delete w.spec(42).started
    await w.until(at('7:05'))
    expect(w.row(41)).toMatchObject({ state: 'launched', heldAt: at('7:00'), reason: { code: 'lacks', lack: { code: 'quota', detail: 'Claude', until: at('8:00') } } })
    w.waits.clear(); await w.until(at('9:00'))
    // It does not spend in the morning what the person was going to use.
    expect(w.spec(41).standing).toBe('paused-hour')
  })
})

describe('the hour limit', () => {
  it('leaves for the person what a cut had on hold, and lets go on what is cut afterwards', async () => {
    const network: Lack = { code: 'network', since: at('6:50') }, w = world(); w.has(41, { minutes: 500 }); await w.leave([41]); await w.until(at('6:50'))
    w.waits.set('*', network); await w.until(at('7:05')); w.waits.clear(); await w.until(at('7:30'))
    expect(w.row(41)).toMatchObject({ heldAt: at('7:00'), reason: { code: 'lacks', lack: network } })
    expect(w.spec(41).standing).toBe('paused-hour')

    const other = world(); other.has(41, { minutes: 500 }); await other.leave([41]); await other.until(at('7:05'))
    other.waits.set('*', { ...network, since: at('7:05') }); await other.until(at('7:20')); other.waits.clear(); await other.until(at('8:30'))
    expect(other.spec(41).standing).toBe('delivered')
  })
  it('is over for what the person launches again: it goes on where it was, and says at once that it no longer waits for them', async () => {
    const w = world(); w.has(41, { minutes: 90 }); await w.leave([41]); await w.until(at('0:20')); w.waits.set('*', { code: 'network', since: at('0:20') }); await w.until(at('7:05')); w.waits.clear()
    expect(w.group()).toMatchObject({ counts: { needsYou: 1 }, items: [{ waits: true, specs: [{ standing: 'paused-hour' }] }] })
    const { groupId } = await w.schedule.act({ do: 'launch', ids: [w.row(41).id] }); await settle()
    expect(w.group(groupId)).toMatchObject({ counts: { needsYou: 0, waiting: 1, paused: 0 }, items: [{ specs: [{ standing: 'queued' }] }] })
    await w.until(at('8:30'))
    expect([started(w), w.spec(41)]).toMatchObject([['shop/41'], { standing: 'delivered', worked: 90 }])
  })
  it('holds afterwards what would use the plan or the money of the morning', async () => {
    const w = world(); w.has(41, { minutes: 600, usd: 60 }); await w.leave([41], { spendUsd: 48 }); await w.until(at('7:10'))
    expect(w.row(41).heldAt).toBeNull()
    await w.until(at('8:00'))
    expect(w.row(41)).toMatchObject({ reason: { code: 'limit', usd: 48 } })
    const other = world(); other.has(41, { minutes: 600 }); await other.leave([41]); await other.until(at('7:10')); other.waits.set('Claude', quota(at('12:00', 26))); await other.until(at('7:20'))
    expect(other.row(41)).toMatchObject({ heldAt: at('7:20'), reason: { code: 'lacks', lack: { code: 'quota' } } })
  })
  it('lets go out what is finished and waits for git, whenever it is, and does not begin the next one of its chain', async () => {
    const w = world(); w.has(41, { minutes: 420 }); w.has(51, { minutes: 420 }); w.has(52); w.hasChain('K1', [51, 52]); await w.leave([41, 'K1']); await w.until(at('6:00')); w.noWayOut = 'signin'; await w.until(at('8:00'))
    expect([w.row(41), w.row('K1')]).toMatchObject([{ state: 'launched', heldAt: null, endedAt: null }, { state: 'launched', heldAt: null, endedAt: null }])
    expect(w.group()).toMatchObject({ hold: { code: 'hourPassed' }, counts: { paused: 2, needsYou: 0 }, endedAt: null })
    w.noWayOut = null; await w.until(at('8:10'))
    expect([w.spec(41).standing, w.spec(51).standing, w.spec(52).standing]).toEqual(['delivered', 'delivered', 'saved'])
    expect([w.row(41), w.row('K1')]).toMatchObject([{ heldAt: null, endedAt: at('8:05') }, { heldAt: at('8:10'), reason: { code: 'time' } }])
  })
  it('leaves for the person what is finished when it is the money that keeps it from going out', async () => {
    // Its last turn went over, and who reviews it costs too.
    const w = world(); w.has(41, { usd: 4, minutes: 5 }); w.noWayOut = 'limit'; await w.leave([41], { spendUsd: 2 }); await w.until(at('3:00'))
    expect(w.spec(41)).toMatchObject({ standing: 'paused-limit', pause: { toDeliver: true } })
    expect(w.group()).toMatchObject({ hold: { code: 'spend' }, counts: { paused: 1 } })
    await w.until(at('7:05'))
    expect(w.row(41)).toMatchObject({ heldAt: at('7:00'), reason: { code: 'limit', usd: 2 } })
  })
  it('lets go of what only has its checks left', async () => {
    const w = world(); w.has(41, { ends: 'checks' }); await w.leave([41]); await w.until(at('7:05'))
    expect(w.row(41)).toMatchObject({ state: 'launched', heldAt: null, endedAt: at('0:30') })
    expect(w.group()).toMatchObject({ counts: { delivered: 1 }, hold: null })
  })
})

describe('two in a row that stop for the same', () => {
  const stops = (rule: string, reason = 'It does not move.') => ({ ends: { rule, reason } })
  it('begins nothing else, says why once, and leaves the others for the person', async () => {
    const w = world({ places: 1 }); w.has(41, stops('machine')); w.has(42, stops('machine')); w.has(43); w.has(44)
    await w.leave([41, 42, 43, 44]); await w.until(at('3:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
    expect(w.group()).toMatchObject({ hold: { code: 'sameCause', stop: { rule: 'machine' } }, counts: { stopped: 2, waiting: 2 } })
    await w.until(at('7:05'))
    expect([w.row(43).reason, w.row(44).reason]).toEqual([{ code: 'halted' }, { code: 'halted' }])
  })
  it('goes on when the person says so, and when they launch one of the two again', async () => {
    for (const how of ['says', 'launches'] as const) {
      const w = world({ places: 1 }); w.has(41, stops('machine')); w.has(42, stops('machine')); w.has(43); await w.leave([41, 42, 43]); await w.until(at('3:00'))
      if (how === 'says') w.schedule.goOn(w.group().id)
      else { w.spec(42).ends = 'delivered'; w.byHand(42) }
      await settle(); await w.until(at('7:00'))
      expect(started(w).filter(spec => spec === 'shop/43')).toHaveLength(1)
    }
  })
  it('does not count that each one used up its own limit, nor what the person did', async () => {
    for (const rule of ['budget', 'person', 'missionArchived']) {
      const w = world({ places: 1 }); for (const id of [41, 42]) w.has(id, stops(rule)); w.has(43); await w.leave([41, 42, 43]); await w.until(at('7:00'))
      expect(started(w), rule).toHaveLength(3)
    }
  })
  it('counts what a Spec needs of the person only when it is the same thing', async () => {
    for (const [second, begins] of [['A key for the payments.', 2], ['Another thing.', 3]] as const) {
      const w = world({ places: 1 }); w.has(41, stops('personOnly', 'A key for the payments.')); w.has(42, stops('personOnly', second)); w.has(43); await w.leave([41, 42, 43]); await w.until(at('7:00'))
      expect(started(w)).toHaveLength(begins)
    }
  })
  it('stops for two that end as soon as they begin, whatever each one says, and tells it apart', async () => {
    const w = world({ places: 1 }); w.has(41, { ...stops('machine'), minutes: 3 }); w.has(42, { ...stops('specrailsFailure'), minutes: 3 }); w.has(43); await w.leave([41, 42, 43]); await w.until(at('6:55'), 2)
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
    expect(w.group().hold).toMatchObject({ code: 'sameCause', detail: 'atOnce' })
    await w.until(at('7:05'))
    expect(w.row(43).reason).toEqual({ code: 'halted', detail: 'atOnce' })
  })
  it('forgets the first one when another is delivered in between', async () => {
    const w = world({ places: 1 }); w.has(41, stops('machine')); w.has(42); w.has(43, stops('machine')); w.has(44); await w.leave([41, 42, 43, 44]); await w.until(at('7:00'))
    expect(started(w)).toHaveLength(4)
  })
})

describe('the computer awake, and what stops this program', () => {
  it('is asked for since something is left for tonight until its hour limit, while there is something that may begin', async () => {
    const w = world(); w.has(41, { minutes: 30 }); w.has(42, { minutes: 30 }); await w.leave([41, 42]); await settle()
    expect(w.schedule.keepsAwake()).toHaveLength(1)
    await w.until(at('0:30'))
    expect(w.schedule.keepsAwake()).toEqual([])
    const other = world(); other.has(41); await other.leave([41], { from: at('23:30', 28), to: at('7:00', 29) })
    expect(other.schedule.keepsAwake()).toEqual([])
    other.goTo(at('0:00', 27))
    expect(other.schedule.keepsAwake()).toHaveLength(1)
  })
  it('says from half an hour before that nothing is to be updated by itself', async () => {
    const w = world(); w.has(41); await w.leave([41]); w.goTo(at('22:59'))
    expect(w.schedule.isNearOrOn()).toBe(false)
    w.goTo(at('23:00'))
    expect(w.schedule.isNearOrOn()).toBe(true)
    w.goTo(at('7:00'))
    expect(w.schedule.isNearOrOn()).toBe(false)
  })
})

describe('what went of the plan while a list worked', () => {
  const begun = (launchedAt: string, endedAt: string | null = null) => ({ id: 'r1', groupId: 'g1', state: 'launched', launchedAt, endedAt })
  const spent = (before: unknown[], plans: Parameters<typeof planSpentOf>[2], item: object = begun(at('23:40')), closedAt: string | null = null) =>
    planSpentOf({ groups: [{ id: 'g1', planSpent: before, closedAt }], items: [item] } as never, { at: at('1:00') } as never, plans, () => 'Claude').map(({ planSpent }) => planSpent[0])
  /** As it is written in its list. */
  const kept = (left: number, used: number) => ({ agent: 'Claude', window: 'weekly' as const, left, used })
  const weekly = (left: number) => ({ agent: 'Claude', left, window: 'weekly' as const }), session = (left: number) => ({ agent: 'Claude', left, window: 'session' as const })

  it('begins with what is left of its longest window, and adds what goes of it', () => {
    expect(spent([], [session(50), weekly(71)])).toEqual([{ agent: 'Claude', window: 'weekly', left: 71, used: 0 }])
    expect(spent([kept(71, 0)], [session(20), weekly(64)])).toEqual([{ agent: 'Claude', window: 'weekly', left: 64, used: 7 }])
  })
  it('goes on adding when the window begins again in between', () => {
    expect(spent([kept(3, 20)], [weekly(100)])).toEqual([{ agent: 'Claude', window: 'weekly', left: 100, used: 20 }])
    expect(spent([kept(100, 20)], [weekly(95)])).toEqual([{ agent: 'Claude', window: 'weekly', left: 95, used: 25 }])
  })
  it('keeps what it had when nothing can be read, and writes nothing that is the same', () => {
    expect(spent([kept(64, 7)], [])).toEqual([])
    expect(spent([kept(64, 7)], [weekly(64)])).toEqual([])
  })
  it('is of what has begun, until a little after it ended', () => {
    expect(spent([], [weekly(71)], begun(null as never))).toEqual([])
    expect([spent([], [weekly(71)], begun(at('23:40'), at('0:55'))).length, spent([], [weekly(71)], begun(at('23:40'), at('0:30'))).length, spent([], [weekly(71)], begun(at('23:40')), at('0:50')).length]).toEqual([1, 0, 0])
  })
})

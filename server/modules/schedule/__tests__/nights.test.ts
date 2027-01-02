import { describe, expect, it } from 'vitest'
import { at, settle, world, type World } from '../__fixtures__/world'

const quiet = (w: World) => w.schedule.view().quiet
const tell = (w: World, kind: 'missing' | 'night') => w.schedule.view().tell.filter(one => one.kind === kind)
const day = (time: string): string => at(time, 25)

describe('when what works alone makes no sound', () => {
  it('is from the first list of the evening until 7:00', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41]); await w.leave([42], { from: at('1:00') })
    expect(quiet(w)).toEqual({ night: '2026-12-26', from: at('23:30'), to: at('7:00') })
  })
  it('begins at midnight for what begins later, and for what had begun by day', async () => {
    const late = world(); late.has(41); await late.leave([41], { from: at('3:00') })
    expect(quiet(late)).toMatchObject({ from: at('0:00') })
    const early = world({ now: day('16:00') }); early.has(41); await early.leave([41], { from: day('17:00'), to: at('1:00') })
    expect(quiet(early)).toEqual({ night: '2026-12-26', from: at('0:00'), to: at('7:00') })
  })
  it('is known by itself, for whoever only has to keep quiet', async () => {
    const w = world(); w.has(41); expect(w.schedule.quiet()).toBeNull(); await w.leave([41]); expect(w.schedule.quiet()).toEqual(quiet(w))
  })
  it('lasts until the hour limit when that is later than 7:00, and is not for a list of the day', async () => {
    const w = world(); w.has(41); await w.leave([41], { to: at('9:30') })
    expect(quiet(w)).toMatchObject({ to: at('9:30') })
    const byDay = world({ now: at('10:00', 25) }); byDay.has(41); await byDay.leave([41], { from: at('11:00', 25), to: day('15:00') })
    expect(quiet(byDay)).toBeNull()
  })
  it('is over once everything left the list', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.schedule.act({ do: 'remove', ids: [w.row(41).id] })
    expect(quiet(w)).toBeNull()
  })
})

describe('what is said half an hour before', () => {
  it('is only what the person has to put right, how many it is of, and once', async () => {
    const w = world(); for (const id of [41, 42, 52, 53]) w.has(id)
    w.missing.set('shop/52', [{ code: 'fetch', repository: 'web' }, { code: 'signin', detail: 'Codex', command: 'codex login' }]); w.missing.set('shop/53', [{ code: 'signin', detail: 'Codex' }])
    await w.leave([41, 52, 53, 42]); await w.until(at('22:55'))
    expect(tell(w, 'missing')).toEqual([])
    await w.until(at('23:00'))
    const [said] = tell(w, 'missing')
    expect(said).toMatchObject({ id: `missing:${w.group().id}`, startsAt: at('23:30'), count: 2, first: { projectId: 'shop', spec: 52, title: 'Spec 52', lack: { code: 'signin', detail: 'Codex', person: true, command: 'codex login' } } })
    w.schedule.told([said!.id])
    expect(tell(w, 'missing')).toEqual([])
    // For another hour, they are told again if it is still so.
    await w.schedule.act({ do: 'change', groupId: w.group().id, startsAt: at('0:30') }); await w.until(at('23:35'), 1)
    expect(tell(w, 'missing')).toHaveLength(1)
  })
  it('is nothing when nothing is missing, or when it comes back by itself', async () => {
    const w = world(); w.has(41); w.has(42); w.missing.set('shop/42', [{ code: 'fetch', repository: 'web' }]); await w.leave([41, 42]); await w.until(at('23:20'))
    expect(tell(w, 'missing')).toEqual([])
  })
  it('is at 23:00 for what begins past midnight', async () => {
    const w = world(); w.has(52); w.missing.set('shop/52', [{ code: 'commands', count: 2 }]); await w.leave([52], { from: at('3:00') }); await w.until(at('22:59')); expect(tell(w, 'missing')).toEqual([])
    await w.until(at('23:01')); expect(tell(w, 'missing')).toHaveLength(1)
    // From midnight on nothing sounds, whether they were told or not.
    await w.until(at('0:01')); expect(tell(w, 'missing')).toEqual([])
  })
  it('is nothing for what the person has just left: they have seen it', async () => {
    const w = world({ now: at('23:10') }); w.has(52); w.missing.set('shop/52', [{ code: 'commands', count: 2 }]); await w.leave([52]); await w.until(at('23:20'), 1)
    expect(tell(w, 'missing')).toEqual([])
  })
  it('waits for every look to end, but not for long', async () => {
    const w = world(); w.has(51); w.has(52); w.missing.set('shop/52', [{ code: 'commands', count: 2 }]); await w.leave([51, 52]); await w.until(at('22:59'))
    const { look } = w.ports
    w.ports.look = item => 'spec' in item.what && item.what.spec === 51 ? new Promise(() => {}) : look(item)
    await w.until(at('23:04'), 1); expect(tell(w, 'missing')).toEqual([])
    await w.until(at('23:05'), 1); expect(tell(w, 'missing')).toHaveLength(1)
  })
})

describe('what is said in the morning', () => {
  it('is how its lists went and, apart, what was launched by hand, with the first that stopped, and once', async () => {
    const w = world(); w.has(41, { mergeable: true }); w.has(42, { minutes: 90, ends: { rule: 'noProgress', reason: 'Six turns without a change.' } }); w.has(43); w.has(60); w.has(61, { minutes: 300, agent: 'Codex' })
    w.missing.set('shop/60', [{ code: 'signin', detail: 'Codex' }])
    await w.leave([41, 42, 60]); await w.leave([43], { from: at('3:00') }); w.goTo(at('23:00')); w.byHand(61)
    await w.until(at('6:55')); expect(tell(w, 'night')).toEqual([])
    await w.until(at('7:00'))
    expect(tell(w, 'night')).toEqual([{
      id: 'night:2026-12-26', kind: 'night', night: '2026-12-26', from: at('23:30'), to: at('7:00'), gap: null, first: { projectId: 'shop', spec: 42, title: 'Spec 42', stop: { rule: 'noProgress', reason: 'Six turns without a change.', at: expect.any(String) } },
      counts: { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 2, mergeable: 1, stopped: 1, behind: 0, missed: 1 },
      byHand: { needsYou: 0, ready: 0, waiting: 0, working: 0, paused: 0, delivered: 1, mergeable: 0, stopped: 0, behind: 0, missed: 0 },
    }])
    w.schedule.told(['night:2026-12-26'])
    expect(tell(w, 'night')).toEqual([])
    expect(w.groups.every(({ toldAt }) => toldAt === at('7:00'))).toBe(true)
  })
  it('is told, too, when only what was launched by hand has something to say', async () => {
    const w = world(); w.has(41); w.has(61, { minutes: 300 }); await w.leave([41]); await w.until(at('23:35')); w.spec(41).standing = 'closed'; w.byHand(61); await w.until(at('7:00'))
    expect(tell(w, 'night')).toMatchObject([{ counts: { delivered: 0, stopped: 0, missed: 0 }, byHand: { delivered: 1 }, first: null }])
  })
  it('waits for the hour limit when it is later than 7:00, and says what is still at work', async () => {
    const w = world(); w.has(41, { minutes: 900 }); w.has(42); await w.leave([41, 42], { to: at('9:00') }); await w.until(at('8:55')); expect(tell(w, 'night')).toEqual([])
    await w.until(at('9:00')); expect(tell(w, 'night')).toMatchObject([{ to: at('9:00'), counts: { working: 1, delivered: 1 } }])
  })
  it('says how long nothing ran, and is told when Specrails is open again', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:10')); await w.sleeps(at('8:05'), true); await w.until(at('8:06'), 1)
    expect(tell(w, 'night')).toMatchObject([{ counts: { missed: 1 }, gap: { from: at('23:10'), to: at('8:05'), closed: true } }])
  })
  it('is only of the last night, and the ones before it are not told any more', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41]); await w.leave([42], { from: at('23:30', 26), to: at('7:00', 27) })
    await w.until(at('9:00', 27), 30)
    expect(tell(w, 'night').map(({ id }) => id)).toEqual(['night:2026-12-27'])
    w.schedule.told(['night:2026-12-27'])
    expect(w.groups.map(({ toldAt }) => toldAt)).toEqual([at('9:00', 27), at('9:00', 27)])
  })
  it('is nothing for a list of the day, nor when everything left before its hour', async () => {
    const w = world({ now: at('10:00', 25) }); w.has(41); w.has(42); await w.leave([41], { from: at('11:00', 25), to: day('15:00') }); await w.leave([42]); w.spec(42).standing = 'closed'
    await w.until(at('8:00'), 15)
    expect(w.schedule.view().tell).toEqual([])
    expect(w.schedule.view().groups.map(({ night }) => night)).toEqual(['2026-12-26', null])
  })
})

describe('what is kept', () => {
  it('forgets a list thirty days after its hour limit', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('8:00'))
    w.goTo('2027-01-25T05:59:00.000Z'); await w.round(); expect(w.groups).toHaveLength(1)
    w.goTo('2027-01-25T06:01:00.000Z'); await w.round(); expect([w.groups, w.items]).toEqual([[], []])
  })
  it('keeps what was chosen last, for the next time', async () => {
    const w = world(); w.has(41); expect(w.schedule.view().last).toBeNull()
    await w.leave([41], { from: at('0:15'), to: at('6:30'), spendUsd: 20 })
    expect(w.schedule.view().last).toEqual({ hour: '00:15', endHour: '06:30', spendUsd: 20, keepFree: 20 })
  })
  it('says that there is something to tell of a list also when nothing of it changes: its hour limit was before the morning', async () => {
    const w = world(); w.has(41, { minutes: 30 }); w.has(52); w.missing.set('shop/52', [{ code: 'commands', count: 2 }]); await w.leave([41], { to: at('5:00') }); await w.leave([52], { from: at('3:00'), to: at('5:00') })
    await w.until(at('22:59')); w.sent.length = 0; await w.until(at('23:01'))
    expect(tell(w, 'missing')).toHaveLength(1); expect(w.sent.flat().map(({ id }) => id)).toContain(w.groups[1]!.id)
    await w.until(at('6:55')); w.sent.length = 0; await w.until(at('7:00'))
    expect(tell(w, 'night')).toHaveLength(1); expect(new Set(w.sent.flat().map(({ id }) => id))).toEqual(new Set(w.groups.map(({ id }) => id)))
    w.sent.length = 0; await w.until(at('7:30')); expect(w.sent).toEqual([])
  })
  it('says it, too, after days without this computer', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:10')); await w.sleeps(at('9:00', 29)); w.sent.length = 0; await w.until(at('9:05', 29))
    expect(tell(w, 'night')).toHaveLength(1); expect(w.sent.flat()).toMatchObject([{ id: w.groups[0]!.id, moment: 'over', counts: { missed: 1 } }])
  })
  it('says what changed of a list, and nothing when nothing did', async () => {
    const w = world(); w.has(41); await w.leave([41]); await settle(); await w.until(at('18:05')); w.sent.length = 0
    await w.until(at('22:55')); expect(w.sent).toEqual([])
    await w.until(at('23:35')); expect(w.sent.flat().map(one => [one.moment, one.counts.working])).toEqual(expect.arrayContaining([['working', 0], ['working', 1]]))
    expect(w.sent.flat().every(({ id }) => id === w.group().id)).toBe(true)
  })
})

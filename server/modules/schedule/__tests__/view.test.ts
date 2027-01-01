import { describe, expect, it } from 'vitest'
import type { Lack } from '../domain/schedule'
import { marksOf } from '../domain/view'
import { at, settle, world, type World } from '../__fixtures__/world'

const waitsFor = (code: Lack['code'], more: Partial<Lack> = {}): Lack => ({ code, detail: 'Claude', since: at('0:10'), ...more })

describe('what a list says', () => {
  it('has each Spec in one place, whatever it is', async () => {
    const w = world({ places: 4 }); for (const id of [41, 42, 43, 44, 45, 52, 51, 53, 54, 61, 62]) w.has(id, { minutes: 400 }); w.hasChain('K1', [51, 53, 54]); w.hasChain('K2', [61, 62])
    w.spec(41).minutes = 30; w.spec(41).mergeable = true; w.spec(51).minutes = 30; w.spec(53).minutes = 20; w.spec(53).ends = { rule: 'noProgress', reason: 'x' }; w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex' }])
    await w.leave([41, 42, 51, 43, 44, 45, 52, 61]); await settle()
    expect(w.group().counts).toEqual({ needsYou: 1, ready: 10, waiting: 0, working: 0, paused: 0, delivered: 0, mergeable: 0, stopped: 0, behind: 0, missed: 0 })
    await w.until(at('1:00')); Object.assign(w.spec(43), { standing: 'live' }); await w.round()
    expect(w.group().counts).toEqual({ needsYou: 2, ready: 0, waiting: 2, working: 3, paused: 0, delivered: 2, mergeable: 1, stopped: 1, behind: 1, missed: 0 })
    // First what needs the person, then what works, what waits and what is delivered.
    expect(w.group().items.map(({ title }) => title)).toEqual(['Chain K1', 'Spec 43', 'Spec 52', 'Spec 42', 'Spec 44', 'Spec 45', 'Chain K2', 'Spec 41'])
  })
  it('counts what has not been looked at yet as waiting: nobody knows whether it can begin', async () => {
    const w = world(); w.has(41); w.ports.look = () => new Promise(() => {}); await w.leave([41])
    expect(w.group()).toMatchObject({ moment: 'ahead', counts: { ready: 0, waiting: 1 }, items: [{ lookedAt: null }] })
  })
  it('is ahead, at work and over, and says when it ended', async () => {
    const w = world(); w.has(41, { minutes: 60 }); await w.leave([41]); expect(w.group()).toMatchObject({ moment: 'ahead', endedAt: null, hold: null })
    await w.until(at('0:00')); expect(w.group()).toMatchObject({ moment: 'working', endedAt: null })
    // With nothing left it is over, whatever its hour limit is.
    await w.until(at('1:00')); expect(w.group()).toMatchObject({ moment: 'over', endedAt: at('0:30'), hold: null })
  })
  it('is only shown while there is something of it to say', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41, 42]); await w.schedule.act({ do: 'remove', ids: [w.row(41).id, w.row(42).id] }); expect(w.schedule.view().groups).toEqual([])
    await w.leave([41]); w.deletes(41); await w.until(at('18:10')); expect(w.schedule.view().groups).toMatchObject([{ items: [{ state: 'left', reason: { code: 'deleted' } }] }])
  })
  it('puts first the lists ahead, by their hour, and then the ones that are over, from the last one back', async () => {
    const w = world(); for (const id of [41, 42, 43, 44]) w.has(id)
    await w.leave([41], { from: at('18:10'), to: at('22:00') }); await w.leave([42], { from: at('19:30'), to: at('22:00') }); await w.leave([43], { from: at('1:00') }); await w.leave([44]); await w.until(at('22:30'))
    expect(w.schedule.view().groups.map(({ startsAt, moment }) => [moment, startsAt])).toEqual([['ahead', at('23:30')], ['ahead', at('1:00')], ['over', at('19:30')], ['over', at('18:10')]])
  })
  it('shows of each Spec what it has, and keeps its name when nothing of it can be read any more', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('0:00'))
    expect(w.group().items[0]).toMatchObject({ project: { id: 'shop', name: 'shop' }, agent: 'Claude', specs: [{ id: 41, title: 'Spec 41', standing: 'working', mission: 'm41', criteria: { proven: 0, total: 3 }, workedMs: 30 * 60_000, spentUsd: expect.closeTo(1), launchedAt: at('23:30') }] })
    w.projects.delete('shop'); await w.until(at('0:05'))
    expect(w.group().items[0]).toMatchObject({ project: { id: 'shop', name: 'shop' }, title: 'Spec 41', specs: [{ id: 41, title: 'Spec 41', standing: 'gone', mission: null }] })
  })
})

describe('what stops a whole list, said once', () => {
  const hold = (w: World) => w.group().hold
  async function working(): Promise<World> { const w = world(); for (const id of [41, 42, 43]) w.has(id, { minutes: 300 }); await w.leave([41, 42, 43]); await w.until(at('0:10')); return w }
  it.each<[string, Lack, object]>([
    ['the plan of its agent', waitsFor('quota', { until: at('3:00') }), { code: 'quota', agent: 'Claude', since: at('0:10'), until: at('3:00') }],
    ['the plan, without the hour at which it is back', waitsFor('quota'), { code: 'quotaNoHour', agent: 'Claude', since: at('0:10') }],
    ['the line', waitsFor('network'), { code: 'network', agent: 'Claude', since: at('0:10') }],
    ['the service of its agent', waitsFor('provider'), { code: 'provider', agent: 'Claude', since: at('0:10') }],
    ['its engine, that does not run', waitsFor('engine'), { code: 'engine', agent: 'Claude', since: at('0:10') }],
    ['its session, with the order that signs in', waitsFor('signin', { command: 'claude login' }), { code: 'signin', agent: 'Claude', since: at('0:10'), command: 'claude login' }],
    ['what may be spent in a day, that is of no agent', { code: 'limit', since: at('0:10'), until: at('0:00', 27) }, { code: 'limit', until: at('0:00', 27) }],
  ])('is %s, when all of it waits for that', async (_, lack, said) => {
    const w = await working(); expect(hold(w)).toBeNull()
    w.waits.set('Claude', lack); await w.until(at('0:20')); expect(hold(w)).toEqual(said)
  })
  it('is nothing while one of them works, or when each one waits for its own', async () => {
    const w = world(); w.has(41, { minutes: 300 }); w.has(42, { minutes: 300, agent: 'Codex' }); await w.leave([41, 42]); await w.until(at('0:10')); w.waits.set('Codex', waitsFor('network', { detail: 'Codex' })); await w.until(at('0:20')); expect(hold(w)).toBeNull()
    w.waits.set('Claude', waitsFor('quota')); await w.until(at('0:30')); expect(hold(w)).toBeNull()
    expect(w.group().counts).toMatchObject({ paused: 2 })
  })
  it('is not what a finished one waits for to go out: its row says it, and the others wait for theirs', async () => {
    const w = world(); w.has(41, { minutes: 30 }); w.has(42, { minutes: 300 }); w.has(43); w.noWayOut = 'signin'; await w.leave([41, 42, 43]); await w.until(at('0:10')); expect(w.group()).toMatchObject({ hold: null, counts: { paused: 1, working: 2 }, items: [{}, {}, { specs: [{ id: 41, standing: 'paused-signin' }] }] })
    w.waits.set('Claude', waitsFor('provider')); await w.until(at('0:20')); expect(hold(w)).toEqual({ code: 'provider', agent: 'Claude', since: at('0:10') })
    const alone = world(); alone.has(41); alone.noWayOut = 'network'; await alone.leave([41]); await alone.until(at('0:40')); expect(hold(alone)).toBeNull()
  })
  it('is the time in which nothing ran, when all that did not begin was for that, whatever had begun before', async () => {
    const w = world({ places: 1 }); for (const id of [41, 42, 43]) w.has(id, { minutes: 30 }); await w.leave([41, 42, 43]); await w.until(at('0:00')); await w.sleeps(at('8:05')); await w.until(at('8:10'))
    expect(w.group()).toMatchObject({ moment: 'over', counts: { delivered: 1, missed: 2 }, hold: { code: 'slept', from: at('0:00'), to: at('8:05') } })
    // One that did not begin for something of its own says it in its row, and so do the others.
    const other = world({ places: 1 }); for (const id of [41, 42, 52]) other.has(id, { minutes: 30 }); other.missing.set('shop/52', [{ code: 'signin', detail: 'Codex' }]); await other.leave([41, 42, 52]); await other.until(at('0:00')); await other.sleeps(at('8:05')); await other.until(at('8:10'))
    expect(other.group()).toMatchObject({ hold: null, counts: { delivered: 1, missed: 2 } })
  })
  it('is that nothing begins from its hour limit on, while something finishes', async () => {
    const w = await working(); await w.schedule.act({ do: 'change', groupId: w.group().id, endsAt: at('1:00') }); await w.until(at('1:05')); expect(hold(w)).toEqual({ code: 'hourPassed' })
  })
})

describe('what can be given an hour', () => {
  it('has each Spec and each chain once, by project, with what is known to be missing', async () => {
    const w = world(); w.estimateUsd = 6; w.has(41); w.has(42, { projectId: 'booking' }); w.has(51, { standing: 'delivered' }); w.has(52); w.has(53); w.hasChain('K1', [51, 52, 53]); w.waits.set('Claude', { code: 'quota', detail: 'Claude', since: at('17:00'), until: at('21:00') })
    expect(w.schedule.choices()).toEqual({
      projects: [{ id: 'shop', name: 'shop', items: [
        { what: { spec: 41 }, title: 'Spec 41', count: 1, specs: [41], criteria: 3, lacks: [{ code: 'quota', person: false, detail: 'Claude', since: at('17:00'), until: at('21:00') }], agent: 'Claude', minutes: 240 },
        { what: { chain: 'K1' }, title: 'Chain K1', count: 2, specs: [52, 53], criteria: 3, lacks: [expect.objectContaining({ code: 'quota' })], agent: 'Claude', minutes: 240 },
      ] }, { id: 'booking', name: 'booking', items: [expect.objectContaining({ what: { spec: 42 } })] }],
      notYet: [], estimate: { perSpecUsd: 6 }, silent: [], dailyLimit: false, plans: [], paid: [],
    })
  })
  it('says why the others cannot yet, and nothing of what is finished', async () => {
    const w = world(); for (const id of [41, 42, 43, 44, 45, 61, 62]) w.has(id); await w.leave([41]); w.spec(42).standing = 'intent'; w.byHand(43); w.spec(44).standing = 'delivered'; w.elsewhere.set('shop/45', 'Office'); w.spec(62).standing = 'intent'; w.hasChain('K1', [61, 62])
    const offers = w.ports.offers; w.ports.offers = () => offers().map(offer => 'spec' in offer.what && offer.what.spec === 43 ? { ...offer, isAsking: true } : offer)
    expect(w.schedule.choices()).toMatchObject({ projects: [], estimate: null, notYet: [
      { id: 41, why: 'scheduled', at: at('23:30') }, { id: 42, title: 'Spec 42', why: 'intent' }, { id: 43, why: 'waitsForYou' }, { id: 45, why: 'elsewhere', detail: 'Office' }, { id: 61, what: { chain: 'K1' }, title: 'Chain K1', why: 'plan' },
    ] })
    expect(w.schedule.choices().notYet).toHaveLength(5)
  })
  it('has what stopped, and what is on hold since its hour limit', async () => {
    const w = world(); w.has(41, { standing: 'stopped' }); w.has(42, { minutes: 500 }); await w.leave([42]); await w.until(at('6:50')); w.waits.set('Claude', waitsFor('network')); await w.until(at('7:05')); w.waits.clear(); await w.round()
    expect(w.schedule.choices().projects[0]!.items.map(({ what }) => what)).toEqual([{ spec: 41 }, { spec: 42 }])
  })
})

describe('what everybody else shows of it', () => {
  it('says the hour of each Spec and each chain that waits for one', async () => {
    const w = world(); for (const id of [41, 42, 51, 52]) w.has(id); w.hasChain('K1', [51, 52]); await w.leave([42, 51]); await w.leave([41], { from: at('1:00') }); const [first, second] = w.groups
    const marks = () => marksOf(w.store.read(), w.clock())
    expect(marks()).toEqual(expect.arrayContaining([{ projectId: 'shop', what: { spec: 42 }, groupId: first!.id, startsAt: at('23:30') }, { projectId: 'shop', what: { chain: 'K1' }, groupId: first!.id, startsAt: at('23:30') }, { projectId: 'shop', what: { spec: 41 }, groupId: second!.id, startsAt: at('1:00') }]))
    await w.until(at('23:45')); expect(marks().map(({ what }) => what)).toEqual([{ spec: 41 }])
  })
  it('has what the person launched by hand and works alone, and what of it ended in the last day', async () => {
    const w = world(); w.has(90, { minutes: 60 }); w.byHand(90); await w.until(at('18:30'))
    expect(w.schedule.view()).toMatchObject({ places: { running: 1, most: 2 }, timeZone: 'Europe/Madrid', awake: 'plugged', groups: [], byHand: [{ id: 'hand:shop/90', state: 'launched', agent: 'Claude', specs: [{ id: 90, standing: 'working', launchedAt: at('18:00') }] }] })
    await w.until(at('20:00')); expect(w.schedule.view().byHand).toMatchObject([{ specs: [{ standing: 'delivered' }] }])
    w.goTo(at('20:00', 26)); expect(w.schedule.view().byHand).toEqual([])
  })
})

import { describe, expect, it } from 'vitest'
import type { Act } from '../domain/changes'
import { ScheduleError } from '../domain/schedule'
import { MADRID, at, settle, world, type World } from '../__fixtures__/world'

const started = (w: World): string[] => w.starts.map(({ spec }) => spec)
const night = { startsAt: at('23:30'), endsAt: at('7:00'), timeZone: MADRID, spendUsd: null }
const spec = (id: number, projectId = 'shop') => ({ projectId, what: { spec: id } })
/** A shop with some Specs, saved. */
function shop(ids: number[] = [41, 42, 43], more: Parameters<typeof world>[0] = {}): World { const w = world(more); for (const id of ids) w.has(id); return w }
/** The code it is refused with, and what it is about. */
async function refused(what: () => unknown): Promise<string> {
  try { await what() } catch (error) { if (error instanceof ScheduleError) return error.about?.length ? `${error.code}: ${error.about.map(({ why }) => why).join(' ')}` : error.code; throw error }
  return 'done'
}
const act = (w: World, what: Act) => refused(() => w.schedule.act(what))

describe('leaving something for an hour', () => {
  it('says what it comes to and writes nothing, and doing it is that same thing', async () => {
    const w = shop(); w.estimateUsd = 6; w.has(51); w.has(52); w.hasChain('K1', [51, 52]); w.waits.set('Claude', { code: 'quota', detail: 'Claude', since: at('17:00'), until: at('21:00') })
    const what: Act = { do: 'add', items: [spec(41), spec(52), spec(51), spec(41)], ...night, spendUsd: 20 }, comes = w.schedule.preview(what)
    expect(comes).toMatchObject({ groupId: null, ...night, spendUsd: 20, already: [], not: [], others: 0, running: 0, letsMore: true, goes: [{ projectId: 'shop', project: 'shop', what: { spec: 41 }, title: 'Spec 41', count: 1, agent: 'Claude', lacks: [{ code: 'quota' }] }, { what: { chain: 'K1' }, title: 'Chain K1', count: 2 }] })
    expect([w.groups, w.items]).toEqual([[], []])
    const { groupId, ...did } = await w.schedule.act(what, { seen: comes.seen })
    expect(did).toEqual((({ groupId: _new, ...rest }) => rest)(comes))
    expect(w.groups).toMatchObject([{ id: groupId, createdBy: 'app', createdAt: at('18:00'), awakeFrom: at('18:00') }])
    expect(w.items.map(({ what: one, position, state }) => ({ one, position, state }))).toEqual([{ one: { spec: 41 }, position: 0, state: 'waiting' }, { one: { chain: 'K1' }, position: 1, state: 'waiting' }])
  })
  it('joins the list there is, at the end, and changes only the limits that are given', async () => {
    const w = shop([41, 42, 43, 44]); await w.leave([41], { spendUsd: 20 }); const { id } = w.group()
    expect(w.schedule.preview({ do: 'add', items: [spec(42), spec(41)], groupId: id })).toMatchObject({ groupId: id, spendUsd: 20, endsAt: at('7:00'), goes: [{ what: { spec: 42 } }], already: [{ what: { spec: 41 } }], others: 1 })
    await w.schedule.act({ do: 'add', items: [spec(42)], groupId: id }); await w.schedule.act({ do: 'add', items: [spec(43)], groupId: id, endsAt: at('8:00'), spendUsd: null })
    expect(w.group()).toMatchObject({ endsAt: at('8:00'), spendUsd: null, items: [{ what: { spec: 41 } }, { what: { spec: 42 } }, { what: { spec: 43 } }] })
    // The seconds of the hour do not make another list, and a limit that is not said stays as it was.
    await w.schedule.act({ do: 'change', groupId: id, spendUsd: 15 }); await w.schedule.act({ do: 'add', items: [spec(44)], ...night, spendUsd: undefined, startsAt: at('23:30').replace('00.000', '41.500') })
    expect(w.groups).toMatchObject([{ spendUsd: 15 }])
  })
  it('joins a list at work, and says how many work in it', async () => {
    const w = shop(); await w.leave([41, 42]); await w.until(at('23:45'))
    expect(w.schedule.preview({ do: 'add', items: [spec(43)], groupId: w.group().id })).toMatchObject({ others: 2, running: 2, letsMore: true })
    await w.schedule.act({ do: 'add', items: [spec(43)], groupId: w.group().id }); await w.until(at('1:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42', 'shop/43'])
  })
  it('says why each one cannot be, and does the others', async () => {
    const w = shop([41, 42, 43, 44, 45, 46, 47, 48, 61, 62, 71, 72, 81])
    await w.leave([42]); w.spec(43).standing = 'intent'; w.byHand(44); w.elsewhere.set('shop/45', 'Office'); w.spec(46).standing = 'delivered'; w.deletes(47); w.spec(48).standing = 'live'
    w.spec(62).standing = 'intent'; w.hasChain('K1', [61, 62]); w.hasChain('K2', [71, 72], { state: 'running' }); w.spec(71).standing = 'working'; w.spec(81).standing = 'delivered'; w.hasChain('K3', [81], { state: 'done' })
    const { goes, not } = w.schedule.preview({ do: 'add', ...night, startsAt: at('0:30'), items: [spec(41), spec(42), spec(43), spec(44), spec(45), spec(46), spec(47), spec(48), spec(61), spec(71), { projectId: 'shop', what: { chain: 'K3' } }] })
    expect(goes.map(({ what }) => what)).toEqual([{ spec: 41 }])
    expect(not.map(({ id, why, at: hour, detail }) => [id, why, hour ?? detail ?? null])).toEqual([[42, 'scheduled', at('23:30')], [43, 'intent', null], [44, 'building', null], [45, 'elsewhere', 'Office'], [46, 'finished', null], [47, 'finished', null], [48, 'building', null], [61, 'plan', null], [71, 'building', null], [81, 'finished', null]])
    expect(await act(w, { do: 'add', ...night, startsAt: at('0:30'), items: [spec(42), spec(43)] })).toBe('not-ready: scheduled intent')
    expect(w.groups).toHaveLength(1)
  })
  it('refuses hours, zones and limits that are not', async () => {
    const w = shop(), leave = (more: object) => act(w, { do: 'add', items: [spec(41)], ...night, ...more })
    expect(await leave({ startsAt: at('17:59') })).toBe('bad-hour')
    expect(await leave({ startsAt: 'tonight' })).toBe('bad-hour')
    expect(await leave({ endsAt: at('23:30') })).toBe('bad-end')
    expect(await leave({ endsAt: undefined })).toBe('bad-hour')
    expect(await leave({ startsAt: at('8:00', 27), endsAt: at('9:01', 28) })).toBe('bad-end')
    expect(await leave({ timeZone: 'Madrid' })).toBe('bad-zone')
    expect(await leave({ timeZone: undefined })).toBe('bad-zone')
    // Nobody is given a night without a limit because it was forgotten: that there is none is said.
    for (const spendUsd of [0, -1, NaN, Infinity, undefined]) expect(await leave({ spendUsd })).toBe('bad-limit')
    expect(await leave({ items: [] })).toBe('nothing-chosen')
    expect(await act(w, { do: 'add', items: [spec(41)], groupId: 'g9' })).toBe('unknown-group')
    expect(w.items).toEqual([])
    // The minute that it is now is still in time.
    w.goTo(at('18:00').replace('00.000', '40.000'))
    expect(await leave({ startsAt: at('18:00') })).toBe('done')
  })
  it('has fifty in one list at most', async () => {
    const ids = Array.from({ length: 51 }, (_, index) => 100 + index), w = shop(ids)
    expect(await act(w, { do: 'add', ...night, items: ids.map(id => spec(id)) })).toBe('too-many')
    await w.leave(ids.slice(0, 50)); expect(await act(w, { do: 'add', ...night, items: [spec(150)] })).toBe('too-many')
    expect(w.items).toHaveLength(50)
  })
  it('writes what each one may work and spend before giving it an hour', async () => {
    const w = shop(); w.limits.length = 0
    await w.schedule.act({ do: 'add', items: [spec(41), spec(42)], ...night }, { ownLimits: { minutes: 240, spendUsd: 10 } })
    expect(w.limits).toEqual([41, 42].map(id => ({ ...spec(id), limits: { minutes: 240, spendUsd: 10 } })))
    w.ports.setOwnLimits = async () => { throw new Error('The Spec is busy.') }
    await expect(w.schedule.act({ do: 'add', items: [spec(43)], ...night }, { ownLimits: { minutes: 60, spendUsd: null } })).rejects.toThrow('busy')
    expect(w.items).toHaveLength(2)
  })
  it('does only what the person said yes to: if somebody changed something in between, it is told and nothing is done', async () => {
    const w = shop(), what: Act = { do: 'add', items: [spec(41), spec(42)], ...night }, { seen } = w.schedule.preview(what)
    w.spec(42).standing = 'closed'
    await expect(w.schedule.act(what, { seen })).rejects.toMatchObject({ code: 'changed' })
    expect(w.items).toEqual([])
    const again = w.schedule.preview(what); await w.leave([43])
    await expect(w.schedule.act(what, { seen: again.seen })).rejects.toMatchObject({ code: 'changed' })
  })
})

describe('changing a list', () => {
  it('has other hours or another limit while it is ahead, and says whether it lets more begin', async () => {
    const w = shop(); await w.leave([41], { spendUsd: 20 }); const { id } = w.group(), more = (plan: object): boolean => w.schedule.preview({ do: 'change', groupId: id, ...plan }).letsMore
    expect([more({}), more({ endsAt: at('6:00') }), more({ spendUsd: 10 })]).toEqual([false, false, false])
    expect([more({ endsAt: at('8:00') }), more({ spendUsd: 30 }), more({ spendUsd: null }), more({ startsAt: at('0:30') })]).toEqual([true, true, true, true])
    await w.schedule.act({ do: 'change', groupId: id, startsAt: at('23:30', 27), endsAt: at('7:00', 28), spendUsd: null })
    // For the day after tomorrow, the computer is not kept awake until the day before.
    expect(w.groups).toMatchObject([{ id, startsAt: at('23:30', 27), endsAt: at('7:00', 28), spendUsd: null, awakeFrom: at('0:00', 26) }])
    await w.schedule.act({ do: 'change', groupId: id, awakeFromNow: true }); expect(w.groups[0]!.awakeFrom).toBe(at('18:00'))
    expect(await act(w, { do: 'change', groupId: id, startsAt: at('17:00') })).toBe('bad-hour')
  })
  it('is one with the list that has that hour already', async () => {
    const w = shop(); await w.leave([41], { spendUsd: 20 }); await w.leave([42, 43], { from: at('1:00'), spendUsd: 30 }); const other = w.groups[1]!
    expect(w.schedule.preview({ do: 'change', groupId: other.id, startsAt: at('23:30') })).toMatchObject({ groupId: w.groups[0]!.id, spendUsd: 30, goes: [{ what: { spec: 42 } }, { what: { spec: 43 } }], others: 1 })
    await w.schedule.act({ do: 'change', groupId: other.id, startsAt: at('23:30') })
    expect(w.schedule.view().groups).toMatchObject([{ spendUsd: 30, items: [{ what: { spec: 41 } }, { what: { spec: 42 } }, { what: { spec: 43 } }] }])
  })
  it('keeps its hour once it has begun, and can still have another limit', async () => {
    const w = shop(); await w.leave([41]); await w.until(at('23:45')); const { id } = w.group()
    expect(await act(w, { do: 'change', groupId: id, startsAt: at('0:30') })).toBe('already-begun')
    expect(await act(w, { do: 'change', groupId: id, endsAt: at('23:40') })).toBe('bad-end')
    expect(await act(w, { do: 'change', groupId: id, endsAt: at('8:00'), spendUsd: 40 })).toBe('done')
    expect(w.group()).toMatchObject({ startsAt: at('23:30'), endsAt: at('8:00'), spendUsd: 40 })
  })
  it('only has more money once its hours have passed', async () => {
    const w = shop(); await w.leave([41]); await w.until(at('7:05')); const { id } = w.group()
    expect(await act(w, { do: 'change', groupId: id, endsAt: at('9:00') })).toBe('over')
    expect(await act(w, { do: 'change', groupId: id })).toBe('over')
    expect(await act(w, { do: 'change', groupId: id, spendUsd: 90 })).toBe('done')
    expect(await act(w, { do: 'add', groupId: id, items: [spec(42)] })).toBe('over')
    expect(await refused(() => w.schedule.goOn(id))).toBe('over')
  })
  it('has the order of the person, and is not ordered by somebody who has not seen all of it', async () => {
    const w = shop(); w.most = 1; await w.leave([41, 42, 43]); const { id } = w.group(), row = (one: number): string => w.row(one).id
    w.schedule.reorder(id, [row(43), row(41), row(42)]); expect(w.group().items.map(({ title }) => title)).toEqual(['Spec 43', 'Spec 41', 'Spec 42'])
    expect(await refused(() => w.schedule.reorder(id, [row(41), row(42)]))).toBe('changed')
    expect(await refused(() => w.schedule.reorder(id, [row(41), row(42), row(43), 'other']))).toBe('changed')
    await w.until(at('7:00')); expect(started(w)).toEqual(['shop/43', 'shop/41', 'shop/42'])
  })
  it('is built by whom the person says, and is looked at again for them', async () => {
    const w = shop(); w.missing.set('shop/41', [{ code: 'signin', detail: 'Codex' }]); await w.leave([41]); await settle(); w.missing.clear()
    await w.schedule.buildWith([w.row(41).id], { engine: { provider: 'Claude', model: 'opus' }, ownLimits: { minutes: 60, spendUsd: 5 } }); await settle()
    expect(w.row(41)).toMatchObject({ engine: { provider: 'Claude', model: 'opus' }, lacks: [], lookedAt: at('18:00') }); expect(w.limits).toEqual([{ ...spec(41), limits: { minutes: 60, spendUsd: 5 } }])
    // Only its limits: who builds it stays.
    await w.schedule.buildWith([w.row(41).id], { ownLimits: { minutes: 30, spendUsd: null } }); expect(w.row(41).engine).toEqual({ provider: 'Claude', model: 'opus' })
    await w.schedule.buildWith([w.row(41).id], { engine: null }); expect(w.row(41).engine).toBeNull()
    await w.until(at('23:35')); expect(await refused(() => w.schedule.buildWith([w.row(41).id], { engine: null }))).toBe('already-begun: launched')
  })
})

describe('moving, taking off and launching now', () => {
  it('moves what waits as it is, and leaves its limits in the list it was in', async () => {
    const w = shop(); await w.leave([41, 42], { spendUsd: 20 }); const row = w.row(41)
    await w.schedule.act({ do: 'move', ids: [row.id], ...night, startsAt: at('23:30', 26), endsAt: at('7:00', 27) })
    expect(w.items).toHaveLength(2); expect(w.row(41)).toMatchObject({ id: row.id, groupId: w.groups[1]!.id, addedAt: row.addedAt }); expect(w.groups[1]!.spendUsd).toBeNull()
    expect(w.schedule.preview({ do: 'move', ids: [row.id], groupId: w.groups[1]!.id })).toMatchObject({ goes: [], already: [{ what: { spec: 41 } }] })
    expect(await act(w, { do: 'move', ids: ['r9'], ...night })).toBe('unknown-item'); expect(await act(w, { do: 'move', ids: [], ...night })).toBe('nothing-chosen')
  })
  it('gives another night to what did not begin, and the first one keeps telling what happened', async () => {
    const w = shop(); await w.leave([41, 42]); await w.until(at('23:10')); await w.sleeps(at('8:05'), true); await w.until(at('8:10')); const old = w.row(41)
    await w.schedule.act({ do: 'move', ids: [old.id], ...night, startsAt: at('23:30', 26), endsAt: at('7:00', 27) }); await settle()
    const [ahead, over] = w.schedule.view().groups
    expect(over).toMatchObject({ counts: { missed: 2 }, items: [{ id: old.id, state: 'missed', reason: { code: 'closed' } }, { waits: true }] }); expect(over!.items[0]).not.toHaveProperty('waits')
    expect(ahead).toMatchObject({ counts: { ready: 1 }, items: [{ what: { spec: 41 }, state: 'waiting' }] })
    expect(await act(w, { do: 'move', ids: [old.id], ...night, startsAt: at('1:00', 27), endsAt: at('7:00', 27) })).toBe('not-ready: scheduled')
    await w.until(at('0:00', 27)); expect(started(w)).toEqual(['shop/41'])
  })
  it('gives another hour to what was on hold: it is still on hold until then, and it waits for the person again if they take that hour off', async () => {
    const w = shop(); w.spec(41).minutes = 500; w.spec(41).agent = 'Claude'; await w.leave([41]); await w.until(at('6:50')); w.waits.set('Claude', { code: 'quota', detail: 'Claude', since: at('6:50'), until: at('9:00') }); await w.until(at('7:05')); w.waits.clear()
    const old = w.row(41); expect(w.group().items).toMatchObject([{ waits: true, heldAt: at('7:00') }])
    const later: Act = { do: 'move', ids: [old.id], ...night, startsAt: at('23:30', 26), endsAt: at('7:00', 27) }
    await w.schedule.act(later); await w.until(at('12:00', 26)); expect(w.spec(41).standing).toBe('paused-hour')
    await w.schedule.act({ do: 'remove', ids: [w.row(41).id] }); expect(w.schedule.view().groups.flatMap(({ items }) => items)).toMatchObject([{ id: old.id, waits: true }])
    await w.schedule.act(later); await w.until(at('0:00', 27))
    // It goes on from where it was: nobody launches it a second time.
    expect(started(w)).toEqual(['shop/41']); expect(w.spec(41).standing).toBe('working')
    expect(w.rows(41).map(({ state, heldAt, endedAt }) => ({ state, heldAt, endedAt }))).toEqual([{ state: 'launched', heldAt: null, endedAt: at('23:30', 26) }, { state: 'left', heldAt: null, endedAt: at('12:00', 26) }, { state: 'launched', heldAt: null, endedAt: null }])
  })
  it('does not move nor take off what has begun', async () => {
    const w = shop(); await w.leave([41, 42]); await w.until(at('23:45')); const ids = [w.row(41).id]
    expect(await act(w, { do: 'move', ids, ...night, startsAt: at('1:00') })).toBe('already-begun: launched')
    expect(await act(w, { do: 'remove', ids })).toBe('already-begun: launched')
    expect(await act(w, { do: 'launch', ids })).toBe('already-begun: launched')
  })
  it('takes off what waits and what did not begin, and puts it back as it was', async () => {
    const w = shop(); await w.leave([41, 42, 43]); const { id } = w.row(42)
    await w.schedule.act({ do: 'remove', ids: [id] }); expect(w.group().items.map(({ title }) => title)).toEqual(['Spec 41', 'Spec 43'])
    w.schedule.restore([id]); expect(w.group().items.map(({ title }) => title)).toEqual(['Spec 41', 'Spec 42', 'Spec 43'])
    expect(await refused(() => w.schedule.restore([id]))).toBe('changed')
    await w.schedule.act({ do: 'remove', ids: [id] }); await w.leave([42], { from: at('1:00') }); expect(await refused(() => w.schedule.restore([id]))).toBe('changed')
    await w.schedule.act({ do: 'remove', ids: [w.row(42).id] }); await w.until(at('7:05')); expect(await refused(() => w.schedule.restore([id]))).toBe('over')
  })
  it('lets go of what was given an hour on another computer, whatever list it is in, and of nothing that has begun', async () => {
    const w = shop(); await w.leave([41, 42, 43]); await w.until(at('23:45')) // Two at once: the third one waits.
    w.schedule.takenThere([{ projectId: 'shop', what: { spec: 41 } }, { projectId: 'shop', what: { spec: 43 } }, { projectId: 'home', what: { spec: 42 } }])
    expect([41, 42, 43].map(id => w.rows(id).at(-1)?.state)).toEqual(['launched', 'launched', 'left'])
    w.schedule.takenThere([{ projectId: 'shop', what: { spec: 43 } }]); await w.until(at('7:05')); expect(started(w)).not.toContain('shop/43')
  })
  it('launches now the ones that can begin, with time enough and the same limit, and leaves the others where they are', async () => {
    const w = shop([41, 42, 52]); w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex' }]); await w.leave([41, 42, 52], { spendUsd: 20 }); await settle(); const ids = [41, 42, 52].map(id => w.row(id).id)
    expect(w.schedule.preview({ do: 'launch', ids })).toMatchObject({ groupId: null, startsAt: at('18:00'), endsAt: at('7:00'), spendUsd: 20, goes: [{ what: { spec: 41 } }, { what: { spec: 42 } }], not: [{ id: 52, why: 'needsYou' }] })
    await w.schedule.act({ do: 'launch', ids }); await settle(); await w.until(at('18:01'), 1)
    expect(started(w)).toEqual(['shop/41', 'shop/42']); expect(w.schedule.view().groups).toMatchObject([{ startsAt: at('18:00'), endsAt: at('7:00'), counts: { working: 2 } }, { startsAt: at('23:30'), counts: { needsYou: 1 } }])
    expect(await act(w, { do: 'launch', ids: [ids[2]!] })).toBe('not-ready: needsYou')
  })
  it('launches now, in the morning, what did not begin, in one list and until the afternoon', async () => {
    const w = shop([41, 42, 43]); await w.leave([41, 42, 43]); await w.until(at('23:10')); await w.sleeps(at('8:05'), true); await w.until(at('8:10'))
    await w.schedule.act({ do: 'launch', ids: [w.row(41).id] }); await w.until(at('8:15')); await w.schedule.act({ do: 'launch', ids: [w.row(42).id, w.row(43).id] }); await w.until(at('10:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42', 'shop/43']); expect(w.groups).toHaveLength(2)
    expect(w.schedule.view().groups).toMatchObject([{ startsAt: at('8:10'), endsAt: at('12:10', 26), night: null, items: [{}, {}, {}] }, { counts: { missed: 3 } }])
  })
  it('launches now what did not begin for something that was missing: that was of its night, and what is missing now is looked at anew', async () => {
    const w = shop([41, 52]); for (const id of [41, 52]) w.missing.set(`shop/${id}`, [{ code: 'signin', detail: 'Codex' }]); await w.leave([41, 52]); await w.until(at('7:05'))
    expect(w.group().items).toMatchObject([{ state: 'missed', reason: { code: 'lacks', lack: { code: 'signin' } } }, { state: 'missed' }])
    w.missing.delete('shop/41'); const ids = [w.row(41).id, w.row(52).id]
    expect(w.schedule.preview({ do: 'launch', ids })).toMatchObject({ goes: [{ what: { spec: 41 }, lacks: [] }, { what: { spec: 52 }, lacks: [] }], not: [] })
    await w.schedule.act({ do: 'launch', ids }); await w.until(at('7:10'), 1); expect(started(w)).toEqual(['shop/41'])
    expect(w.schedule.view().groups[0]).toMatchObject({ startsAt: at('7:05'), counts: { working: 1, needsYou: 1 } })
    // What is known at this moment without looking is still said.
    await w.schedule.act({ do: 'remove', ids: [w.row(52).id] }); w.waits.set('Claude', { code: 'signin', detail: 'Claude', since: at('7:08') }); expect(await act(w, { do: 'launch', ids: [ids[1]!] })).toBe('not-ready: needsYou')
  })
  it('begins at once, before the lists whose hour has come', async () => {
    const w = shop([41, 42, 43]); w.most = 1; w.spec(41).minutes = 30; await w.leave([41, 42]); await w.leave([43], { from: at('3:00') }); await w.until(at('23:45'))
    await w.schedule.act({ do: 'launch', ids: [w.row(43).id] }); await w.until(at('2:00')); expect(started(w)).toEqual(['shop/41', 'shop/43', 'shop/42'])
  })
})

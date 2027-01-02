import { describe, expect, it } from 'vitest'
import type { Answer } from '../domain/pass'
import { at, settle, world, type World } from '../__fixtures__/world'

const looks = (w: World, row: string): string[] => w.looks.filter(one => one.row === row).map(one => one.at)
const started = (w: World): string[] => w.starts.map(({ spec }) => spec)

describe('what is checked before', () => {
  it('looks when it is left, half an hour before, and just before its turn', async () => {
    const w = world({ now: at('20:00'), places: 1 }); w.has(41, { minutes: 90 }); w.has(42); await w.leave([41, 42]); await settle()
    await w.until(at('1:10'), 1)
    expect(looks(w, 'shop/41')).toEqual([at('20:00'), at('23:00'), at('23:30')])
    expect(looks(w, 'shop/42')).toEqual([at('20:00'), at('23:00'), at('1:01')])
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('does not look again just before if it has just looked', async () => {
    const w = world({ now: at('23:27') }); w.has(41); await w.leave([41]); await w.until(at('23:31'), 1)
    expect(looks(w, 'shop/41')).toEqual([at('23:27')])
    expect(started(w)).toEqual(['shop/41'])
  })
  it('looks at 23:00 at what begins past midnight', async () => {
    const w = world({ now: at('20:00') }); w.has(41); await w.leave([41], { from: at('3:00') }); await w.until(at('2:55'))
    expect(looks(w, 'shop/41')).toEqual([at('20:00'), at('23:00')])
  })
  it('lets the next one go first while something is missing, and begins it as soon as the person puts it right', async () => {
    const w = world(); for (const id of [52, 41, 42, 43]) w.has(id, { minutes: 200 })
    w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex', command: 'codex login' }])
    await w.leave([52, 41, 42, 43]); await settle()
    expect(w.group()).toMatchObject({ counts: { needsYou: 1, ready: 3 }, items: [{ what: { spec: 52 }, lacks: [{ code: 'signin', person: true, detail: 'Codex', command: 'codex login', since: at('18:00') }] }, {}, {}, {}] })
    await w.until(at('0:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
    w.missing.clear(); await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/41', 'shop/42', 'shop/52', 'shop/43'])
  })
  it('says in the morning what was missing, and the first thing is what only the person puts right', async () => {
    const w = world(); w.has(52); w.missing.set('shop/52', [{ code: 'fetch', repository: 'web' }, { code: 'commands', count: 2 }]); await w.leave([52]); await w.until(at('7:05'))
    expect(w.group()).toMatchObject({ counts: { missed: 1 }, items: [{ state: 'missed', waits: true, reason: { code: 'lacks', lack: { code: 'commands', person: true, count: 2 } } }] })
  })
  it('looks each minute at first, then now and then, and more often once its hour is near', async () => {
    const w = world({ now: at('20:00') }); w.has(52); w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex' }]); await w.leave([52]); await settle()
    await w.until(at('23:45'), 1)
    const minutes = looks(w, 'shop/52').map(time => (Date.parse(time) - Date.parse(at('20:00'))) / 60_000)
    expect(minutes.slice(0, 11)).toEqual([0, 1, 2, 3, 4, 5, 6, 7, 8, 9, 39])
    expect(minutes.filter(minute => minute >= 180)).toEqual([180, 185, 190, 195, 200, 205, 210, 215, 220, 225])
  })
  it('asks the agent when nobody waits for it, says so once for all of the list, and begins as soon as it answers', async () => {
    const w = world(), down = [{ code: 'provider' as const, detail: 'Claude' }]; w.has(41); w.has(42); w.missing.set('shop/41', down).set('shop/42', down)
    await w.leave([41, 42]); await settle(); await w.until(at('2:00'))
    expect(w.group()).toMatchObject({ hold: { code: 'provider', agent: 'Claude', since: at('18:00') }, counts: { waiting: 2, needsYou: 0 } })
    expect(started(w)).toEqual([])
    w.missing.clear(); await w.until(at('2:10'), 1)
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it('looks at once when the person asks for it', async () => {
    const w = world(); w.has(52); w.missing.set('shop/52', [{ code: 'signin', detail: 'Codex' }]); await w.leave([52]); await settle()
    w.missing.clear(); await w.schedule.look([w.row(52).id])
    expect(w.group()).toMatchObject({ counts: { ready: 1, needsYou: 0 }, items: [{ lacks: [] }] })
  })
  it('says what is missing for one that is about to be launched by hand, and keeps nothing of it', async () => {
    const w = world(), before = () => w.schedule.missingNow({ projectId: 'shop', what: { spec: 41 } }, { provider: 'codex' }), asked: unknown[] = []; w.has(41)
    w.ports.look = async (row, isByHand) => { asked.push([row.what, row.engine, isByHand]); return [{ code: 'fetch', repository: 'web' }, { code: 'push', repository: 'shop' }] }
    expect(await before()).toEqual([{ code: 'fetch', repository: 'web', since: at('18:00'), person: false }, { code: 'push', repository: 'shop', since: at('18:00'), person: true }])
    expect(asked).toEqual([[{ spec: 41 }, { provider: 'codex' }, true]])
    expect(w.schedule.view()).toMatchObject({ groups: [], byHand: [], tell: [] })
    w.ports.look = async () => { throw new Error('git did not answer') }
    expect(await before()).toEqual([])
  })
  it('begins all the same when looking fails: whoever launches it looks at it again', async () => {
    const w = world(); w.has(41); const look = w.ports.look
    w.ports.look = async () => { throw new Error('git did not answer') }
    w.restart(); await w.leave([41]); await w.until(at('23:31'), 1)
    expect(started(w)).toEqual(['shop/41'])
    w.ports.look = look
  })
  it('does not wait all night for a look that never ends, nor keeps its place for it: after ten minutes it is as one that failed', async () => {
    const w = world({ places: 1 }), look = w.ports.look; w.has(41, { minutes: 30 }); w.has(42)
    w.ports.look = item => 'spec' in item.what && item.what.spec === 41 ? new Promise(() => {}) : look(item)
    await w.leave([41, 42]); await settle(); const again = w.schedule.look([w.row(41).id])
    await w.until(at('18:12'), 1); await again
    expect(w.row(41)).toMatchObject({ state: 'waiting', lacks: [], lookedAt: at('18:11') })
    await w.until(at('0:30'), 1)
    expect(w.starts).toMatchObject([{ spec: 'shop/41', at: at('23:41') }, { spec: 'shop/42' }])
  })
  it('does not keep what was found for another agent', async () => {
    const w = world(); w.has(52); await w.leave([52]); await settle()
    let found: () => void = () => {}
    const look = w.ports.look
    w.ports.look = item => new Promise(resolve => { found = () => resolve(item.engine ? [] : [{ code: 'signin', detail: 'Codex' }]) })
    void w.schedule.look([w.row(52).id])
    const old = found
    void w.schedule.buildWith([w.row(52).id], { engine: { provider: 'Claude' } }); old(); await settle()
    expect(w.row(52)).toMatchObject({ engine: { provider: 'Claude' }, lacks: [], lookedAt: null })
    w.ports.look = look; await w.until(at('18:05'))
    expect(w.row(52)).toMatchObject({ lacks: [], lookedAt: at('18:05') })
  })
  it('does not begin what its project is still opening for, and goes on with the others', async () => {
    const w = world(); w.has(41); w.has(42, { projectId: 'booking' }); w.opening.add('shop')
    await w.schedule.act({ do: 'add', items: [{ projectId: 'booking', what: { spec: 42 } }], startsAt: at('23:30'), endsAt: at('7:00'), timeZone: 'Europe/Madrid', spendUsd: null })
    w.opening.clear(); await w.leave([41]); w.opening.add('shop'); await w.until(at('1:00'))
    expect(started(w)).toEqual(['booking/42'])
    expect(w.group().items.find(({ what }) => 'spec' in what && what.spec === 41)).toMatchObject({ state: 'waiting', lacks: [{ code: 'opening', person: false }] })
    w.opening.clear(); await w.until(at('1:10'))
    expect(started(w)).toEqual(['booking/42', 'shop/41'])
  })
  it('asks for it again every five minutes when it cannot be launched for something that passes, however long that lasts', async () => {
    const w = world(); w.has(41); await w.leave([41]); const asks: string[] = []
    for (let index = 0; index < 8; index++) w.door.push(async () => { asks.push(w.clock()); return { is: 'later', lack: { code: 'fetch', repository: 'web' } } })
    await w.until(at('23:29')); await w.until(at('0:30'), 0.25)
    const times = [...asks, ...w.starts.map(one => one.at)].map(time => Date.parse(time) / 60_000), waits = times.slice(1).map((time, index) => time - times[index]!)
    // It is looked at once more before each one: that is the bit that is over.
    expect(waits.map(Math.floor)).toEqual(Array.from({ length: 8 }, () => 5))
    expect(waits.every(wait => wait - 5 <= 0.5)).toBe(true)
  })
  it('does not count what passes among the times that it could not be started', async () => {
    const w = world(), asks: string[] = []; w.has(41); await w.leave([41])
    const says = (answer: Answer) => w.door.push(async () => { asks.push(w.clock()); return answer })
    for (let index = 0; index < 6; index++) says({ is: 'later', lack: { code: 'network' } })
    for (let index = 0; index < 4; index++) says({ is: 'failed', why: 'fatal: could not lock config file' })
    await w.until(at('2:00'))
    expect(asks).toHaveLength(10)
    expect(w.row(41)).toMatchObject({ state: 'launched' })
  })
  it('waits for the person when the Spec itself cannot be launched: the next one begins, and the morning counts it', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41, 42]); w.door.push(async () => ({ is: 'refused', why: 'Its rules are not complete.' })); await w.until(at('23:40'))
    expect(w.row(41)).toMatchObject({ state: 'missed', endedAt: at('23:30'), reason: { code: 'refused', detail: 'Its rules are not complete.' } })
    expect(started(w)).toEqual(['shop/42'])
    await w.until(at('7:05'))
    expect(started(w)).toEqual(['shop/42'])
    expect(w.schedule.view().tell).toMatchObject([{ kind: 'night', counts: { delivered: 1, missed: 1 } }])
    expect(w.group().items.find(({ id }) => id === w.row(41).id)).toMatchObject({ waits: true })
  })
  it('gives up after five times that Specrails itself could not start it, and says what was said', async () => {
    const w = world(), asks: string[] = []; w.has(41); w.has(42); await w.leave([41, 42])
    for (let index = 0; index < 8; index++) w.door.push(async (item, launch) => { if (item.title !== 'Spec 41') return launch(); asks.push(w.clock()); return { is: 'failed', why: 'fatal: could not lock config file' } })
    await w.until(at('23:29')); await w.until(at('0:30'), 1)
    expect(asks).toHaveLength(5)
    expect(w.row(41)).toMatchObject({ state: 'missed', endedAt: asks[4], reason: { code: 'refused', detail: 'fatal: could not lock config file' } })
    expect(started(w)).toEqual(['shop/42'])
  })
})

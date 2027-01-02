import { describe, expect, it, vi } from 'vitest'
import type { Answer } from '../domain/pass'
import { at, settle, world, type World } from '../__fixtures__/world'

/** What the schedule itself started. */
const started = (w: World): string[] => w.starts.filter(({ by }) => by !== 'person').map(({ spec }) => spec)
const never = (): Promise<Answer> => new Promise(() => {})

describe('nothing begins twice', () => {
  it('finds that it began when Specrails closed after launching it and before hearing it', async () => {
    const w = world(); w.has(41); await w.leave([41])
    await w.until(at('23:29'))
    w.door.push((_, launch) => { launch(); return never() })
    w.goTo(at('23:30')); void w.schedule.tick(); await settle()
    expect(w.row(41).state).toBe('launching')
    w.restart(); w.goTo(at('23:32')); await w.round()
    expect(w.row(41)).toMatchObject({ state: 'launched', launchedAt: at('23:30') })
    await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/41'])
  })
  it('asks again when Specrails closed before anybody launched it', async () => {
    const w = world(); w.has(41); await w.leave([41])
    await w.until(at('23:29'))
    w.door.push(never)
    w.goTo(at('23:30')); void w.schedule.tick(); await settle()
    w.restart(); w.goTo(at('23:32')); await w.round()
    expect(w.row(41)).toMatchObject({ state: 'launched', tries: 0 })
    expect(started(w)).toEqual(['shop/41'])
  })
  it('does not ask again while it waits for the answer, and reads what became of it after ten minutes without one', async () => {
    const w = world(); w.has(41); w.has(42); await w.leave([41, 42])
    await w.until(at('23:29'))
    let asks = 0
    w.door.push(() => { asks++; return never() })
    w.goTo(at('23:30')); void w.schedule.tick(); await settle()
    w.goTo(at('23:35')); void w.schedule.tick(); await settle()
    expect([asks, w.row(41).state]).toEqual([1, 'launching'])
    // The other one does not wait for it.
    expect(w.row(42).state).toBe('launched')
    w.goTo(at('23:41')); void w.schedule.tick(); await settle()
    expect(w.row(41).state).toBe('launched')
    expect(started(w)).toEqual(['shop/42', 'shop/41'])
  })
  it('keeps what the second time said when the first answer comes late', async () => {
    const w = world(); w.has(41); await w.leave([41])
    await w.until(at('23:29'))
    let answer: (said: Answer) => void = () => {}
    w.door.push(() => new Promise(resolve => { answer = resolve }))
    w.goTo(at('23:30')); void w.schedule.tick(); await settle()
    w.goTo(at('23:41')); void w.schedule.tick(); await settle()
    answer({ is: 'refused', why: 'It is being built already.' }); await settle()
    expect(w.row(41)).toMatchObject({ state: 'launched', reason: null })
    expect(started(w)).toEqual(['shop/41'])
  })
  it.each<[string, Answer]>([['an error', { is: 'unknown' }], ['a no', { is: 'refused', why: 'It is being built.' }], ['that GitHub does not answer', { is: 'later', lack: { code: 'fetch' } }], ['that a limit is used up', { is: 'limit', lack: { code: 'limit' } }]])('reads the Spec before believing %s', async (_, said) => {
    const w = world(); w.has(41); await w.leave([41])
    w.door.push(async (_item, launch) => { launch(); return said })
    await w.until(at('23:35'))
    expect(w.row(41)).toMatchObject({ state: 'launched', tries: 0, lacks: [] })
    expect(started(w)).toEqual(['shop/41'])
  })
  it('does not launch it again when it began and had already stopped before anybody looked', async () => {
    const w = world(); w.has(41, { ends: { rule: 'noProgress', reason: 'Six turns without a change.' }, minutes: 1 }); await w.leave([41])
    await w.until(at('23:29'))
    w.door.push((_, launch) => { launch(); return never() })
    w.goTo(at('23:30')); void w.schedule.tick(); await settle()
    Object.assign(w.spec(41), { standing: 'stopped', stop: { rule: 'noProgress', reason: 'Six turns without a change.', at: at('23:33') } })
    w.restart(); w.goTo(at('23:50')); await w.round()
    expect(w.row(41)).toMatchObject({ state: 'launched', endedAt: at('23:33') })
    await w.until(at('7:00'))
    expect(started(w)).toEqual(['shop/41'])
  })
  it('finds later that it had begun, also after putting it back', async () => {
    const w = world(); w.has(41); await w.leave([41])
    let launchLate: () => void = () => {}
    w.door.push(async (_, launch) => { launchLate = launch; return { is: 'unknown' } })
    await w.until(at('23:30'))
    expect(w.row(41)).toMatchObject({ state: 'waiting', tries: 1 })
    launchLate()
    w.goTo(at('23:31')); await w.round()
    expect(w.row(41)).toMatchObject({ state: 'launched', launchedAt: at('23:30') })
    expect(started(w)).toEqual(['shop/41'])
  })
  it('leaves it to the person when they launch it in the same second', async () => {
    const w = world(); w.has(41); await w.leave([41])
    await w.until(at('23:29'))
    w.door.push(async (_, launch) => { w.byHand(41); return launch() })
    w.goTo(at('23:30')); await w.round()
    expect(w.row(41)).toMatchObject({ state: 'left', reason: { code: 'started', at: at('23:30') } })
    expect(w.starts).toEqual([{ spec: 'shop/41', at: at('23:30'), by: 'person' }])
  })
  it('does the same with a chain, by how it stands', async () => {
    for (const isLost of [true, false]) {
      const w = world(); w.has(51); w.has(52); w.hasChain('K1', [51, 52]); await w.leave(['K1'])
      await w.until(at('23:29'))
      w.door.push((_, launch) => { if (isLost) launch(); return never() })
      w.goTo(at('23:30')); void w.schedule.tick(); await settle()
      w.restart(); await w.until(at('7:00'))
      expect(started(w)).toEqual(['shop/51', 'shop/52'])
      expect(w.row('K1')).toMatchObject({ state: 'launched', specs: [{ standing: 'delivered' }, { standing: 'delivered' }] })
    }
  })
  it('holds whatever closes, is lost or is late in a night of forty Specs', async () => {
    // The same numbers each time: a night that fails can be read again.
    let seed = 7
    const chance = (): number => { seed = (seed * 16807) % 2147483647; return seed / 2147483647 }
    for (let night = 0; night < 12; night++) {
      const w = world({ places: 1 + night % 4 }), ids = Array.from({ length: 40 }, (_, index) => 100 + index)
      for (const id of ids) w.has(id, { minutes: 5 + Math.floor(chance() * 30), ends: chance() < 0.15 ? { rule: `rule${id}`, reason: 'It stopped.' } : 'delivered' })
      await w.leave(ids)
      await w.until(at('23:30'), 30)
      while (w.clock() < at('7:00')) {
        const luck = chance()
        if (luck < 0.2) w.door.push(async (_, launch) => { launch(); throw new Error('cut') })
        else if (luck < 0.35) w.door.push(async () => { throw new Error('cut') })
        else if (luck < 0.45) w.door.push((_, launch) => { launch(); return never() })
        else if (luck < 0.55) w.door.push(never)
        w.goTo(new Date(Date.parse(w.clock()) + 60_000 * (1 + Math.floor(chance() * 8))).toISOString())
        void w.round(5); await settle()
        if (luck > 0.9) w.restart()
      }
      const all = started(w)
      expect(new Set(all).size, `night ${night}: ${all.join(' ')}`).toBe(all.length)
      expect(all.length).toBeGreaterThan(5)
    }
  })
})

describe('a round that fails', () => {
  it('asks for nothing that it could not write, and the next one does it', async () => {
    const w = world(); w.has(41); await w.leave([41]); await w.until(at('23:29')); w.goTo(at('23:30'))
    const { save } = w.store; w.store.save = () => { throw new Error('The database is locked.') }
    await expect(w.schedule.tick()).rejects.toThrow('locked')
    expect(w.starts).toEqual([])
    w.store.save = save; await w.round()
    expect(started(w)).toEqual(['shop/41'])
  })
  it('does not undo what the person had just asked for', async () => {
    const noted = vi.spyOn(console, 'error').mockImplementation(() => {})
    const w = world(); w.has(41); await w.leave([41]); w.store.forget = () => { throw new Error('The database is locked.') }
    expect(await w.schedule.act({ do: 'launch', ids: [w.row(41).id] })).toMatchObject({ goes: [{ title: 'Spec 41' }] }); await settle()
    expect(noted).toHaveBeenCalledOnce()
    w.store.forget = () => undefined; await w.round()
    expect(started(w)).toEqual(['shop/41'])
    noted.mockRestore()
  })
})

import { describe, expect, it } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import type { ScheduleGroup, ScheduleItem } from '../domain/schedule'
import { SCHEDULE_SCHEMA } from '../adapters/schema'
import { createScheduleStore, readSchedule } from '../adapters/store'
import { at, world } from '../__fixtures__/world'

function database() { const db = initDesktopDb(':memory:'); db.exec(SCHEDULE_SCHEMA); return db }
const list = (more: Partial<ScheduleGroup> = {}): ScheduleGroup => ({ id: 'g1', startsAt: at('23:30'), endsAt: at('7:00'), timeZone: 'Europe/Madrid', spendUsd: 20, keepFree: 20, planSpent: [{ agent: 'Claude', window: 'weekly', left: 64, used: 7 }], awakeFrom: at('22:31'), createdAt: at('22:31'), createdBy: 'app', resumedAt: null, closedAt: null, warnedAt: null, toldAt: null, ...more })
const row = (more: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id: 'r1', groupId: 'g1', projectId: 'shop', projectName: 'Shop', title: 'Sizes in the shop', what: { spec: 41 }, position: 0, engine: null, state: 'waiting', reason: null, lacks: [], lookedAt: null, tries: 0, nextTryAt: null,
  addedAt: at('22:31'), launchingAt: null, launchedAt: null, heldAt: null, endedAt: null, specs: [{ id: 41, title: 'Sizes in the shop', standing: 'saved' }], ...more,
})

describe('what is kept of the schedule', () => {
  it('gives back every list and every row as it was written, also once Specrails starts again', () => {
    const db = database(), store = createScheduleStore(db)
    const groups = [list(), list({ id: 'g2', spendUsd: null, keepFree: null, createdBy: 'mcp', resumedAt: at('1:00'), closedAt: at('7:00'), warnedAt: at('23:00'), toldAt: at('7:01') })]
    const items = [
      row({ engine: { provider: 'codex', model: 'large', effort: 'high' }, lacks: [{ code: 'signin', detail: 'Codex', command: 'codex login', since: at('22:40') }], lookedAt: at('22:40'), tries: 2, nextTryAt: at('23:35') }),
      row({ id: 'r2', groupId: 'g2', what: { chain: 'K3' }, position: 1, state: 'launched', launchingAt: at('23:30'), launchedAt: at('23:31'), heldAt: at('7:00'), endedAt: at('8:00'), reason: { code: 'limit', usd: 20 }, specs: [{ id: 58, title: 'Returns', standing: 'delivered' }, { id: 59, title: 'Labels', standing: 'saved' }] }),
    ]
    store.save({ groups, items: items.slice(0, 1) }); store.save({ items: items.slice(1) })
    expect(store.read()).toEqual({ groups, items })
    expect(createScheduleStore(db).read()).toEqual({ groups, items })
    expect(readSchedule(db)).toEqual({ groups, items })
  })
  it('writes over what there was, and keeps the order in which it came', () => {
    const store = createScheduleStore(database())
    store.save({ groups: [list()], items: [row(), row({ id: 'r2', what: { spec: 42 } })] })
    store.save({ groups: [list({ spendUsd: 30 })], items: [row({ title: 'Another title' })] })
    expect(store.read().groups).toEqual([list({ spendUsd: 30 })])
    expect(store.read().items.map(({ id, title }) => [id, title])).toEqual([['r1', 'Another title'], ['r2', 'Sizes in the shop']])
  })
  it('lets a Spec, or a chain, wait in one row at most, and then writes nothing of that step', () => {
    for (const what of [{ spec: 41 }, { chain: 'K3' }]) {
      const store = createScheduleStore(database())
      store.save({ groups: [list()], items: [row({ what })] })
      expect(() => store.save({ groups: [list({ id: 'g2' })], items: [row({ id: 'r2', groupId: 'g2', what, state: 'launching' })] })).toThrow('UNIQUE')
      expect(store.read()).toEqual({ groups: [list()], items: [row({ what })] })
      // The same number in another project is another Spec, and what a night left behind does not count.
      store.save({ groups: [], items: [row({ id: 'r3', projectId: 'booking', what }), row({ id: 'r4', what, state: 'missed' }), row({ id: 'r5', what, state: 'launched' })] })
      expect(store.read().items).toHaveLength(4)
    }
  })
  it('gives the place of one to another in the same step, whatever the order they come in', () => {
    const store = createScheduleStore(database())
    store.save({ groups: [list()], items: [row()] })
    store.save({ items: [row({ id: 'r2' }), row({ state: 'left', reason: { code: 'removed' } })] })
    expect(store.read().items.map(({ id, state }) => [id, state])).toEqual([['r1', 'left'], ['r2', 'waiting']])
  })
  it('forgets a list with its rows, and none that ended later', () => {
    const store = createScheduleStore(database())
    store.save({ groups: [list(), list({ id: 'g2', endsAt: at('7:00', 27) })], items: [row(), row({ id: 'r2', groupId: 'g2', what: { spec: 42 } })] })
    store.forget(at('7:00')); expect(store.read().groups).toHaveLength(2)
    store.forget(at('8:00'))
    expect([store.read().groups.map(({ id }) => id), store.read().items.map(({ id }) => id)]).toEqual([['g2'], ['r2']])
  })
  it('remembers what was chosen the last time', () => {
    const db = database(), store = createScheduleStore(db)
    expect(store.lastChosen()).toBeNull()
    store.keepLastChosen({ hour: '23:30', endHour: '7:00', spendUsd: null, keepFree: 35 })
    expect(createScheduleStore(db).lastChosen()).toEqual({ hour: '23:30', endHour: '7:00', spendUsd: null, keepFree: 35 })
  })
  it('holds a whole night, with Specrails starting again in the middle', async () => {
    const w = world(), db = database(); Object.assign(w.ports.store, createScheduleStore(db))
    for (const id of [41, 42, 43]) w.has(id)
    await w.leave([41, 42, 43], { spendUsd: 20 }); await w.until(at('0:10'))
    Object.assign(w.ports.store, createScheduleStore(db)); w.restart(); await w.until(at('7:05'))
    expect(w.starts.map(({ spec }) => spec)).toEqual(['shop/41', 'shop/42', 'shop/43'])
    expect(readSchedule(db).items.map(({ state }) => state)).toEqual(['launched', 'launched', 'launched'])
    expect(w.schedule.view()).toMatchObject({ groups: [{ moment: 'over', counts: { delivered: 3 }, spentUsd: 6 }], last: { hour: '23:30', endHour: '07:00', spendUsd: 20 }, tell: [{ kind: 'night', counts: { delivered: 3 } }] })
  })
})

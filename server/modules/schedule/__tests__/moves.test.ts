import { describe, expect, it } from 'vitest'
import { ASK_AGAIN, asked, began, ended, held, isOnTheList, isUnderWay, joined, left, looked, missed, putBack, putOff, released, removed, restored, type ItemState, type ScheduleItem } from '../domain/schedule'
import { at } from '../__fixtures__/world'

const row = (more: Partial<ScheduleItem> = {}): ScheduleItem => ({
  id: 'r1', groupId: 'g1', projectId: 'shop', projectName: 'shop', title: 'Sizes in the shop', what: { spec: 41 }, position: 0, engine: null, state: 'waiting', reason: null, lacks: [], lookedAt: at('23:00'), tries: 0, nextTryAt: null,
  addedAt: at('22:31'), launchingAt: null, launchedAt: null, heldAt: null, endedAt: null, specs: [{ id: 41, title: 'Sizes in the shop', standing: 'saved' }], ...more,
})

describe('the moves of what is scheduled', () => {
  it('is asked for before anybody launches it, and began when somebody says so', () => {
    const asking = asked(row(), at('23:30'))
    expect(asking).toMatchObject({ state: 'launching', launchingAt: at('23:30'), launchedAt: null })
    expect(isOnTheList(asking)).toBe(true)
    const going = began(asking, at('23:31'))
    expect(going).toMatchObject({ state: 'launched', launchingAt: at('23:30'), launchedAt: at('23:31'), endedAt: null })
    expect(isUnderWay(going)).toBe(true)
  })
  it('waits longer each time it could not be started', () => {
    let item = row()
    const waits = Array.from({ length: 7 }, () => { item = putBack(asked(item, at('23:30')), at('23:30')); return (Date.parse(item.nextTryAt!) - Date.parse(at('23:30'))) / 60_000 })
    expect(waits).toEqual([1, 2, 5, 10, 15, 30, 30])
    expect(item).toMatchObject({ state: 'waiting', tries: 7, launchingAt: null, lacks: [] })
    expect(began(asked(item, at('23:59')), at('23:59'))).toMatchObject({ tries: 0, nextTryAt: null, lacks: [] })
  })
  it('does not count as a try that what it needs is not there, that a spending limit is used up, or that Specrails closed before asking', () => {
    expect(putOff(asked(row(), at('23:30')), at('23:30'))).toMatchObject({ state: 'waiting', tries: 0, nextTryAt: null, launchingAt: null, lacks: [] })
    expect(putOff(asked(row(), at('23:30')), at('23:30'), { code: 'limit' })).toMatchObject({ tries: 0, nextTryAt: null, lacks: [{ code: 'limit', since: at('23:30') }] })
    expect(putOff(asked(row({ tries: 3 }), at('23:30')), at('23:30'), { code: 'network' }, ASK_AGAIN)).toMatchObject({ tries: 3, nextTryAt: at('23:35'), lacks: [{ code: 'network', since: at('23:30') }] })
  })
  it('leaves the list, or did not begin, with its reason and when', () => {
    expect(left(row({ lacks: [{ code: 'signin', since: at('23:00') }] }), at('23:10'), { code: 'closed' })).toMatchObject({ state: 'left', reason: { code: 'closed' }, endedAt: at('23:10'), lacks: [] })
    expect(missed(row(), at('7:00'), { code: 'time' })).toMatchObject({ state: 'missed', reason: { code: 'time' }, endedAt: at('7:00') })
  })
  it('is put back as it was when the person took it off by mistake, whether it waited or had not begun', () => {
    expect(restored(removed(row(), at('22:40')))).toMatchObject({ state: 'waiting', reason: null, endedAt: null, lookedAt: null, position: 0 })
    const morning = missed(row(), at('7:00'), { code: 'asleep', from: at('23:10'), to: at('7:30') })
    expect(removed(morning, at('8:05'))).toMatchObject({ state: 'left', reason: { code: 'removed', was: 'asleep' } })
    expect(restored(removed(morning, at('8:05')))).toMatchObject({ state: 'missed', reason: { code: 'asleep', from: at('23:10'), to: at('7:30') } })
    expect(() => restored(left(row(), at('22:40'), { code: 'closed' }))).toThrow('Only what the person took off')
  })
  it('stays on hold once its hour limit comes, until the person lets it go or its list lets go of it', () => {
    const going = began(asked(row(), at('23:30')), at('23:30')), onHold = held(going, at('7:00'), { code: 'limit', usd: 20 })
    expect(onHold).toMatchObject({ state: 'launched', heldAt: at('7:00'), reason: { code: 'limit', usd: 20 }, endedAt: null })
    expect(released(onHold)).toMatchObject({ state: 'launched', heldAt: null, reason: null, endedAt: null })
    expect(ended(onHold, at('8:00'))).toMatchObject({ state: 'launched', heldAt: null, reason: null, endedAt: at('8:00') })
  })
  it('never goes from one state to another that is not a move of it', () => {
    const states: ItemState[] = ['waiting', 'launching', 'launched', 'left', 'missed'], has = (state: ItemState): ScheduleItem => row({ state, launchingAt: at('23:30'), reason: { code: 'closed' } }), when = at('23:40')
    const may: Record<string, ItemState[]> = { asked: ['waiting'], began: ['waiting', 'launching'], putBack: ['launching'], putOff: ['launching'], left: ['waiting', 'launching'], removed: ['waiting', 'missed'], missed: ['waiting', 'launching'], held: ['launched'], ended: ['launched'], released: ['launched'] }
    const moves: Record<string, (item: ScheduleItem) => ScheduleItem> = {
      asked: item => asked(item, when), began: item => began(item, when), putBack: item => putBack(item, when), putOff: item => putOff(item, when), removed: item => removed(item, when), left: item => left(item, when, { code: 'closed' }), missed: item => missed(item, when, { code: 'time' }), held: item => held(item, when, { code: 'time' }), ended: item => ended(item, when), released,
    }
    for (const [name, move] of Object.entries(moves)) for (const state of states) {
      if (may[name]!.includes(state)) expect(() => move(has(state)), `${name} from ${state}`).not.toThrow()
      else expect(() => move(has(state)), `${name} from ${state}`).toThrow()
    }
  })
  it('remembers since when something is missing, however many times it is looked at', () => {
    const first = looked(row(), at('23:00'), [{ code: 'signin', detail: 'Codex' }, { code: 'fetch', repository: 'web' }]), second = looked(first, at('23:01'), [{ code: 'signin', detail: 'Codex' }, { code: 'fetch', repository: 'api' }])
    expect(second.lacks).toEqual([{ code: 'signin', detail: 'Codex', since: at('23:00') }, { code: 'fetch', repository: 'api', since: at('23:01') }])
    expect(looked(second, at('23:02'), [])).toMatchObject({ lacks: [], lookedAt: at('23:02') })
  })
  it('waits with all of its chain once its Spec is in one', () => {
    expect(joined(row({ lacks: [{ code: 'signin', since: at('23:00') }] }), 'K1', 'Returns')).toMatchObject({ what: { chain: 'K1' }, title: 'Returns', lacks: [], lookedAt: null, position: 0 })
  })
})

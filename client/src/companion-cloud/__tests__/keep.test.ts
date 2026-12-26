import { describe, expect, it, vi } from 'vitest'
import { openKeep, type Cursor, type Identity, type KeptOrder, type SealedRecord } from '../keep'
import { createIndexedDb } from './indexed-db'

const PROFILE = 'work', ME = 'phone-1'
const identity = (device = ME) => ({ server: 'https://cloud.example', token: 't', device, seen: {}, approvers: [], compared: [], gone: [], versions: {} }) as unknown as Identity
const cursor = (since: number, keyId = 'k2'): Cursor => ({ keyId, since, past: null, whole: true, turns: {}, aside: [], older: {}, olderAt: 0 })
const record = (id: string, rev = 1): SealedRecord => ({ id, rev, keyVersion: 2, body: `${id}${rev}`, changedAt: rev })
async function keepOf() {
  const db = createIndexedDb(), keep = await openKeep(db.factory)
  await keep.enter(identity())
  expect(await keep.save(ME, PROFILE, null, { mark: 'm1', cursor: cursor(1) }, [record('a'), record('b')])).toBe(true)
  return { db, keep, ids: async () => (await keep.copy(PROFILE))?.records.map(({ id, rev }) => `${id}${rev}`) }
}

describe('what stays in the browser', () => {
  it('is not taken back by a tab that was left behind', async () => {
    const { keep, ids } = await keepOf()
    expect(await keep.save(ME, PROFILE, 'm1', { mark: 'm2', cursor: cursor(5) }, [record('a', 2)])).toBe(true)
    expect(await keep.save(ME, PROFILE, 'm1', { mark: 'm3', cursor: cursor(2) }, [record('b', 9)])).toBe(false)
    // Nor by one that starts from the beginning with the same key.
    expect(await keep.save(ME, PROFILE, null, { mark: 'm4', cursor: cursor(1) }, [record('c')])).toBe(false)
    expect([await keep.mark(PROFILE), (await keep.copy(PROFILE))!.cursor.since, await ids()]).toEqual(['m2', 5, ['a2', 'b1']])
  })

  it('is only of who is signed in: what comes late for another one is not written', async () => {
    const { db, keep } = await keepOf()
    await keep.wipe(ME)
    expect(await keep.save(ME, PROFILE, null, { mark: 'm2', cursor: cursor(1) }, [record('a')])).toBe(false)
    await keep.enter(identity('phone-2'))
    expect(await keep.save(ME, PROFILE, null, { mark: 'm2', cursor: cursor(1) }, [record('a')])).toBe(false)
    expect(await keep.change(ME, () => identity(ME))).toBeUndefined()
    await keep.wipe(ME)
    expect([(await keep.identity())!.device, db.rows('records'), db.rows('copies')]).toEqual(['phone-2', [], []])
  })

  it('has the notices of who is in, and of nobody else', async () => {
    const { db, keep } = await keepOf(), on = { on: true, names: false, off: [] }
    expect(await keep.notices()).toEqual({ identity: identity() })
    expect(await Promise.all([1, 2, 3].map(() => keep.changeNotices(ME, kept => ({ ...kept, n: kept.n + 1, wanted: on }))))).toEqual([1, 2, 3].map(n => ({ device: ME, n, wanted: on })))
    expect((await keep.notices()).kept).toEqual({ device: ME, n: 3, wanted: on })
    await keep.enter(identity('phone-2'))
    expect([await keep.changeNotices(ME, kept => kept), await keep.notices(), db.rows('own').length]).toEqual([undefined, { identity: identity('phone-2') }, 1])
    expect(await keep.changeNotices('phone-2', kept => kept)).toEqual({ device: 'phone-2', n: 0, wanted: { on: false, names: false, off: [] } })
    await keep.wipe('phone-2')
    expect(await keep.notices()).toEqual({})
  })

  it('has what was seen by who is in, and of nobody else, and writes nothing when it is the same', async () => {
    const { db, keep } = await keepOf(), nothing = { device: ME, profiles: [], seen: {} }
    expect(await keep.changeNews(ME, kept => kept)).toEqual(nothing)
    expect(db.rows('own')).toHaveLength(1)
    // Two tabs at once: none takes away what the other one says.
    await Promise.all(['a', 'b'].map(key => keep.changeNews(ME, kept => ({ ...kept, seen: { ...kept.seen, [key]: 0 } }))))
    expect(await keep.changeNews(ME, kept => kept)).toEqual({ ...nothing, seen: { a: 0, b: 0 } })
    await keep.enter(identity('phone-2'))
    expect([await keep.changeNews(ME, kept => ({ ...kept, seen: { c: 0 } })), await keep.changeNews('phone-2', kept => kept), db.rows('own').length]).toEqual([undefined, { ...nothing, device: 'phone-2' }, 1])
  })

  it('has nothing of an earlier key once another one opens it', async () => {
    const { keep, ids } = await keepOf()
    expect(await keep.save(ME, PROFILE, null, { mark: 'm2', cursor: cursor(1, 'k3') }, [record('a', 3)])).toBe(true)
    expect(await ids()).toEqual(['a3'])
  })

  it('is there again when the browser lets go of it, once for everything that asks', async () => {
    const { db, keep, ids } = await keepOf(), opened = vi.spyOn(db.factory, 'open')
    db.lose()
    expect(await Promise.all([keep.mark(PROFILE), keep.identity(), ids()])).toMatchObject(['m1', { device: ME }, ['a1', 'b1']])
    expect(opened).toHaveBeenCalledTimes(1)
    expect(await keep.save(ME, PROFILE, 'm1', { mark: 'm2', cursor: cursor(2) }, [record('c')])).toBe(true)
    keep.close()
    await expect(keep.identity()).rejects.toMatchObject({ name: 'InvalidStateError' })
    expect(opened).toHaveBeenCalledTimes(1)
  })

  it('has nothing of whoever was here before', async () => {
    const { db, keep } = await keepOf()
    await keep.enter(identity('phone-2'))
    expect([db.rows('records'), db.rows('copies')]).toEqual([[], []])
  })

  it('is still there when the page learns to keep the orders too', async () => {
    const db = createIndexedDb(), opening = db.factory.open('specrails-cloud', 1)
    // As the page made it when it only read.
    opening.onupgradeneeded = () => {
      const { result } = opening
      result.createObjectStore('own'); result.createObjectStore('attempts', { keyPath: 'state' }); result.createObjectStore('copies'); result.createObjectStore('records', { keyPath: ['profile', 'id'] })
    }
    await new Promise(resolve => { opening.onsuccess = resolve })
    const writing = opening.result.transaction(['own', 'copies', 'records'], 'readwrite')
    writing.objectStore('own').put(identity(), 'identity'); writing.objectStore('copies').put({ mark: 'm1', cursor: cursor(1) }, PROFILE); writing.objectStore('records').put({ profile: PROFILE, ...record('a') })
    await new Promise(resolve => { writing.oncomplete = resolve })
    const keep = await openKeep(db.factory)
    expect([(await keep.identity())!.device, (await keep.copy(PROFILE))!.records.map(({ id }) => id), await keep.orders(ME)]).toEqual([ME, ['a'], []])
    expect(await keep.addOrder(ME, order(1), () => true)).toBe(true)
  })
})

const order = (seq: number, state: KeptOrder['state'] = 'done'): KeptOrder => ({ id: `order-${seq}`, to: 'studio', kind: 'spec.stop', profile: PROFILE, project: 'atlas', item: 'spec/1', seq, at: 1, expiresAt: 2, state, replies: 0, changedAt: 1 })
describe('what was asked', () => {
  it('has a number that no tab gives twice', async () => {
    const { db, keep } = await keepOf(), other = await openKeep(db.factory), next = (last: number): number => last + 1
    expect((await Promise.all([keep.number(ME, next), other.number(ME, next), keep.number(ME, next), other.number(ME, next)])).sort()).toEqual([1, 2, 3, 4])
    expect(await keep.number('phone-2', next)).toBeUndefined()
    await keep.enter(identity('phone-2'))
    expect(await keep.number('phone-2', next)).toBe(1)
  })
  it('is only of who is signed in', async () => {
    const { db, keep } = await keepOf()
    await keep.addOrder(ME, order(1), () => true)
    await keep.enter(identity('phone-2'))
    expect(db.rows('orders')).toEqual([])
    await keep.addOrder('phone-2', order(2), () => true)
    expect(await keep.addOrder(ME, order(3), () => true)).toBe(false)
    expect(await keep.changeOrder(ME, 'order-2', before => ({ ...before, state: 'failed' }))).toBeUndefined()
    await keep.dropOrder(ME, 'order-2')
    expect([await keep.orders(ME), (await keep.orders('phone-2')).map(({ id, state }) => [id, state])]).toEqual([[], [['order-2', 'done']]])
    await keep.wipe('phone-2')
    expect(db.rows('orders')).toEqual([])
  })
  it('goes when there are fifty after it, if nobody waits for it', async () => {
    const { keep } = await keepOf()
    for (let seq = 1; seq <= 53; seq++) await keep.addOrder(ME, order(seq, seq === 2 ? 'waiting' : 'done'), ({ state }) => state === 'done')
    const kept = (await keep.orders(ME)).map(({ seq }) => seq)
    expect([kept.length, kept[0], kept.slice(-2)]).toEqual([51, 53, [4, 2]])
  })
  it('is changed over what another tab left', async () => {
    const { db, keep } = await keepOf(), other = await openKeep(db.factory), more = (before: KeptOrder): KeptOrder => ({ ...before, replies: before.replies + 1 })
    await keep.addOrder(ME, order(1), () => true)
    await Promise.all([keep.changeOrder(ME, 'order-1', more), other.changeOrder(ME, 'order-1', more), keep.changeOrder(ME, 'order-1', () => null), keep.changeOrder(ME, 'order-9', more)])
    expect(await keep.orders(ME)).toEqual([{ ...order(1), replies: 2 }])
  })
})

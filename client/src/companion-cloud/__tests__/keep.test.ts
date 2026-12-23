import { describe, expect, it, vi } from 'vitest'
import { openKeep, type Cursor, type Identity, type SealedRecord } from '../keep'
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
})

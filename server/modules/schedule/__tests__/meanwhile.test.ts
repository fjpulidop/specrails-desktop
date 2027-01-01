import { describe, expect, it } from 'vitest'
import { at, settle, world, type World } from '../__fixtures__/world'

const started = (w: World): string[] => w.starts.map(({ spec }) => spec)
async function left(change: (w: World) => void): Promise<World> {
  const w = world(); w.has(41); w.has(42); await w.leave([41, 42]); await settle(); change(w); await w.until(at('18:05')); return w
}

describe('what changes between leaving it and its hour', () => {
  it('begins as it is at its hour when the person edits it, and it says so', async () => {
    const w = await left(one => { one.spec(41).editedAt = at('18:03'); one.spec(41).title = 'Another title' })
    expect(w.group().items[0]).toMatchObject({ state: 'waiting', title: 'Another title', specs: [{ edited: true }] })
    await w.until(at('23:35'))
    expect(started(w)).toEqual(['shop/41', 'shop/42'])
  })
  it.each<[string, (w: World) => void, object]>([
    ['is launched by hand', w => w.byHand(41), { code: 'started', at: at('18:00') }],
    ['is taken live', w => { w.byHand(41); w.spec(41).standing = 'live' }, { code: 'started', at: at('18:00'), live: true }],
    ['is launched by hand and has already stopped', w => { w.byHand(41); w.spec(41).standing = 'stopped' }, { code: 'started', at: at('18:00') }],
    ['is delivered', w => { w.spec(41).standing = 'delivered' }, { code: 'delivered' }],
    ['is merged', w => { w.spec(41).standing = 'merged' }, { code: 'delivered' }],
    ['is closed', w => { w.spec(41).standing = 'closed' }, { code: 'closed' }],
    ['is discarded', w => { w.spec(41).standing = 'discarded' }, { code: 'discarded' }],
    ['is an Intent again', w => { w.spec(41).standing = 'intent' }, { code: 'intent' }],
    ['is deleted', w => w.deletes(41), { code: 'deleted' }],
    ['has its project removed', w => { w.projects.delete('shop'); w.has(42, { projectId: 'booking' }) }, { code: 'project' }],
    ['is taken by another computer', w => { w.elsewhere.set('shop/41', 'Office') }, { code: 'elsewhere', detail: 'Office' }],
  ])('leaves the list by itself, with its reason, when it %s', async (_, change, reason) => {
    const w = await left(change), row = w.row(41)
    expect(row).toMatchObject({ state: 'left', endedAt: at('18:05') })
    expect(row.reason).toEqual(reason)
    // It is told by its name even if nothing of it can be read, and it is of no count.
    expect(w.group().items.find(({ id }) => id === row.id)).toMatchObject({ title: 'Spec 41', project: { name: 'shop' }, specs: [{ id: 41 }], reason })
    await w.until(at('7:05'))
    expect(started(w).filter(spec => spec === 'shop/41')).toHaveLength(w.starts.some(({ by }) => by === 'person') ? 1 : 0)
  })
  it('keeps everybody else of the list as they were', async () => {
    const w = await left(one => one.deletes(41)); await w.until(at('7:05'))
    expect(started(w)).toEqual(['shop/42'])
    expect(w.group().counts).toMatchObject({ delivered: 1, missed: 0 })
  })
})

describe('what happens to what already began', () => {
  it('is with the person while they write, and goes back to its rail by itself', async () => {
    const w = world(); w.has(41, { minutes: 120 }); await w.leave([41]); await w.until(at('23:45'))
    Object.assign(w.spec(41), { standing: 'live', comesBack: true }); await w.until(at('0:10'))
    expect(w.group()).toMatchObject({ moment: 'working', counts: { needsYou: 1 }, items: [{ specs: [{ standing: 'live' }] }] })
    expect(w.row(41).endedAt).toBeNull()
    Object.assign(w.spec(41), { standing: 'queued', comesBack: undefined }); await w.until(at('7:00'))
    expect(w.group().counts).toMatchObject({ delivered: 1 })
  })
  it('is out of the list when the person keeps it, and still counts among what waits for them', async () => {
    const w = world(); w.has(41, { minutes: 120 }); await w.leave([41], { spendUsd: 20 }); await w.until(at('23:45')); w.spec(41).standing = 'live'; await w.until(at('23:50'))
    expect(w.row(41)).toMatchObject({ state: 'launched', endedAt: at('23:50') })
    expect(w.group()).toMatchObject({ moment: 'over', counts: { needsYou: 1 } })
  })
  it('is let go when it is discarded, deleted, taken by another computer or its project is removed', async () => {
    const ways: Array<[(w: World) => void, object | undefined]> = [
      [w => { w.spec(41).standing = 'discarded' }, undefined], [w => w.deletes(41), { code: 'deleted' }], [w => { w.elsewhere.set('shop/41', 'Office') }, { code: 'elsewhere', detail: 'Office' }], [w => { w.projects.clear() }, { code: 'project' }],
    ]
    for (const [change, reason] of ways) {
      const w = world(); w.has(41, { minutes: 120 }); await w.leave([41]); await w.until(at('23:45')); change(w); await w.until(at('23:50'))
      expect(w.row(41).endedAt).toBe(at('23:50'))
      expect(w.group()).toMatchObject({ counts: { working: 0, delivered: 0, needsYou: 0 }, items: [{ specs: [{ standing: 'gone' }], ...(reason ? { reason } : {}) }] })
    }
  })
  it('shows it as it is now, also when the person launched it again', async () => {
    const w = world(); w.has(41, { ends: { rule: 'machine', reason: 'x' } }); await w.leave([41]); await w.until(at('8:05'))
    expect(w.group().counts).toMatchObject({ stopped: 1 })
    w.spec(41).ends = 'delivered'; w.byHand(41); await w.until(at('9:30'))
    expect(w.group().counts).toMatchObject({ stopped: 0, delivered: 1 })
    expect(w.schedule.view().byHand).toMatchObject([{ id: 'hand:shop/41', specs: [{ standing: 'delivered' }] }])
  })
})

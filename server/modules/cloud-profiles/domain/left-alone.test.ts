import { describe, expect, it } from 'vitest'
import type { Json, JsonObject } from './contract'
import { asIfNotLeft, leftAlone } from './left-alone'

const AT = '2026-12-23T10:00:00.000Z', LATER = '2026-12-24T10:00:00.000Z'
const spec = (record: JsonObject, card: JsonObject = {}): JsonObject => ({ uid: 'u', card: { status: 'in_progress', ...card }, record: { title: 'Pay', revision: 1, savedAt: AT, mode: 'alone', ...record } })
const recordOf = (content: Json): JsonObject => (content as { record: JsonObject }).record

describe('a copy that goes on only on this computer', () => {
  it('has nothing being built by somebody else, and says who was building it', () => {
    // The client says these in the language of the app (`cloud-words.test.ts`).
    const there = 'St. Mary. MacBook was building it when this project went on only on this computer. '
    expect(leftAlone('spec', spec({ state: 'building' }), 'St. Mary. MacBook', AT)).toMatchObject({ card: { status: 'in_progress' }, record: { state: 'stopped', stop: { rule: 'person', reason: `${there}Start it to build it here.`, at: AT } } })
    expect(leftAlone('chain', { id: 'K1', state: 'running' }, 'St. Mary. MacBook', AT)).toEqual({ id: 'K1', state: 'held', heldReason: `${there}Launch it to build it here.` })
    expect(leftAlone('chain', { state: 'running' }, '', AT)!.heldReason).toBe('It was not being built here when this project went on only on this computer. Launch it to build it here.')
  })
  it('keeps everything else as it is', () => {
    for (const state of ['intent', 'saved', 'stopped', 'delivered', 'closed']) expect(leftAlone('spec', spec({ state }), 'Tower', AT)).toBeNull()
    for (const state of ['draft', 'held', 'done']) expect(leftAlone('chain', { state }, 'Tower', AT)).toBeNull()
    expect([leftAlone('spec', { uid: 'u', card: {} }, 'Tower', AT), leftAlone('spec', null, 'Tower', AT), leftAlone('mission', { state: 'building' }, 'Tower', AT)]).toEqual([null, null, null])
  })
})

describe('the same copy, opened from the cloud again', () => {
  const left = leftAlone('spec', spec({ state: 'building', title: 'Pay less' }), 'Tower', AT)!
  it('is where the cloud says, with what the person changed in it', () => {
    const delivered = spec({ state: 'delivered', delivery: { deliveredAt: LATER } }, { status: 'on_review' }), seen = asIfNotLeft('spec', left, delivered) as JsonObject
    expect([recordOf(seen), seen.card]).toEqual([expect.objectContaining({ title: 'Pay less', state: 'delivered', delivery: { deliveredAt: LATER } }), { status: 'on_review' }])
    expect(recordOf(seen)).not.toHaveProperty('stop')
    const chain = leftAlone('chain', { id: 'K1', state: 'running', specs: [1] }, 'Tower', AT)!
    expect(asIfNotLeft('chain', chain, { id: 'K1', state: 'running', specs: [1, 2], launchedAt: AT })).toEqual({ id: 'K1', state: 'running', specs: [1], launchedAt: AT })
  })
  it('keeps what the person decided there: to start it, to stop it, to close it, or to move its card', () => {
    const theirs = spec({ state: 'building' }), moved = { ...left, card: { status: 'todo' } } as JsonObject
    for (const state of ['building', 'closed', 'discarded']) { const mine = { ...left, record: { ...recordOf(left), state } }; expect(asIfNotLeft('spec', mine, theirs)).toBe(mine) }
    const stopped = spec({ state: 'stopped', stop: { rule: 'person', reason: 'I need the key.', at: AT } })
    expect(asIfNotLeft('spec', stopped, theirs)).toBe(stopped)
    expect((asIfNotLeft('spec', moved, theirs) as JsonObject).card).toEqual({ status: 'todo' })
    const launched = { id: 'K1', state: 'running' }
    expect(asIfNotLeft('chain', launched, { id: 'K1', state: 'held' })).toBe(launched)
    for (const theirs of [null, { uid: 'u', card: {} }]) expect(asIfNotLeft('spec', left, theirs)).toBe(left)
  })
})

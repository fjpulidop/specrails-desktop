import { beforeEach, describe, expect, it } from 'vitest'
import { initDesktopDb } from '../../../desktop-db'
import { KEPT_MS, createOrderLedger, type OrderLedger, type OrderRow } from './order-ledger'

const row = (id: string, more: Partial<OrderRow> = {}): OrderRow => ({
  direction: 'in', id, peer: 'laptop', name: 'Laptop', kind: 'spec.start', profile: 'p', project: 'c', item: 'spec/1', title: 'Pay', seq: 1, taken: true, at: 10, expiresAt: 20, state: 'running', reply: null, replies: 0, answered: false, body: null, createdAt: 10, changedAt: 10, ...more,
})
let ledger: OrderLedger
beforeEach(() => { ledger = createOrderLedger(initDesktopDb(':memory:')) })

describe('what was asked between the computers', () => {
  it('keeps all of it, and one that is here cannot be written again', () => {
    const asked = row('a', { reply: { v: 1, state: 'refused', code: 'changed' }, state: 'refused', replies: 2, answered: true })
    ledger.add(asked)
    expect(ledger.find('in', 'a')).toEqual(asked)
    expect(() => ledger.add(asked)).toThrow(/UNIQUE/)
    // The same number may be of one that went.
    ledger.add({ ...asked, direction: 'out' })
    expect(ledger.find('out', 'a')?.direction).toBe('out')
    expect(ledger.find('in', 'b')).toBeUndefined()
  })
  it('knows which ones are not over, and which ended without the server knowing', () => {
    ledger.add(row('a')); ledger.add(row('b', { state: 'done' })); ledger.add(row('c', { state: 'done', answered: true })); ledger.add(row('d', { direction: 'out', state: 'sending', body: 'x' }))
    expect(ledger.open('in').map(({ id }) => id)).toEqual(['a'])
    expect(ledger.open('out').map(({ id }) => id)).toEqual(['d'])
    expect(ledger.unanswered().map(({ id }) => id)).toEqual(['b'])
    ledger.change('in', 'a', { state: 'unknown', reply: { v: 1, state: 'unknown' }, replies: 1 }, 30)
    expect(ledger.find('in', 'a')).toMatchObject({ state: 'unknown', replies: 1, changedAt: 30, createdAt: 10 })
    expect(ledger.unanswered().map(({ id }) => id)).toEqual(['a', 'b'])
  })
  it('the last number taken is of one sender and one thing, and one that was refused leaves none', () => {
    ledger.add(row('a', { seq: 5 })); ledger.add(row('b', { seq: 9, taken: false, state: 'refused' })); ledger.add(row('c', { seq: 7, peer: 'phone' })); ledger.add(row('d', { seq: 8, item: 'spec/2' })); ledger.add(row('e', { seq: 11, direction: 'out' })); ledger.add(row('f', { seq: 12, project: 'other' }))
    expect(ledger.lastTaken('laptop', 'c', 'spec/1')).toBe(5)
    expect(ledger.lastTaken('laptop', 'c', 'spec/3')).toBe(0)
  })
  it('counts what came from one sender in a time, refused or not', () => {
    ledger.add(row('a', { createdAt: 100 })); ledger.add(row('b', { createdAt: 200, taken: false })); ledger.add(row('c', { createdAt: 200, kind: 'spec.stop' })); ledger.add(row('d', { createdAt: 200, kind: null, taken: false })); ledger.add(row('e', { createdAt: 200, peer: 'phone' })); ledger.add(row('f', { createdAt: 9_000 }))
    const came = (id: string, peer: string, since: number) => Object.fromEntries(ledger.cameBeside(id, peer, since).map(({ kind, all, taken }) => [String(kind), [all, taken]]))
    expect(came('x', 'laptop', 100)).toEqual({ null: [1, 0], 'spec.start': [2, 1], 'spec.stop': [1, 1] })
    expect(came('a', 'laptop', 0)).toEqual({ null: [1, 0], 'spec.start': [2, 1], 'spec.stop': [1, 1] })
    expect(came('x', 'nobody', 0)).toEqual({})
  })
  it('is read by pages, newest first, and forgets what is old and over', () => {
    for (let at = 0; at < 150; at++) ledger.add(row(`o${String(at).padStart(3, '0')}`, { createdAt: Math.floor(at / 2), state: 'done' }))
    const first = ledger.page(), second = ledger.page(first.at(-1))
    expect([first.length, second.length, first[0]!.id, second.at(-1)!.id]).toEqual([100, 50, 'o149', 'o000'])
    expect(new Set([...first, ...second].map(({ id }) => id)).size).toBe(150)
    ledger.add(row('open', { createdAt: 0 }))
    ledger.prune(KEPT_MS + 1_000)
    expect(ledger.page().map(({ id }) => id)).toEqual(['open'])
  })
})

describe('whom this computer accepts orders from', () => {
  it('is nobody until it is said, and since then', () => {
    expect(ledger.acceptedSince('laptop')).toBeNull()
    ledger.accept('laptop', 100)
    ledger.accept('laptop', 50)
    expect([ledger.acceptedSince('laptop'), ledger.senders()]).toEqual([100, ['laptop']])
    ledger.stopAccepting('laptop')
    expect(ledger.acceptedSince('laptop')).toBeNull()
    ledger.accept('laptop', 200)
    expect(ledger.acceptedSince('laptop')).toBe(200)
  })
  it('goes with everything else when it is another account', () => {
    ledger.accept('laptop', 100); ledger.add(row('a'))
    ledger.clear()
    expect([ledger.senders(), ledger.page()]).toEqual([[], []])
  })
})

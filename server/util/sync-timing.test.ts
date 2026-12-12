import { afterEach, describe, expect, it } from 'vitest'
import { performance } from 'node:perf_hooks'
import { observeSyncWork, timedSync } from './sync-timing'

function block(ms: number) {
  const until = performance.now() + ms
  while (performance.now() < until) { /* busy */ }
}

afterEach(() => observeSyncWork(null))

describe('timedSync', () => {
  it('reports long synchronous work to the observer and returns its value', () => {
    const seen: Array<[string, number]> = []
    observeSyncWork((label, ms) => seen.push([label, ms]))
    expect(timedSync('replay', () => { block(60); return 7 })).toBe(7)
    expect(timedSync('quick', () => 1)).toBe(1)
    expect(seen.map(([label]) => label)).toEqual(['replay'])
    expect(seen[0]![1]).toBeGreaterThanOrEqual(55)
  })

  it('reports work that threw, and a failing observer never breaks the work', () => {
    observeSyncWork(() => { throw new Error('probe down') })
    expect(() => timedSync('boom', () => { block(60); throw new Error('work failed') })).toThrow('work failed')
    expect(timedSync('fine', () => { block(60); return 'ok' })).toBe('ok')
  })

  it('without an observer it only runs the work', () => {
    expect(timedSync('x', () => 3)).toBe(3)
  })
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { createAwakeLog, type AwakeLog, type Gap } from '../awake'

const MINUTE = 60_000, HOUR = 60 * MINUTE
const START = Date.parse('2026-12-24T22:00:00.000Z')

describe('when this computer slept and when Specrails was closed', () => {
  let log: AwakeLog, kept: string | undefined
  const store = { load: () => kept, save: (value: string) => { kept = value } }
  const opens = (): void => { log = createAwakeLog(store) }
  /** Time goes by with the app at work. */
  const goesBy = (ms: number): void => { vi.advanceTimersByTime(ms) }
  /** The clock on the wall goes on and nothing runs. */
  const sleeps = (ms: number): void => { vi.setSystemTime(Date.now() + ms) }
  const closes = (): void => { log.stop() }
  /** Each gap in minutes since the beginning. */
  const gaps = () => log.gaps().map(({ from, to, closed }: Gap) => [(Date.parse(from) - START) / MINUTE, (Date.parse(to) - START) / MINUTE, ...(closed ? ['closed'] : [])])

  beforeEach(() => { vi.useFakeTimers({ now: START }); kept = undefined; opens() })
  afterEach(() => { log.stop(); vi.useRealTimers() })

  it('nothing is lost while it runs, also when the computer is too busy to write a mark on time', () => {
    goesBy(3 * HOUR)
    sleeps(1.4 * MINUTE)
    goesBy(3 * HOUR)
    expect(gaps()).toEqual([])
    expect(log.lost(START, Date.now())).toBe(0)
  })

  it('a sleep is known as soon as anybody asks, and only what falls inside is lost', () => {
    goesBy(10 * MINUTE)
    sleeps(8 * HOUR)
    expect(log.lost(START, Date.now())).toBe(8 * HOUR)
    expect(gaps()).toEqual([[10, 490]])
    expect(log.lost(START, START + HOUR)).toBe(50 * MINUTE)
    expect(log.lost(START + 9 * HOUR, START + 10 * HOUR)).toBe(0)
    expect(log.lost(START, START + 5 * MINUTE)).toBe(0)
  })

  it('a closed computer that wakes for some seconds goes on asleep; one that was used in between slept twice', () => {
    goesBy(10 * MINUTE)
    for (let wake = 0; wake < 3; wake++) { sleeps(24 * MINUTE); goesBy(40_000) }
    expect(gaps()).toHaveLength(1)
    goesBy(30 * MINUTE)
    sleeps(HOUR)
    goesBy(MINUTE)
    expect(gaps()).toHaveLength(2)
  })

  it('closed is not asleep, and a quick restart is neither', () => {
    goesBy(10 * MINUTE)
    closes(); sleeps(2 * MINUTE); opens()
    expect(gaps()).toEqual([])
    goesBy(3 * MINUTE)
    closes(); sleeps(2 * HOUR); opens()
    expect(gaps()).toEqual([[15, 135, 'closed']])
    expect(log.lost(START, Date.now())).toBe(2 * HOUR)
  })

  it('a sleep and then a restart, inside one same turn, are both taken off it', () => {
    goesBy(10 * MINUTE)
    sleeps(3 * HOUR)
    expect(log.isSettled()).toBe(false)
    goesBy(MINUTE)
    closes(); sleeps(HOUR); opens()
    goesBy(4 * MINUTE)
    expect(gaps()).toEqual([[10, 190], [191, 251, 'closed']])
    expect(log.lost(START + 5 * MINUTE, Date.now())).toBe(4 * HOUR)
  })

  it('nothing begins by itself until the computer has been awake for two minutes; opening the app is not waited after', () => {
    expect(log.isSettled()).toBe(true)
    goesBy(10 * MINUTE)
    sleeps(HOUR)
    expect(log.isSettled()).toBe(false)
    goesBy(1.9 * MINUTE)
    expect(log.isSettled()).toBe(false)
    goesBy(0.1 * MINUTE)
    expect(log.isSettled()).toBe(true)
    closes(); sleeps(HOUR); opens()
    expect(log.isSettled()).toBe(true)
  })

  it('a clock that is put back is no sleep, and what comes after it is still seen', () => {
    goesBy(10 * MINUTE)
    sleeps(-HOUR)
    goesBy(5 * MINUTE)
    expect(gaps()).toEqual([])
    sleeps(HOUR)
    expect(log.lost(Date.now() - 2 * HOUR, Date.now())).toBe(HOUR)
  })

  it('what is a month old is forgotten, and marks that cannot be read begin again', () => {
    sleeps(HOUR)
    goesBy(MINUTE)
    for (let day = 0; day < 31; day++) { closes(); sleeps(24 * HOUR); opens() }
    expect(gaps()).toHaveLength(30)
    closes(); kept = '{"last"'; opens()
    expect(gaps()).toEqual([])
    expect(JSON.parse(kept!)).toEqual({ last: new Date().toISOString(), gaps: [] })
  })
})

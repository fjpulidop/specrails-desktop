import { afterEach, beforeEach, expect, it, vi } from 'vitest'
import { CloudRefusal, CloudUnreachable, hasNoNetwork } from '../ports'
import { createRests } from './rests'

let clock: number, random: number
const rests = () => createRests(() => clock)
beforeEach(() => { clock = 1_000_000; random = 0.999999; vi.spyOn(Math, 'random').mockImplementation(() => random) })
afterEach(() => { vi.restoreAllMocks() })
/** How many whole seconds it lasts. */
function lasts(own: ReturnType<typeof rests>, of = 'one'): number {
  const from = clock
  while (own.isOn(of)) clock += 1000
  return (clock - from) / 1000
}

it('gives nothing for a failure on its own, and then up to twice as long each time, never over a minute', () => {
  const own = rests(), each: number[] = []
  expect(own.isOn('one')).toBe(false)
  for (let time = 0; time < 6; time++) { own.failed('one'); each.push(lasts(own)) }
  expect(each).toEqual([0, 20, 40, 60, 60, 60])
  for (let time = 0; time < 2000; time++) own.failed('one')
  expect(lasts(own)).toBe(60)
})
it('is not the same for every computer, and never less than three quarters', () => {
  random = 0
  const own = rests(), each: number[] = []
  for (let time = 0; time < 5; time++) { own.failed('one'); each.push(lasts(own)) }
  expect(each).toEqual([0, 15, 30, 45, 45])
})
it('ends when the server attends, and each thing has its own', () => {
  const own = rests()
  expect(own.areAny()).toBe(false)
  for (const of of ['one', 'one', 'other', 'other']) own.failed(of)
  own.over('one')
  expect(own.areAny()).toBe(true)
  expect([own.isOn('one'), own.isOn('other')]).toEqual([false, true])
  own.failed('one')
  expect(own.isOn('one')).toBe(false)
})
it('is cut short for who asks for something, and goes on growing if it fails again', () => {
  const own = rests()
  own.failed('one'); own.failed('one'); own.interrupt()
  expect(own.isOn('one')).toBe(false)
  own.failed('one')
  expect(lasts(own)).toBe(40)
})
it('does not wait for a clock that jumps', () => {
  const own = rests()
  own.failed('one'); own.failed('one')
  clock -= 24 * 3_600_000
  expect(own.isOn('one')).toBe(false)
})
it('knows that there is no network from a server that does not answer', () => {
  expect(['ENOTFOUND', 'ENETUNREACH', 'ECONNREFUSED', 'TimeoutError', 'HTTP 503, not JSON', undefined].map(why => hasNoNetwork(new CloudUnreachable(why)))).toEqual([true, true, false, false, false, false])
  expect([hasNoNetwork(new CloudRefusal(500, 'internal')), hasNoNetwork(new Error('ENOTFOUND'))]).toEqual([false, false])
})

import { afterEach, beforeEach, describe, expect, it, vi } from 'vitest'
import { deliveryAnswered, tellHowItEnds } from './unheard-delivery'

let ends: (text: string | undefined) => void, fails: (error: Error) => void
let ended: Promise<string | undefined>
let busy: boolean, said: string[]
const agent = { busy: () => busy, say: (text: string) => { said.push(text) } }
beforeEach(() => { vi.useFakeTimers(); busy = false; said = []; ended = new Promise((resolve, reject) => { ends = resolve; fails = reject }) })
afterEach(() => { deliveryAnswered('d1'); vi.useRealTimers() })

describe('a delivery that ends when nobody is waiting for its answer', () => {
  it('is told to the agent once it is not at work, and once', async () => {
    busy = true
    tellHowItEnds('d1', ended, agent, 100)
    ends('Not delivered.')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said).toEqual([])
    busy = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said).toEqual(['Not delivered.'])
  })

  it('is not told to an agent that asked again: it has the answer there', async () => {
    tellHowItEnds('d1', ended, agent, 100)
    deliveryAnswered('d1')
    ends('Delivered.')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said).toEqual([])
    // The same when it asks while its turn still runs.
    busy = true
    tellHowItEnds('d1', Promise.resolve('Delivered.'), agent, 100)
    await vi.advanceTimersByTimeAsync(250)
    deliveryAnswered('d1')
    busy = false
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said).toEqual([])
  })

  it('is told once however many calls ended without it, and another delivery is another matter', async () => {
    tellHowItEnds('d1', ended, agent, 100)
    tellHowItEnds('d1', ended, agent, 100)
    tellHowItEnds('d2', Promise.resolve('The other one.'), agent, 100)
    ends('Delivered.')
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said.sort()).toEqual(['Delivered.', 'The other one.'])
  })

  it('says nothing when there is nothing to say', async () => {
    tellHowItEnds('d1', ended, agent, 100)
    ends(undefined)
    await vi.advanceTimersByTimeAsync(1_000)
    tellHowItEnds('d1', new Promise((_resolve, reject) => { fails = reject }), agent, 100)
    fails(new Error('cut'))
    await vi.advanceTimersByTimeAsync(1_000)
    expect(said).toEqual([])
  })
})

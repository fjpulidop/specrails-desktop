import { describe, expect, it } from 'vitest'
import { advanced, arrived, isOut, revealWindowMs, shownWhole, visibleEnd } from '../reveal'
// The phone's tests hold their own version of these rules to the same cases.
import cases from './written-text-cases.json'

describe('how text comes out', () => {
  it('spreads what arrives over a short time, longer when it is a lot', () => {
    for (const { waiting, ms } of cases.windowMs) expect(Math.round(revealWindowMs(waiting)), `${waiting} waiting`).toBe(ms)
  })

  it.each(cases.timeline.map((play) => [play.name, play] as const))('is even whatever it arrives in: %s', (_name, { arrivals, positionAt }) => {
    let reveal = shownWhole(0)
    let next = 0
    const seen: number[][] = []
    for (let t = 0; t <= 1200; t += 10) {
      if (t) reveal = advanced(reveal, 10)
      while (next < arrivals.length && arrivals[next]![0]! <= t) reveal = arrived(reveal, arrivals[next++]![1]!)
      if (t % 100 === 0) seen.push([t, Math.round(reveal.position)])
    }
    expect(seen).toEqual(positionAt)
    expect(isOut(reveal)).toBe(true)
  })

  it('cuts after a whole word, and never before what is seen', () => {
    for (const { text, position, from, end } of cases.visibleEnd) expect(visibleEnd(text, position, from), JSON.stringify(text)).toBe(end)
  })

  it('makes up for a paused frame with the next one', () => {
    const text = arrived(shownWhole(0), 100)
    expect(advanced(text, 5_000).position).toBe(100)
    expect(advanced(text, -5).position).toBe(0)
  })
})

import { describe, expect, it } from 'vitest'
import { cameWhole, followed } from '../followed'
import cases from './followed-cases.json'

/** The phone holds itself to the same cases. */
describe('where a conversation that is followed goes', () => {
  it.each(cases.cameWhole)('tells what comes whole from what flows: $of', ({ length, tookMs, is }) => {
    expect(cameWhole(length, tookMs)).toBe(is)
  })

  it.each(cases.followed)('goes to its end, or to the first line of a long text: $of', ({ view, whole, to }) => {
    expect(followed(view, whole)).toEqual(to)
  })

  it.each(cases.written)('goes on until that line is at the top, and lets go: $of', ({ height, top: from, steps }) => {
    let top = from
    for (const { length, whole, to } of steps) {
      const now = followed({ top, height, length }, whole)
      expect(now).toEqual(to)
      top = now.top
    }
  })
})

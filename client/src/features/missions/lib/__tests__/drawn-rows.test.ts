import { describe, expect, it } from 'vitest'
import { growRows, moreRows, openRows } from '../drawn-rows'

const SHORT = (): number => 100

describe('which rows are drawn as they are', () => {
  it('draws the newest first, and in a long conversation leaves the others to a virtual list', () => {
    expect(openRows(10, null, SHORT)).toEqual({ from: 0, isVirtual: false })
    expect(openRows(100, null, SHORT)).toEqual({ from: 76, isVirtual: false })
    expect(openRows(400, null, SHORT)).toEqual({ from: 376, isVirtual: true })
  })

  it('adds the ones before them a few at a time, until all are there', () => {
    const first = openRows(100, null, SHORT)
    const next = moreRows(first, SHORT)
    expect(next).toEqual({ from: 28, isVirtual: false })
    expect(moreRows(next, SHORT)).toEqual({ from: 0, isVirtual: false })
  })

  it('draws fewer at once when they are long, and always one more', () => {
    const lengthOf = (index: number): number => (index % 2 ? 7_000 : 100)
    expect(openRows(100, null, lengthOf)).toEqual({ from: 95, isVirtual: false })
    expect(moreRows({ from: 95, isVirtual: false }, lengthOf)).toEqual({ from: 89, isVirtual: false })
    expect(moreRows({ from: 3, isVirtual: false }, () => 1_000_000)).toEqual({ from: 2, isVirtual: false })
  })

  it('opens in the middle with the same rows that it had, so that its place is the same', () => {
    expect(openRows(400, { from: 300, isVirtual: true }, SHORT)).toEqual({ from: 300, isVirtual: true })
    expect(openRows(280, { from: 300, isVirtual: true }, SHORT)).toEqual({ from: 280, isVirtual: true })
    expect(openRows(400, { from: 0, isVirtual: false }, SHORT)).toEqual({ from: 0, isVirtual: false })
  })

  it('moves rows to the virtual list only when the end is what is seen, always leaving the last ones out', () => {
    const whole = { from: 0, isVirtual: false }
    expect(growRows(whole, 250, true)).toBe(whole)
    expect(growRows(whole, 251, false)).toBe(whole)
    expect(growRows(whole, 251, true)).toEqual({ from: 211, isVirtual: true })
    const virtual = { from: 211, isVirtual: true }
    expect(growRows(virtual, 371, true)).toBe(virtual)
    expect(growRows(virtual, 372, false)).toBe(virtual)
    expect(growRows(virtual, 372, true)).toEqual({ from: 332, isVirtual: true })
  })
})

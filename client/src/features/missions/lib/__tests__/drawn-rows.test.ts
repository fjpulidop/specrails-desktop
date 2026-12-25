import { describe, expect, it } from 'vitest'
import { growRows, openRows } from '../drawn-rows'

describe('which rows are drawn as they are', () => {
  it('draws the newest first, and in a long conversation leaves the others to a virtual list', () => {
    expect(openRows(10, null)).toEqual({ from: 0, isVirtual: false })
    expect(openRows(100, null)).toEqual({ from: 76, isVirtual: false })
    expect(openRows(400, null)).toEqual({ from: 376, isVirtual: true })
  })

  it('opens in the middle with the same rows that it had, so that its place is the same', () => {
    expect(openRows(400, { from: 300, isVirtual: true })).toEqual({ from: 300, isVirtual: true })
    expect(openRows(280, { from: 300, isVirtual: true })).toEqual({ from: 280, isVirtual: true })
    expect(openRows(400, { from: 0, isVirtual: false })).toEqual({ from: 0, isVirtual: false })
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

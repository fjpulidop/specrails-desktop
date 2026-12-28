import { describe, expect, it } from 'vitest'
import { bothEnds } from './both-ends'

describe('a long output', () => {
  it('keeps how it began and how it ended, and more of the end when it failed', () => {
    const text = `npm test\n${'.'.repeat(9_000)}\nError: port in use`
    for (const hasFailed of [false, true]) {
      const shown = bothEnds(text, 1_000, hasFailed)
      expect(shown.length).toBeLessThanOrEqual(1_000)
      expect(shown).toMatch(/^npm test\n/)
      expect(shown).toMatch(/Error: port in use$/)
      expect(shown.indexOf('characters left out') > 400).toBe(!hasFailed)
    }
    expect(bothEnds('short', 1_000)).toBe('short')
  })
})

import { describe, expect, it } from 'vitest'
import { appendEntries, chipCount, chipOf, formatEntries, LEVEL_CHIPS, levelsFor, matchParts, prependEntries, type AppLogEntry, type LevelChip } from '../mobile-app-logs'

const entry = (i: number, over: Partial<AppLogEntry> = {}): AppLogEntry => ({ i, t: new Date(2026, 10, 29, 12, 0, i).getTime(), l: 'info', tag: 'com.shop', pid: 1, tid: 1, m: `line ${i}`, own: true, ...over })

describe('app log explorer: levels', () => {
  it('turns the chips on into levels (all or none on = every level), Info gathering iOS notice', () => {
    const all = new Set<LevelChip>(LEVEL_CHIPS.map((chip) => chip.id))
    expect(levelsFor(all)).toEqual([])
    expect(levelsFor(new Set())).toEqual([])
    expect(levelsFor(new Set<LevelChip>(['info', 'error']))).toEqual(['info', 'notice', 'error'])
    expect(chipOf('notice')).toBe('info')
    expect(chipCount({ debug: 1, info: 2, notice: 3, warning: 0, error: 4, fault: 0 }, 'info')).toBe(5)
    expect(chipCount(undefined, 'error')).toBe(0)
  })
})

describe('app log explorer: entries', () => {
  it('appends a poll without duplicates and drops the oldest past the cap', () => {
    const held = [entry(1), entry(2)]
    expect(appendEntries(held, [entry(2), entry(3)], 10)).toEqual({ entries: [entry(1), entry(2), entry(3)], dropped: 0 })
    expect(appendEntries(held, [entry(3), entry(4)], 3)).toEqual({ entries: [entry(2), entry(3), entry(4)], dropped: 1 })
    expect(prependEntries([entry(5)], [entry(3), entry(4), entry(5)])).toEqual([entry(3), entry(4), entry(5)])
  })

  it('cuts text into highlighted matches, literal or by regular expression', () => {
    expect(matchParts('GET /cart 500 (500 ms)', '500', false)).toEqual([
      { text: 'GET /cart ', match: false }, { text: '500', match: true }, { text: ' (', match: false }, { text: '500', match: true }, { text: ' ms)', match: false },
    ])
    expect(matchParts('a.b axb', 'a.b', false)).toEqual([{ text: 'a.b', match: true }, { text: ' axb', match: false }])
    expect(matchParts('a.b axb', 'a.b', true).filter((part) => part.match).map((part) => part.text)).toEqual(['a.b', 'axb'])
    expect(matchParts('text', '(', true)).toEqual([{ text: 'text', match: false }])
    expect(matchParts('text', '', false)).toEqual([{ text: 'text', match: false }])
  })

  it('formats what is shown for the clipboard, markers as dividers', () => {
    const text = formatEntries([entry(1, { l: 'error', m: 'Payment failed' }), entry(2, { k: 'marker', m: 'App closed (pid 1)', tag: 'Specrails' })])
    expect(text).toBe('12:00:01.000  E  com.shop  Payment failed\n12:00:02.000  ── App closed (pid 1) ──')
  })
})

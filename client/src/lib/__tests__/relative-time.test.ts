import { afterEach, describe, it, expect } from 'vitest'
import { parseTimestampMs, toDate, compactRelativeTime, localizedRelativeTime, shortDay, shortTime } from '../relative-time'
import i18n, { loadLanguage } from '../i18n'

describe('parseTimestampMs — naive SQLite datetime is UTC, not local', () => {
  const EPOCH_UTC = Date.UTC(2026, 6, 5, 10, 30, 0) // 2026-07-05 10:30:00 UTC

  it('parses a SQLite naive datetime (no zone) as UTC', () => {
    // The classic bug: Date.parse of a naive string uses LOCAL time. Ours pins UTC.
    expect(parseTimestampMs('2026-07-05 10:30:00')).toBe(EPOCH_UTC)
  })

  it('parses an ISO string with Z the same', () => {
    expect(parseTimestampMs('2026-07-05T10:30:00.000Z')).toBe(EPOCH_UTC)
    expect(parseTimestampMs('2026-07-05T10:30:00Z')).toBe(EPOCH_UTC)
  })

  it('honours an explicit offset', () => {
    expect(parseTimestampMs('2026-07-05T12:30:00+02:00')).toBe(EPOCH_UTC)
  })

  it('the naive form and the Z form yield an IDENTICAL instant (no tz drift)', () => {
    expect(parseTimestampMs('2026-07-05 10:30:00')).toBe(parseTimestampMs('2026-07-05T10:30:00Z'))
  })

  it('returns NaN / null for junk', () => {
    expect(Number.isNaN(parseTimestampMs('not-a-date'))).toBe(true)
    expect(toDate('nope')).toBeNull()
  })

  it('compactRelativeTime treats a naive-UTC server timestamp correctly (now, not tz-shifted)', () => {
    const now = Date.UTC(2026, 6, 5, 10, 30, 30) // 30s after the naive stamp
    // A stamp 30s ago must read "now" regardless of the machine's timezone —
    // this is what regressed the mission counter after a refresh.
    expect(compactRelativeTime('2026-07-05 10:30:00', now)).toBe('now')
    expect(compactRelativeTime('2026-07-05 10:25:30', now)).toBe('5m')
  })
})

describe('localizedRelativeTime', () => {
  const now = Date.parse('2026-07-05T10:30:00Z')
  const ago = (ms: number) => new Date(now - ms).toISOString()
  afterEach(async () => { await i18n.changeLanguage('en') })

  it('says the compact age in the interface language, never a raw English unit', async () => {
    expect(localizedRelativeTime(ago(5_000), now)).toBe('now')
    expect(localizedRelativeTime(ago(5 * 60_000), now)).toBe('5m')
    await loadLanguage('es')
    await i18n.changeLanguage('es')
    expect(localizedRelativeTime(ago(5_000), now)).toBe('ahora')
    expect(localizedRelativeTime(ago(5 * 60_000), now)).toBe('5 min')
    expect(localizedRelativeTime(ago(14 * 86_400_000), now)).toBe('2 sem')
    expect(localizedRelativeTime(ago(60 * 86_400_000), now)).toBe('2 mes')
    expect(localizedRelativeTime('not-a-date', now)).toBe('')
  })
})

describe('shortDay', () => {
  afterEach(async () => { await i18n.changeLanguage('en') })

  it('writes the day in the order of each language, with its hour when asked', async () => {
    const day = new Date(2026, 11, 5, 0, 7)
    const written = () => [shortDay(day), shortDay(day, { withTime: true })]
    expect(written()).toEqual(['Dec 5', 'Dec 5, 00:07'])
    await i18n.changeLanguage('es')
    expect(written()).toEqual(['5 dic', '5 dic, 00:07'])
    await i18n.changeLanguage('ja')
    expect(written()).toEqual(['12月5日', '12月5日 00:07'])
  })

  it('writes an hour alone, whether it comes as a date or as a moment', () => {
    const at = new Date(2026, 11, 5, 23, 4)
    expect([shortTime(at.toISOString()), shortTime(at.getTime())]).toEqual(['23:04', '23:04'])
  })
})

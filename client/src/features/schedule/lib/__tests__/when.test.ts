import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import i18next, { type TFunction } from 'i18next'
import { afterEach, beforeAll, beforeEach, describe, expect, it, vi } from 'vitest'
import { dayOf, daysFrom, timeOf, tonightAt } from '../hours'
import { dayName, heading, headingOf, isTonight, type Clock } from '../when'
import { withOne } from '../words'

const LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'], ZONE = 'Europe/Madrid', HALF_HOUR = 30 * 60_000
const i18n = i18next.createInstance()
beforeAll(async () => {
  const words = (language: string): object => JSON.parse(readFileSync(join(__dirname, `../../../../locales/${language}/schedule.json`), 'utf8')) as object
  await i18n.init({ lng: 'en', interpolation: { escapeValue: false }, resources: Object.fromEntries(LANGUAGES.map((language) => [language, { schedule: words(language) }])) })
})
beforeEach(() => { vi.stubEnv('TZ', ZONE) })
afterEach(() => vi.unstubAllEnvs())
/** `26 0:40`: a day of December and an hour of its clock. */
const at = (text: string): number => { const [day, time] = text.split(' '); return new Date(2026, 11, Number(day), ...(time!.split(':').map(Number) as [number, number])).getTime() }
const clockAt = (now: number, language = 'es'): Clock => ({ s: withOne(i18n.getFixedT(language, 'schedule') as TFunction<'schedule'>), language, tag: language, timeZone: ZONE, now })

describe('the name of a night', () => {
  it.each([
    ['25 19:59', { '24 23:30': 'anoche, 23:30', '25 3:00': 'esta madrugada, 3:00', '25 19:30': 'hoy, 19:30', '25 23:30': 'esta noche, 23:30', '26 1:00': 'esta noche, 1:00', '26 22:00': 'mañana, 22:00' }],
    ['25 22:47', { '25 21:00': 'esta noche, 21:00', '25 23:30': 'esta noche, 23:30', '26 1:00': 'esta noche, 1:00', '26 22:00': 'mañana, 22:00' }],
    // Until six it goes on being the same night, and the evening to come is another one.
    ['26 0:40', { '24 23:30': 'jueves, 24 de diciembre, 23:30', '25 21:00': 'esta noche, 21:00', '25 23:30': 'esta noche, 23:30', '26 3:00': 'esta noche, 3:00', '26 22:00': 'hoy, 22:00', '27 1:00': 'mañana, 1:00' }],
    ['26 5:59', { '25 23:30': 'esta noche, 23:30', '26 22:00': 'hoy, 22:00' }],
    ['26 6:00', { '25 23:30': 'anoche, 23:30', '26 1:00': 'esta madrugada, 1:00', '26 22:00': 'esta noche, 22:00', '27 1:00': 'esta noche, 1:00' }],
  ])('at %s', (now, said) => {
    const clock = clockAt(at(now))
    expect(Object.fromEntries(Object.keys(said).map((hour) => [hour, heading(clock, at(hour))]))).toEqual(said)
  })

  it('is «tonight» only of the night that the rules call so, whatever the hour', () => {
    const odd: string[] = [], start = at('25 0:00')
    for (let now = start; now < start + 72 * HALF_HOUR; now += HALF_HOUR) for (let hour = now - 60 * HALF_HOUR; hour <= now + 60 * HALF_HOUR; hour += HALF_HOUR) {
      const time = timeOf(hour), night = time >= '20:00' ? daysFrom(dayOf(hour), 1) : time < '06:00' ? dayOf(hour) : null
      if (isTonight(clockAt(now), hour) !== (night === tonightAt(now))) odd.push(`${dayOf(now)} ${timeOf(now)}: ${dayOf(hour)} ${time}`)
    }
    expect(odd.slice(0, 5)).toEqual([])
  })

  it.each(LANGUAGES)('is not the same, past midnight, for what works and for the evening to come, in %s', (language) => {
    const clock = clockAt(at('26 1:00'), language)
    // A list at work is called as the button that adds something to it.
    expect(dayName(clock, at('25 23:30'))!.toLowerCase()).toBe(headingOf(clock, at('25 23:30')).toLowerCase())
    expect(dayName(clock, at('26 22:00'))).not.toBe(dayName(clock, at('25 23:30')))
  })
})

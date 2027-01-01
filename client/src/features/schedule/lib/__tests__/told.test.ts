import { readFileSync } from 'node:fs'
import { join } from 'node:path'
import i18next, { type TFunction } from 'i18next'
import { beforeAll, describe, expect, it } from 'vitest'
import type { Words } from '../said'
import { doneWords, limitWords, toldWords } from '../told'
import type { PlanLeft } from '../view'
import { withOne } from '../words'

const LANGUAGES = ['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'], ZONE = 'Europe/Madrid'
const at = (iso: string): number => Date.parse(`${iso}+01:00`)
const NOW = at('2026-12-25T22:47:00'), EVENING = at('2026-12-25T23:30:00'), SEVEN = at('2026-12-26T07:00:00')
/** What the session used comes back before they start. */
const PLANS: PlanLeft[] = [{ agent: 'Claude', window: 'session', left: 12, until: '2026-12-25T23:10:00+01:00' }, { agent: 'Claude', window: 'weekly', left: 64, until: '2026-12-29T14:00:00+01:00' }]
const i18n = i18next.createInstance()
const wordsOf = (language: string, now = NOW): Words => {
  const s = withOne(i18n.getFixedT(language, 'schedule') as TFunction<'schedule'>)
  return { s, p: i18n.getFixedT(language, 'specPanel') as Words['p'], language, clock: { s, language, tag: language, timeZone: ZONE, now } } as Words
}
beforeAll(async () => {
  const read = (language: string, name: string): object => JSON.parse(readFileSync(join(__dirname, `../../../../locales/${language}/${name}.json`), 'utf8')) as object
  await i18n.init({ lng: 'en', interpolation: { escapeValue: false }, resources: Object.fromEntries(LANGUAGES.map((language) => [language, { schedule: read(language, 'schedule'), specPanel: read(language, 'specPanel') }])) })
})

describe('what is going to happen', () => {
  const five = { count: 5, rows: 3, most: 2, startsAt: EVENING, endsAt: SEVEN, spendUsd: 20, keepFree: 20, plans: PLANS }

  it('says when, how many, until when and for how much', () => {
    // An amount keeps its figure and its currency together.
    expect(toldWords(five, wordsOf('es')).replace(/\u00a0/g, ' ')).toBe('Esta noche a las 23:30 empiezan 5 Specs en este ordenador, 2 a la vez. A partir de las 7:00 no empieza ninguna más; las que estén a medias terminan. Ahora te queda un 64 % de Claude esta semana; si baja del 20 %, se paran y esperan. Si entre todas llegan a 20 US$, se quedan en pausa hasta que subas el límite.')
  })

  it.each(LANGUAGES)('begins each of its sentences with a capital letter, in %s', (language) => {
    const words = wordsOf(language), all = [toldWords(five, words), ...limitWords(five, words), toldWords({ ...five, plans: [] }, words), toldWords({ ...five, keepFree: 90 }, words), toldWords({ ...five, others: 5 }, words)]
    // A full stop inside a sentence is only that of an hour («11:30 p. m.»), and none of these has one.
    const begins = all.flatMap((text) => text.split(/(?<=[.。])\s*/)).filter(Boolean).map((text) => text[0]!)
    expect(begins.filter((letter) => letter !== letter.toLocaleUpperCase(language))).toEqual([])
  })

  it('says what a chain does: one at a time, though there are two places', () => {
    expect(toldWords({ ...five, count: 3, rows: 1 }, wordsOf('en'))).toContain('one at a time')
  })

  it('says of a list at work that they start as soon as there is a place, and not an hour that has gone by', () => {
    const words = wordsOf('en', at('2026-12-26T01:00:00')), text = toldWords({ ...five, count: 2, rows: 2, others: 4 }, words)
    expect(text).toMatch(/as soon as there is a place/)
    expect(text).not.toMatch(/11:30/)
    expect(doneWords(2, EVENING, words)).not.toMatch(/11:30/)
  })

  it('without a limit of money says nothing of money', () => {
    expect(toldWords({ ...five, spendUsd: null }, wordsOf('en'))).not.toMatch(/\$/)
    expect(limitWords({ ...five, spendUsd: null, keepFree: null }, wordsOf('en'))).toHaveLength(1)
  })

  it('says what is left of the plan that they use, and not of a part that begins again before they start', () => {
    const words = wordsOf('en')
    expect(toldWords(five, words)).toContain('64%')
    expect(toldWords(five, words)).not.toContain('12%')
    // Already at work, what is left now is what counts.
    expect(toldWords(five, wordsOf('en', at('2026-12-25T23:00:00')))).toContain('64%')
    expect(toldWords({ ...five, startsAt: at('2026-12-25T22:00:00') }, words)).toContain('12%')
  })
  it('says that they wait when there is less left than what is kept, and does not make up what nobody has read', () => {
    const words = wordsOf('es'), said = (more: object): string => toldWords({ ...five, ...more }, words).replace(/\u00a0/g, ' ')
    expect(said({ keepFree: 70 })).toContain('Ahora te queda un 64 % de Claude esta semana, menos del 70 % que dejas libre: esperan a que se renueve tu plan.')
    expect(said({ plans: [] })).toContain('Si queda menos de un 20 % de tu plan, se paran y esperan.')
    expect(said({ keepFree: null })).not.toContain('plan')
  })
})

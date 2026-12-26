import { describe, expect, it } from 'vitest'
import { initDesktopDb, setDesktopSetting } from '../../../desktop-db'
import { CATALOGS, I18N_AREAS } from '../i18n/catalog'
import { detectLang, interpolate, normalizeLang, resolveLang, SUPPORTED_LANGS, t, translator } from './lang'

describe('language resolution', () => {
  it('normalizes locale tags to the eight app languages', () => {
    expect(normalizeLang('es-ES')).toBe('es')
    expect(normalizeLang('pt_BR')).toBe('pt')
    expect(normalizeLang('zh-Hans')).toBe('zh')
    expect(normalizeLang('JA')).toBe('ja')
    expect(normalizeLang('ko')).toBeNull()
    expect(normalizeLang(3)).toBeNull()
  })

  it('uses the explicit lang, then the session language, then the app UI language, then English', () => {
    const db = initDesktopDb(':memory:')
    expect(resolveLang({ db })).toBe('en')
    setDesktopSetting(db, 'ui_language', 'de')
    expect(resolveLang({ db })).toBe('de')
    const session: { lang?: 'es' | null } = {}
    expect(resolveLang({ explicit: 'es', session, db })).toBe('es')
    expect(session.lang).toBe('es')
    expect(resolveLang({ session, db })).toBe('es')
    expect(resolveLang({ explicit: 'fr', session, db })).toBe('fr')
    expect(session.lang).toBe('es')
    expect(resolveLang({ explicit: 'xx', session, db })).toBe('es')
  })

  it('falls back to English, then to the key, and interpolates {{params}}', () => {
    expect(t('es', 'core.status.running')).toBe('En curso')
    expect(t('es', 'core.hold.limit')).toBe('Se alcanzó un límite de gasto; las Specs que se construyen solas y las cadenas esperan.')
    // A language without the key (none is missing today) falls back to English.
    expect(t('xx' as never, 'core.hold.limit')).toBe(t('en', 'core.hold.limit'))
    expect(t('en', 'core.nope.missing')).toBe('core.nope.missing')
    expect(t('en', 'core.summary.done', { label: 'specrails_specs(get)' })).toBe('specrails_specs(get) done.')
    expect(interpolate('{{a}} and {{ b }} and {{c}}', { a: 1, b: 'two' })).toBe('1 and two and {{c}}')
    // A part of the sentence may have words of its own, in the same language.
    expect(t('es', 'core.hold.stopped', { reason: { key: 'core.hold.stopped', params: { reason: '{{x}}' } } })).toBe('Parada: Parada: {{x}}')
  })

  it('says a moment by the clock of the person, with its day when it is another one', () => {
    const today = new Date(); today.setHours(9, 5, 0, 0)
    const inThreeDays = new Date(today.getTime() + 3 * 86_400_000), day = new Intl.DateTimeFormat('es-ES', { weekday: 'short' }).format(inThreeDays)
    expect(t('es', 'missions.offer.limit_continue', { at: today.toISOString() })).toBe('Seguir sola: 09:05')
    expect(t('de', 'missions.offer.limit_continue', { at: today.toISOString().replace(/:\d\d\.\d+Z$/, 'Z') })).toBe('Selbst weiter: 09:05')
    expect(t('es', 'missions.offer.limit_continue', { at: inThreeDays.toISOString() })).toMatch(new RegExp(`^Seguir sola: ${day},? 0?9:05$`))
    // Only a moment: a name or a text that carries one stays as it was written.
    expect(t('en', 'core.summary.done', { label: `Export ${today.toISOString()}` })).toBe(`Export ${today.toISOString()} done.`)
  })
})

describe('this computer', () => {
  it('is said as such here, and by its name to whoever reads the words somewhere else', () => {
    expect(t('es', 'missions.hold.coming')).toBe('Está en camino; no se puede decir nada en ella hasta que esté en este ordenador.')
    expect(translator('es')('missions.hold.coming')).toBe(t('es', 'missions.hold.coming'))
    expect(translator('es', 'Estudio')('missions.hold.coming')).toBe('Está en camino; no se puede decir nada en ella hasta que esté en Estudio.')
    expect(translator('en', 'Studio')('missions.choice.continue_here', { computer: 'Tower' })).toBe('The mission continues on Studio instead of on Tower.')
    const part = { reason: { key: 'missions.hold.coming' } }
    expect(translator('es', 'Estudio')('core.hold.stopped', part)).toMatch(/hasta que esté en Estudio\.$/)
    expect(t('es', 'core.hold.stopped', part)).toMatch(/hasta que esté en este ordenador\.$/)
  })

  it('needs no param in any language, and leaves nothing of it for a phone to read', () => {
    for (const lang of SUPPORTED_LANGS) {
      const texts = I18N_AREAS.flatMap(area => Object.entries(CATALOGS[lang]?.[area] ?? {}).filter(([, text]) => text.includes('{{onThisComputer}}')).map(([key]) => `${area}.${key}`))
      expect(texts.length, lang).toBeGreaterThan(20)
      for (const key of texts) {
        const here = t(lang, key), there = translator(lang, 'Studio')(key)
        expect([here, there].join(), `${lang} ${key}`).not.toContain('onThisComputer')
        expect(here, `${lang} ${key}`).toContain(t(lang, 'core.word.on_this_computer'))
        expect(there, `${lang} ${key}`).toContain('Studio')
        expect(there, `${lang} ${key}`).not.toContain(t(lang, 'core.word.on_this_computer'))
      }
    }
  })
})

describe('the language a client chose', () => {
  it('survives a reconnect of the same client, not another client or a later conversation', () => {
    const db = initDesktopDb(':memory:')
    setDesktopSetting(db, 'ui_language', 'en')
    const claude = () => 'claude-code'
    const first = { lang: null as never, clientName: claude }
    expect(resolveLang({ explicit: 'es', session: first, db, now: 1_000 })).toBe('es')
    // A reconnect a moment later that names no language keeps the person's choice.
    expect(resolveLang({ session: { clientName: claude }, db, now: 60_000 })).toBe('es')
    // Another client, or the same one in a conversation much later, starts from the app language.
    expect(resolveLang({ session: { clientName: () => 'codex-mcp-client' }, db, now: 60_000 })).toBe('en')
    expect(resolveLang({ session: { clientName: claude }, db, now: 1_000 + 11 * 60_000 })).toBe('en')
    expect(resolveLang({ explicit: 'fr', session: { clientName: claude }, db, now: 2_000 })).toBe('fr')
    expect(resolveLang({ session: { clientName: claude }, db, now: 3_000 })).toBe('fr')
  })
})

describe('the language of the person\'s own words', () => {
  it('tells the common languages apart and stays out of short or mixed text', () => {
    expect(detectLang('Añade una función de despedida al módulo de saludos, con su test')).toBe('es')
    expect(detectLang('Please add a farewell function to the greeting module, with a test for it')).toBe('en')
    expect(detectLang('Ajoute une fonction pour dire au revoir dans le module, avec un test')).toBe('fr')
    expect(detectLang('Bitte füge eine Abschiedsfunktion mit einem Test zu dem Modul hinzu, das ist wichtig')).toBe('de')
    expect(detectLang('挨拶モジュールに別れの関数を追加してください')).toBe('ja')
    expect(detectLang('merge it')).toBeNull()
  })

  it('sets the session language when the call names none', () => {
    const session: { lang?: never } = {}
    expect(resolveLang({ session, text: 'Quiero que revises la entrega y la fusiones en local si está bien' })).toBe('es')
    expect(resolveLang({ session })).toBe('es')
    // An explicit lang still wins.
    expect(resolveLang({ explicit: 'en', session: {}, text: 'Quiero que revises la entrega y la fusiones' })).toBe('en')
  })
})

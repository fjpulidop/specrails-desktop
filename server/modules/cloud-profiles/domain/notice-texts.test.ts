import { describe, expect, it } from 'vitest'
import { SUPPORTED_LANGS } from '../../../mcp/v2/core/lang'
import { COMPANION_PAGE, noticeAddress, noticePage } from './notice-box'
import { NOTICE_KINDS, NOTICE_LANGS, noticeExamples, noticeLang, noticeWords, type NoticeAbout, type NoticeKind, type NoticeLang } from './notice-texts'

const WAITS = NOTICE_KINDS.filter(kind => kind.startsWith('waits_')), ALONE: NoticeKind[] = ['several', 'removed', 'test'], NAMED = NOTICE_KINDS.filter(kind => !ALONE.includes(kind))
const about: NoticeAbout = { lang: 'en', names: true, project: 'Shop', title: 'Export', count: 5 }
const body = (project: string, title?: string): string => noticeWords('ready', { lang: 'en', names: true, project, ...(title !== undefined && { title }) }).body
const every = NOTICE_LANGS.flatMap(lang => NOTICE_KINDS.map((kind): [NoticeLang, NoticeKind] => [lang, kind]))

describe('the words of a notice', () => {
  it('are there in every language of the app', () => {
    expect([...NOTICE_LANGS].sort()).toEqual([...SUPPORTED_LANGS].sort())
    expect(['ja', 'nl', '', 'toString'].map(noticeLang)).toEqual(['ja', 'en', 'en', 'en'])
  })
  it.each(every)('%s, %s: they are short, and with names or without', (lang, kind) => {
    for (const names of [true, false]) {
      const said = noticeWords(kind, { ...about, lang, names })
      for (const [text, most] of [[said.title, 80], [said.body, 160]] as const) { expect(text.trim()).toBe(text); expect(text).not.toBe(''); expect([...text].length).toBeLessThanOrEqual(most); expect(text).not.toMatch(/[{}]|undefined/) }
    }
  })
  it('are of their own language, all of them', () => {
    for (const kind of NOTICE_KINDS) for (const names of [true, false]) {
      const titles = NOTICE_LANGS.map(lang => noticeWords(kind, { ...about, lang, names }).title)
      expect(new Set(titles).size, titles.join(' | ')).toBe(NOTICE_LANGS.length)
    }
  })
  it('call things as the app does', () => {
    for (const lang of NOTICE_LANGS) {
      const said = (kind: NoticeKind, names = false): string => Object.values(noticeWords(kind, { ...about, lang, names, project: '', title: '' })).join(' ')
      for (const kind of ['stopped', 'ended', 'ended_limit', 'ready'] as const) expect(said(kind), lang).toMatch(/\bSpec\b/)
      for (const kind of NOTICE_KINDS.filter(kind => kind !== 'test')) expect(said(kind), lang).toContain('Companion')
    }
  })

  it('say nothing of whose they are, nor what kind of question waits, without names', () => {
    for (const lang of NOTICE_LANGS) {
      for (const kind of NOTICE_KINDS) expect(Object.values(noticeWords(kind, { ...about, lang, names: false, project: 'Zorro', title: 'Quijote' })).join(' ')).not.toMatch(/Zorro|Quijote/)
      expect(new Set(WAITS.map(kind => JSON.stringify(noticeWords(kind, { ...about, lang, names: false })))).size).toBe(1)
      expect(new Set(WAITS.map(kind => noticeWords(kind, { ...about, lang }).title)).size).toBe(WAITS.length)
    }
  })
  it('say where with names, and the ones that are about nothing with a name say the same', () => {
    for (const kind of NAMED) expect(noticeWords(kind, about).body).toBe('Shop · Export')
    for (const kind of ALONE) expect(noticeWords(kind, about)).toEqual(noticeWords(kind, { ...about, names: false }))
    expect(noticeWords('stopped', about).title).toBe(noticeWords('stopped', { ...about, names: false }).title)
    expect(noticeWords('several', about).title).toBe('5 updates from your agents')
  })
  it('do with what there is: only the project, or the ones without names', () => {
    expect([body('Shop'), body('Shop', ' \u200b\n')]).toEqual(['Shop', 'Shop'])
    for (const kind of WAITS) expect(noticeWords(kind, { lang: 'en', names: true, project: '\u202e' })).toEqual(noticeWords(kind, { lang: 'en', names: false }))
  })
  it('have an example of each way', () => {
    for (const lang of NOTICE_LANGS) {
      const { plain, named } = noticeExamples(lang)
      expect(plain).toEqual(noticeWords('waits_change', { lang, names: false }))
      expect(named.title).toBe(noticeWords('waits_change', { ...about, lang }).title)
      expect(named.body).toMatch(/^\S.* · \S.*[^…]$/)
    }
  })
})

describe('a name in a notice', () => {
  it('is one line, and nothing in it is hidden', () => {
    expect(body('  My\r\n\tshop\u2028 ', 'Exp\u0000ort \u202egnp.exe\u2066 to\u200b CSV\ufeff')).toBe('My shop · Export gnp.exe to CSV')
    expect(body('a \u0007 b')).toBe('a b')
    // Half a character is none.
    expect(body('x\ud83dy', '\udfc1z')).toBe('xy · z')
  })
  it('is none when nothing of it would be seen, whatever it is written with', () => {
    // What fills a place in Hangul, a pattern of Braille with no dots, what joins or chooses how something looks, and accents over nothing.
    for (const blank of ['\u3164', '\u115f\u1160', '\uffa0', '\u2800 \u2800', '\u034f', '\u180b', '\ufe0f', '\u{e0100}', '\u0301\u0301']) {
      const code = blank.codePointAt(0)!.toString(16)
      expect([body('Shop', blank), body(`Sh${blank.replace(/[ \u0301]/g, '')}op`)], code).toEqual(['Shop', 'Shop'])
      expect(noticeWords('ready', { lang: 'en', names: true, project: blank, title: blank }), code).toEqual(noticeWords('ready', { lang: 'en', names: false }))
    }
  })
  it('has the marks that a language puts over a letter, and no tower of them over the lines around', () => {
    // The one before the last has five over one letter.
    const written = ['Tiếng Việt'.normalize('NFD'), 'ที่นี่', 'हिन्दी में', 'မြန်မာ', 'လျှော့', 'שָׁלוֹם']
    for (const name of written) expect(body(name)).toBe(name)
    expect(body(`a${'\u0301'.repeat(59)}b`)).toBe(`a${'\u0301'.repeat(6)}b`)
  })
  it('is cut at a whole character, never in the middle of one', () => {
    expect(body('a'.repeat(60))).toBe('a'.repeat(60))
    expect(body('a'.repeat(61))).toBe(`${'a'.repeat(59)}…`)
    expect(body('🏁'.repeat(61))).toBe(`${'🏁'.repeat(59)}…`)
    expect(body(`${'a'.repeat(58)} ${'b'.repeat(9)}`)).toBe(`${'a'.repeat(58)}…`)
  })
  it('never makes a notice too long to be sent', () => {
    const navigate = noticePage(COMPANION_PAGE, noticeAddress.mission('f'.repeat(36), 'f'.repeat(36)))
    for (const name of ['𠮷', '🏁', '\\', '"', 'é', '語'].map(each => each.repeat(500))) for (const [lang, kind] of every) {
      const words = noticeWords(kind, { lang, names: true, project: name, title: name })
      for (const half of kind === 'ready' ? words.body.split(' · ') : []) expect(Buffer.byteLength(half)).toBeLessThanOrEqual(240)
      expect(Buffer.byteLength(JSON.stringify({ web_push: 8030, notification: { ...words, navigate, lang, tag: 'x'.repeat(43) } }))).toBeLessThan(1024)
    }
  })
})

import { getDesktopSetting, setDesktopSetting } from '../../../desktop-db'
import type { DbInstance } from '../../../db'
import { CATALOGS } from '../i18n/catalog'

/**
 * Language of user-facing v2 text (summary, hold reasons, offer labels,
 * previews, error messages). Machine fields never change with it.
 *
 * Resolution order: the call's `lang`, then the session language (set by the
 * first call that passed one, or `projects(select, lang)`), then the app's
 * `ui_language`, then English.
 */

export const SUPPORTED_LANGS = ['en', 'es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'] as const
export type Lang = (typeof SUPPORTED_LANGS)[number]

/** `es-ES` → `es`, `pt_BR` → `pt`, `zh-Hans` → `zh`; null for anything unsupported. */
export function normalizeLang(value: unknown): Lang | null {
  if (typeof value !== 'string') return null
  const base = value.trim().toLowerCase().split(/[-_]/)[0]
  return (SUPPORTED_LANGS as readonly string[]).includes(base) ? base as Lang : null
}

/** App UI language (`desktop_settings.ui_language`), null when the person never chose one. */
function appLanguage(db: DbInstance | undefined): Lang | null {
  if (!db) return null
  try { return normalizeLang(getDesktopSetting(db, 'ui_language')) } catch { return null }
}

/**
 * The language for this call. A supported explicit `lang` also becomes the
 * session language when the session had none (first call wins; later explicit
 * values apply to their own call only, `projects(select, lang)` re-sets it).
 */
/**
 * The language an MCP client last asked for, so a reconnect (a new MCP session of the same client a moment
 * later) keeps answering in it. Bound to the client's name and to a short window: another client, or the
 * same client much later (a new conversation), starts from the app language instead of inheriting it.
 */
const LAST_LANG_KEY = 'mcp_last_lang'
const RECONNECT_WINDOW_MS = 10 * 60_000

interface LastLang { lang: Lang; client: string; at: number }

function readLast(db: DbInstance): LastLang | null {
  try {
    const raw = getDesktopSetting(db, LAST_LANG_KEY)
    if (!raw) return null
    const value = JSON.parse(raw) as Partial<LastLang>
    const lang = normalizeLang(value.lang)
    return lang && typeof value.client === 'string' && typeof value.at === 'number' ? { lang, client: value.client, at: value.at } : null
  } catch { return null }
}

/** Very common words per language (lowercase, accents kept): enough to tell a sentence's language apart. */
const MARKERS: Record<Exclude<Lang, 'zh' | 'ja'>, readonly string[]> = {
  en: ['the', 'and', 'to', 'of', 'is', 'it', 'with', 'for', 'this', 'that', 'please', 'add', 'can', 'you', 'what'],
  es: ['el', 'la', 'los', 'las', 'de', 'que', 'y', 'en', 'un', 'una', 'por', 'para', 'con', 'añade', 'quiero', 'esto', 'qué', 'es', 'del'],
  fr: ['le', 'la', 'les', 'des', 'et', 'est', 'une', 'pour', 'avec', 'que', 'dans', 'ajoute', 'je', 'veux', 'du'],
  de: ['der', 'die', 'das', 'und', 'ist', 'mit', 'für', 'ein', 'eine', 'nicht', 'bitte', 'ich', 'den', 'zu'],
  pt: ['o', 'os', 'as', 'de', 'que', 'e', 'em', 'um', 'uma', 'para', 'com', 'não', 'adiciona', 'quero', 'do', 'da'],
  it: ['il', 'lo', 'gli', 'di', 'che', 'e', 'per', 'con', 'una', 'non', 'aggiungi', 'voglio', 'del', 'della'],
}

/**
 * The language of the person's own words (a message, note or answer), or null when it is not clear: a short
 * text, or no language well ahead of the others. CJK scripts are told by their characters.
 */
export function detectLang(text: string): Lang | null {
  const sample = text.slice(0, 2000)
  if (/[\u3040-\u30ff]/.test(sample)) return 'ja'
  if ((sample.match(/[\u4e00-\u9fff]/g)?.length ?? 0) >= 4) return 'zh'
  const words = sample.toLowerCase().normalize('NFC').split(/[^\p{L}]+/u).filter(Boolean)
  if (words.length < 5) return null
  if (/[ñ¿¡]/.test(sample)) return 'es'
  const scores = Object.entries(MARKERS).map(([lang, markers]) => [lang, words.filter((word) => markers.includes(word)).length] as const).sort((a, b) => b[1] - a[1])
  const [best, second] = scores
  return best[1] >= 2 && best[1] >= second[1] * 1.5 + 1 ? best[0] as Lang : null
}

/** The person's own words in a call (never ids, refs or code-like values). */
const FREE_TEXT_FIELDS = ['message', 'note', 'answer', 'body', 'request'] as const

export function freeTextOf(args: Record<string, unknown>): string {
  return FREE_TEXT_FIELDS.map((field) => args[field]).filter((value): value is string => typeof value === 'string').join('\n')
}

export function resolveLang(input: { explicit?: unknown; session?: { lang?: Lang | null; clientName?: () => string | null }; db?: DbInstance; now?: number; text?: string }): Lang {
  const now = input.now ?? Date.now()
  const client = (() => { try { return input.session?.clientName?.() ?? '' } catch { return '' } })()
  const explicit = normalizeLang(input.explicit)
  if (explicit) {
    if (input.session && !input.session.lang) input.session.lang = explicit
    if (input.db) { try { setDesktopSetting(input.db, LAST_LANG_KEY, JSON.stringify({ lang: explicit, client, at: now })) } catch { /* the session still keeps it */ } }
    return explicit
  }
  if (input.session?.lang) return input.session.lang
  // The person's own words say which language they speak: the session follows it without waiting for lang.
  const detected = input.text ? detectLang(input.text) : null
  if (detected) {
    if (input.session) input.session.lang = detected
    return detected
  }
  const last = input.db ? readLast(input.db) : null
  const reconnect = last && last.client === client && now - last.at <= RECONNECT_WINDOW_MS ? last.lang : null
  if (reconnect && input.session) input.session.lang = reconnect
  return reconnect ?? appLanguage(input.db) ?? 'en'
}

/** `Message`: a part of the sentence that has words of its own. */
export type Params = Record<string, string | number | null | undefined | Message>
export interface Message { key: string; params?: Params }

function lookup(lang: string, key: string): string | undefined {
  const dot = key.indexOf('.')
  if (dot <= 0) return undefined
  const area = key.slice(0, dot) as keyof (typeof CATALOGS)['en']
  return CATALOGS[lang]?.[area]?.[key.slice(dot + 1)]
}

/** Interpolates `{{name}}` (the client locales' syntax); a missing param stays visible as `{{name}}`. */
export function interpolate(template: string, params: Params = {}): string {
  return template.replace(/\{\{\s*([\w.-]+)\s*\}\}/g, (match, name: string) => {
    const value = params[name]
    return value === undefined || value === null ? match : String(value)
  })
}

export const LOCALE: Record<Lang, string> = { en: 'en-US', es: 'es-ES', fr: 'fr-FR', de: 'de-DE', pt: 'pt-PT', it: 'it-IT', zh: 'zh-CN', ja: 'ja-JP' }

/** "23:10" today, "Mon 09:00" within a week, else "Dec 2, 09:00" (the machine's local time). */
export function clockText(lang: Lang, iso: string | null, now = new Date()): string {
  if (!iso) return '?'
  const at = new Date(iso)
  if (!Number.isFinite(at.getTime())) return '?'
  const locale = LOCALE[lang] ?? 'en-US'
  const time: Intl.DateTimeFormatOptions = { hour: '2-digit', minute: '2-digit', hour12: false }
  const sameDay = at.toDateString() === now.toDateString()
  if (sameDay) return new Intl.DateTimeFormat(locale, time).format(at)
  const days = Math.abs(at.getTime() - now.getTime()) / 86_400_000
  if (days < 6.5) return new Intl.DateTimeFormat(locale, { weekday: 'short', ...time }).format(at)
  return new Intl.DateTimeFormat(locale, { month: 'short', day: 'numeric', ...time }).format(at)
}

/** A moment, as the machines write it. */
const INSTANT = /^\d{4}-\d{2}-\d{2}T\d{2}:\d{2}(:\d{2}(\.\d+)?)?(Z|[+-]\d{2}:?\d{2})$/

/**
 * Message `area.key` in `lang`, falling back to English, then to the key itself. `{{onThisComputer}}` needs no param: see
 * `translator`. A moment is said by the person's clock; the calls and the fields keep it as it is.
 */
export function t(lang: Lang, key: string, params: Params = {}): string {
  const onThisComputer = params.onThisComputer ?? lookup(lang, 'core.word.on_this_computer')
  const said = Object.entries(params).map(([name, value]) => [name, value && typeof value === 'object' ? t(lang, String(value.key), { onThisComputer, ...value.params }) : typeof value === 'string' && INSTANT.test(value) ? clockText(lang, value) : value] as const)
  return interpolate(lookup(lang, key) ?? lookup('en', key) ?? key, { onThisComputer, ...Object.fromEntries(said) })
}

/** True when the key exists in English (the reference catalog). */
export function hasMessage(key: string): boolean {
  return lookup('en', key) !== undefined
}

export type Translate = (key: string, params?: Params) => string

/** [computer]: the name of this computer, when its words are read somewhere else. On a phone, "this computer" would be the phone. */
export function translator(lang: Lang, computer?: string): Translate {
  const named = computer ? { onThisComputer: t(lang, 'core.word.on_computer', { name: computer }) } : undefined
  return (key, params) => t(lang, key, named ? { ...named, ...params } : params)
}

/** Languages whose status words read lowercased inside a sentence ("saved 3, being built 1"). */
const LOWERCASE_WORDS: ReadonlySet<Lang> = new Set(['en', 'es', 'fr', 'pt', 'it'])

/** A spec status (`on_review`) as the app words it in `lang`, for counts inside a summary; unknown → the raw word. */
export function specStatusWord(lang: Lang, status: string): string {
  const key = `core.specStatus.${status}`
  const word = lookup(lang, key) ?? lookup('en', key)
  if (!word) return status.replace(/_/g, ' ')
  return LOWERCASE_WORDS.has(lang) ? word.toLocaleLowerCase(lang) : word
}

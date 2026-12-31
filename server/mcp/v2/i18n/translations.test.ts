import { afterAll, beforeAll, describe, expect, it, vi } from 'vitest'
vi.mock('../../../auth', () => ({ loadOrGenerateToken: () => 'v2-wp12-translations-test-token' }))
import type { Client } from '@modelcontextprotocol/sdk/client/index.js'
import { CATALOGS, I18N_AREAS } from './catalog'
import { SUPPORTED_LANGS } from '../core/lang'
import { createHarness, call } from '../__fixtures__/harness'
import { registerV2Surface } from '../index'
import { startDesktop, type FakeDesktop } from '../tools/__fixtures__/wp2-desktop'

// WP12: every area catalog is translated into all eight languages (core.json is
// generated from the client locales by i18n.test.ts), and a call with `lang`
// answers in that language end to end.

const placeholders = (text: string) => [...text.matchAll(/\{\{\s*([\w.-]+)\s*\}\}/g)].map((match) => match[1]).sort()
/** Tool calls and names quoted in a message stay verbatim in every language. */
const toolCalls = (text: string) => [...text.matchAll(/specrails_\w+(?:\([^)]*\))?/g)].map((match) => match[0]).sort()
const AREAS = I18N_AREAS.filter((area) => area !== 'core')
/**
 * Values that are legitimately the same word as English in that language
 * (cognates, product words). Everything else must differ from English, so a
 * preview or summary is never mixed-language.
 */
const IDENTICAL_OK: Record<string, readonly string[]> = {
  'inbox.kinds.jira': ['fr', 'de', 'it'],
  // The product's word and a number.
  'cloud.word.spec': ['es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'],
  'inbox.summary.open': ['it'], 'insights.category.code': ['fr'], 'insights.category.missions': ['fr'], 'insights.category.specs': ['es', 'fr', 'de', 'pt'],
  'insights.category.support': ['fr'], 'insights.usage.available': ['es', 'de', 'pt', 'it'], 'insights.where.project': ['de', 'it'],
  'integrations.summary.webhooks_list': ['es', 'fr', 'pt'], 'integrations.word.ok': ['es', 'fr', 'de', 'pt', 'it'],
  'system.summary.updates': ['es', 'de', 'pt', 'it'],
  'integrations.summary.git_gh': ['es', 'de', 'pt', 'it'], 'integrations.summary.git_pr': ['es', 'de', 'pt', 'it'],
  // As the app names them (sources.json).
  'core.specStatus.draft': ['es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'],
  'specs.field.intent': ['es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'], 'specs.field.description': ['fr'], 'specs.field.problem': ['de'], 'specs.field.labels': ['de'], 'specs.field.repositories': ['de'],
  // A machine reference the agent reads back (name, ids, path): no words to translate.
  'missions.reply.workspace_repository': ['es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'],
}
/** Only placeholders, numbers, symbols and product names: nothing to translate. */
const nothingToTranslate = (text: string) => !/\p{L}{2,}/u.test(text.replace(/\{\{[^}]*\}\}|\b(USD|CPU|PR|gh|git|GitHub)\b/g, ''))

describe('v2 translations', () => {
  it('has every English key in all eight languages, with the same placeholders and tool calls', () => {
    for (const lang of SUPPORTED_LANGS) {
      for (const area of AREAS) {
        const english = CATALOGS.en[area] ?? {}
        const messages = CATALOGS[lang]?.[area]
        expect(messages, `${lang}/${area}.json`).toBeDefined()
        expect(Object.keys(messages ?? {}).sort(), `${lang}/${area}.json keys`).toEqual(Object.keys(english).sort())
        for (const [key, text] of Object.entries(english)) {
          const translated = messages?.[key] ?? ''
          expect(translated.trim(), `${lang}/${area}.${key} is empty`).not.toBe('')
          expect(placeholders(translated), `${lang}/${area}.${key} placeholders`).toEqual(placeholders(text))
          expect(toolCalls(translated), `${lang}/${area}.${key} tool calls`).toEqual(toolCalls(text))
        }
      }
    }
  })

  it('translates every key, core included: nothing stays English unless it is the same word in that language', () => {
    const untranslated: string[] = []
    for (const lang of SUPPORTED_LANGS.filter((code) => code !== 'en')) {
      for (const area of I18N_AREAS) {
        const english = CATALOGS.en[area] ?? {}
        expect(Object.keys(CATALOGS[lang]?.[area] ?? {}).sort(), `${lang}/${area}.json keys`).toEqual(Object.keys(english).sort())
        for (const [key, text] of Object.entries(english)) {
          const translated = CATALOGS[lang]?.[area]?.[key]
          if (translated !== text || nothingToTranslate(text) || IDENTICAL_OK[`${area}.${key}`]?.includes(lang)) continue
          untranslated.push(`${lang}/${area}.${key}: ${text}`)
        }
      }
    }
    expect(untranslated).toEqual([])
  })

  it('Spanish follows the app glossary: ejecución, spec, límite (never run, ticket, especificación, presupuesto)', () => {
    // `error.limits` lists the options.limits keys (day, week, month, run, alert): `run` there is a field name.
    const FIELD_NAMES = new Set(['insights.error.limits'])
    const bad: string[] = []
    for (const area of I18N_AREAS) {
      for (const [key, raw] of Object.entries(CATALOGS.es[area] ?? {})) {
        if (FIELD_NAMES.has(`${area}.${key}`)) continue
        const text = raw.replace(/\{\{[^}]*\}\}|specrails_\w+(\([^)]*\))?|`[^`]*`/g, '')
        if (/\b(runs?|jobs?|dashboard|presupuestos?)\b|especificaci[oó]n/i.test(text) || (/\btickets?\b/i.test(text) && !/jira/i.test(text))) bad.push(`${area}.${key}: ${raw}`)
      }
    }
    expect(bad).toEqual([])
  })

  it('names the spend ceiling a limit in every language, never a budget word', () => {
    const BUDGET = /\b(presupuesto|budget|orçamento)\b|预算|予算/i
    // settings.summary.index names the `budget` section (an enum value the agent passes as is).
    const SECTION_NAMES = new Set(['settings.summary.index'])
    const bad = SUPPORTED_LANGS.filter((lang) => lang !== 'en').flatMap((lang) => I18N_AREAS.flatMap((area) =>
      Object.entries(CATALOGS[lang]?.[area] ?? {}).filter(([key]) => !SECTION_NAMES.has(`${area}.${key}`)).filter(([, text]) => BUDGET.test(text.replace(/\{\{[^}]*\}\}|specrails_\w+(\([^)]*\))?|`[^`]*`/g, ''))).map(([key, text]) => `${lang}/${area}.${key}: ${text}`)))
    expect(bad).toEqual([])
  })
})

describe('lang: es end to end', () => {
  const stopped = { id: 7, title: 'Add login', status: 'todo', priority: 'medium', labels: [], description: '', updated_at: '2026-12-01T10:00:00Z', created_at: '2026-12-01T09:00:00Z', source: 'local' }
  let desktop: FakeDesktop
  let client: Client

  beforeAll(async () => {
    const h = createHarness({ projects: [{ id: 'p1', slug: 'shop-api', name: 'Shop API', path: '/tmp/v2-wp12-shop-api' }] })
    desktop = await startDesktop(h)
    desktop.on('GET', '/projects/p1/tickets/7', { ticket: stopped })
    desktop.on('GET', '/projects/p1/tickets/7/record', { persisted: true, summary: { id: 7, state: 'stopped', mode: 'alone', title: 'Add login', stop: { rule: 'noProgress', reason: 'No progress in 40 minutes.', at: '2026-12-01T11:00:00Z' } } })
    registerV2Surface(h.server, h.ctx, { inApp: false })
    client = await h.connect()
  })
  afterAll(async () => { await client.close(); await desktop.close() })

  const es = (tool: string, args: Record<string, unknown>) => call(client, tool, { ...args, lang: 'es' })

  it('inbox(list) summarizes in Spanish', async () => {
    const english = (await call(client, 'specrails_inbox', { action: 'list', lang: 'en' })).envelope
    const { envelope } = await es('specrails_inbox', { action: 'list' })
    expect(envelope.ok).toBe(true)
    expect(envelope.summary).not.toBe(english.summary)
  })

  it('specs(get) uses the app status word, the hold and the offers in Spanish; refs and offer ids are not translated', async () => {
    const { envelope } = await es('specrails_specs', { action: 'get', ref: 'spec:shop-api/7' })
    expect(envelope.ok).toBe(true)
    expect(envelope.state.status).toBe('needs_you')
    expect(envelope.summary).toContain(CATALOGS.es.core!['status.needs_you'])
    expect(envelope.state.hold.reason).toBe('El mismo fallo volvía una y otra vez y nada avanzaba.')
    expect(envelope.state.offers.map((offer: { id: string }) => offer.id)).toContain('build.alone')
    expect(envelope.state.offers.find((offer: { id: string }) => offer.id === 'build.alone').label).toBe('Construirla sola')
    expect(envelope.state.offers[0].call.args.ref).toBe('spec:shop-api/7')
  })

  it('an error message is Spanish too', async () => {
    const english = (await call(client, 'specrails_specs', { action: 'list', lang: 'en' })).envelope
    const { envelope } = await es('specrails_specs', { action: 'list' })
    expect(envelope.ok).toBe(false)
    expect(envelope.error.code).toBe('ambiguous')
    expect(envelope.error.message).not.toBe(english.error.message)
  })
})

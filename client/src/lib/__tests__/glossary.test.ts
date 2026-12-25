/**
 * Glossary guard (reaudit-8 #1). One name per object, per locale:
 *   Spanish: Tablero (not Dashboard/Panel), Trabajos (not Jobs), spec (not ticket), ejecución (not run).
 *   English: "spec" (never "ticket") for the unit of work; Jira issues keep "ticket" (the jira namespace).
 * The guard scans every translated value, ignoring `{{placeholders}}`, markup tags and the search-alias
 * lists (`*Keywords`, `verbs`), which intentionally carry the old terms so muscle memory keeps matching.
 * Exceptions live in the explicit allowlists below, each with the reason.
 */
import { describe, it, expect } from 'vitest'
import fs from 'node:fs'
import path from 'node:path'

const LOCALES_DIR = path.resolve(__dirname, '../../locales')

function flatten(obj: unknown, prefix: string[] = [], out: Array<[string, string]> = []): Array<[string, string]> {
  if (typeof obj === 'string') out.push([prefix.join('.'), obj])
  else if (Array.isArray(obj)) obj.forEach((v, i) => flatten(v, [...prefix, String(i)], out))
  else if (obj && typeof obj === 'object') for (const [k, v] of Object.entries(obj)) flatten(v, [...prefix, k], out)
  return out
}

function values(lang: string): Array<{ id: string; ns: string; text: string }> {
  const dir = path.join(LOCALES_DIR, lang)
  const rows: Array<{ id: string; ns: string; text: string }> = []
  for (const file of fs.readdirSync(dir).filter((f) => f.endsWith('.json'))) {
    const ns = file.replace(/\.json$/, '')
    const data = JSON.parse(fs.readFileSync(path.join(dir, file), 'utf8'))
    for (const [key, raw] of flatten(data)) {
      if (/(^|\.)(verbs|[A-Za-z]*[kK]eywords)(\.|$)/.test(key)) continue
      const text = raw.replace(/\{\{[^}]*\}\}/g, '').replace(/<[^>]+>/g, '')
      rows.push({ id: `${ns}:${key}`, ns, text })
    }
  }
  return rows
}

function offenders(lang: string, re: RegExp, allow: (row: { id: string; ns: string; text: string }) => boolean): string[] {
  return values(lang).filter((r) => !allow(r) && re.test(r.text)).map((r) => `${r.id} => ${r.text.slice(0, 90)}`)
}

/** Jira issues are genuinely "tickets" in every language: the whole jira namespace, the Jira-key sort mode and what a Spec's history says of its Jira ticket. */
const JIRA_TICKET = (r: { id: string; ns: string }) => r.ns === 'jira' || r.id === 'specs:sortControl.modes.jiraKey' || r.id === 'specPanel:history.jira'

describe('glossary: Spanish', () => {
  it('uses Tablero / Trabajos / spec / ejecución, never Dashboard, job, ticket or run', () => {
    const outsideJira = offenders('es', /\b(dashboard|jobs?|tickets?|runs?)\b/i, JIRA_TICKET)
    const insideJira = offenders('es', /\b(dashboard|jobs?|runs?)\b/i, (r) => !JIRA_TICKET(r))
    expect([...outsideJira, ...insideJira]).toEqual([])
  })

  it('does not name the board "Panel" in the navigation labels', () => {
    const bad = offenders('es', /^Panel$/, () => false)
    expect(bad).toEqual([])
  })

  it('keeps the canonical destination names', async () => {
    const nav = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'es/nav.json'), 'utf8'))
    const commands = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'es/commands.json'), 'utf8'))
    expect(nav.places.routes.dashboard).toBe('Tablero')
    expect(nav.rightSidebar.dashboard).toBe('Tablero')
    expect(commands.palette.nav.dashboard).toBe('Tablero')
  })
})

describe('glossary: English', () => {
  it('says spec, not ticket, outside Jira', () => {
    expect(offenders('en', /\btickets?\b/i, JIRA_TICKET)).toEqual([])
  })
})

describe('glossary: one word per concept (reaudit-9 #9)', () => {
  // The required graph label describes a diagram, not the unit of work (a run).
  const EXECUTION_GRAPH = (r: { id: string; text: string }) => r.id === 'jobs:runDetail.graph' && r.text === 'Execution graph'
  it('English names the spend ceiling a "limit" and a unit of work a "run": never "cap" or "execution"', () => {
    expect(offenders('en', /\b(caps?|executions?)\b/i, EXECUTION_GRAPH)).toEqual([])
  })

  it('keeps the graph exception limited to its exact label and destination', () => {
    expect(EXECUTION_GRAPH({ id: 'jobs:runDetail.graph', text: 'Execution graph' })).toBe(true)
    for (const text of ['Execution', 'Executions', 'Execution graph cap']) {
      expect(EXECUTION_GRAPH({ id: 'jobs:runDetail.graph', text })).toBe(false)
    }
    expect(EXECUTION_GRAPH({ id: 'jobs:runDetail.log', text: 'Execution graph' })).toBe(false)
  })

  /** "Budget" survives only where it is a technical quantity, not the spend ceiling: each with its reason. */
  const BUDGET_TERM = new Set([
    'agentRuntime:providers.maxOutput', // a token budget per turn
  ])
  it('English calls the spend ceiling a "limit", not a "budget" (token and retry budgets excepted)', () => {
    expect(offenders('en', /\bbudgets?\b/i, (r) => BUDGET_TERM.has(r.id))).toEqual([])
  })

  for (const lang of ['en', 'es', 'fr', 'de', 'it', 'pt', 'zh', 'ja']) {
    it(`${lang}: "ticket" appears only for Jira issues, in every translated value`, () => {
      expect(offenders(lang, /\bticket|工单|チケット/i, (r) => JIRA_TICKET(r) || /jira/i.test(r.id + r.text))).toEqual([])
    })
  }

  it('Spanish writes "specs", not "especificaciones", and the deleted flag agrees with its noun', () => {
    expect(offenders('es', /\bespecificaci[oó]n(es)?\b/i, () => false)).toEqual([])
    const analytics = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'es/analytics.json'), 'utf8'))
    expect(analytics.table.deleted).toBe('(eliminada)')
  })
})

describe('glossary: the product as it is now (Specs, live or alone)', () => {
  /** Records from before Specs (earlier jobs and loops) still show as history: these keys name them on purpose, and only who has them reads them. */
  const HISTORY = new Set([
    'analytics:surfaces.job', 'analytics:surfaces.loop',
    'code:toolbar.jobContext', 'code:provenancePanel.jobTitle', 'code:story.fallback.createdNoSpec', 'code:story.fallback.modifiedNoSpec',
    'code:story.fallback.deletedNoSpec', 'code:history.unknownJob', 'code:history.filterByJob', 'code:tree.jobFiles', 'code:tree.jobTitle',
    'code:ticketFiles.jobTitle',
  ])
  /** The agentic loop of a local engine is a technical term, not the retired Loop feature. */
  const AGENT_LOOP = (r: { id: string }) => /^agentRuntime:providers\.(agentLoop|presetSmallModelHint)/.test(r.id)

  it('English no longer speaks of jobs, loops, milestones, review packets, pipelines or the Builder (history excepted)', () => {
    const allow = (r: { id: string }) => HISTORY.has(r.id) || AGENT_LOOP(r)
    expect(offenders('en', /\b(jobs?|loops?|milestones?|review packets?|pipelines?|Builder)\b/i, allow)).toEqual([])
  })

  /** The spend ceiling is a "limit" in every language; "budget" survives only as a token budget. */
  const BUDGET_WORD: Record<string, RegExp> = {
    en: /\bbudgets?\b/i, es: /\bpresupuestos?\b/i, fr: /\bbudgets?\b/i, de: /budget/i,
    pt: /\bor[çc]amentos?\b/i, it: /\bbudget\b/i, zh: /预算/, ja: /予算/,
  }
  const TOKEN_BUDGET = (r: { id: string }) => r.id === 'agentRuntime:providers.maxOutput' || r.id === 'agentRuntime:providers.maxOutputHint'
  for (const [lang, re] of Object.entries(BUDGET_WORD)) {
    it(`${lang}: the spend ceiling is a limit, never a budget`, () => {
      expect(offenders(lang, re, TOKEN_BUDGET)).toEqual([])
    })
  }

  /** What each language could also call a rail. */
  const ANOTHER_RAIL: Record<string, RegExp> = {
    es: /\braíl/i, de: /\bschienen?\b/i, pt: /\btrilhos?\b/i, it: /\bbinari\b|\bun binario\b/i, zh: /轨道/, ja: /(?<![a-z])rails?(?![a-z])/i,
  }
  for (const [lang, re] of Object.entries(ANOTHER_RAIL)) {
    it(`${lang}: a rail has one name, the one on its button`, () => {
      expect(offenders(lang, re, () => false)).toEqual([])
    })
  }

  it('Spanish, French, Portuguese and Italian make the Spec feminine', () => {
    const masculine: Record<string, RegExp> = {
      es: /\b(el|un|del|al|este|ese|los|unos) specs?\b|\bspecs? (detenidos?|guardados?|entregados?|parados?)\b/i,
      fr: /\b(le|un|du|au|ce) spec\b|\bspecs? (arrêtés?|enregistrés?|livrés?)(?![e\w])/i,
      pt: /\b(o|um|do|ao|no|pelo|os|dos|aos) specs?\b|\bspecs? (parados?|guardados?)\b/i,
      it: /\b(il|lo|uno|del|dello|allo|al|gli|degli) spec\b|\bspec (fermato|salvato|consegnato)\b/i,
    }
    for (const [lang, re] of Object.entries(masculine)) expect(offenders(lang, re, () => false), lang).toEqual([])
  })

  it('a Spec that stopped has one word wherever it is told: Spanish "parada", Italian "fermata"', () => {
    expect(offenders('es', /\bspecs? detenidas?\b/i, () => false)).toEqual([])
    expect(offenders('it', /\bspec interrott[ae]\b/i, () => false)).toEqual([])
  })

  it('German makes the Spec feminine', () => {
    expect(offenders('de', /\b(das|ein|einen|dem|des) Specs?\b(?!-)/, () => false)).toEqual([])
  })

  it('Italian keeps "Spec" invariable in the plural', () => {
    expect(offenders('it', /\bspecs\b/i, () => false)).toEqual([])
  })

  it('Chinese says Spec, 提供商 and 代理; Japanese says Spec', () => {
    expect(offenders('zh', /规格|提供方|智能体/, () => false)).toEqual([])
    expect(offenders('ja', /スペック/, () => false)).toEqual([])
  })

  it('Portuguese addresses the person formally', () => {
    expect(offenders('pt', /\b(tu|teu|tua|teus|tuas|queres|podes|tens)\b(?!\/)/i, () => false)).toEqual([])
  })

  it('Spanish names the Jira issue a "ticket de Jira" in the discard setting', () => {
    const jira = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, 'es/jira.json'), 'utf8'))
    expect(jira.discard.configLabel).toMatch(/ticket de Jira/)
  })
})

describe('glossary: other locales keep the spec noun where they translated it', () => {
  for (const lang of ['fr', 'de', 'it', 'pt', 'zh', 'ja']) {
    it(`${lang}: the spec-list empty state no longer says ticket`, () => {
      const specs = JSON.parse(fs.readFileSync(path.join(LOCALES_DIR, lang, 'specs.json'), 'utf8'))
      const text = [...flatten(specs.emptyState), ...flatten(specs.listView), ...flatten(specs.card)].map(([, v]) => v).join(' ')
      expect(text).not.toMatch(/ticket|工单|チケット/i)
    })
  }
})

describe('glossary: guide pages', () => {
  const GUIDE = path.resolve(__dirname, '../../../../docs/guide')
  function pages(lang: string, dir = path.join(GUIDE, lang), out: string[] = []): string[] {
    for (const entry of fs.readdirSync(dir, { withFileTypes: true })) {
      const full = path.join(dir, entry.name)
      if (entry.isDirectory()) pages(lang, full, out)
      else if (entry.name.endsWith('.md')) out.push(full)
    }
    return out
  }
  /** Prose only: code spans, heading anchors, link targets, URLs, tags and Jira tickets are exempt. */
  const prose = (line: string) => line.replace(/`[^`\n]*`|\{#[^}]*\}|\]\([^)]*\)|https?:\/\/\S+|<[^>\n]+>|\{\{[^}]*\}\}|\b[Tt]icket(s)? (de )?Jira|\bJira[- ](ticket|issue)s?/g, '')

  it('the Spanish pages say Tablero / Trabajos / spec / ejecución', () => {
    const bad: string[] = []
    for (const file of pages('es')) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        const m = /\b(dashboard|jobs?|tickets?|runs?)\b/i.exec(prose(line))
        if (m) bad.push(`${path.relative(GUIDE, file)}:${i + 1} ${m[0]}`)
      })
    }
    expect(bad).toEqual([])
  })

  it('the English pages say spec, not ticket, outside Jira', () => {
    const bad: string[] = []
    for (const file of pages('en')) {
      fs.readFileSync(file, 'utf8').split('\n').forEach((line, i) => {
        const m = /\btickets?\b/i.exec(prose(line))
        if (m) bad.push(`${path.relative(GUIDE, file)}:${i + 1} ${m[0]}`)
      })
    }
    expect(bad).toEqual([])
  })
})


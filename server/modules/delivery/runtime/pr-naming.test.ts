import { describe, it, expect } from 'vitest'
import {
  classifyChangeType, kebabTitle, ticketBranchName, resolveCollisionFreeName, type TicketNamingInput,
} from './pr-naming'
import { isValidBranchName } from '../../../integration-branch'

const t = (over: Partial<TicketNamingInput> = {}): TicketNamingInput => ({ ticketId: 37, ...over })

describe('classifyChangeType (documented heuristic)', () => {
  it.each([
    [{ title: 'Fix crash on save' }, 'fix'],
    [{ title: 'Bug: dashboard flickers' }, 'fix'],
    [{ title: 'Hotfix for prod' }, 'fix'],
    [{ title: 'Refactor queue manager' }, 'chore'],
    [{ title: 'Cleanup dead code' }, 'chore'],
    [{ title: 'chore: bump deps' }, 'chore'],
    [{ title: 'Docs for the MCP server' }, 'docs'],
    [{ title: 'Update documentation' }, 'docs'],
    [{ title: 'Add dark mode' }, 'feat'],
    [{ title: '' }, 'feat'],
    [{}, 'feat'],
  ] as const)('%j → %s', (input, expected) => {
    expect(classifyChangeType(t(input))).toBe(expected)
  })

  it('labels take precedence over the title', () => {
    expect(classifyChangeType(t({ title: 'Add dark mode', labels: ['bug'] }))).toBe('fix')
    expect(classifyChangeType(t({ title: 'Fix crash', labels: ['docs'] }))).toBe('docs')
    expect(classifyChangeType(t({ title: 'Anything', labels: ['type:refactor'] }))).toBe('chore')
  })

  it('does not match keyword substrings inside words (prefix/suffix)', () => {
    expect(classifyChangeType(t({ title: 'Add prefix support' }))).toBe('feat') // "prefix" ≠ fix
    expect(classifyChangeType(t({ title: 'Show doctor status' }))).toBe('feat') // "doctor" ≠ doc
  })

  it('fix wins when several groups match (documented order)', () => {
    expect(classifyChangeType(t({ title: 'docs: fix typo in readme' }))).toBe('fix')
  })
})

describe('kebabTitle (sanitization matrix)', () => {
  it.each([
    ['Add dark mode', 'add-dark-mode'],
    ['Añadir modo óscuro', 'anadir-modo-oscuro'],
    ['Über die Straße', 'uber-die-strasse'], // ß folded to ss explicitly (no NFKD decomposition)
    ['emoji 🎉 party 🎊 time', 'emoji-party-time'],
    ['🎉🎊', ''], // symbol-only folds to nothing
    ['  spaces   and\ttabs ', 'spaces-and-tabs'],
    ['weird..refs~and^chars:?*[\\', 'weird-refs-and-chars'],
    ['ends with dash-', 'ends-with-dash'],
    ['UPPER Case Title', 'upper-case-title'],
    ['a/b//c', 'a-b-c'],
    ['', ''],
  ])('%j → %j', (input, expected) => {
    expect(kebabTitle(input)).toBe(expected)
  })

  it('caps at ~48 chars at a word boundary, never a trailing dash', () => {
    const long = kebabTitle('this is an extremely long ticket title that keeps going and going forever')
    expect(long.length).toBeLessThanOrEqual(48)
    expect(long.endsWith('-')).toBe(false)
    expect(long).toBe('this-is-an-extremely-long-ticket-title-that')
  })

  it('never ends a cut slug on a one- or two-letter word (reads as a phrase, not a sentence cut short)', () => {
    // 40-char budget: the word-boundary cut lands on "de"; the slug backs up to the last real word.
    expect(kebabTitle('Alta sin clave de API: proyecto de ejemplo listo en un minuto', 40)).toBe('alta-sin-clave-de-api-proyecto')
    expect(kebabTitle('Buscar ajustes desde la paleta de comandos global', 40)).toBe('buscar-ajustes-desde-la-paleta')
    // The default budget keeps the whole phrase when it fits.
    expect(kebabTitle('Alta sin clave de API: proyecto de ejemplo')).toBe('alta-sin-clave-de-api-proyecto-de-ejemplo')
    // An uncut slug is never trimmed, even when it ends on a short word.
    expect(kebabTitle('Give it a go')).toBe('give-it-a-go')
  })
})

describe('ticketBranchName', () => {
  it('jira-linked: <type>/<KEY>-<kebab>', () => {
    expect(ticketBranchName(t({ jiraKey: 'SKILLS-101', title: 'Add dark mode' }))).toBe('feat/SKILLS-101-add-dark-mode')
    expect(ticketBranchName(t({ jiraKey: 'OPS-9', title: 'Fix crash on save', labels: ['bug'] }))).toBe('fix/OPS-9-fix-crash-on-save')
  })

  it('local: <type>/<id>-<kebab>', () => {
    expect(ticketBranchName(t({ title: 'Add dark mode' }))).toBe('feat/37-add-dark-mode')
    expect(ticketBranchName(t({ title: 'Refactor the queue' }))).toBe('chore/37-refactor-the-queue')
  })

  it('missing/emoji-only title → <type>/<ref> with no trailing dash', () => {
    expect(ticketBranchName(t())).toBe('feat/37')
    expect(ticketBranchName(t({ title: '🎉🎊', jiraKey: 'PROJ-1' }))).toBe('feat/PROJ-1')
  })

  it('a hostile jira key is folded or dropped; result always passes isValidBranchName', () => {
    const hostile: TicketNamingInput[] = [
      t({ jiraKey: '--evil', title: 'x' }),
      t({ jiraKey: 'A..B', title: 'x' }),
      t({ jiraKey: 'k.lock', title: 'x' }),
      t({ jiraKey: 'sp ace/key', title: 'x' }),
      t({ jiraKey: '💥', title: '💥' }),
      t({ title: '..' }),
    ]
    for (const input of hostile) {
      const name = ticketBranchName(input)
      expect(isValidBranchName(name), name).toBe(true)
    }
  })

  it('every generated name passes isValidBranchName (unicode/long/invalid-char sweep)', () => {
    const titles = ['ñandú über 東京 🚀', 'a'.repeat(500), '~^:?*[]\\', 'CON.lock', '   ', 'fix: crash']
    for (const title of titles) {
      expect(isValidBranchName(ticketBranchName(t({ title }))), title).toBe(true)
      expect(isValidBranchName(ticketBranchName(t({ title, jiraKey: 'PROJ-12' }))), title).toBe(true)
    }
  })
})

describe('resolveCollisionFreeName', () => {
  it('returns the preferred name when free', () => {
    expect(resolveCollisionFreeName('feat/1-x', { taken: () => false })).toBe('feat/1-x')
  })

  it('suffixes -2, -3 on collision', () => {
    const taken = new Set(['feat/1-x', 'feat/1-x-2'])
    expect(resolveCollisionFreeName('feat/1-x', { taken: (n) => taken.has(n) })).toBe('feat/1-x-3')
  })

  it('NEVER returns a reserved name (integration branch guard)', () => {
    expect(resolveCollisionFreeName('main', { taken: () => false, reserved: ['main'] })).toBe('main-2')
    expect(
      resolveCollisionFreeName('feat/1-x', { taken: (n) => n === 'feat/1-x', reserved: ['feat/1-x-2'] }),
    ).toBe('feat/1-x-3')
  })

  it('bounded: null when every attempt is taken', () => {
    expect(resolveCollisionFreeName('feat/1-x', { taken: () => true, maxAttempts: 5 })).toBeNull()
  })
})

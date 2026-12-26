import { describe, expect, it } from 'vitest'
import { heldWhy, notStartedWhy } from './decision-sources'
import { translator } from './lang'

const says = (lang: 'en' | 'es', { reasonKey, params }: ReturnType<typeof heldWhy>): string => translator(lang)(reasonKey, params)

describe('why a building could not start, in words', () => {
  it('is told as the window tells it when it has words for what refused it, else as it came', () => {
    expect(says('es', notStartedWhy({ reason: 'Could not cut a worktree.', code: 'repository_has_no_commits' }))).toBe('Está guardada, pero no ha podido empezar: El repositorio de este proyecto aún no tiene ningún commit. Haz el primero y vuelve a construirla.')
    expect(says('en', notStartedWhy({ reason: 'x', code: 'built-elsewhere', details: ['Tower'] }))).toContain('It is being built on Tower.')
    expect(says('en', notStartedWhy({ reason: 'x', code: 'no-repository', details: ['4'] }))).toContain('#4 does not say which repositories it is built in.')
    expect(says('en', notStartedWhy({ reason: 'x', code: 'no-repository', details: ['4', '5'] }))).toContain('#4, #5 do not say')
    expect(says('en', notStartedWhy({ reason: 'x', code: 'no-repository' }))).toContain('has no Git repository')
    expect(says('es', notStartedWhy({ reason: 'x', code: 'closed-before-start' }))).toBe('Está guardada, pero Specrails se cerró antes de que empezara.')
    // Without words for it, or without what they would name.
    for (const start of [{ reason: 'The disk is full.' }, { reason: 'The disk is full.', code: 'unreadable' }, { reason: 'The disk is full.', code: 'constructor' }, { reason: 'The disk is full.', code: 'built-elsewhere' }]) expect(says('en', notStartedWhy(start))).toBe('It is saved, but it could not start: The disk is full.')
  })

  it('of a plan it says which of its Specs could not', () => {
    expect(says('es', heldWhy('Spec #5 could not be started: x', { spec: 5, reason: 'x', code: 'earlier-work-elsewhere', details: ['3'] }))).toBe('Specrails retuvo la cadena: #5 no ha podido empezar. El trabajo de la Spec #3 aún no está en este ordenador. Fusiona su pull request y vuelve a intentarlo.')
    expect(says('en', heldWhy('Taken over from Tower.'))).toBe('Specrails held the chain: Taken over from Tower.')
    expect(says('en', heldWhy('prClosed'))).toMatch(/^Its pull request was closed without being merged/)
  })
})

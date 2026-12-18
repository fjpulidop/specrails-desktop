import { describe, expect, it } from 'vitest'
import { bestFuzzyScore, fuzzyScore } from '../fuzzy-match'
import { filterPaletteItems, parseMentionScope, scopeReferenceItems, type AgentPaletteItem } from '../agent-context-palette'

const item = (id: string, title: string, icon: AgentPaletteItem['icon'], extra: Partial<AgentPaletteItem> = {}): AgentPaletteItem => ({ id, mode: 'reference', title, group: 'g', icon, ...extra })

describe('fuzzy matching', () => {
  it('matches letters in order and ranks word starts and runs higher', () => {
    expect(fuzzyScore('agcomp', 'AgentComposer.tsx')).not.toBeNull()
    expect(fuzzyScore('xyz', 'AgentComposer.tsx')).toBeNull()
    expect(fuzzyScore('comp', 'AgentComposer.tsx')!).toBeGreaterThan(fuzzyScore('comp', 'accompany.ts') ?? -Infinity)
    expect(fuzzyScore('ac', 'AgentComposer')!).toBeGreaterThan(fuzzyScore('ac', 'trace')!)
    expect(bestFuzzyScore('rl2', ['Rail 2 · build', undefined])).not.toBeNull()
  })
})

describe('@ mentions', () => {
  it('reads the @spec: / @run: / @file: scopes', () => {
    expect(parseMentionScope('spec:auth')).toEqual({ scope: 'spec', query: 'auth' })
    expect(parseMentionScope('runs:fail')).toEqual({ scope: 'run', query: 'fail' })
    expect(parseMentionScope('file:')).toEqual({ scope: 'file', query: '' })
    expect(parseMentionScope('ejecución:fallo')).toEqual({ scope: 'run', query: 'fallo' })
    expect(parseMentionScope('archivo:rate')).toEqual({ scope: 'file', query: 'rate' })
    expect(parseMentionScope('rail-2')).toEqual({ scope: null, query: 'rail-2' })
    expect(parseMentionScope('http://x')).toEqual({ scope: null, query: 'http://x' })
  })

  it('narrows the items to one kind', () => {
    const items = [item('s', 'Login flow', 'spec'), item('j', '1a2b3c4d', 'job'), item('t', '#12', 'trace'), item('f', 'src/a.ts', 'file'), item('p', 'acme', 'project')]
    expect(scopeReferenceItems(items, 'spec').map((entry) => entry.id)).toEqual(['s'])
    expect(scopeReferenceItems(items, 'run').map((entry) => entry.id)).toEqual(['j', 't'])
    expect(scopeReferenceItems(items, 'file').map((entry) => entry.id)).toEqual(['f'])
    expect(scopeReferenceItems(items, null)).toHaveLength(5)
  })

  it('keeps direct matches first and adds fuzzy ones after them', () => {
    const items = [
      item('a', 'AgentComposer.tsx', 'file'),
      item('b', 'Agent composer redesign', 'spec'),
      item('c', 'Billing export', 'spec'),
    ]
    expect(filterPaletteItems(items, 'agcomp').map((entry) => entry.id)).toEqual(['a', 'b'])
    expect(filterPaletteItems(items, 'export').map((entry) => entry.id)).toEqual(['c'])
    // IDs are exact: no fuzzy guesses for numbers or # traces.
    const traces = [item('t1', '#1', 'spec', { mode: 'trace' }), item('t2', '#21', 'spec', { mode: 'trace' }), item('t3', '#3 · 1 thing', 'spec', { mode: 'trace' })]
    expect(filterPaletteItems(traces, '1').map((entry) => entry.id)).toEqual(['t1', 't2', 't3'])
    expect(filterPaletteItems(traces, '21').map((entry) => entry.id)).toEqual(['t2'])
  })
})

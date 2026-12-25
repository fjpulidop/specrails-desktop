import { describe, expect, it } from 'vitest'
import i18n, { loadLanguage } from '../../../../lib/i18n'
import { buildActionItems, buildNoResultPaletteItems, buildReferenceItems, buildTraceItems, chipKey, detectAgentPaletteTrigger, discoveredFileItems, filterPaletteItems, insertPaletteSelection, toContextReference, type AgentContextChip, type PaletteSourceState } from '../agent-context-palette'

const t = i18n.getFixedT('en', 'agent')

const projects = [
  { id: 'p1', name: 'Home App', slug: 'home-app', path: '/repo/home', db_path: '', provider: 'claude', added_at: '', last_seen_at: '' },
  { id: 'p2', name: 'Billing API', slug: 'billing-api', path: '/repo/billing', db_path: '', provider: 'claude', added_at: '', last_seen_at: '' },
] as PaletteSourceState['projects']

const baseState: PaletteSourceState = {
  projects,
  conversations: [],
  activeConversation: null,
  pinnedProjectId: 'p1',
  activeProjectId: 'p2',
  tickets: [
    {
      id: 7,
      title: 'Checkout retry flow',
      description: '',
      status: 'in_progress',
      priority: 'high',
      labels: ['payments'],
      assignee: null,
      prerequisites: [],
      metadata: {},
      created_at: '',
      updated_at: '',
      created_by: 'test',
      source: 'manual',
    },
  ],
  chips: [],
}

describe('agent context palette', () => {
  it('keeps same-path files from different repositories distinct through mention insertion and context serialization', () => {
    const items = discoveredFileItems(projects[0], [
      { path: 'src/index.ts', repositoryId: 'web', repositoryName: 'Frontend' },
      { path: 'src/index.ts', repositoryId: 'api', repositoryName: 'Backend' },
    ], t)
    expect(new Set(items.map((item) => item.id)).size).toBe(2)
    expect(new Set(items.map((item) => chipKey(item.chip!))).size).toBe(2)
    const selected = items[1]
    const text = 'Inspect @src/index.ts then implement it'
    const caret = text.indexOf(' then')
    const inserted = insertPaletteSelection(text, detectAgentPaletteTrigger(text, caret)!, selected)
    expect(inserted.text).toBe('Inspect @Backend/src/index.ts then implement it')
    const reference = toContextReference(selected.chip!)
    expect(reference.scope).toMatchObject({ projectId: 'p1', repositoryId: 'api', repositoryName: 'Backend' })
    expect(reference.metadata).toEqual({ path: 'src/index.ts' })
    expect(filterPaletteItems(items, 'backend')).toEqual([selected])
  })

  it('detects @, #, and / triggers only at token boundaries', () => {
    expect(detectAgentPaletteTrigger('inspect @chec')?.mode).toBe('reference')
    expect(detectAgentPaletteTrigger('inspect #7')?.mode).toBe('trace')
    expect(detectAgentPaletteTrigger('/status')?.mode).toBe('action')
    expect(detectAgentPaletteTrigger('email a@b')).toBeNull()
  })

  it('prioritizes current scoped references before global projects', () => {
    const items = buildReferenceItems(baseState, t)
    expect(items[0].title).toBe('@current')
    expect(filterPaletteItems(items, 'checkout')[0].title).toBe('Checkout retry flow')
    expect(filterPaletteItems(items, 'billing')[0].title).toBe('Billing API')
  })

  it('ranks actions from selected context', () => {
    const specChip = filterPaletteItems(buildReferenceItems(baseState, t), 'checkout')[0].chip!
    const actions = buildActionItems({ ...baseState, chips: [specChip] }, t)
    expect(actions.slice(0, 4).map((item) => item.title)).toContain('Update a Spec')
    expect(actions.slice(0, 4).map((item) => item.title)).toContain('Compare')
  })

  it('offers no action that starts a build: a Spec is launched by the person, from its panel', () => {
    const titles = buildActionItems(baseState, t).map((item) => `${item.title} ${item.insertText ?? ''}`.toLowerCase())
    expect(titles.filter((title) => /launch|rail|cancel job|wait for result/.test(title))).toEqual([])
  })

  it('# names a Spec by its number, and nothing else', () => {
    const traces = buildTraceItems(baseState, t)
    expect(traces.map((item) => item.title)).toEqual(['#7'])
    expect(traces[0].chip).toMatchObject({ kind: 'trace', token: '#7' })
  })

  it('inserts selected items and formats resolved context', () => {
    const chip: AgentContextChip = {
      kind: 'project',
      id: 'p1',
      label: 'Home App',
      token: '@Home App',
      projectId: 'p1',
      projectName: 'Home App',
    }
    const item = {
      id: 'project:p1',
      mode: 'reference' as const,
      title: 'Home App',
      group: 'Projects',
      icon: 'project' as const,
      chip,
    }
    const trigger = detectAgentPaletteTrigger('summarize @Ho')!
    const inserted = insertPaletteSelection('summarize @Ho', trigger, item)
    expect(inserted.text).toBe('summarize @Home App')
    expect(chipKey(chip)).toBe('project:p1')
  })

  it('offers recovery actions when a query has no matches', () => {
    expect(buildNoResultPaletteItems('reference', 'unknown thing', t).map((item) => item.title)).toEqual([
      'Search all projects',
      'Create “unknown thing”',
      'Ask the agent about “unknown thing”',
    ])
    expect(buildNoResultPaletteItems('trace', 'old-spec', t).map((item) => item.title)).toContain('Include closed ones')
  })

  it('says every menu in the language of the person, and leaves the agent its command', async () => {
    const conversation = { id: 'm1', title: null, provider: 'claude', pinned_project_id: 'p1' } as unknown as PaletteSourceState['activeConversation']
    const state: PaletteSourceState = { ...baseState, activeConversation: conversation, chips: [{ kind: 'spec', id: '7', label: 'Checkout retry flow', token: '#7' }] }
    const menus = (lang: string) => {
      const say = i18n.getFixedT(lang, 'agent')
      const actions = buildActionItems(state, say), none = (['reference', 'trace'] as const).flatMap((mode) => buildNoResultPaletteItems(mode, 'pay', say))
      const references = [...buildReferenceItems(state, say), ...buildTraceItems(state, say), ...discoveredFileItems(projects[0], [{ path: 'a.ts', repositoryId: 'web', repositoryName: 'Web' }], say)]
      return { said: [...actions, ...none].flatMap((item) => [item.title, item.subtitle!, item.group]).concat(references.map((item) => item.group)), references, commands: actions.map((item) => [item.id, item.insertText, item.chip!.token]) }
    }
    const english = menus('en')
    for (const lang of ['es', 'fr', 'de', 'pt', 'it', 'zh', 'ja'] as const) {
      await loadLanguage(lang)
      const own = menus(lang)
      // "Compare", "Specs" and the like are the same word in some; a menu left in English is not.
      expect(own.said.filter((text, index) => text === english.said[index] && !/^Specs?$/.test(text)), lang).toEqual([])
      expect(own.said.filter((text) => /palette\.|\{\{/.test(text)), lang).toEqual([])
      expect(own.commands).toEqual(english.commands)
    }
    const spanish = menus('es').references
    expect(spanish.find((item) => item.id === 'spec:p1:7')).toMatchObject({ subtitle: '#7 · En construcción', group: 'En curso' })
    expect(spanish.find((item) => item.id === 'conversation:m1')).toMatchObject({ title: 'Misión sin título' })
  })

  it('finds an action by its command in any language', async () => {
    await loadLanguage('es')
    const actions = buildActionItems(baseState, i18n.getFixedT('es', 'agent'))
    expect(filterPaletteItems(actions, 'sta').map((item) => item.title)).toContain('Mostrar el estado')
  })
})

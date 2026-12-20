import { describe, expect, it } from 'vitest'
import { buildActionItems, buildNoResultPaletteItems, buildReferenceItems, buildTraceItems, chipKey, detectAgentPaletteTrigger, discoveredFileItems, filterPaletteItems, insertPaletteSelection, toContextReference, type AgentContextChip, type PaletteSourceState } from '../agent-context-palette'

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
    ])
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
    const items = buildReferenceItems(baseState)
    expect(items[0].title).toBe('@current')
    expect(filterPaletteItems(items, 'checkout')[0].title).toBe('Checkout retry flow')
    expect(filterPaletteItems(items, 'billing')[0].title).toBe('Billing API')
  })

  it('ranks actions from selected context', () => {
    const specChip = filterPaletteItems(buildReferenceItems(baseState), 'checkout')[0].chip!
    const actions = buildActionItems({ ...baseState, chips: [specChip] })
    expect(actions.slice(0, 4).map((item) => item.title)).toContain('Update spec')
    expect(actions.slice(0, 4).map((item) => item.title)).toContain('Compare')
  })

  it('offers no action that starts a build: a Spec is launched by the person, from its panel', () => {
    const titles = buildActionItems(baseState).map((item) => `${item.title} ${item.insertText ?? ''}`.toLowerCase())
    expect(titles.filter((title) => /launch|rail|cancel job|wait for result/.test(title))).toEqual([])
  })

  it('# names a Spec by its number, and nothing else', () => {
    const traces = buildTraceItems(baseState)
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
    expect(buildNoResultPaletteItems('reference', 'unknown thing').map((item) => item.title)).toEqual([
      'Search all Specrails',
      'Create "unknown thing"',
      'Ask agent about "unknown thing"',
    ])
    expect(buildNoResultPaletteItems('trace', 'old-spec').map((item) => item.title)).toContain('Include archived results')
  })
})

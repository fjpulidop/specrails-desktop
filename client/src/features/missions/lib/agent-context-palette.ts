import type { AgentConversation } from './agent-api'
import type { DesktopProject } from '../../../hooks/useDesktop'
import type { LocalTicket } from '../../../types'
import type { SlashCommandId } from './slash-commands'
import { bestFuzzyScore } from './fuzzy-match'

/** `command`: the argument of a slash command (`/model op…`), offered by the composer. */
export type AgentPaletteMode = 'reference' | 'trace' | 'action' | 'command'

/** What a reference names. A message from before Specs may carry other kinds: they show with a plain mark. */
export type AgentContextKind =
  | 'project'
  | 'spec'
  | 'trace'
  | 'conversation'
  | 'file'
  | 'alias'
  | 'pr'
  | 'action'

export interface AgentContextChip {
  kind: AgentContextKind
  id: string
  label: string
  token: string
  detail?: string
  status?: string | null
  projectId?: string | null
  projectName?: string | null
  repositoryId?: string | null
  repositoryName?: string | null
  metadata?: Record<string, unknown>
}

interface AgentContextReference {
  kind: AgentContextKind
  id: string
  label: string
  token: string
  scope?: {
    projectId?: string | null
    projectName?: string | null
    repositoryId?: string | null
    repositoryName?: string | null
  }
  status?: string | null
  metadata?: Record<string, unknown>
}

export interface AgentPaletteTrigger {
  mode: AgentPaletteMode
  trigger: '@' | '#' | '/'
  query: string
  start: number
  end: number
}

export interface AgentPaletteItem {
  id: string
  mode: AgentPaletteMode
  title: string
  subtitle?: string
  detail?: string
  group: string
  icon: AgentContextKind | 'action'
  chip?: AgentContextChip
  insertText?: string
  risk?: 'cost' | 'destructive'
  keywords?: string[]
  /** A composer slash command (`/model`, `/compact` …): selecting it runs or completes it. */
  command?: SlashCommandId
  /** A slash command's argument (a model, an effort level): selecting it runs the command. */
  commandArg?: { command: SlashCommandId; value: string }
}

/** `@spec:` / `@file:` narrow the `@` palette to one kind. */
type MentionScope = 'spec' | 'file'
const MENTION_SCOPES: Record<string, MentionScope> = {
  spec: 'spec', specs: 'spec', file: 'file', files: 'file',
  // The Spanish glossary names a file "archivo".
  archivo: 'file', archivos: 'file',
}

/** Split a leading `spec:` / `file:` off an `@` query. */
export function parseMentionScope(query: string): { scope: MentionScope | null; query: string } {
  const match = /^(\p{L}+):(.*)$/u.exec(query)
  const scope = match ? MENTION_SCOPES[match[1].toLowerCase()] : undefined
  return scope ? { scope, query: match![2] } : { scope: null, query }
}

/** Keep the `@` items of one scope (files come from the file search). */
export function scopeReferenceItems(items: AgentPaletteItem[], scope: MentionScope | null): AgentPaletteItem[] {
  if (!scope) return items
  if (scope === 'spec') return items.filter((item) => item.icon === 'spec')
  return items.filter((item) => item.icon === 'file')
}

export function discoveredFileItems(project: Pick<DesktopProject, 'id' | 'name'>, matches: Array<{ path: string; repositoryId: string; repositoryName: string }>): AgentPaletteItem[] {
  return matches.map((match) => ({
    id: `file:${project.id}:${match.repositoryId}:${match.path}`,
    mode: 'reference', title: match.path, subtitle: match.repositoryName,
    group: 'Files', icon: 'file', keywords: [match.path, match.repositoryName],
    chip: {
      kind: 'file', id: match.path, label: `${match.repositoryName} · ${match.path}`,
      token: `@${match.repositoryName}/${match.path}`,
      projectId: project.id, projectName: project.name,
      repositoryId: match.repositoryId, repositoryName: match.repositoryName,
      metadata: { path: match.path },
    },
  }))
}

export interface PaletteSourceState {
  projects: DesktopProject[]
  conversations: AgentConversation[]
  activeConversation: AgentConversation | null
  pinnedProjectId: string | null
  activeProjectId: string | null
  tickets: LocalTicket[]
  chips: AgentContextChip[]
}

const TRIGGERS = new Set(['@', '#', '/'])
const TOKEN_BREAK_RE = /[\s()[\]{}<>"']/

export function detectAgentPaletteTrigger(text: string, caret = text.length): AgentPaletteTrigger | null {
  const boundedCaret = Math.max(0, Math.min(caret, text.length))
  for (let i = boundedCaret - 1; i >= 0; i--) {
    const ch = text[i]
    if (ch === '\n' || ch === '\t' || ch === ' ') break
    if (!TRIGGERS.has(ch)) continue
    const before = i === 0 ? '' : text[i - 1]
    if (before && !TOKEN_BREAK_RE.test(before)) continue
    const raw = text.slice(i + 1, boundedCaret)
    if (/[()[\]{}<>"']/.test(raw)) return null
    const trigger = ch as AgentPaletteTrigger['trigger']
    return {
      trigger,
      mode: trigger === '@' ? 'reference' : trigger === '#' ? 'trace' : 'action',
      query: raw,
      start: i,
      end: boundedCaret,
    }
  }
  return null
}

export function chipKey(chip: Pick<AgentContextChip, 'kind' | 'id' | 'repositoryId'>): string {
  return `${chip.kind}:${chip.repositoryId ? `${chip.repositoryId}:` : ''}${chip.id}`
}

export function toContextReference(chip: AgentContextChip): AgentContextReference {
  return {
    kind: chip.kind,
    id: chip.id,
    label: chip.label,
    token: chip.token,
    scope: {
      projectId: chip.projectId ?? null,
      projectName: chip.projectName ?? null,
      ...(chip.repositoryId ? { repositoryId: chip.repositoryId, repositoryName: chip.repositoryName } : {}),
    },
    status: chip.status ?? null,
    metadata: chip.metadata,
  }
}

function projectName(projects: DesktopProject[], projectId: string | null | undefined): string | null {
  if (!projectId) return null
  return projects.find((p) => p.id === projectId)?.name ?? null
}

function projectChip(project: DesktopProject): AgentContextChip {
  return {
    kind: 'project',
    id: project.id,
    label: project.name,
    token: `@${project.name}`,
    detail: project.path,
    projectId: project.id,
    projectName: project.name,
    metadata: { slug: project.slug, path: project.path },
  }
}

export function ticketChip(ticket: LocalTicket, projectId: string | null, projectLabel: string | null): AgentContextChip {
  return {
    kind: 'spec',
    id: String(ticket.id),
    label: ticket.title,
    token: `@${ticket.title}`,
    detail: projectLabel ? `${projectLabel} / #${ticket.id}` : `#${ticket.id}`,
    status: ticket.status,
    projectId,
    projectName: projectLabel,
    metadata: {
      ticketId: ticket.id,
      priority: ticket.priority,
      labels: ticket.labels,
      shortSummary: ticket.short_summary ?? null,
    },
  }
}

function conversationChip(conversation: AgentConversation, projectLabel: string | null): AgentContextChip {
  const label = conversation.title || 'Untitled mission'
  return {
    kind: 'conversation',
    id: conversation.id,
    label,
    token: `@${label}`,
    detail: projectLabel ? `Mission / ${projectLabel}` : 'Mission',
    projectId: conversation.pinned_project_id,
    projectName: projectLabel,
    metadata: { provider: conversation.provider },
  }
}

function itemMatches(item: AgentPaletteItem, query: string): boolean {
  const q = query.trim().toLowerCase()
  if (!q) return true
  const haystack = [
    item.title,
    item.subtitle,
    item.detail,
    item.group,
    ...(item.keywords ?? []),
  ].filter(Boolean).join(' ').toLowerCase()
  return haystack.includes(q)
}

function stableDedupe(items: AgentPaletteItem[]): AgentPaletteItem[] {
  const seen = new Set<string>()
  const out: AgentPaletteItem[] = []
  for (const item of items) {
    if (seen.has(item.id)) continue
    seen.add(item.id)
    out.push(item)
  }
  return out
}

export function filterPaletteItems(items: AgentPaletteItem[], query: string): AgentPaletteItem[] {
  const unique = stableDedupe(items)
  const matches = unique.filter((item) => itemMatches(item, query))
  const exactSpec = `#${query.trim()}`
  // An exact spec ID wins over partial matches (#1 before #10/#21), even
  // when a large backlog would otherwise push it beyond the visible limit.
  const isExactSpec = (item: AgentPaletteItem): boolean => (
    item.mode === 'trace' && item.icon === 'spec' && item.title === exactSpec
  )
  const direct = matches.sort((a, b) => Number(isExactSpec(b)) - Number(isExactSpec(a)))
  // Then fuzzy matches (the letters in order: `agcomp` → AgentComposer), best first.
  // Not for `#` traces or numbers: an ID is exact or it is not that ID.
  const q = query.trim()
  if (q.length >= 2 && direct.length < 12 && !/^#?\d+$/.test(q)) {
    const taken = new Set(direct)
    const fuzzy = unique
      .filter((item) => !taken.has(item) && item.mode !== 'trace')
      .map((item) => ({ item, score: bestFuzzyScore(q, [item.title, ...(item.keywords ?? []), item.subtitle]) }))
      .filter((entry): entry is { item: AgentPaletteItem; score: number } => entry.score !== null)
      .sort((a, b) => b.score - a.score)
      .map((entry) => entry.item)
    return [...direct, ...fuzzy].slice(0, 12)
  }
  return direct.slice(0, 12)
}

export function buildReferenceItems(state: PaletteSourceState): AgentPaletteItem[] {
  const pinnedName = projectName(state.projects, state.pinnedProjectId)
  const activeProject = state.pinnedProjectId
    ? state.projects.find((p) => p.id === state.pinnedProjectId) ?? null
    : null
  const items: AgentPaletteItem[] = []

  if (activeProject) {
    items.push({
      id: `alias:current-project:${activeProject.id}`,
      mode: 'reference',
      title: '@current',
      subtitle: activeProject.name,
      detail: 'Pinned project',
      group: 'Current',
      icon: 'alias',
      chip: { ...projectChip(activeProject), kind: 'alias', id: `current:${activeProject.id}`, token: '@current' },
      keywords: ['this', 'project', activeProject.name],
    })
  }
  if (state.activeConversation) {
    const chip = conversationChip(state.activeConversation, pinnedName)
    items.push({
      id: `conversation:${state.activeConversation.id}`,
      mode: 'reference',
      title: chip.label,
      subtitle: chip.detail,
      detail: 'Current mission',
      group: 'Created here',
      icon: 'conversation',
      chip,
      keywords: ['mission', 'conversation', 'last'],
    })
  }

  for (const chip of state.chips) {
    items.push({
      id: `chip:${chipKey(chip)}`,
      mode: 'reference',
      title: chip.label,
      subtitle: chip.detail,
      detail: 'Already in context',
      group: 'Current context',
      icon: chip.kind,
      chip,
    })
  }

  const scopedTickets = state.tickets.map((ticket) => {
    const chip = ticketChip(ticket, state.pinnedProjectId, pinnedName)
    const attention = ticket.status === 'on_review' || ticket.status === 'in_progress' || ticket.status === 'draft'
    return {
      id: `spec:${chip.projectId ?? 'home'}:${ticket.id}`,
      mode: 'reference' as const,
      title: ticket.title,
      subtitle: `Spec #${ticket.id}${ticket.status ? ` · ${ticket.status}` : ''}`,
      detail: chip.detail,
      group: attention ? 'Active in project' : 'Specs',
      icon: 'spec' as const,
      chip,
      keywords: [String(ticket.id), ticket.priority ?? '', ...(ticket.labels ?? [])],
    }
  })
  items.push(...scopedTickets)

  for (const project of state.projects) {
    const chip = projectChip(project)
    items.push({
      id: `project:${project.id}`,
      mode: 'reference',
      title: project.name,
      subtitle: 'Project',
      detail: project.path,
      group: project.id === state.activeProjectId ? 'Current app project' : 'Projects',
      icon: 'project',
      chip,
      keywords: [project.slug, project.path],
    })
  }

  return items
}

export function buildTraceItems(state: PaletteSourceState): AgentPaletteItem[] {
  const pinnedName = projectName(state.projects, state.pinnedProjectId)
  const items: AgentPaletteItem[] = []
  // # addresses a Spec by its number, in numeric order.
  for (const ticket of [...state.tickets].sort((a, b) => a.id - b.id)) {
    const chip = ticketChip(ticket, state.pinnedProjectId, pinnedName)
    items.push({
      id: `trace:spec:${ticket.id}`,
      mode: 'trace',
      title: `#${ticket.id}`,
      subtitle: `${ticket.title} · ${ticket.status}`,
      detail: pinnedName ?? undefined,
      group: 'Specs',
      icon: 'spec',
      chip: { ...chip, kind: 'trace', token: `#${ticket.id}` },
      keywords: [String(ticket.id), ticket.title, ticket.status],
    })
  }
  return items
}

const ACTIONS: AgentPaletteItem[] = [
  { id: 'action:create-spec', mode: 'action', title: 'Create spec', subtitle: 'Turn this into a structured spec', group: 'Create', icon: 'action', insertText: '/create spec', risk: 'cost', keywords: ['new ticket quick add'] },
  { id: 'action:update-spec', mode: 'action', title: 'Update spec', subtitle: 'Edit the selected spec', group: 'Refine', icon: 'action', insertText: '/update spec', keywords: ['edit ticket'] },
  { id: 'action:status', mode: 'action', title: 'Show status', subtitle: 'Summarize the current workbench', group: 'Review', icon: 'action', insertText: '/status', keywords: ['state overview'] },
  { id: 'action:diagnose', mode: 'action', title: 'Diagnose', subtitle: 'Inspect git, setup, Jira, and failures', group: 'Review', icon: 'action', insertText: '/diagnose', keywords: ['debug health failed'] },
  { id: 'action:compare', mode: 'action', title: 'Compare', subtitle: 'Compare selected specs, diffs, or costs', group: 'Review', icon: 'action', insertText: '/compare', keywords: ['diff versus'] },
  { id: 'action:summarize', mode: 'action', title: 'Summarize', subtitle: 'Condense selected context', group: 'Review', icon: 'action', insertText: '/summarize', keywords: ['recap'] },
  { id: 'action:save-as-spec', mode: 'action', title: 'Save as spec', subtitle: 'Capture the selected context as durable work', group: 'Create', icon: 'action', insertText: '/save as spec', keywords: ['persist capture'] },
  { id: 'action:generate-report', mode: 'action', title: 'Generate report', subtitle: 'Create a written artifact from selected context', group: 'Create', icon: 'action', insertText: '/generate report', keywords: ['document export'] },
  { id: 'action:show-spend', mode: 'action', title: 'Show spend', subtitle: 'Review cost and limits', group: 'Review', icon: 'action', insertText: '/show spend', keywords: ['cost budget analytics'] },
  { id: 'action:search', mode: 'action', title: 'Search current project', subtitle: 'Find specs, files, or context', group: 'Navigate', icon: 'action', insertText: '/search', keywords: ['find'] },
  { id: 'action:search-all', mode: 'action', title: 'Search all projects', subtitle: 'Fan out across registered projects', group: 'Navigate', icon: 'action', insertText: '/search all projects', keywords: ['global home'] },
  { id: 'action:open', mode: 'action', title: 'Open item', subtitle: 'Open the selected object in Specrails', group: 'Navigate', icon: 'action', insertText: '/open', keywords: ['navigate'] },
  { id: 'action:show-diff', mode: 'action', title: 'Show diff', subtitle: 'Inspect the changes of the selected work', group: 'Review', icon: 'action', insertText: '/show diff', keywords: ['files changes'] },
  { id: 'action:files-touched', mode: 'action', title: 'Show files touched', subtitle: 'Inspect provenance for selected work', group: 'Review', icon: 'action', insertText: '/show files touched', keywords: ['provenance'] },
  { id: 'action:connect-jira', mode: 'action', title: 'Connect Jira', subtitle: 'Start the Jira connection flow', group: 'Integrate', icon: 'action', insertText: '/connect Jira', keywords: ['integration'] },
  { id: 'action:sync-jira', mode: 'action', title: 'Sync Jira', subtitle: 'Refresh Jira-backed specs', group: 'Integrate', icon: 'action', insertText: '/sync Jira', keywords: ['integration'] },
  { id: 'action:install-plugin', mode: 'action', title: 'Install plugin', subtitle: 'Preview and install an integration', group: 'Integrate', icon: 'action', insertText: '/install plugin', keywords: ['mcp integration'] },
  { id: 'action:set-budget', mode: 'action', title: 'Set limit', subtitle: 'Adjust the spend limits', group: 'Configure', icon: 'action', insertText: '/set limit', keywords: ['cost budget'] },
]

function actionScore(action: AgentPaletteItem, chips: AgentContextChip[]): number {
  const kinds = new Set(chips.map((c) => c.kind))
  let score = 0
  if (chips.length === 0) {
    if (['action:create-spec', 'action:search', 'action:status', 'action:diagnose', 'action:show-spend'].includes(action.id)) score += 40
  }
  if (kinds.has('project')) {
    if (['action:status', 'action:search', 'action:show-spend', 'action:sync-jira', 'action:install-plugin'].includes(action.id)) score += 50
  }
  if (kinds.has('spec') || kinds.has('trace')) {
    if (['action:update-spec', 'action:open', 'action:compare', 'action:show-diff', 'action:files-touched', 'action:show-spend'].includes(action.id)) score += 70
  }
  if (kinds.has('file')) {
    if (['action:summarize', 'action:show-diff', 'action:files-touched'].includes(action.id)) score += 60
  }
  return score
}

export function buildActionItems(state: PaletteSourceState): AgentPaletteItem[] {
  return [...ACTIONS]
    .sort((a, b) => actionScore(b, state.chips) - actionScore(a, state.chips))
    .map((action) => ({
      ...action,
      chip: {
        kind: 'action',
        id: action.id,
        label: action.title,
        token: action.insertText ?? `/${action.title.toLowerCase()}`,
        detail: action.subtitle,
        metadata: {
          risk: action.risk ?? null,
        },
      },
    }))
}

export function buildPaletteItems(mode: AgentPaletteMode, state: PaletteSourceState): AgentPaletteItem[] {
  if (mode === 'reference') return buildReferenceItems(state)
  if (mode === 'trace') return buildTraceItems(state)
  // A command's arguments come from the composer (its models and effort levels).
  if (mode === 'command') return []
  return buildActionItems(state)
}

export function buildNoResultPaletteItems(mode: AgentPaletteMode, query: string): AgentPaletteItem[] {
  const q = query.trim()
  if (!q || mode === 'command') return []
  const safe = q.slice(0, 80)
  const items: AgentPaletteItem[] = [
    {
      id: `fallback:search-all:${mode}:${safe}`,
      mode,
      title: 'Search all Specrails',
      subtitle: `Find "${safe}" across every project`,
      group: 'No matches',
      icon: 'action',
      insertText: `/search all projects ${safe}`,
      keywords: ['fallback global search all'],
    },
    {
      id: `fallback:ask-agent:${mode}:${safe}`,
      mode,
      title: `Ask agent about "${safe}"`,
      subtitle: 'Keep the wording and let the agent resolve it',
      group: 'No matches',
      icon: 'action',
      insertText: safe,
      keywords: ['fallback ask agent clarify'],
    },
  ]
  if (mode !== 'trace') {
    items.splice(1, 0, {
      id: `fallback:create-spec:${mode}:${safe}`,
      mode,
      title: `Create "${safe}"`,
      subtitle: 'Turn this unmatched reference into a spec',
      group: 'No matches',
      icon: 'action',
      insertText: `/create spec ${safe}`,
      risk: 'cost',
      keywords: ['fallback create new spec'],
    })
  } else {
    items.splice(1, 0, {
      id: `fallback:archived:${mode}:${safe}`,
      mode,
      title: 'Include archived results',
      subtitle: `Search closed and discarded specs for "${safe}"`,
      group: 'No matches',
      icon: 'action',
      insertText: `/search all projects archived ${safe}`,
      keywords: ['fallback archived old completed canceled'],
    })
  }
  return items
}

export function insertPaletteSelection(
  text: string,
  trigger: Pick<AgentPaletteTrigger, 'start' | 'end'> | null,
  item: AgentPaletteItem,
): { text: string; caret: number } {
  const insert = item.insertText ?? item.chip?.token ?? item.title
  const start = trigger?.start ?? text.length
  const end = trigger?.end ?? text.length
  const before = text.slice(0, start)
  const after = text.slice(end)
  const prefix = before && !/\s$/.test(before) ? ' ' : ''
  const suffix = after && !/^\s/.test(after) ? ' ' : ''
  const next = `${before}${prefix}${insert}${suffix}${after}`
  return { text: next, caret: before.length + prefix.length + insert.length + suffix.length }
}

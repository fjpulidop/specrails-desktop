/**
 * The projects of the profiles, out of their documents: what each one is, what is in it, and its files as the server's
 * stores read them. As Desktop writes them when they arrive (`cloud-profiles/runtime/project-files.ts`), but for what a
 * phone does not have: a folder, a checkout, a session of an agent.
 */
import type { ProjectRow } from '../../../../server/desktop-db'
import type { ProjectRepository } from '../../../../server/project-repositories'
import { parseDocumentName, type JsonObject, type MissionDocument, type ProjectMeta, type SpecDocument, type Json } from '../../../../server/modules/cloud-profiles/domain/contract'
import { CURRENT_SCHEMA_VERSION } from '../../../../server/modules/specs/runtime/ticket-store'
import { TRASH_RETENTION_MS } from '../../../../server/modules/specs/runtime/ticket-trash'
import type { Held, ProfileCopy } from '../copy'
import { homeOf, type Files } from './files'

export interface Named { id: string; name: string }
/** A document of a project, with its place in it. */
export interface Paper<Content> { held: Held; content: Content }
export interface DeskProject {
  row: ProjectRow
  /** The agents of its missions, the one with the most of them first. */
  worked: string[]
  repositories: ProjectRepository[]
  profile: Named
  copy: ProfileCopy
  home: string
  store: string
  /** Its own, as its document says them: only what is not as usual. */
  rules?: Json
  specs: Map<number, Paper<SpecDocument>>
  chains: Map<string, Paper<JsonObject>>
  missions: Map<string, Paper<MissionDocument>>
  spend: Array<{ local: string; content: Json }>
}

const STORE = 'tickets.json', TRASH = 'tickets.trash.json'
/** The short name a project has in the address of its things. */
const shortName = (name: string, id: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || `project-${id.slice(0, 8)}`

function contentsOf(documents: readonly Held[]): Omit<DeskProject, 'row' | 'worked' | 'repositories' | 'profile' | 'copy' | 'home' | 'store'> & { meta?: ProjectMeta; settings?: JsonObject } {
  const project = { specs: new Map(), chains: new Map(), missions: new Map(), spend: [] } as ReturnType<typeof contentsOf>
  for (const held of documents) {
    const { kind, key, local } = parseDocumentName(held.name)!, content = held.content as never
    if (kind === 'meta') project.meta = content
    else if (kind === 'settings') project.settings = content
    else if (kind === 'rules') project.rules = content
    else if (kind === 'spec') project.specs.set(Number(key), { held, content })
    else if (kind === 'chain') project.chains.set(key!, { held, content })
    else if (kind === 'mission') project.missions.set(key!, { held, content })
    else if (kind === 'spend') project.spend.push({ local, content })
  }
  return project
}

const cardOf = (id: number, { card }: SpecDocument): JsonObject => { const { orphaned_child_ids: _children, jira_link: _link, ...rest } = card; return { origin_conversation_id: null, ...rest, id } }
function filesOf({ specs, chains, missions, rules }: ReturnType<typeof contentsOf>, revision: number, now: number): Array<[string, unknown]> {
  const tickets: JsonObject = {}, trash: Record<string, unknown> = {}, files: Array<[string, unknown]> = []
  for (const [id, { content }] of specs) {
    const { card, record, rail, texts, mission, trashedAt } = content
    if (trashedAt) { if (Date.parse(trashedAt) + TRASH_RETENTION_MS > now) trash[id] = { ticket: cardOf(id, content), deleted_at: trashedAt, orphaned_child_ids: Array.isArray(card.orphaned_child_ids) ? card.orphaned_child_ids : [] } }
    else tickets[id] = cardOf(id, content)
    // The mission may not be in the cloud, or be deleted: then there is none to go to.
    if (record) files.push([`specs/${id}/spec.json`, { ...record, id, ...(mission && missions.has(mission) ? { conversationId: mission } : {}) }])
    if (rail) files.push([`specs/${id}/supervisor.json`, { turnsSeen: 0, idleTurns: 0, ...rail }])
    for (const [name, text] of Object.entries(texts ?? {})) if (/^[a-z-]+\.md$/.test(name)) files.push([`specs/${id}/${name}`, text])
  }
  for (const [id, { content }] of chains) files.push([`chains/${id}.json`, { ...content, id }])
  if (rules) files.push(['spec-rules.json', rules])
  return [...files, [STORE, { schema_version: CURRENT_SCHEMA_VERSION, revision, last_updated: new Date(now).toISOString(), next_id: Math.max(0, ...specs.keys()) + 1, tickets }], [TRASH, { version: 1, items: trash }]]
}

/** The ones that have said what they are. Two with one name are told apart by their short names. */
export function createProjects(files: Files, now: () => number = Date.now) {
  let projects = new Map<string, DeskProject>(), revision = 0
  /** The missions that were begun from here, until the copy has them: the project and the computer of each one. */
  const begun = new Map<string, { project: string; home: string }>()

  function made(id: string, documents: readonly Held[], profile: Named, copy: ProfileCopy): DeskProject | null {
    const { meta, settings, rules, ...contents } = contentsOf(documents), home = homeOf(id)
    if (!meta) return null
    const engines = new Map<string, number>(), set = (settings?.repositories ?? {}) as Record<string, JsonObject | undefined>
    for (const { content } of contents.missions.values()) engines.set(content.provider, (engines.get(content.provider) ?? 0) + 1)
    const worked = [...engines].sort((a, b) => b[1] - a[1]).map(([provider]) => provider)
    const main = meta.repositories.find(({ primary }) => primary) ?? meta.repositories[0], branchOf = (repository: string): string | null => { const branch = set[repository]?.integrationBranch; return typeof branch === 'string' ? branch : null }
    const repositories = meta.repositories.map((repository): ProjectRepository => ({ id: repository.id, projectId: id, name: repository.name, path: '', isPrimary: repository === main, kind: 'git', integrationBranch: branchOf(repository.id), addedAt: '' }))
    files.put(home, filesOf({ ...contents, rules }, ++revision, now()))
    return { ...contents, ...(rules ? { rules } : {}), worked, row: { id, slug: '', name: meta.name, path: '', db_path: '', provider: '', providers: [], added_at: '', last_seen_at: '' } as ProjectRow, repositories, profile, copy, home, store: `${home}/${STORE}` }
  }

  return {
    /**
     * What there is now in every profile. `changed`: the only projects whose documents are not the same as the last time. `enginesIn`: the
     * agents that can work in one of them, which its computers say, and not the project.
     */
    put(profiles: ReadonlyArray<{ profile: Named; copy: ProfileCopy }>, changed: ReadonlySet<string>, enginesIn: (projectId: string) => string[]): void {
      const next = new Map<string, DeskProject>()
      for (const { profile, copy } of profiles) {
        const papers = new Map<string, Held[]>()
        for (const held of copy.documents()) { const id = parseDocumentName(held.name)?.cloudProjectId; if (id) { const known = papers.get(id); if (known) known.push(held); else papers.set(id, [held]) } }
        for (const [id, documents] of papers) {
          if (next.has(id)) continue
          const before = projects.get(id), project = before && before.copy === copy && !changed.has(id) ? { ...before, profile } : made(id, documents, profile, copy)
          if (project) next.set(id, project)
        }
      }
      for (const id of projects.keys()) if (!next.has(id)) files.drop(homeOf(id))
      const taken = new Set<string>()
      for (const project of [...next.values()].sort((a, b) => a.row.id < b.row.id ? -1 : 1)) {
        const { id, name } = project.row, slug = shortName(name, id), own = taken.has(slug) ? `${slug}-${id.slice(0, 8)}` : slug
        // First the ones that it is worked with.
        const providers = [...new Set([...project.worked, ...enginesIn(id)])]
        taken.add(own); project.row = { ...project.row, slug: own, provider: providers[0] ?? '', providers }
      }
      projects = new Map([...next].sort(([, a], [, b]) => a.row.name.localeCompare(b.row.name) || (a.row.slug < b.row.slug ? -1 : 1)))
      // Signed out, or not theirs any more.
      for (const [id, { project }] of begun) if (!projects.has(project)) begun.delete(id)
    },
    all: (): DeskProject[] => [...projects.values()],
    get: (id: string): DeskProject | undefined => projects.get(id),
    /** The project a mission is in. */
    ofMission(id: string): { project: DeskProject; paper: Paper<MissionDocument> } | undefined {
      for (const project of projects.values()) { const paper = project.missions.get(id); if (paper) return { project, paper } }
      return undefined
    },
    /** That computer has said that it has a new mission. */
    begins(id: string, project: string, home: string): void { begun.set(id, { project, home }) },
    /** Where a mission is. The copy says it, and until it does, whoever began it. */
    whereIs(id: string): { project: DeskProject; home: string; paper?: Paper<MissionDocument> } | undefined {
      const found = this.ofMission(id), { project: inProject = '', home = '' } = begun.get(id) ?? {}, project = projects.get(inProject)
      if (!found) return project && { project, home }
      begun.delete(id)
      return { ...found, home: found.paper.content.home }
    },
  }
}
export type Projects = ReturnType<typeof createProjects>

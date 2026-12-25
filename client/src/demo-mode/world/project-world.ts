/** The demo's projects: the ones a scene starts with and the ones the visitor adds, with their repositories. */
import type { DesktopProject } from '../../hooks/useDesktop'
import type { ProjectRepository, RepositoryInput } from '../../features/projects/lib/project-repositories'
import { defaultDestination, extractWorkspacePlanBlocks, parseWorkspacePlan, type PlanRepository } from '../../../../server/modules/workspace-setup/domain'
import type { WorkspaceApplied, WorkspacePreview } from '../../features/missions/lib/workspace-plan'
import { broadcast } from './live'
import { DEMO_PROJECT } from './project'
import { DemoRefusal } from './refusal'

const HOME = '/Users/demo/code'
let projects: DesktopProject[] = [DEMO_PROJECT]
/** The ones that were taken off this computer. */
let removed: DesktopProject[] = []
/** Which project a card is in, when it is not the demo's main one. */
let homes: Record<number, string> = {}
/** Repositories of a plan that are already on this computer. */
let onDisk: Record<string, string> = {}
/** The repositories made here, and when: a README and its commit is all they have. */
let made: Record<string, string> = {}
let count = 0

const slug = (name: string): string => name.normalize('NFD').replace(/[\u0300-\u036f]/g, '').toLowerCase().replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '') || 'project'
const folderName = (path: string): string => path.replace(/[\\/]+$/, '').split(/[\\/]/).pop() ?? path
const find = (id: string): DesktopProject => projects.find(project => project.id === id) ?? (() => { throw new DemoRefusal('project_not_found', 'Project not found', 404) })()
const tell = (): void => broadcast({ type: 'desktop.projects', projects })
const repository = (projectId: string, input: RepositoryInput, isPrimary: boolean): ProjectRepository => ({
  id: isPrimary ? `primary-${projectId}` : `repo-${++count}`, projectId, name: input.name?.trim() || folderName(input.path), path: input.path, isPrimary, kind: 'git',
  integrationBranch: input.integrationBranch ?? null, pushAfterLocalMerge: input.pushAfterLocalMerge === true, addedAt: new Date().toISOString(), available: true,
})
function add(name: string, repositories: RepositoryInput[]): DesktopProject {
  const id = `demo-project-${String(++count + 1).padStart(3, '0')}`, at = new Date().toISOString()
  const members = repositories.map((input, index) => repository(id, input, index === 0))
  const project: DesktopProject = { ...DEMO_PROJECT, id, slug: slug(name), name, path: members[0]!.path, db_path: `/Users/demo/.specrails/projects/${slug(name)}/jobs.sqlite`, repositories: members, primaryRepositoryId: members[0]!.id, added_at: at, last_seen_at: at }
  projects = [...projects, project]
  return project
}
const change = (id: string, next: (project: DesktopProject) => DesktopProject): void => { find(id); projects = projects.map(project => project.id === id ? next(project) : project) }

type Choices = { include?: number[]; destinations?: Record<string, string>; projectName?: string }
/** What approving a plan would do with one of its repositories. */
function actionOf(item: PlanRepository, destination: string): WorkspacePreview['repositories'][number]['action'] {
  const clone = item.path ?? (item.target && onDisk[`${item.target.owner}/${item.target.repo}`])
  if (clone && projects.some(project => projectWorld.repositories(project.id).repositories.some(own => own.path === clone))) return { kind: 'registered', path: clone }
  if (item.path) return { kind: 'local_folder', path: item.path }
  if (clone) return { kind: 'existing_clone', path: clone }
  return item.create ? { kind: 'new_repository', destination } : { kind: 'clone', destination }
}

export const projectWorld = {
  reset(seed?: { projects?: DesktopProject[]; homes?: Record<number, string>; onDisk?: Record<string, string> }): void {
    projects = seed?.projects ?? [DEMO_PROJECT]
    removed = []
    homes = seed?.homes ?? {}
    onDisk = seed?.onDisk ?? {}
    made = {}
    count = projects.length
  },
  list: (): DesktopProject[] => projects,
  /** The project of a card, and where a new one belongs. */
  homeOf: (ticketId: number): string => homes[ticketId] ?? DEMO_PROJECT.id,
  settle(ticketId: number, projectId: string): void { homes = { ...homes, [ticketId]: projectId } },
  /** The repositories a Spec is built in; its project's main one when it names none. */
  repositoriesOf(record: { id: number; repositoryIds?: string[] }): ProjectRepository[] {
    const { repositories } = projectWorld.repositories(projectWorld.homeOf(record.id)), chosen = repositories.filter(item => record.repositoryIds?.includes(item.id))
    return chosen.length ? chosen : repositories.slice(0, 1)
  },
  reorder(ids: string[]): void { projects = [...ids.flatMap(id => projects.find(project => project.id === id) ?? []), ...projects.filter(project => !ids.includes(project.id))]; tell() },
  add(body: Record<string, unknown>): { project: DesktopProject; has_specrails: boolean } {
    const path = String(body.path ?? '').trim(), extra = (body.repositories as RepositoryInput[] | undefined) ?? []
    if (projects.some(project => project.path === path)) throw new DemoRefusal('This folder is already a project.', 'This folder is already a project.')
    const project = add(typeof body.name === 'string' && body.name.trim() ? body.name.trim() : folderName(path), [{ path }, ...extra])
    broadcast({ type: 'desktop.project_added', project })
    return { project, has_specrails: false }
  },
  update(id: string, body: Record<string, unknown>): { project: DesktopProject } {
    change(id, project => ({ ...project, ...(typeof body.name === 'string' ? { name: body.name } : {}) }))
    tell()
    return { project: find(id) }
  },
  remove(id: string): void { removed = [...removed, find(id)]; projects = projects.filter(project => project.id !== id); broadcast({ type: 'desktop.project_removed', projectId: id }) },
  /** The one that was taken off this computer and had its files there. */
  removedFrom: (path: string): string | undefined => removed.find(project => project.path === path)?.id,
  /** It is on this computer again, in that folder. */
  bringBack(id: string, path: string): void {
    const project = removed.find(item => item.id === id)
    if (!project) return
    removed = removed.filter(item => item !== project)
    const back = { ...project, path, ...(project.repositories ? { repositories: project.repositories.map(item => item.isPrimary ? { ...item, path } : item) } : {}) }
    projects = [...projects, back]
    broadcast({ type: 'desktop.project_added', project: back })
  },
  repositories: (id: string) => { const project = find(id); return { repositories: project.repositories ?? [repository(id, { path: project.path, name: project.name }, true)], primaryRepositoryId: project.primaryRepositoryId ?? `primary-${id}` } },
  /** A new repository, in a folder of its own. */
  make(path: string): { path: string } { made = { ...made, [path]: new Date().toISOString() }; return { path } },
  madeAt: (path: string): string | undefined => made[path],
  /** The Git state of a repository: on its main branch, with nothing pending. */
  git(id: string, repositoryId?: string) {
    const { repositories } = projectWorld.repositories(id), found = repositories.find(item => item.id === repositoryId) ?? repositories[0]!, since = made[found.path]
    const hash = since ? 'b71d0e4' : '4f2c9e1', lastCommit = since ? { subject: 'Initial commit', at: since } : { subject: 'chore: update dependencies', at: new Date(Date.now() - 3 * 3_600_000).toISOString() }
    return {
      repositoryId: found.id, git: true, branch: 'main', detached: false, dirty: false, branches: ['main'],
      lastCommit: { hash, ...lastCommit }, worktrees: [{ path: found.path, branch: 'main', head: hash, isMain: true }],
    }
  },
  addRepository(id: string, input: RepositoryInput): { repository: ProjectRepository; project: DesktopProject } {
    const added = repository(id, input, false), { repositories, primaryRepositoryId } = projectWorld.repositories(id)
    change(id, project => ({ ...project, repositories: [...repositories, added], primaryRepositoryId }))
    tell()
    return { repository: added, project: find(id) }
  },
  updateRepository(id: string, repositoryId: string, input: Partial<RepositoryInput>): { repository: ProjectRepository; project: DesktopProject } {
    const { repositories } = projectWorld.repositories(id)
    change(id, project => ({ ...project, repositories: repositories.map(item => item.id === repositoryId ? { ...item, ...(input as Partial<ProjectRepository>) } : item) }))
    tell()
    return { repository: find(id).repositories!.find(item => item.id === repositoryId)!, project: find(id) }
  },
  removeRepository(id: string, repositoryId: string): { ok: true; project: DesktopProject } {
    const { repositories } = projectWorld.repositories(id)
    change(id, project => ({ ...project, repositories: repositories.filter(item => item.id !== repositoryId) }))
    tell()
    return { ok: true, project: find(id) }
  },

  /** What approving the plan an agent wrote in a message would do, with the person's choices. */
  preview(content: string, index: number, { include, destinations = {}, projectName }: Choices): { reason: string | null; decided: boolean; preview: WorkspacePreview } {
    const parsed = parseWorkspacePlan(extractWorkspacePlanBlocks(content)[index])
    if (!parsed.ok) throw new DemoRefusal('invalid_plan', parsed.error, 422)
    const { plan } = parsed
    const repositories = plan.repositories.map((item, at) => {
      const destination = destinations[String(at)] ?? defaultDestination(HOME, item.name)
      return { index: at, name: item.name, url: item.url, path: item.path, create: item.create, why: item.why, destination: item.path ? null : destination, action: actionOf(item, destination), selected: include ? include.includes(at) : true }
    })
    const project: WorkspacePreview['project'] = plan.project.mode === 'create' ? { mode: 'create', name: projectName?.trim() || plan.project.name } : { mode: 'extend', projectId: plan.project.projectId, name: find(plan.project.projectId).name }
    return { reason: plan.reason, decided: false, preview: { project, repositories, specId: plan.specId, cloneRoot: HOME, canApply: repositories.some(item => item.selected) } }
  },
  /** The person approved: each repository is cloned or found, and the project is there. */
  async apply(content: string, index: number, choices: Choices & { cloneIds?: Record<string, string> }, pause: (ms: number) => Promise<void>): Promise<WorkspaceApplied> {
    const { preview } = projectWorld.preview(content, index, choices), chosen = preview.repositories.filter(item => item.selected)
    for (const item of chosen) {
      const cloneId = choices.cloneIds?.[String(item.index)]
      if (cloneId) for (const [phase, percent] of [['receiving', 18], ['receiving', 47], ['receiving', 83], ['resolving', 60], ['checkout', 90]] as const) { broadcast({ type: 'repository.clone_progress', cloneId, phase, percent }); await pause(420) }
      else await pause(500)
    }
    const pathOf = (item: typeof chosen[number]): string => 'path' in item.action ? item.action.path : item.destination ?? ''
    for (const item of chosen) if (item.action.kind === 'new_repository') projectWorld.make(pathOf(item))
    const inputs = chosen.map(item => ({ path: pathOf(item), name: item.name }))
    let project: DesktopProject
    if (preview.project.mode === 'create') {
      project = add(preview.project.name, inputs)
      broadcast({ type: 'desktop.project_added', project })
    } else {
      const { projectId } = preview.project
      for (const input of inputs) projectWorld.addRepository(projectId, input)
      project = find(projectId)
    }
    return {
      projectId: project.id, projectName: project.name, created: preview.project.mode === 'create', specId: preview.specId,
      repositories: chosen.map(item => ({ index: item.index, name: item.name, path: pathOf(item), repositoryId: project.repositories!.find(own => own.path === pathOf(item))!.id, action: item.action.kind })),
    }
  },
}

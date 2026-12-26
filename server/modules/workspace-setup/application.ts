import {
  actionPath,
  defaultDestination,
  resolveRepositoryAction,
  selectedIndexes,
  selectedProjectName,
  type PlanRepository,
  type PlanSelection,
  type RepositoryAction,
  type RepositoryFacts,
  type WorkspacePlan,
} from './domain'
import { WorkspaceSetupError, type RegisteredRepository, type WorkspaceSetupPort } from './ports'

interface PreviewRepository {
  index: number
  name: string
  url: string | null
  path: string | null
  /** A brand-new repository (no url or path). */
  create: boolean
  why: string | null
  /** The destination a clone would use (default or the person's override). */
  destination: string | null
  action: RepositoryAction
  selected: boolean
}

export interface WorkspacePreview {
  project: { mode: 'create'; name: string } | { mode: 'extend'; projectId: string; name: string | null }
  repositories: PreviewRepository[]
  specId: number | null
  cloneRoot: string
  /** Approving would do something and nothing selected is blocked. */
  canApply: boolean
}

interface AppliedRepository {
  index: number
  name: string
  path: string
  repositoryId: string
  action: RepositoryAction['kind']
}

export interface WorkspaceApplied {
  projectId: string
  projectName: string
  created: boolean
  repositories: AppliedRepository[]
  specId: number | null
}

/** What the agent that proposed the workspace is told once it stands: the person already sees it on the card. */
export function workspaceReadyNote({ projectId, projectName, created, repositories, specId }: WorkspaceApplied): string {
  const names = repositories.map((repository) => `${repository.name} (repositoryId ${repository.repositoryId}, ${repository.path})`).join('; ')
  return `The person approved the workspace you proposed and it is ready: project "${projectName}" (projectId ${projectId}) ${created ? 'was created with' : 'now also has'} ${names}.`
    + (specId ? ` Spec #${specId} works in them too.` : '')
    + ' This mission works in that project from now on. Go on with what the person asked for.'
}

function pathKey(value: string): string {
  return value.replace(/[\\/]+$/, '')
}

async function factsFor(
  port: WorkspaceSetupPort,
  plan: WorkspacePlan,
  repository: PlanRepository,
  destination: string | null,
  registered: readonly (RegisteredRepository & { origin: Awaited<ReturnType<WorkspaceSetupPort['folder']>>['origin'] })[],
): Promise<RepositoryFacts> {
  const matches = (entry: (typeof registered)[number]): boolean => repository.target
    ? !!entry.origin && entry.origin.owner.toLowerCase() === repository.target.owner.toLowerCase() && entry.origin.repo.toLowerCase() === repository.target.repo.toLowerCase()
    : pathKey(entry.path) === pathKey(repository.path ?? '')
  const member = plan.project.mode === 'extend'
    ? registered.find((entry) => entry.projectId === (plan.project as { projectId: string }).projectId && matches(entry)) ?? null
    : null
  const anyRegistered = registered.find(matches) ?? null
  if (repository.path) {
    const folder = await port.folder(repository.path)
    return { member, registered: anyRegistered, destination: null, local: { exists: folder.exists, isDirectory: folder.isDirectory }, access: null }
  }
  if (repository.create) {
    const folder = destination ? await port.folder(destination) : null
    return { member: null, registered: null, destination: destination ? { path: destination, exists: !!folder?.exists, origin: null } : null, local: null, access: null }
  }
  if (member || anyRegistered || !destination) {
    return { member, registered: anyRegistered, destination: destination ? { path: destination, exists: false, origin: null } : null, local: null, access: null }
  }
  const folder = await port.folder(destination)
  // Access is only asked when a clone would actually happen.
  const access = folder.exists ? null : await port.checkClone(repository.url!)
  return { member, registered: null, destination: { path: destination, exists: folder.exists, origin: folder.origin }, local: null, access }
}

export interface WorkspaceSetup {
  preview(plan: WorkspacePlan, selection?: PlanSelection): Promise<WorkspacePreview>
  /** Sets the selected part of the plan up. Clones first; nothing is registered unless every clone succeeded. */
  apply(plan: WorkspacePlan, selection: PlanSelection, cloneIds?: Readonly<Record<string, string>>): Promise<WorkspaceApplied>
}

export function createWorkspaceSetup(port: WorkspaceSetupPort): WorkspaceSetup {
  async function preview(plan: WorkspacePlan, selection: PlanSelection = {}): Promise<WorkspacePreview> {
    if (plan.project.mode === 'extend' && port.projectName(plan.project.projectId) === null) {
      throw new WorkspaceSetupError('project_not_found', 'The project this plan extends does not exist.', 404)
    }
    const cloneRoot = port.cloneRoot()
    // Remotes of every registered checkout, read once per preview.
    const registered = await Promise.all(port.registeredRepositories().map(async (entry) => ({ ...entry, origin: (await port.folder(entry.path).catch(() => null))?.origin ?? null })))
    const selected = new Set(selectedIndexes(plan, selection))
    const repositories = await Promise.all(plan.repositories.map(async (repository, index): Promise<PreviewRepository> => {
      const override = selection.destinations?.[String(index)]?.trim()
      const destination = repository.url || repository.create ? (override || defaultDestination(cloneRoot, repository.name)) : null
      const action = resolveRepositoryAction(repository, await factsFor(port, plan, repository, destination, registered))
      return { index, name: repository.name, url: repository.url, path: repository.path, create: repository.create, why: repository.why, destination, action, selected: selected.has(index) }
    }))
    const chosen = repositories.filter((repository) => repository.selected)
    const project = plan.project.mode === 'create'
      ? { mode: 'create' as const, name: selectedProjectName(plan, selection) ?? plan.project.name }
      : { mode: 'extend' as const, projectId: plan.project.projectId, name: port.projectName(plan.project.projectId) }
    const doesSomething = plan.project.mode === 'create'
      ? chosen.length > 0
      : chosen.some((repository) => repository.action.kind !== 'already_member') || (plan.specId !== null && chosen.length > 0)
    return {
      project,
      repositories,
      specId: plan.specId,
      cloneRoot,
      canApply: doesSomething && chosen.every((repository) => repository.action.kind !== 'blocked'),
    }
  }

  return {
    preview,

    async apply(plan, selection, cloneIds = {}) {
      const view = await preview(plan, selection)
      const chosen = view.repositories.filter((repository) => repository.selected)
      if (chosen.length === 0) throw new WorkspaceSetupError('nothing_selected', 'Select at least one repository.')
      const blocked = chosen.find((repository) => repository.action.kind === 'blocked')
      if (blocked && blocked.action.kind === 'blocked') throw new WorkspaceSetupError(blocked.action.reason, `${blocked.name}: ${blocked.action.message}`, 409)
      if (!view.canApply) throw new WorkspaceSetupError('nothing_to_do', 'Every selected repository is already part of this project.')

      // 1. Clones and new repositories, in order. A failure stops here: nothing is registered, and a
      //    retry finds the clones that worked as existing clones.
      const paths = new Map<number, string>()
      for (const repository of chosen) {
        if (repository.action.kind === 'clone' || repository.action.kind === 'new_repository') {
          try {
            paths.set(repository.index, repository.action.kind === 'clone'
              ? await port.clone(repository.url!, repository.action.destination, cloneIds[String(repository.index)] ?? null)
              : await port.createRepository(repository.action.destination, repository.name))
          } catch (error) {
            const fallback = repository.action.kind === 'clone' ? 'clone_failed' : 'repository_create_failed'
            const reason = error instanceof WorkspaceSetupError ? error : new WorkspaceSetupError(fallback, String((error as Error)?.message ?? error), 502)
            throw new WorkspaceSetupError(reason.code, `${repository.name}: ${reason.message}`, reason.status)
          }
        } else {
          paths.set(repository.index, actionPath(repository.action)!)
        }
      }

      // 2. Register: a new project with every selected repository, or the missing memberships.
      const applied: AppliedRepository[] = []
      let projectId: string
      let projectName: string
      if (view.project.mode === 'create') {
        const [primary, ...rest] = chosen
        const created = await port.createProject({
          name: view.project.name,
          path: paths.get(primary.index)!,
          repositories: rest.map((repository) => ({ path: paths.get(repository.index)!, name: repository.name })),
        })
        projectId = created.projectId
        projectName = view.project.name
        chosen.forEach((repository, order) => {
          applied.push({ index: repository.index, name: repository.name, path: paths.get(repository.index)!, repositoryId: created.repositoryIds[order] ?? '', action: repository.action.kind })
        })
      } else {
        projectId = view.project.projectId
        projectName = view.project.name ?? projectId
        for (const repository of chosen) {
          const path = paths.get(repository.index)!
          const repositoryId = repository.action.kind === 'already_member'
            ? repository.action.repositoryId
            : await port.addRepository(projectId, { path, name: repository.name })
          applied.push({ index: repository.index, name: repository.name, path, repositoryId, action: repository.action.kind })
        }
      }

      // 3. The spec's scope.
      if (plan.specId !== null) {
        await port.addSpecRepositories(projectId, plan.specId, applied.map((repository) => repository.repositoryId).filter(Boolean))
      }
      return { projectId, projectName, created: view.project.mode === 'create', repositories: applied, specId: plan.specId }
    },
  }
}

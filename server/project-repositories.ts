import fs from 'fs'
import path from 'path'
import { execFileSync } from 'child_process'
import { gitInvocationEnv } from './util/git-invocation'

/** Membership belongs to a logical project; the same checkout may be a member of others. */
export interface ProjectRepository {
  id: string
  projectId: string
  name: string
  path: string
  /** Code workspace within this membership; omitted means its root. */
  workspacePath?: string
  workspacePaths?: string[]
  isPrimary: boolean
  kind: 'git' | 'folder'
  integrationBranch: string | null
  /** "Integrate locally" pushes the integration branch to origin once it advances. */
  pushAfterLocalMerge?: boolean
  addedAt: string
  available?: boolean
}

export interface RepositoryProject {
  id: string
  name?: string
  path: string
  added_at?: string
  primaryRepositoryId?: string
  repositories?: ProjectRepository[]
}

export interface ProjectRepositoryInput {
  path: string
  workspacePath?: string | null
  workspacePaths?: string[] | null
  name?: string
  integrationBranch?: string | null
  pushAfterLocalMerge?: boolean
}

export class RepositoryValidationError extends Error {
  constructor(message: string, public code = 'invalid_repository', public status = 400, public details?: unknown) {
    super(message)
    this.name = 'RepositoryValidationError'
  }
}

export function repositoryPathKey(value: string): string {
  const absolute = path.resolve(value)
  return process.platform === 'win32' || process.platform === 'darwin' ? absolute.toLowerCase() : absolute
}

export function canonicalRepositoryPath(value: string): string {
  const absolute = path.resolve(value)
  let existing = absolute
  while (true) {
    try { return path.resolve(fs.realpathSync(existing), path.relative(existing, absolute)) } catch { /* Resolve through the nearest existing parent (e.g. an unsaved src path). */ }
    const parent = path.dirname(existing)
    if (parent === existing) return absolute
    existing = parent
  }
}

export function repositoryAvailable(value: string): boolean {
  try { return fs.statSync(value).isDirectory() } catch { return false }
}

/** Cheap fallback for old fixtures and missing roots; persisted memberships carry the inspected kind. */
export function legacyRepositoryKind(value: string): 'git' | 'folder' {
  let dir = path.resolve(value)
  while (true) {
    if (fs.existsSync(path.join(dir, '.git'))) return 'git'
    const parent = path.dirname(dir)
    if (parent === dir) return 'folder'
    dir = parent
  }
}

export function getProjectRepositories(project: RepositoryProject): ProjectRepository[] {
  if (project.repositories?.length) return project.repositories
  return [{
    id: `primary-${project.id}`, projectId: project.id,
    name: project.name ?? path.basename(project.path), path: project.path, isPrimary: true,
    kind: legacyRepositoryKind(project.path), integrationBranch: null,
    addedAt: project.added_at ?? '', available: repositoryAvailable(project.path),
  }]
}

export function resolveProjectRepository(project: RepositoryProject, repositoryId?: string): ProjectRepository {
  const repositories = getProjectRepositories(project)
  const repository = repositoryId === undefined
    ? repositories.find((item) => item.isPrimary)
    : repositories.find((item) => item.id === repositoryId && item.projectId === project.id)
  if (!repository) throw new RepositoryValidationError('Repository does not belong to this project', 'repository_not_found', 404)
  return repository
}

export function validateTicketRepositoryIds(project: RepositoryProject, value: unknown): string[] | undefined {
  if (value === undefined) return undefined
  if (!Array.isArray(value) || value.length === 0 || value.some((id) => typeof id !== 'string' || !id.trim())) {
    throw new RepositoryValidationError('repositoryIds must be a nonempty array of repository IDs', 'invalid_repository_ids')
  }
  if (new Set(value).size !== value.length) throw new RepositoryValidationError('repositoryIds must not contain duplicates', 'invalid_repository_ids')
  for (const id of value) {
    try { resolveProjectRepository(project, id) } catch {
      throw new RepositoryValidationError(`Repository ${id} does not belong to this project`, 'invalid_repository_ids')
    }
  }
  return [...value] as string[]
}

export interface InspectedRepositoryInput extends ProjectRepositoryInput {
  canonicalKey: string
  gitIdentity: string | null
  kind: 'git' | 'folder'
}

export function inspectRepositoryPath(input: ProjectRepositoryInput, requireAvailable = true): InspectedRepositoryInput {
  if (!input || typeof input.path !== 'string' || !input.path.trim()) throw new RepositoryValidationError('Repository path is required')
  if (input.name !== undefined && (typeof input.name !== 'string' || !input.name.trim())) throw new RepositoryValidationError('Repository name must not be empty')
  if (input.integrationBranch !== undefined && input.integrationBranch !== null && (typeof input.integrationBranch !== 'string' || !input.integrationBranch.trim() || /[\r\n\0]/.test(input.integrationBranch))) {
    throw new RepositoryValidationError('integrationBranch must be a branch name or null')
  }
  const canonical = canonicalRepositoryPath(input.path)
  if (requireAvailable && !repositoryAvailable(canonical)) throw new RepositoryValidationError(`Repository directory is unavailable: ${canonical}`, 'repository_unavailable')
  if (input.workspacePath != null && input.workspacePaths != null) throw new RepositoryValidationError('Use workspacePaths or workspacePath, not both', 'invalid_workspace_path')
  let workspacePaths: string[] | undefined
  if (input.workspacePaths !== undefined && input.workspacePaths !== null) {
    if (!Array.isArray(input.workspacePaths) || !input.workspacePaths.length || input.workspacePaths.some(item => typeof item !== 'string' || !item.trim())) throw new RepositoryValidationError('workspacePaths must be a nonempty array of workspace directories')
    workspacePaths = input.workspacePaths.map(item => inspectRepositoryPath({ path: canonical, workspacePath: item }, requireAvailable).workspacePath!)
    if (new Set(workspacePaths.map(repositoryPathKey)).size !== workspacePaths.length || workspacePaths.some((root, index) => workspacePaths!.some((other, otherIndex) => index !== otherIndex && isRepositoryPathWithin(root, other)))) throw new RepositoryValidationError('Code workspaces must have distinct non-overlapping directories', 'invalid_workspace_path')
  }
  let workspacePath: string | undefined
  if (input.workspacePath !== undefined && input.workspacePath !== null) {
    if (typeof input.workspacePath !== 'string' || !input.workspacePath.trim()) throw new RepositoryValidationError('Workspace path must not be empty')
    workspacePath = canonicalRepositoryPath(path.resolve(canonical, input.workspacePath))
    if (!isRepositoryPathWithin(canonical, workspacePath)) throw new RepositoryValidationError('Workspace must be inside its registered repository', 'invalid_workspace_path')
    if (requireAvailable && !repositoryAvailable(workspacePath)) throw new RepositoryValidationError(`Workspace directory is unavailable: ${workspacePath}`, 'workspace_unavailable')
    // A nested independent Git checkout needs its own membership and delivery.
    if (workspacePath !== canonical) {
      for (let current = workspacePath; current !== canonical; current = path.dirname(current)) {
        if (fs.existsSync(path.join(current, '.git'))) throw new RepositoryValidationError('A nested Git repository must be registered as a separate workspace', 'invalid_workspace_path')
      }
    }
  }
  let gitIdentity: string | null = null
  if (repositoryAvailable(canonical)) {
    try {
      const commonDir = execFileSync('git', ['-C', canonical, 'rev-parse', '--git-common-dir'], { encoding: 'utf8', env: gitInvocationEnv(undefined, ['rev-parse']), timeout: 3000, stdio: ['ignore', 'pipe', 'pipe'] }).trim()
      gitIdentity = repositoryPathKey(canonicalRepositoryPath(path.resolve(canonical, commonDir)))
    } catch { /* Non-Git context folders are supported. */ }
  }
  return { ...input, workspacePath, workspacePaths, path: canonical, name: input.name?.trim(), integrationBranch: input.integrationBranch?.trim() || null, canonicalKey: repositoryPathKey(canonical), gitIdentity, kind: gitIdentity ? 'git' : 'folder' }
}

export function assertDistinctRepositories(repositories: InspectedRepositoryInput[]): void {
  for (let i = 0; i < repositories.length; i++) {
    for (let j = 0; j < i; j++) {
      const a = repositories[i], b = repositories[j]
      const overlapping = isRepositoryPathWithin(a.canonicalKey, b.canonicalKey) || isRepositoryPathWithin(b.canonicalKey, a.canonicalKey)
      const container = (a.kind === 'folder' && b.kind === 'git' && isRepositoryPathWithin(a.canonicalKey, b.canonicalKey)) || (b.kind === 'folder' && a.kind === 'git' && isRepositoryPathWithin(b.canonicalKey, a.canonicalKey))
      if ((overlapping && !container) || (a.gitIdentity !== null && a.gitIdentity === b.gitIdentity)) {
        throw new RepositoryValidationError('Repositories in one project must have distinct, non-overlapping roots and Git identities', 'duplicate_repository', 409)
      }
    }
  }
}

export function isRepositoryPathWithin(root: string, candidate: string): boolean {
  const relative = path.relative(repositoryPathKey(root), repositoryPathKey(candidate))
  return relative === '' || (relative !== '..' && !relative.startsWith(`..${path.sep}`) && !path.isAbsolute(relative))
}

/** Explicit project context wins; legacy primary matches precede shared secondary matches. */
export function resolveRepositoryProject<T extends RepositoryProject>(projects: T[], inputPath: string, projectId?: string): T | undefined {
  const canonical = canonicalRepositoryPath(inputPath)
  const candidates = projects.filter((project) => (!projectId || project.id === projectId) && getProjectRepositories(project).some((repo) => isRepositoryPathWithin(canonicalRepositoryPath(repo.path), canonical)))
  if (projectId) return candidates[0]
  const primaryMatches = candidates.filter((project) => isRepositoryPathWithin(canonicalRepositoryPath(project.path), canonical))
  const selected = primaryMatches.length ? primaryMatches : candidates
  if (selected.length > 1 && !primaryMatches.length) {
    throw new RepositoryValidationError('This path belongs to several projects; provide projectId', 'ambiguous_project_path', 409, { projectIds: selected.map((project) => project.id) })
  }
  return selected.sort((a, b) => b.path.length - a.path.length)[0]
}


/** A launch may narrow registered code workspaces, never invent new targets. */
export function validateWorkspaceSelection(project: RepositoryProject, value: unknown, repositoryIds: readonly string[]): Record<string, string[]> | undefined {
  if (value === undefined) return undefined
  if (!value || typeof value !== 'object' || Array.isArray(value) || !Object.keys(value).length) throw new RepositoryValidationError('workspaceSelection must map repository IDs to nonempty workspace path arrays', 'invalid_workspace_selection')
  const entries = Object.entries(value).map(([id, paths]) => {
    if (!repositoryIds.includes(id)) throw new RepositoryValidationError('Workspace selection refers to an unselected repository', 'invalid_workspace_selection')
    const repository = resolveProjectRepository(project, id)
    if (!Array.isArray(paths) || !paths.length || paths.some(item => typeof item !== 'string' || !item.trim())) throw new RepositoryValidationError('Select at least one code workspace per repository', 'invalid_workspace_selection')
    const allowed = repository.workspacePaths ?? (repository.workspacePath ? [repository.workspacePath] : [repository.path])
    const selected = paths.map(item => canonicalRepositoryPath(path.resolve(repository.path, item)))
    if (new Set(selected.map(repositoryPathKey)).size !== selected.length || selected.some(item => !allowed.some(root => repositoryPathKey(root) === repositoryPathKey(item)))) throw new RepositoryValidationError('Select only registered code workspace paths', 'invalid_workspace_selection')
    return [id, selected] as const
  })
  return Object.fromEntries(entries)
}

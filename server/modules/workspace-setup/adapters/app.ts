import { execFile } from 'node:child_process'
import fs from 'node:fs/promises'
import path from 'node:path'
import { promisify } from 'node:util'
import type { DbInstance } from '../../../db/types'
import { getAgentCloneRoot } from '../../../desktop-db'
import type { InternalApi } from '../../../internal-api'
import { canonicalRepositoryPath, getProjectRepositories, repositoryPathKey } from '../../../project-repositories'
import type { ProjectRow } from '../../../desktop-db'
import { isPathSafe } from '../../../util/path-safety'
import { githubTarget } from '../../repository-access/domain'
import type { RepositoryAccess } from '../../repository-access/application'
import { WorkspaceSetupError, type FolderFacts, type RegisteredRepository, type WorkspaceSetupPort } from '../ports'

const execFileAsync = promisify(execFile)

/** owner/repo of a folder's `origin` (a config read: no hooks, no network). */
async function readOrigin(folder: string): Promise<FolderFacts['origin']> {
  try {
    const { stdout } = await execFileAsync('git', ['-C', folder, 'config', '--get', 'remote.origin.url'], { timeout: 5_000, windowsHide: true })
    return githubTarget(String(stdout).trim())
  } catch {
    return null
  }
}

async function git(cwd: string, args: string[]): Promise<void> {
  await execFileAsync('git', ['-c', 'core.hooksPath=/dev/null', ...args], { cwd, timeout: 30_000, windowsHide: true })
}

/** Creates the destination's parent folders (the person approved this destination). */
async function ensureParent(destination: string): Promise<void> {
  const parent = path.dirname(path.resolve(destination))
  if (!isPathSafe(parent)) throw new WorkspaceSetupError('invalid_destination', 'The destination is inside a system directory.')
  await fs.mkdir(parent, { recursive: true }).catch(() => { /* the clone or mkdir reports a real failure */ })
}

function errorOf(body: unknown, fallback: string): { code: string; message: string } {
  const record = body && typeof body === 'object' ? body as Record<string, unknown> : {}
  const message = typeof record.error === 'string' ? record.error : typeof record.message === 'string' ? record.message : fallback
  const code = typeof record.code === 'string' ? record.code : 'request_failed'
  return { code, message }
}

export interface AppWorkspacePortDeps {
  desktopDb: DbInstance
  /** Registered projects (the registry's own list). */
  listProjects: () => readonly ProjectRow[]
  api: InternalApi
  access: RepositoryAccess
}

/** The workspace setup over the app's own REST API: clones, projects and memberships behave as from the dashboard. */
export function createAppWorkspacePort(deps: AppWorkspacePortDeps): WorkspaceSetupPort {
  const { api } = deps
  async function call(method: 'GET' | 'POST' | 'PATCH', path: string, body: unknown, fallback: string): Promise<Record<string, unknown>> {
    const res = await api.call(method, path, body)
    if (!res.ok) {
      const { code, message } = errorOf(res.body, fallback)
      throw new WorkspaceSetupError(code, message, res.status >= 400 && res.status < 600 ? res.status : 502)
    }
    return (res.body && typeof res.body === 'object' ? res.body : {}) as Record<string, unknown>
  }

  return {
    cloneRoot: () => getAgentCloneRoot(deps.desktopDb),

    registeredRepositories() {
      const out: RegisteredRepository[] = []
      for (const project of deps.listProjects()) {
        for (const repository of getProjectRepositories(project)) out.push({ projectId: project.id, repositoryId: repository.id, path: repository.path })
      }
      return out
    },

    projectName(projectId) {
      return deps.listProjects().find((project) => project.id === projectId)?.name ?? null
    },

    async folder(folder) {
      try {
        const stat = await fs.stat(folder)
        return { exists: true, isDirectory: stat.isDirectory(), origin: stat.isDirectory() ? await readOrigin(folder) : null }
      } catch {
        return { exists: false, isDirectory: false, origin: null }
      }
    },

    checkClone: (url) => deps.access.checkClone(url),

    async clone(url, destination, cloneId) {
      // The clone route needs the parent folder; the clone folder itself may not exist yet.
      await ensureParent(destination)
      const body = await call('POST', '/repositories/clone', { url, destination, ...(cloneId ? { cloneId } : {}) }, 'Clone failed.')
      if (typeof body.path !== 'string') throw new WorkspaceSetupError('clone_failed', 'Clone failed.', 502)
      return body.path
    },

    async createRepository(destination, name) {
      const target = path.resolve(destination)
      if (!isPathSafe(target)) throw new WorkspaceSetupError('invalid_destination', 'Creating repositories in system directories is not allowed.')
      await ensureParent(target)
      // Atomic reservation, as for clones: never reuse or overwrite an existing folder.
      try { await fs.mkdir(target) } catch (error) {
        if ((error as NodeJS.ErrnoException).code === 'EEXIST') throw new WorkspaceSetupError('destination_exists', 'The destination folder already exists. Choose another folder.', 409)
        throw new WorkspaceSetupError('repository_create_failed', 'Could not create the repository folder.', 500)
      }
      try {
        await git(target, ['init', '-b', 'main'])
        await fs.writeFile(path.join(target, 'README.md'), `# ${name}\n`, 'utf8')
        await git(target, ['add', 'README.md'])
        // Same initial-commit identity as the Project Builder: the repository needs a first commit for worktrees.
        await git(target, ['-c', 'user.name=Specrails', '-c', 'user.email=builder@specrails.dev', 'commit', '-m', 'Initial commit'])
        return target
      } catch {
        await fs.rm(target, { recursive: true, force: true })
        throw new WorkspaceSetupError('repository_create_failed', 'Could not initialise the Git repository.', 500)
      }
    },

    async createProject(input) {
      const created = await call('POST', '/projects', { path: input.path, name: input.name, repositories: input.repositories }, 'Could not create the project.')
      const project = (created.project ?? {}) as Record<string, unknown>
      const projectId = typeof project.id === 'string' ? project.id : null
      if (!projectId) throw new WorkspaceSetupError('project_create_failed', 'Could not create the project.', 502)
      const listed = await call('GET', `/projects/${encodeURIComponent(projectId)}/repositories`, undefined, 'Could not read the project repositories.')
      const members = Array.isArray(listed.repositories) ? listed.repositories as Array<{ id?: unknown; path?: unknown }> : []
      const idFor = (folder: string): string => {
        const key = repositoryPathKey(canonicalRepositoryPath(folder))
        const match = members.find((member) => typeof member.path === 'string' && repositoryPathKey(canonicalRepositoryPath(member.path)) === key)
        return typeof match?.id === 'string' ? match.id : ''
      }
      return { projectId, repositoryIds: [input.path, ...input.repositories.map((repository) => repository.path)].map(idFor) }
    },

    async addRepository(projectId, input) {
      const body = await call('POST', `/projects/${encodeURIComponent(projectId)}/repositories`, input, 'Could not add the repository.')
      const repository = (body.repository ?? {}) as Record<string, unknown>
      if (typeof repository.id !== 'string') throw new WorkspaceSetupError('repository_add_failed', 'Could not add the repository.', 502)
      return repository.id
    },

    async addSpecRepositories(projectId, specId, repositoryIds) {
      const base = `/projects/${encodeURIComponent(projectId)}/tickets/${specId}`
      const current = await call('GET', base, undefined, 'Could not read the spec.')
      const ticket = (current.ticket ?? {}) as Record<string, unknown>
      let existing = Array.isArray(ticket.repositoryIds) ? ticket.repositoryIds.filter((id): id is string => typeof id === 'string') : []
      if (existing.length === 0) {
        // An unscoped spec works in the primary repository: keep it in scope next to the new ones.
        const listed = await call('GET', `/projects/${encodeURIComponent(projectId)}/repositories`, undefined, 'Could not read the project repositories.')
        if (typeof listed.primaryRepositoryId === 'string') existing = [listed.primaryRepositoryId]
      }
      const merged = [...new Set([...existing, ...repositoryIds])]
      if (Array.isArray(ticket.repositoryIds) && merged.length === ticket.repositoryIds.length) return
      await call('PATCH', base, { repositoryIds: merged }, 'Could not update the spec repositories.')
    },
  }
}

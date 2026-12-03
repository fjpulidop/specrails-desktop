import type { CloneAccess, GithubTarget } from '../repository-access/domain'

export interface RegisteredRepository {
  projectId: string
  repositoryId: string
  path: string
}

export interface FolderFacts {
  exists: boolean
  isDirectory: boolean
  /** owner/repo of the folder's `origin` remote when it is a GitHub clone. */
  origin: GithubTarget | null
}

/** A typed failure the card can explain (`code`) with the app's own message. */
export class WorkspaceSetupError extends Error {
  constructor(readonly code: string, message: string, readonly status = 400) {
    super(message)
    this.name = 'WorkspaceSetupError'
  }
}

/** Everything a workspace setup reads and writes, injected by the composition root. */
export interface WorkspaceSetupPort {
  /** Where agent clones go by default. */
  cloneRoot(): string
  /** Every registered repository of every project (remote matched by the caller through `folder`). */
  registeredRepositories(): RegisteredRepository[]
  /** A registered project's name, or null when it does not exist. */
  projectName(projectId: string): string | null
  folder(path: string): Promise<FolderFacts>
  checkClone(url: string): Promise<CloneAccess>
  /** Clones into a new folder; `cloneId` streams progress. Throws WorkspaceSetupError. */
  clone(url: string, destination: string, cloneId: string | null): Promise<string>
  /** Creates a new Git repository (main branch, README, first commit) in a new folder. Throws WorkspaceSetupError. */
  createRepository(destination: string, name: string): Promise<string>
  /**
   * Registers a project whose primary is `path` with the other repositories.
   * `repositoryIds` follow the input order: the primary first, then `repositories`. Throws WorkspaceSetupError.
   */
  createProject(input: { name: string; path: string; repositories: ReadonlyArray<{ path: string; name: string }> }): Promise<{ projectId: string; repositoryIds: readonly string[] }>
  /** Adds one membership; returns its id. Throws WorkspaceSetupError. */
  addRepository(projectId: string, input: { path: string; name: string }): Promise<string>
  /** Adds repository ids to a spec's scope (keeps the ones it has). Throws WorkspaceSetupError. */
  addSpecRepositories(projectId: string, specId: number, repositoryIds: readonly string[]): Promise<void>
}

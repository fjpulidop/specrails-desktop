import type { DbInstance } from '../../../db/types'
import { getAgentPublicGithubRepos } from '../../../desktop-db'
import { createRepositoryAccess, type RepositoryAccess } from '../application'
import type { GithubPort } from '../ports'
import { createGithubCliPort } from './github-cli'

// One GitHub port per process: its identity cache is app-wide (one person, one gh login).
let sharedGithub: GithubPort | null = null

/** Repository access for agents, bound to the app's settings DB. */
export function agentRepositoryAccess(desktopDb: DbInstance, github: GithubPort = (sharedGithub ??= createGithubCliPort())): RepositoryAccess {
  return createRepositoryAccess({ github, allowPublic: () => getAgentPublicGithubRepos(desktopDb) })
}

/** Tests: replace the process-wide GitHub port (null restores the CLI one on next use). */
export function setAgentGithubPortForTests(github: GithubPort | null): void {
  sharedGithub = github
}

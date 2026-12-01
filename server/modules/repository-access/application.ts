import {
  allowedSearchResults,
  clampSearchLimit,
  decideCloneAccess,
  githubTarget,
  searchOwners,
  type CloneAccess,
  type GithubSearchResult,
} from './domain'
import { GithubUnavailableError, type GithubPort } from './ports'

export interface RepositoryAccessDeps {
  github: GithubPort
  /** The "Public GitHub repositories" setting, read on every call. */
  allowPublic: () => boolean
}

export interface RepositorySearch {
  /** `all`: all of GitHub; `own`: the person's account and organizations. */
  scope: 'all' | 'own'
  owners: string[]
  results: GithubSearchResult[]
}

export interface RepositoryAccess {
  /** Whether an agent may clone this GitHub source. Never throws. */
  checkClone(url: unknown): Promise<CloneAccess>
  /** GitHub search within the access rule. Throws GithubUnavailableError without the CLI. */
  search(query: string, limit?: unknown): Promise<RepositorySearch>
}

export function createRepositoryAccess(deps: RepositoryAccessDeps): RepositoryAccess {
  return {
    async checkClone(url) {
      const target = githubTarget(url)
      const allowPublic = deps.allowPublic()
      // Cheapest first: the setting, then ownership, and only then a visibility lookup.
      if (!target || allowPublic) return decideCloneAccess({ target, allowPublic, identity: null, visibility: 'unknown' })
      const identity = await deps.github.identity().catch(() => null)
      const owned = decideCloneAccess({ target, allowPublic, identity, visibility: 'unknown' })
      if (owned.allowed) return owned
      const visibility = await deps.github.visibility(target).catch(() => 'unknown' as const)
      return decideCloneAccess({ target, allowPublic, identity, visibility })
    },

    async search(query, limit) {
      const text = query.trim()
      if (!text) throw new Error('github_search requires a query.')
      const allowPublic = deps.allowPublic()
      const identity = await deps.github.identity().catch(() => null)
      if (!identity) throw new GithubUnavailableError()
      const owners = searchOwners(identity, allowPublic)
      const results = await deps.github.search(text, owners, clampSearchLimit(limit))
      return { scope: owners ? 'own' : 'all', owners: owners ?? [], results: allowedSearchResults(results, identity, allowPublic) }
    },
  }
}

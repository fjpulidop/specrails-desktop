// ─── Repository access for agents (pure) ─────────────────────────────────────
// Which GitHub repositories an agent may find and clone. The person's own
// clones (Add project dialog) never go through these rules.
//
// Allowed, at the first match:
//   1. the "Public GitHub repositories" setting is on;
//   2. the owner is the person's GitHub login or one of their organizations;
//   3. the repository is not public (private, internal, or invisible without
//      credentials — the clone itself then proves access).
// Refused: a public repository of anyone else, and anything undecidable.

export type RepositoryVisibility = 'public' | 'private' | 'internal' | 'not_found' | 'unknown'

export interface GithubIdentity {
  login: string
  organizations: readonly string[]
}

export interface GithubTarget {
  owner: string
  repo: string
}

export type CloneAccessDenial = 'invalid_repository' | 'public_repository_blocked' | 'repository_access_unknown'

export type CloneAccess =
  | { allowed: true; target: GithubTarget; basis: 'setting' | 'owner' | 'not_public' }
  | { allowed: false; target: GithubTarget | null; code: CloneAccessDenial; message: string }

export interface GithubSearchResult {
  fullName: string
  description: string | null
  visibility: RepositoryVisibility
  url: string
  updatedAt: string | null
  archived: boolean
}

const OWNER = /^[A-Za-z0-9](?:[A-Za-z0-9-]{0,38})$/
const REPO = /^[A-Za-z0-9._-]{1,100}$/

/** owner/repo of a GitHub source (https, ssh or `owner/repo`), or null. */
export function githubTarget(value: unknown): GithubTarget | null {
  if (typeof value !== 'string') return null
  const match = /^(?:https:\/\/github\.com\/|git@github\.com:|ssh:\/\/git@github\.com\/)?([^/\s]+)\/([^/\s]+?)(?:\.git)?\/?$/.exec(value.trim())
  if (!match) return null
  const [, owner, repo] = match
  if (!OWNER.test(owner) || !REPO.test(repo) || repo === '.' || repo === '..') return null
  return { owner, repo }
}

export function sameLogin(a: string, b: string): boolean {
  return a.toLowerCase() === b.toLowerCase()
}

/** The person's own account or one of their organizations owns `owner`. */
export function ownedBy(identity: GithubIdentity | null, owner: string): boolean {
  if (!identity) return false
  return sameLogin(identity.login, owner) || identity.organizations.some((org) => sameLogin(org, owner))
}

export const ACCESS_MESSAGES: Record<Exclude<CloneAccessDenial, 'invalid_repository'>, string> = {
  public_repository_blocked:
    'This is a public repository of another owner. Agents may only clone repositories of your GitHub account and organizations, or private ones, unless you turn on Settings → AI providers → Mission agent → Public GitHub repositories.',
  repository_access_unknown:
    'Could not tell who owns this repository or whether it is public (GitHub could not be reached). Sign in to the GitHub CLI (gh auth login) and retry, or add the repository yourself from Add project.',
}

/** Decide one agent clone. `identity` null = unknown; `visibility` as seen by GitHub. */
export function decideCloneAccess(input: {
  target: GithubTarget | null
  allowPublic: boolean
  identity: GithubIdentity | null
  visibility: RepositoryVisibility
}): CloneAccess {
  const { target } = input
  if (!target) return { allowed: false, target: null, code: 'invalid_repository', message: 'Use https://github.com/owner/repo, git@github.com:owner/repo or owner/repo.' }
  if (input.allowPublic) return { allowed: true, target, basis: 'setting' }
  if (ownedBy(input.identity, target.owner)) return { allowed: true, target, basis: 'owner' }
  switch (input.visibility) {
    case 'private':
    case 'internal':
    case 'not_found':
      return { allowed: true, target, basis: 'not_public' }
    case 'public':
      return { allowed: false, target, code: 'public_repository_blocked', message: ACCESS_MESSAGES.public_repository_blocked }
    default:
      return { allowed: false, target, code: 'repository_access_unknown', message: ACCESS_MESSAGES.repository_access_unknown }
  }
}

/** Owners a scoped search covers: null = all of GitHub (setting on). */
export function searchOwners(identity: GithubIdentity, allowPublic: boolean): string[] | null {
  if (allowPublic) return null
  const owners = [identity.login, ...identity.organizations].filter(Boolean)
  return owners.filter((owner, index) => owners.findIndex((other) => sameLogin(other, owner)) === index)
}

/** Drops results the access rule would refuse to clone (defence in depth on a scoped search). */
export function allowedSearchResults(results: readonly GithubSearchResult[], identity: GithubIdentity, allowPublic: boolean): GithubSearchResult[] {
  if (allowPublic) return [...results]
  return results.filter((result) => {
    const target = githubTarget(result.fullName)
    return !!target && (ownedBy(identity, target.owner) || result.visibility !== 'public')
  })
}

export const SEARCH_LIMIT_MAX = 30

export function clampSearchLimit(value: unknown): number {
  const n = typeof value === 'number' && Number.isFinite(value) ? Math.floor(value) : 10
  return Math.min(SEARCH_LIMIT_MAX, Math.max(1, n))
}

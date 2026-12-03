import type { GithubIdentity, GithubSearchResult, GithubTarget, RepositoryVisibility } from './domain'

/** GitHub as the person's machine sees it (the GitHub CLI, else anonymous REST). */
export interface GithubPort {
  /** The signed-in login and its organizations; null when unknown (no CLI, signed out, offline). */
  identity(): Promise<GithubIdentity | null>
  /** Visibility of one repository; `not_found` = not visible without credentials, `unknown` = could not ask. */
  visibility(target: GithubTarget): Promise<RepositoryVisibility>
  /** Repository search; owners null = all of GitHub. Throws GithubUnavailableError without a signed-in CLI. */
  search(query: string, owners: readonly string[] | null, limit: number): Promise<GithubSearchResult[]>
}

export class GithubUnavailableError extends Error {
  readonly code = 'github_unavailable'
  constructor(message = 'The GitHub CLI is not installed or not signed in on this computer.') {
    super(message)
  }
}

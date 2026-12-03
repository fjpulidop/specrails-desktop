## Context

`server/github-clone.ts` validates GitHub sources and clones without a shell. The v2 MCP `specrails_projects(clone)` uses it for external clients. Missions get the v1 catalog, which has no GitHub lookup.

## Decisions

- **Module `server/modules/repository-access/`:**
  - `domain.ts` (pure): `githubOwnerRepo(url)`, `decideCloneAccess({ owner, visibility, identity, allowPublic })` and `searchOwnersFor(identity, allowPublic)`.
  - `adapters/github-cli.ts`: the effectful part, reading identity and visibility through `gh`.
  - `application.ts`: `checkAgentClone(url)` and `searchRepositories(query)`, over an injected GitHub port and the settings.
- **Decision order for a clone** (allow wins at the first match):
  1. The setting is on: allowed.
  2. The owner is the authenticated login or one of its organizations (`gh api user`, `gh api user/orgs --paginate`): allowed.
  3. The repository visibility (`gh api repos/{owner}/{repo}`) is `private` or `internal`: allowed. Such a repository is not public, and the clone itself proves access.
  4. It is `public`: refused with `public_repository_blocked`.
  5. It is unknown (no `gh`, offline, not found): refused with `repository_access_unknown`. The message says to sign in to the GitHub CLI or add the repository from the Add project dialog, which is the person's own action and not gated.
- **Cache:** identity for 10 minutes; one failure is cached for 1 minute so a missing `gh` does not retry on every call.
- **`github_search`:**
  - Runs `gh search repos <query> --json fullName,description,visibility,url,updatedAt,isArchived --limit N` (N ≤ 30).
  - While off, it adds one `--owner` per owner (login plus organizations) and drops public results that belong to other owners.
  - Without `gh` it answers `github_unavailable` with the sign-in command, so the agent falls back to asking.
- **Where it is enforced:**
  - the v2 `clone` (before `startClone`);
  - the workspace plan from `propose-workspace-from-missions`.

  The `/api/repositories/clone` route stays ungated because the person uses it from the UI.
- **Settings:**
  - `agent_public_github_repos` (`'true'`/`'false'`, default off).
  - `agent_clone_root` (absolute path, default `<home>/repos`), exposed as `agentPublicGithubRepos` and `agentCloneRoot` on `/api/settings`.
  - Changing them needs no restart.

## Risks

- Organization membership can be hidden from tokens without `read:org`. Those repositories are still allowed by step 3 when they are private.
- The prompt note can be ignored by a model, but the server checks stop the clone.

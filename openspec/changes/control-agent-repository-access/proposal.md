## Why

To set up a workspace the mission agent has to find repositories. Today it can list the projects Specrails knows but cannot look a repository up on GitHub. External MCP clients can clone any public GitHub repository through `specrails_projects(clone)`, with no way for the person to keep agents to their own code.

## What Changes

- A new app setting, **Public GitHub repositories**, off by default. While off, agents may find and clone only repositories owned by the person's GitHub account or one of their organizations, or repositories that are not public. Public repositories of anyone else are refused.
- The rule is enforced by the server, not only by the prompt: every clone an agent starts checks it, and the search below applies it.
- A new read action for the mission agent, `specrails_projects(github_search)`. It searches GitHub repositories through the GitHub CLI. While the setting is off, the search is scoped to the person's account and organizations.
- A new app setting, **Clone folder** (default `~/repos`): where agent-proposed clones go unless the person picks another destination.
- Every mission turn states the current access ("Public GitHub repos: off/on").

Not in this change: hosts other than GitHub, searching inside repository contents.

## Capabilities

### New Capabilities

- `agent-repository-access`: which GitHub repositories agents may find and clone, and where clones go.

### Modified Capabilities

None. `github-repository-clone` keeps its behaviour for the person's own clones from the Add project dialog.

## Impact

- Server: a new `server/modules/repository-access/` module (pure policy, a GitHub CLI adapter with a short cache), `desktop-db.ts`, `desktop-router-settings.ts`, `server/mcp/tools/projects.ts` (v1 `github_search`), `server/mcp/v2/tools/projects.ts` (clone guard), `agent-chat-manager.ts` (turn note), boundaries manifest.
- Client: the switch and folder field in the Settings card from `add-mission-agent-instructions`, 8 locales.
- Tests, module README, configuration guide. No migration.

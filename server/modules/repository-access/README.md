# Repository access for agents

Which GitHub repositories agents may find and clone, and where their clones
go. The person's own clones from the Add project dialog never pass through
these rules.

An agent clone is allowed at the first match:

1. the "Public GitHub repositories" app setting is on;
2. the owner is the person's GitHub login or one of their organizations;
3. the repository is not public: private, internal, or not visible without
   credentials.

A public repository of another owner is refused (`public_repository_blocked`).
When nothing can be determined it is also refused (`repository_access_unknown`),
with a message telling the person how to sign in or add the repository by hand.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Source parsing, the decision, search scope and result filtering | [domain.ts](domain.ts) (pure) |
| Use cases: clone check (cheapest lookup first) and scoped search | [application.ts](application.ts) |
| GitHub contract | [ports.ts](ports.ts) |
| GitHub CLI (identity cached 10 min, failures 1 min) and anonymous REST fallback for visibility | [adapters/github-cli.ts](adapters/github-cli.ts) |
| Composition with the settings DB (one GitHub port per process) | [adapters/runtime.ts](adapters/runtime.ts) |
| Public imports | [index.ts](index.ts) |

## Consumers

- The mission agent's `specrails_projects(github_search)`: [server/mcp/v2/tools/projects.ts](../../mcp/v2/tools/projects.ts).
- The external MCP `specrails_projects(clone)`: [server/mcp/v2/tools/projects.ts](../../mcp/v2/tools/projects.ts).
- Workspace plans: [workspace-setup](../workspace-setup/README.md).
- The per-turn `Public GitHub repos` note: `AgentChatManager`.

The settings `agent_public_github_repos` and `agent_clone_root` live in
`desktop_settings` (see `server/desktop-db.ts`) and are served on
`GET/PUT /api/settings` as `agentPublicGithubRepos` and `agentCloneRoot`.

Tests: `npx vitest run server/modules/repository-access`.

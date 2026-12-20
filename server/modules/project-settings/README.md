# Project settings

Owns project configuration validation and the read/update application use cases,
as a ports-and-adapters slice (see the
[architecture decision](../../../docs/internals/modular-architecture.md)).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Settings shape, validation, defaults, environment-name normalization | [domain.ts](domain.ts) |
| Read/update orchestration | [application.ts](application.ts) |
| Persistence behavior contract | [ports.ts](ports.ts) |
| SQL, stored defaults, atomic update/read | [adapters/sqlite.ts](adapters/sqlite.ts) |
| HTTP routes, status codes, response/error translation | [adapters/http.ts](adapters/http.ts) |
| Public imports for callers | [index.ts](index.ts) |
| Production wiring and the settings observer | [project-router-settings.ts](../../project-router-settings.ts) |

Application/domain code must not import Express, SQLite, filesystem/process APIs
or the project registry. The repository is bound to a single project connection
and guarantees an all-or-nothing update that returns the normalized persisted
settings. Unknown PATCH fields are ignored. Settings are rows `config.*` of the
project's `queue_state` table; most are stored only while they differ from the
default, and a stored value that no longer parses reads as the default. Rows of
settings that no longer exist stay in the table, unread.

Routes (`adapters/http.ts`): `GET` / `PATCH /:projectId/settings`,
`GET /:projectId/env-passthrough/status`, `POST /:projectId/env-passthrough/recheck`
and `GET /:projectId/agent-env/status`. The status routes are value-free (names,
statuses, shell, check time) and reach `server/project-env.ts` through ports bound
by the composition.

## The settings

- `integrationBranch` (default `''` = auto-resolve, repo default then HEAD): the
  branch every Spec checkout is cut from and its pull request targets.
- `worktreeEnvPassthrough`: environment variable **names** passed to the project's
  agents and Spec checkouts, never their values. Spawn-time resolution in
  `server/project-env.ts` reads a project-owned, asynchronously warmed login-shell
  cache and never adds recovered values to the global process environment. A
  committed change re-warms the cache. See
  [configuration](../../../docs/internals/configuration.md#project-execution-environment).
- `agentEnvMode` (`'inherit'` default, or `'minimal'`), validated by
  `parseAgentEnvMode`. It is applied in `server/project-env.ts` on top of the
  pure policy in [execution/domain/agent-env.ts](../execution/domain/agent-env.ts).
- `allowSubagents` (default on; only an explicit `false` turns it off) and
  `subagentRuntime` (`{ provider, model, effort }` or `null` = the mission agent's own
  provider; `parseSubagentRuntimeSetting`). A committed change reaches the observer,
  which refreshes open agent sessions; the domain never knows about sessions.
- `agentAuditRetentionDays` (1–3650, default 30; `parseAgentAuditRetentionDays`):
  how long the agent actions audit log keeps rows.
- `worktreeEnvFiles` (default off): copy the project's gitignored `.env` files from
  each repository root into every Spec checkout (`server/worktree-env-files.ts`).
  Never committed and never shown.
- `agentMcpServers` (`{ mode: 'app' }` default, or `{ mode: 'only', names }`;
  `parseAgentMcpServersSetting`): which of the person's user-level MCP servers and
  connectors this project's missions load. The composition hands it to the missions'
  connector discovery (`projectServers`).
- `sessionRenewal` (default `null` = the app value decides): only the keys it
  changes (`mode: off|step-boundary`, `atPercent`, `atTokens`), validated
  by the shared [session-renewal-settings](../../shared/session-renewal-settings.ts)
  rules (`parseProjectSessionRenewal`).
- `executionSlots` (default `[]` = off): execution slot classes
  (`{ name, capacity 1-16, scope: project|machine, commands?, match?, maxWaitSec? }`),
  validated by the shared rules in [execution-slots](../../shared/execution-slots.ts)
  (`parseProjectExecutionSlots`). The observer hands a change to the
  [execution-slots](../execution-slots/README.md) service.

## Verify a change

```bash
npx vitest run server/modules/project-settings
npx vitest run server/project-router.test.ts server/db.test.ts server/project-env.test.ts server/path-resolver.test.ts server/integration-branch.test.ts
npm run typecheck
```

- [Application tests](__tests__/application.test.ts): fake port, no HTTP/SQLite.
- [SQLite contract tests](__tests__/sqlite.test.ts): project isolation and rollback.
- [HTTP tests](__tests__/http.test.ts): domain versus infrastructure error mapping.
- [Architecture tests](../architecture.test.ts): dependency direction and API access.
- [Existing route regressions](../../project-router.test.ts): full request behavior.

When adding a file, update the dependency rules and run `npm run docs:source-map`.

## Reviewed public entry points

- [adapters/http.ts](adapters/http.ts)
- [adapters/sqlite.ts](adapters/sqlite.ts)
- [index.ts](index.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

# User environment

The person's own provider setup (Claude Code, Codex): what Specrails sessions
honour of it, read-only (inventory), and carrying it into the session
directories when a provider's sessions start with the user scope off.
Audit, verification and design: [user environment](../../../docs/internals/user-environment.md).

## Provider contract

`ProviderAdapter.userEnvironment` ([providers/types.ts](../../providers/types.ts)):
`format` (`claude-code` | `codex`), `homeEnv` / `homeDir` (the config home) and
`sessions`: `native` (the CLI reads the person's scope itself: Codex) or
`carried` (sessions run with `--setting-sources project,local`: Claude).
Nothing here branches on a provider id; readers and writers are keyed by format.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Parsing settings / config.toml / hooks, counts and names, conflict codes, carried-settings merge and strip, the app setting | [domain.ts](domain.ts) (pure) |
| Reading config homes (fixture-testable `home` / `env`), the per-provider view | [adapters/detect.ts](adapters/detect.ts) |
| Carrying into the app-owned mission cwd (sidecar) and the checkout of a Spec a conversation is building (overlay), CLAUDE.md import inlining | [adapters/carry.ts](adapters/carry.ts) |
| Worktree mechanics: links, the managed local settings, the instructions rule, removal by every full pass | `applyUserScopeOverlay`, `userScope` in [worktree-overlay.ts](../../worktree-overlay.ts); `resolveOverlaySources` ([isolated-worktree.ts](../delivery/runtime/isolated-worktree.ts)) always passes the user scope root |
| `desktop_settings.user_environment` (`{ carry }`, absent = on) | [adapters/settings.ts](adapters/settings.ts) |
| `GET/PATCH /api/user-environment` | [adapters/http.ts](adapters/http.ts) |
| Composition (carrier on every mission turn and every turn that builds a Spec, detector, router) | [server/index.ts](../../index.ts): `AgentChatManager.setUserEnvironment` and the build turn's `prepareTurn` |
| MCP v2 | `specrails_system(action: "environment")` (inventory, `project` adds that project's scope); `specrails_settings` section `user_environment` (`carry`) |
| Client | [client/src/features/user-environment](../../../client/src/features/user-environment/README.md): one line on the Welcome screen and in Project settings ▸ Agent instructions |

## Invariants

- Read-only on the person's files: nothing is ever written to `~/.claude`,
  `~/.codex` or a checkout's own files.
- The inventory returns counts and names only: no file contents, no `env`
  values, no MCP server definitions.
- Carrying never replaces the policy hook or the connectors' deny-list, never
  replaces an entry it did not make, and is recognised exactly (sidecar,
  overlay manifest), never by guessing.
- In worktrees, every full overlay pass (`prepareIsolatedWorktree`) returns to
  Specrails' baseline, removing what a conversation carried; nothing carried
  reaches a commit.
- `env` and permission rules are never carried (values may be secrets; an
  `ask` would stall an unattended session).

## Verify a change

```bash
npx vitest run server/modules/user-environment server/worktree-overlay.test.ts server/modules/agent-policy
npx vitest run server/mcp/v2/tools/system-environment.test.ts server/mcp/v2/catalog-budget.test.ts server/mcp/v2/docs-reference.test.ts
npm run test --prefix client -- src/features/user-environment
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [index.ts](index.ts)
- [domain.ts](domain.ts) (pure; used by the worktree overlay)

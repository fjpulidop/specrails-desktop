# Architecture decision: capability modules with selective ports and adapters

Status: in place across the server, the React client and the CLI. Ports and
adapters are used where effects need to be swapped (tests, providers,
storage); runtime coordinators are explicitly effectful.

## Decision

Keep a modular monolith and the existing deployment units. Every change should
have one owner, focused public entry points and tests next to it. Use
functions and composition; no generic repository, manager hierarchy, service
locator or DI container. Moving folders alone is not dependency inversion.

| Area | Ownership and boundary |
|---|---|
| Server capabilities | [Modules](../../server/modules/README.md) under `server/modules/`, with a reviewed [manifest](../../server/modules/boundaries.json) of every production file, its imports and its public subpaths |
| React capabilities | [Features](../../client/src/features/README.md) under `client/src/features/`, with their own [manifest](../../client/src/features/boundaries.json) |
| Spec record | [Pure contract](../../server/modules/specs/domain/spec-record.ts): what a Spec is and what may change it; storage in the runtime |
| Harness | [Pure domain](../../server/modules/harness/README.md) (reader, reviewer, supervisor, verification) with effects behind ports (sessions, Core, git) |
| Project settings | [Domain, application, port, HTTP/SQLite adapters](../../server/modules/project-settings/README.md): validated before an atomic write |
| Persistence | [Connection, migrations and repositories](../../server/db/) behind [the facade](../../server/db.ts) |
| CLI | [Parsing, formatting, output, transport and command modules](../../cli/README.md); the executable only dispatches |

Many modules follow the same small shape: `domain.ts` (pure), `application.ts`
(use cases), `ports.ts`, `adapters/` (HTTP, SQLite, filesystem) and
`runtime/` for effectful coordination.

## Boundaries kept as they are

| Area | Entry points | Why |
|---|---|---|
| Server composition | [startup](../../server/index.ts), [project registry](../../server/project-registry.ts), [project routes](../../server/project-router.ts), [app routes](../../server/desktop-router.ts) | Own project lifetime, route order and wiring |
| Providers | [contract](../../server/providers/types.ts), [registry](../../server/providers/registry.ts), [runtime](../../server/providers/runtime.ts) | Provider strategies already model their differences |
| Integrations | [Jira](../../server/jira/), [plugins](../../server/plugins/), [Companion gateway](../../server/mobile/), [MCP](../../server/mcp/) | Cohesive subsystems with public contracts |
| Platform adapters | [Core compatibility](../../server/core-compat.ts), [shell resources](../../server/terminal-shell-integration.ts), [MCP configuration](../../server/agent-mcp-config.ts) | Resource lookup depends on source, npm or sidecar locations |
| Local engine | [runner](../../local-runner/src/runner.ts), [HTTP client](../../local-runner/src/openai-client.ts), [tools](../../local-runner/src/tools.ts), [sessions](../../local-runner/src/sessions.ts) | Already split and contract-tested |
| MCP bridge | [entry](../../mcp-bridge/src/index.ts), [bridge](../../mcp-bridge/src/bridge.ts), [HTTP transport](../../mcp-bridge/src/http-transport.ts) | Already separates wiring, protocol and transport |
| Native shell | [Tauri composition](../../src-tauri/src/lib.rs), [invoke guard](../../src-tauri/src/invoke_guard.rs), [browser ownership](../../src-tauri/src/browser_ownership.rs), [mission windows](../../src-tauri/src/mission_windows.rs) | Window and platform work belongs at the native boundary |
| Shared frontend | [App](../../client/src/App.tsx), [API](../../client/src/lib/api.ts), [project cache](../../client/src/hooks/useProjectCache.ts), [UI primitives](../../client/src/components/ui/) | Composition and reusable infrastructure stay shared |

## Principles in practice

- **Single responsibility:** repositories, CLI handlers and feature-owned
  source replace one-file-does-everything entry points.
- **Open/closed:** add variation through provider strategies and ports, not an
  interface for every function.
- **Substitution:** fake and real ports must keep atomic writes, error
  propagation, unknown usage values, ordering and provider limits.
- **Interface segregation:** settings expose read/update; accounting exposes
  write/identity; limits expose snapshots. No core receives the whole project
  registry.
- **Dependency inversion:** domain and application files have fixed import
  allowlists; adapters are wired at composition.

Keep durable outboxes (Jira), atomic file writes (Spec records) and
transactions: replacing them with in-memory events would break recovery.

## Enforcement

- [Server architecture tests](../../server/modules/architecture.test.ts) check
  the manifest, each core's fixed allowlist and that delivery modules form an
  acyclic graph. Regenerating the manifest cannot authorise an infrastructure
  import inside a protected core.
- [CLI architecture tests](../../cli/architecture.test.ts) keep parsing and
  formatting pure and commands independent of the executable.
- [Frontend boundary checks](../../scripts/audit-client-features.mjs) record
  public subpaths and feature dependencies and reject imports back into app
  composition.

After a boundary change run `npm run audit:architecture`. Regenerate a
manifest only after reviewing the new dependency, and update the owning
README. [Source audit](../../scripts/audit-source.mjs) inventories
reachability ([source boundaries](source-architecture.md)).

## Limits

- Moves update imports, mocks, fixtures, coverage paths, packaging probes and
  links together.
- Historical migrations are never rewritten.
- Large stateful coordinators still exist inside `runtime/`; their place is
  explicit, but they are not pure services.

## Navigation

[AGENTS.md](../../AGENTS.md) gives the working rules and a feature map;
[CLAUDE.md](../../CLAUDE.md) imports it. Module READMEs give public contracts
and test commands. The [generated source map](source-map.md) links source and
nearby tests.

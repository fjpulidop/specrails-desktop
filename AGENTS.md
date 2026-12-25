# Working on specrails-desktop

## Start with the smallest useful context

Specrails Desktop is a local Tauri application with a React UI and a Node server.
A mission (conversation) defines an Intent, the person agrees to it and it is a Spec
with acceptance criteria, and one agent builds it, live or alone on a rail under a
supervisor. Core verifies the work on the host; Desktop reviews it and delivers a
pull request. Keep changes scoped to the feature and preserve project isolation
and recovery semantics.

1. Inspect `git status --short`, the affected entry point and its nearest tests.
2. Read the relevant row below, then the referenced source. Use `rg` to find
   consumers before changing a contract. Do not load all reference documents.
3. For module design, read [the architecture decision](docs/internals/modular-architecture.md)
   and [source boundaries](docs/internals/source-architecture.md).
4. Start from the [server module guide](server/modules/README.md),
   [frontend feature guide](client/src/features/README.md) or [CLI guide](cli/README.md).
   For an unfamiliar path, search [the generated source map](docs/internals/source-map.md).
   It links source/build files and nearby tests. It is a lookup index, not required context.

## Locate the feature

| Concern | Entry points and contracts | Focused reference |
| --- | --- | --- |
| Startup and composition | [server/index.ts](server/index.ts), [project-registry.ts](server/project-registry.ts) (per-capability wiring in `server/project-context-*.ts`), [project-router.ts](server/project-router.ts) and [desktop-router.ts](server/desktop-router.ts) (sub-routers in `project-router-*.ts` / `desktop-router-*.ts`) | [architecture](docs/internals/architecture.md), [API](docs/internals/api-reference.md) |
| Project settings module | [public API](server/modules/project-settings/index.ts), [domain](server/modules/project-settings/domain.ts), [port](server/modules/project-settings/ports.ts), [use cases](server/modules/project-settings/application.ts), [HTTP](server/modules/project-settings/adapters/http.ts), [SQLite](server/modules/project-settings/adapters/sqlite.ts) | [module guide](server/modules/project-settings/README.md), [architecture tests](server/modules/architecture.test.ts) |
| Persistence and migrations | [db facade](server/db.ts), [connection](server/db/connection.ts), [migrations](server/db/migrations.ts), [desktop DB](server/desktop-db.ts) | [source boundaries](docs/internals/source-architecture.md), [DB tests](server/db.test.ts) |
| Specs and their record | [spec-record.ts](server/modules/specs/domain/spec-record.ts) (the contract), [spec-records.ts](server/modules/specs/runtime/spec-records.ts), [ticket-store.ts](server/modules/specs/runtime/ticket-store.ts), [project-router-tickets.ts](server/project-router-tickets.ts) (`project-router-tickets-*.ts`), [DashboardPage](client/src/features/dashboard/pages/DashboardPage.tsx) | [specs module](server/modules/specs/README.md) |
| Define, build, review, deliver | [harness module](server/modules/harness/README.md): [intent-service.ts](server/modules/harness/runtime/intent-service.ts), [build-service.ts](server/modules/harness/runtime/build-service.ts), [start-build.ts](server/modules/harness/runtime/start-build.ts), [review-service.ts](server/modules/harness/runtime/review-service.ts), [deliver-service.ts](server/modules/harness/runtime/deliver-service.ts), [build routes](server/project-router-tickets-build.ts), the agent's actions in [mission-spec.ts](server/mcp/v2/tools/mission-spec.ts) | [harness module](server/modules/harness/README.md) |
| Rails and their supervisor | [supervisor.ts](server/modules/harness/domain/supervisor.ts) (pure rules), [rail-supervisor.ts](server/modules/harness/runtime/rail-supervisor.ts), [rail-ports.ts](server/modules/harness/runtime/rail-ports.ts), [execution slots](server/modules/execution-slots/README.md) | [harness module](server/modules/harness/README.md) |
| Chains of Specs | [spec-chain.ts](server/modules/specs/domain/spec-chain.ts), [chain-service.ts](server/modules/harness/runtime/chain-service.ts), [chain-build.ts](server/modules/harness/runtime/chain-build.ts), [routes](server/project-router-spec-chains.ts), client `client/src/features/specs/components/spec-chain/` | [harness module](server/modules/harness/README.md) |
| Specs left for an hour | [schedule module](server/modules/schedule/README.md): [the round](server/modules/schedule/domain/pass.ts), [states and moves](server/modules/schedule/domain/schedule.ts), [ports](server/modules/schedule/ports.ts) | [schedule module](server/modules/schedule/README.md) |
| What follows a Spec's state | [spec-state-effects.ts](server/spec-state-effects.ts) (Jira, webhooks, processes), [webhook-manager.ts](server/webhook-manager.ts), [webhook routes](server/desktop-router-webhooks.ts), [checkout-release.ts](server/modules/harness/runtime/checkout-release.ts) | [API](docs/internals/api-reference.md) |
| Checkouts and pull requests | [delivery module](server/modules/delivery/README.md), [isolated-worktree.ts](server/modules/delivery/runtime/isolated-worktree.ts), [pr-publisher.ts](server/modules/delivery/runtime/pr-publisher.ts), [spec-delivery.ts](server/modules/specs/domain/spec-delivery.ts) | [git invocations](docs/internals/git-invocations.md) |
| AI providers and runtime | [provider contract](server/providers/types.ts), [registry](server/providers/registry.ts), [runtime settings](server/modules/agent-runtime/runtime/agent-runtime-settings.ts) | [adding providers](docs/internals/adding-a-provider.md) |
| Missions | [missions module](server/modules/missions/README.md), [agent-chat-manager.ts](server/modules/missions/runtime/agent-chat-manager.ts), [agent-operator-prompt.ts](server/modules/missions/runtime/agent-operator-prompt.ts), [AgentChatContext](client/src/features/missions/context/AgentChatContext.tsx) | [read-only missions](docs/internals/mission-read-only-policy.md), [MCP activity](docs/internals/mcp-activity-in-desktop.md) |
| Core agent sessions | [agent-sessions module](server/modules/agent-sessions/README.md), [session-host-registry.ts](server/modules/agent-sessions/runtime/session-host-registry.ts), [mission-core-sessions.ts](server/modules/missions/runtime/mission-core-sessions.ts), [mission-session-projector.ts](server/modules/missions/runtime/mission-session-projector.ts), [MissionSessionsContext](client/src/features/missions/context/MissionSessionsContext.tsx) | [agent sessions](docs/internals/agent-sessions.md), [configuration](docs/internals/configuration.md) |
| Inbox | [inbox module](server/modules/inbox/README.md), [domain](server/modules/inbox/domain.ts), client `client/src/features/inbox/` | [companion decisions](docs/internals/companion-inbox-decisions.md) |
| Agent actions audit | [audit module](server/modules/audit/README.md), [domain](server/modules/audit/domain.ts), [batched writer](server/modules/audit/application.ts), [runtime](server/modules/audit/adapters/runtime.ts) | [agent actions audit](docs/internals/agent-actions-audit.md) |
| The person's own CLI setup (Claude Code / Codex) | [user-environment module](server/modules/user-environment/README.md), `ProviderAdapter.userEnvironment` in [provider contract](server/providers/types.ts), [worktree-overlay.ts](server/worktree-overlay.ts) | [user environment](docs/internals/user-environment.md) |
| Agent policy and restart continuity | [agent-policy module](server/modules/agent-policy/README.md) (PreToolUse hook, rules shared with [git-guardrails.ts](server/git-guardrails.ts)), [continuity module](server/modules/continuity/README.md), [client continuity](client/src/features/continuity/README.md), [update card](client/src/hooks/useDesktopUpdateNotifier.tsx) | [agent policy and continuity](docs/internals/agent-policy-and-continuity.md) |
| Server recovery and problem reports | [sidecar_supervisor.rs](src-tauri/src/sidecar_supervisor.rs) (relaunch, breaker, crash markers, wired in [lib.rs](src-tauri/src/lib.rs)), [diagnostics module](server/modules/diagnostics/README.md), [client feature](client/src/features/diagnostics/README.md) | [server recovery](docs/internals/server-recovery-and-diagnostics.md) |
| Cloud profiles (Specs and settings in step between computers) | [cloud-profiles module](server/modules/cloud-profiles/README.md): [contract](server/modules/cloud-profiles/domain/contract.ts), [sync.ts](server/modules/cloud-profiles/runtime/sync.ts), [service.ts](server/modules/cloud-profiles/runtime/service.ts), wired in [cloud-profiles-setup.ts](server/cloud-profiles-setup.ts); who may work on a Spec: [spec-ownership.ts](server/modules/specs/domain/spec-ownership.ts); client `client/src/features/cloud-profiles/` | [cloud-profiles module](server/modules/cloud-profiles/README.md) |
| Accounting and spending limits | [ai-invocations.ts](server/modules/accounting/runtime/ai-invocations.ts), [spending.ts](server/modules/accounting/runtime/spending.ts), [result-event.ts](server/modules/accounting/runtime/result-event.ts), [spend categories](server/modules/accounting/runtime/spend-categories.ts), [spending limits](server/modules/execution/domain/spend-caps.ts) (held on rails by the [supervisor](server/modules/harness/domain/supervisor.ts)), [spending routes](server/project-router-spending.ts), [integer allocation](server/util/distribute-int.ts) | [accounting module](server/modules/accounting/README.md), [cost audit](COST-ACCOUNTING-AUDIT.md) (finding IDs cited in code) |
| Browser and code exploration | [browser-capture-manager.ts](server/modules/browser/runtime/browser-capture-manager.ts), [browser-playwright.ts](server/modules/browser/runtime/browser-playwright.ts), [code-explorer-router.ts](server/modules/code/runtime/code-explorer-router.ts) | [browser performance](docs/internals/browser-capture-performance.md) |
| First run and sample project | [onboarding module](server/modules/onboarding/README.md), [catalog](server/modules/onboarding/catalog.ts), [client feature](client/src/features/onboarding/README.md), progressive disclosure ([disclosure module](server/modules/disclosure/README.md), [InterfaceLevelContext](client/src/context/InterfaceLevelContext.tsx), [ConceptHint](client/src/components/ConceptHint.tsx)) | [API](docs/internals/api-reference.md) |
| Frontend shell and state | [App.tsx](client/src/App.tsx), [useDesktop](client/src/hooks/useDesktop.tsx), [API](client/src/lib/api.ts), [project cache](client/src/hooks/useProjectCache.ts), [native surfaces](client/src/components/ui/surface.tsx), [surface_windows.rs](src-tauri/src/surface_windows.rs) | [native windows](docs/internals/native-window-surfaces.md), [modal standard](docs/internals/modal-standard.md), [status vocabulary](DESIGN.md#status-vocabulary) |
| Jira | [Jira sync](server/jira/jira-sync-manager.ts), [Jira client](server/jira/jira-client.ts), [IntegrationsPage](client/src/features/integrations/pages/IntegrationsPage.tsx) | [configuration](docs/internals/configuration.md) |
| Local engines and MCP | [local runner](local-runner/src/runner.ts), [MCP bridge](mcp-bridge/src/bridge.ts), [MCP server](server/mcp/index.ts), [MCP v2 tools](server/mcp/v2/README.md) | [MCP v2](docs/internals/mcp-v2.md), [local runner](docs/internals/local-agent-runner.md) |
| Packaging and native shell | [Tauri manifest](src-tauri/Cargo.toml), [build-sidecar](scripts/build-sidecar.mjs), [package checks](scripts/check-package.mjs), [CI](.github/workflows/ci.yml) | [operations](docs/internals/operations-runbook.md), [Windows](docs/platforms/windows.md), [Core updates](docs/internals/core-runtime-updates.md) |

## Design rules

- Prefer a modular monolith organized by business capability. New bounded modules
  use `server/modules/<capability>/`; do not move legacy files solely for symmetry.
- Use a core's public `index.ts` or a focused public subpath declared in the
  [server](server/modules/boundaries.json) / [frontend](client/src/features/boundaries.json)
  boundary manifests. Avoid eager barrels that initialize unrelated adapters.
  Composition roots wire infrastructure; do not add undeclared cross-feature imports.
- Keep domain rules pure. Application code depends on narrow, use-case-owned ports.
  Express, SQLite, filesystem/process access and provider transports belong in adapters
  or explicitly effectful runtime coordinators.
- Apply SOLID where a responsibility or substitution boundary is real. Prefer
  composition and functions; avoid generic repositories, base managers, service
  locators, DI containers and interfaces that merely duplicate every class method.
- Preserve transactional and lifecycle ownership when splitting code. Moving a
  transaction across module boundaries requires rollback/recovery tests.
- Reuse existing provider strategies, injected executors and Git abstractions.
  Verify capability and failure contracts before adding a provider-specific branch.
- Add a module dependency rule with the extraction; see [architecture tests](server/modules/architecture.test.ts).
  For module additions, update the public API, reviewed boundary manifest, module README
  and source map. Do not regenerate a manifest to bypass the fixed core rules.

## Behavior that must remain intact

- Each project owns its connection and runtime state. No global mutable cache may
  leak project data. Bind dependencies at composition time.
- Desktop `/api` routes mount before `/api/projects` routes. Preserve overlapping
  route precedence, response shapes and WebSocket event contracts.
- Frontend API calls use `getApiBase()`. Project switching must retain cached data
  while refreshing; include `activeProjectId` in effects and filter WS messages
  using the current project ref, not a stale closure.
- A Spec's criteria change only through recorded amendments; identifiers are never
  reused. What only the person decides (agreeing to an Intent, taking it back, amending)
  a mission agent passes on with the words they wrote, and the host looks for those words
  ([person-words.ts](server/person-words.ts)). Specrails writes nothing of its own inside a
  Spec's checkout.
- Every state move of a Spec, from the screen, its agent, the supervisor or MCP,
  goes through the same effects (Jira, webhooks, processes). The supervisor keeps
  its state in the Spec's folder so a restart loses nothing.
- Keep cancellation, settlement, outbox effects and restart replay idempotent. Test
  failure paths as well as success.
- Preserve provider-reported usage and missing-value semantics. Keep estimates
  distinguishable from billed cost; share [integer allocation](server/util/distribute-int.ts).
- Append database migrations; never renumber or rewrite shipped migrations.
  Preserve WAL settings, secure file permissions and transaction scope.
- App settings are a modal surface (a native window in the desktop app, see
  [native windows](docs/internals/native-window-surfaces.md)). Modals follow the
  [modal standard](docs/internals/modal-standard.md). Follow existing i18n and theme
  conventions when changing visible UI.

## Verification

Root and `client/` have separate dependency trees. Use `npm ci` in each when needed.
Inspect [root scripts](package.json), [client scripts](client/package.json) and
[CONTRIBUTING.md](CONTRIBUTING.md) for setup; prefer repository commands.

| Change | Checks |
| --- | --- |
| TypeScript source | `npm run typecheck` (includes unused locals/imports) |
| Module/core rules | `npx vitest run server/modules` and affected integration suites |
| Server feature | `npx vitest run server/modules/<capability>` plus affected route/lifecycle tests |
| React feature | `npm run test --prefix client -- <test-path>` |
| Scripts, bundling | `npm run test:scripts`, `npm run build`, `npm run check:package` |
| Provider/Core integration | `npm run check-core-compat` plus provider/runtime contract tests |
| Broad refactor | Root and client `test:coverage`, typecheck, build and package checks |
| Source removal | `npm run audit:source`; inspect tests, demo, scripts, dynamic loading and external contracts before deletion |
| Capability dependencies | `npm run audit:architecture`; review manifest changes |
| File moves/additions | `npm run docs:source-map`; check imports and references |

Coverage thresholds are enforced in [root](vitest.config.ts) and
[client](client/vitest.config.ts) configuration. Never lower them to pass a change.
Keep tests for live behavior; remove tests only when their exclusive production
implementation is proven unused. Rust/native changes also need relevant Cargo
and platform smoke checks from [CI](.github/workflows/ci.yml).

## Finish the change

Update the narrowest relevant guide and module README, not this file with a
feature diary. Report what changed, validation, and unresolved limitations.
Separate unrelated/generated changes from source edits. Preserve user work.

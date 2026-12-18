# Working on specrails-desktop

## Start with the smallest useful context

Specrails Desktop is a local Tauri application with a React UI and a Node server
that orchestrates projects, agents, jobs, loops and PR delivery. Keep changes
scoped to the feature and preserve project isolation and recovery semantics.

1. Inspect `git status --short`, the affected entry point and its nearest tests.
2. Read the relevant row below, then the referenced source. Use `rg` to find
   consumers before changing a contract. Do not load all reference documents.
3. For module design, read [the architecture decision](docs/internals/modular-architecture.md)
   and [source boundaries](docs/internals/source-architecture.md).
4. Start from the [server module guide](server/modules/README.md),
   [frontend feature guide](client/src/features/README.md) or [CLI guide](cli/README.md).
   For an unfamiliar path, search [the generated source map](docs/internals/source-map.md).
   It links source/build files and nearby tests. It is a lookup index, not required context.
5. Treat [historical notes](docs/internals/legacy-implementation-notes.md) as optional
   feature background; verify their claims against current code and tests.

## Locate the feature

| Concern | Entry points and contracts | Focused reference |
| --- | --- | --- |
| Startup and composition | [server/index.ts](server/index.ts), [project-registry.ts](server/project-registry.ts) (per-capability wiring in `server/project-context-*.ts`), [project-router.ts](server/project-router.ts) and [desktop-router.ts](server/desktop-router.ts) (sub-routers in `project-router-*.ts` / `desktop-router-*.ts`) | [architecture](docs/internals/architecture.md), [API](docs/internals/api-reference.md) |
| Project settings module | [public API](server/modules/project-settings/index.ts), [domain](server/modules/project-settings/domain.ts), [port](server/modules/project-settings/ports.ts), [use cases](server/modules/project-settings/application.ts), [HTTP](server/modules/project-settings/adapters/http.ts), [SQLite](server/modules/project-settings/adapters/sqlite.ts) | [module guide](server/modules/project-settings/README.md), [architecture tests](server/modules/architecture.test.ts) |
| Persistence and migrations | [db facade](server/db.ts), [connection](server/db/connection.ts), [migrations](server/db/migrations.ts), [jobs](server/db/jobs.ts), [desktop DB](server/desktop-db.ts) | [source boundaries](docs/internals/source-architecture.md), [DB tests](server/db.test.ts) |
| Queue, cancellation, recovery | [execution core](server/modules/execution/README.md), [queue-manager.ts](server/modules/execution/runtime/queue-manager.ts) (stages in `job-*.ts`, `queue-*.ts`), [interactive-job-session.ts](server/modules/execution/runtime/interactive-job-session.ts), [spawn-lifecycle.ts](server/modules/execution/runtime/spawn-lifecycle.ts) | [interactive jobs](docs/internals/interactive-jobs.md), [startup recovery](docs/internals/startup-recovery-audit.md) |
| Loop execution | [loop-run-manager.ts](server/modules/loops/runtime/loop-run-manager.ts) (admit/launch/execute/settle in `loop-run-*.ts`, nodes in `loop-node-*.ts`), [loop-executors.ts](server/modules/loops/runtime/loop-executors.ts), [loop-graph.ts](server/modules/loops/runtime/loop-graph.ts), [loop-runs-store.ts](server/modules/loops/runtime/loop-runs-store.ts) | [loop logs](docs/internals/loop-step-log-explorer.md), [companion contract](docs/internals/companion-rails-as-loops-contract.md) |
| Rails and PR decisions | [delivery policy](server/modules/delivery/README.md), [rails-router.ts](server/modules/delivery/runtime/rails-router.ts) (`rails-*-http.ts`), [rail-isolated-launch.ts](server/modules/delivery/runtime/rail-isolated-launch.ts) (`rail-launch-*.ts`, `rail-isolated-*.ts`), [rail-pr-decision.ts](server/modules/delivery/runtime/rail-pr-decision.ts), [rail-merge-orchestrator.ts](server/modules/delivery/runtime/rail-merge-orchestrator.ts) | [safe PR flow](docs/internals/safe-pr-review-flow.md), [review packet](docs/internals/review-packet.md) |
| AI providers and runtime | [provider contract](server/providers/types.ts), [registry](server/providers/registry.ts), [runtime bridge](server/modules/agent-runtime/runtime/agent-runtime-bridge.ts), [runtime settings](server/modules/agent-runtime/runtime/agent-runtime-settings.ts) | [adding providers](docs/internals/adding-a-provider.md), [programmatic runtime](docs/internals/programmatic-agent-runtime.md) |
| Chats and missions | [conversation core](server/modules/conversations/README.md), [chat-manager.ts](server/modules/conversations/runtime/chat-manager.ts), [agent-chat-manager.ts](server/modules/missions/runtime/agent-chat-manager.ts), [AgentChatContext](client/src/features/missions/context/AgentChatContext.tsx) (hooks in `context/agent-chat/`) | [mission rail cards](docs/internals/mission-rail-cards.md), [MCP mission audit](docs/internals/mcp-mission-audit.md) |
| Intent mode | [intent artifact](server/modules/specs/domain/intent.ts), [intent card](client/src/features/missions/components/AgentIntentDraftCard.tsx), [intent.md](server/modules/delivery/runtime/intent-materialization.ts), [intent module](server/modules/intent/README.md), [domain](server/modules/intent/domain.ts), [use cases](server/modules/intent/application.ts), [bindings](server/modules/intent/adapters/bindings.ts), [hand-off contract](server/modules/delivery/runtime/flow-worktree-handoff.ts), [IntentTurnContext](server/modules/missions/runtime/flow-turn-context.ts), [client feature](client/src/features/intent/README.md), [missions extension seam](client/src/features/missions/context/MissionExtensionsContext.tsx) | [Intent mode](docs/internals/intent-mode.md) |
| Core agent sessions | [agent-sessions module](server/modules/agent-sessions/README.md), [session-host-registry.ts](server/modules/agent-sessions/runtime/session-host-registry.ts), [mission-core-sessions.ts](server/modules/missions/runtime/mission-core-sessions.ts), [mission-session-projector.ts](server/modules/missions/runtime/mission-session-projector.ts), [MissionSessionsContext](client/src/features/missions/context/MissionSessionsContext.tsx) | [agent sessions](docs/internals/agent-sessions.md), [configuration](docs/internals/configuration.md) |
| Specs, tickets, project builder | [ticket-store.ts](server/modules/specs/runtime/ticket-store.ts), [project-router-tickets.ts](server/project-router-tickets.ts) (`project-router-tickets-*.ts`), [milestone-chain.ts](server/modules/builder/runtime/milestone-chain.ts), [DashboardPage](client/src/features/dashboard/pages/DashboardPage.tsx) (board hooks in `dashboard/hooks/`) | [project builder](docs/internals/project-builder.md), [spec addenda](docs/internals/spec-addenda.md) |
| Agent actions audit | [audit module](server/modules/audit/README.md), [domain](server/modules/audit/domain.ts), [batched writer](server/modules/audit/application.ts), [runtime](server/modules/audit/adapters/runtime.ts) | [agent actions audit](docs/internals/agent-actions-audit.md) |
| The person's own CLI setup (Claude Code / Codex) | [user-environment module](server/modules/user-environment/README.md) (inventory, carrying into mission cwds and Intent worktrees), `ProviderAdapter.userEnvironment` in [provider contract](server/providers/types.ts), `applyUserScopeOverlay` in [worktree-overlay.ts](server/worktree-overlay.ts) | [user environment](docs/internals/user-environment.md) |
| Agent policy and restart continuity | [agent-policy module](server/modules/agent-policy/README.md) (PreToolUse hook, rules shared with [git-guardrails.ts](server/git-guardrails.ts)), [continuity module](server/modules/continuity/README.md), [client continuity](client/src/features/continuity/README.md), [update card](client/src/hooks/useDesktopUpdateNotifier.tsx) | [agent policy and continuity](docs/internals/agent-policy-and-continuity.md) |
| Failure recovery | [recovery module](server/modules/recovery/README.md), [domain](server/modules/recovery/domain.ts), [SQLite read](server/modules/recovery/adapters/sqlite.ts), [AI analysis](server/modules/recovery/analysis.ts), [client card](client/src/features/recovery/README.md), [FailureDiagnosisCard](client/src/features/recovery/components/FailureDiagnosisCard.tsx) | [programmatic runtime](docs/internals/programmatic-agent-runtime.md), [API](docs/internals/api-reference.md#failure-diagnosis) |
| Server recovery and problem reports | [sidecar_supervisor.rs](src-tauri/src/sidecar_supervisor.rs) (relaunch + breaker + crash markers, wired in [lib.rs](src-tauri/src/lib.rs)), [diagnostics module](server/modules/diagnostics/README.md) (stall probe, crash notices, report ZIP), [client feature](client/src/features/diagnostics/README.md) | [server recovery](docs/internals/server-recovery-and-diagnostics.md) |
| Accounting and telemetry | [ai-invocations.ts](server/modules/accounting/runtime/ai-invocations.ts), [spending.ts](server/modules/accounting/runtime/spending.ts), [result-event.ts](server/modules/accounting/runtime/result-event.ts), [spend categories](server/modules/accounting/runtime/spend-categories.ts), [integer allocation](server/util/distribute-int.ts) | [accounting module](server/modules/accounting/README.md), [analytics guide](docs/guide/en/insights/1-analytics-and-cost-tracking.md), [cost audit](COST-ACCOUNTING-AUDIT.md) (finding IDs cited in code) |
| Browser and code exploration | [browser-capture-manager.ts](server/modules/browser/runtime/browser-capture-manager.ts), [browser-playwright.ts](server/modules/browser/runtime/browser-playwright.ts), [code-explorer-router.ts](server/modules/code/runtime/code-explorer-router.ts) | [browser performance](docs/internals/browser-capture-performance.md), [login popups](docs/internals/browser-login-popups.md), [file stories](docs/internals/code-explorer-story.md) |
| First run and sample project | [onboarding module](server/modules/onboarding/README.md), [catalog](server/modules/onboarding/catalog.ts), [client feature](client/src/features/onboarding/README.md), [SampleGuide](client/src/features/onboarding/components/SampleGuide.tsx), progressive disclosure ([disclosure module](server/modules/disclosure/README.md), [InterfaceLevelContext](client/src/context/InterfaceLevelContext.tsx), [ConceptHint](client/src/components/ConceptHint.tsx)) | [onboarding guide](docs/guide/en/getting-started/3-try-the-sample-project.md), [API](docs/internals/api-reference.md) |
| Frontend shell and state | [App.tsx](client/src/App.tsx), [useDesktop](client/src/hooks/useDesktop.tsx), [API](client/src/lib/api.ts), [project cache](client/src/hooks/useProjectCache.ts), [native surfaces](client/src/components/ui/surface.tsx), [surface_windows.rs](src-tauri/src/surface_windows.rs) | [native windows](docs/internals/native-window-surfaces.md), [modal standard](docs/internals/modal-standard.md), [visual design](docs/internals/visual-design-audit.md), [status vocabulary](DESIGN.md#status-vocabulary) |
| Jira and integrations | [Jira sync](server/jira/jira-sync-manager.ts), [Jira client](server/jira/jira-client.ts), [IntegrationsPage](client/src/features/integrations/pages/IntegrationsPage.tsx) | [configuration](docs/internals/configuration.md) |
| Local engines and MCP | [local runner](local-runner/src/runner.ts), [MCP bridge](mcp-bridge/src/bridge.ts), [MCP tools](server/mcp/index.ts), [envelope](server/mcp/tools/envelope.ts) | [MCP envelope](docs/internals/mcp-response-envelope.md), [local runner](docs/internals/local-agent-runner.md), [runtime evaluation](docs/internals/agent-runtime-framework-evaluation.md) |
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

- Each project owns its connection, queue and runtime state. No global mutable
  cache may leak project data. Bind dependencies at composition time.
- Desktop `/api` routes mount before `/api/projects` routes. Preserve overlapping
  route precedence, response shapes and WebSocket event contracts.
- Frontend API calls use `getApiBase()`. Project switching must retain cached data
  while refreshing; include `activeProjectId` in effects and filter WS messages
  using the current project ref, not a stale closure.
- Keep spawn reservation, cancellation, terminal settlement, ticket ownership,
  outbox effects and restart replay idempotent. Test failure paths as well as success.
- Preserve provider-reported usage and missing-value semantics. Keep estimates
  distinguishable from billed cost; share [integer allocation](server/util/distribute-int.ts).
- Append database migrations; never renumber or rewrite shipped migrations.
  Preserve WAL settings, secure file permissions and transaction scope.
- App settings are a modal surface (a native window in the desktop app, see
  [native windows](docs/internals/native-window-surfaces.md)); project settings are a route (Agent Mode, which has
  no routed dashboard, opens the same sections in `ProjectSettingsDialog`).
  Modals follow the [modal standard](docs/internals/modal-standard.md). Follow existing i18n
  and theme conventions when changing visible UI.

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
For an existing OpenSpec change, follow its artifacts and the
[OpenSpec workflow](docs/internals/openspec-workflow.md).

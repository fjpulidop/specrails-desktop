# rails

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/LaunchAllDialog.tsx](components/LaunchAllDialog.tsx)
- [components/MoveToRailPopover.tsx](components/MoveToRailPopover.tsx)
- [components/RailControls.tsx](components/RailControls.tsx)
- [components/RailTargetPrSelector.tsx](components/RailTargetPrSelector.tsx)
- [components/RailsBoard.tsx](components/RailsBoard.tsx)
- [components/SpecRailsList.tsx](components/SpecRailsList.tsx)
- [context/RailMetricsContext.tsx](context/RailMetricsContext.tsx)
- [lib/rail-id.ts](lib/rail-id.ts)
- [lib/rail-launch-draft.ts](lib/rail-launch-draft.ts)
- [lib/rail-launch-intents.ts](lib/rail-launch-intents.ts)
- [lib/rail-loops.ts](lib/rail-loops.ts)
- [lib/worktree-progress.ts](lib/worktree-progress.ts)

## Feature dependencies

- [agents](../agents/README.md)
- [analytics](../analytics/README.md)
- [browser](../browser/README.md)
- [delivery](../delivery/README.md)
- [jobs](../jobs/README.md)
- [loops](../loops/README.md)
- [missions](../missions/README.md)
- [projects](../projects/README.md)
- [provider-quota](../provider-quota/README.md)
- [providers](../providers/README.md)
- [settings](../settings/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/rails`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## Loop picker and retired built-ins

`lib/rail-loops.ts` offers Implement as the only built-in (`FACTORY_RAIL_LOOPS`) plus the user's
published spec-driven custom loops. Freestyle and SDD Quick (OpenSpec) are gallery templates: they
appear in the picker only after the user adds and publishes a copy. A persisted pick on a retired
id (`factory:freestyle`, `factory:sdd-quick-openspec`, `factory:openspec`, `factory:revision`) and a
persisted `freestyle` mode are read as Implement (`migratedRailLoopId`, `deriveRailMode`,
DashboardPage `toRailMode`); a stale triage recommendation of a retired loop is never preselected.
There is no Freestyle confirmation dialog or per-rail Freestyle model any more.

**Prepared run worktrees.** While [`LaunchAllDialog`](components/LaunchAllDialog.tsx) is open it asks the
server to prepare up to three run worktrees ([`lib/worktree-preparation.ts`](lib/worktree-preparation.ts),
`POST /rails/worktree-preparation`); cancelling or dismissing it releases them. Both calls are advisory and
never block the launch. See [delivery › Faster run worktrees](../../../../server/modules/delivery/README.md#faster-run-worktrees).

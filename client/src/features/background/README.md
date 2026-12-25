# background

Processes and machine resources: a mission's background processes (chip, panel, logs, history),
the mission resources popover, the app-wide resources footer in the status bar (CPU, memory, ports
of the Specs' checkouts, execution slots, simulator/emulator devices).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/AppResourcesFooter.tsx](components/AppResourcesFooter.tsx)
- [components/BackgroundProcessChip.tsx](components/BackgroundProcessChip.tsx)
- [components/BackgroundProcessHistoryModal.tsx](components/BackgroundProcessHistoryModal.tsx)
- [components/BackgroundProcessLogsModal.tsx](components/BackgroundProcessLogsModal.tsx)
- [components/BackgroundProcessesPanel.tsx](components/BackgroundProcessesPanel.tsx)
- [components/MissionResourcesPanel.tsx](components/MissionResourcesPanel.tsx)
- [context/BackgroundProcessesContext.tsx](context/BackgroundProcessesContext.tsx)
- [hooks/useMissionResourceHistory.ts](hooks/useMissionResourceHistory.ts)
- [lib/app-resources-api.ts](lib/app-resources-api.ts)
- [lib/background-processes-api.ts](lib/background-processes-api.ts)
- [lib/mission-resources-api.ts](lib/mission-resources-api.ts)

## Feature dependencies

- [diagnostics](../diagnostics/README.md)
- [missions](../missions/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/background`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## A mission's processes

`BackgroundProcessesProvider` keeps the processes of the mission in scope
(`useAgentChat().active`). The app mounts one for the main pane, and each split
pane mounts its own inside its chat provider, so every composer shows its own
mission's processes. Each provider registers its own WebSocket handler.

## Mission resources history

`useMissionResourceHistory` reads live totals and persisted `history` from the
project-scoped resources endpoint while the popover is open. Sampling and SQLite
retention belong to the server recorder, so closing the popover or reloading the
client does not interrupt collection during an active mission turn. The hook
ignores responses from a previously selected project or mission.

## App-wide resources

`AppResourcesFooter` (status bar, after the provider quota footer) reads
`GET /api/resources` through `useAppResources`. Its button is available as soon as
the status bar renders and shows the work-process count when measured. It fetches once on mount, every 30 s for the
trigger summary (skipped while the window is hidden) and every 3 s while the popover
is open. The popover shows CPU, memory and process totals, a memory trend from the
server's in-memory history, memory split by source and expandable rows per source.
While the popover is open, `useSpecPorts` also reads `GET /api/resources/ports` every 5 s
and `SpecPortsSection` lists the ports served from the Specs' checkouts: port, Spec ·
project, process and how it was attributed (working folder or command line). A foreign
process listening inside a checkout's assigned block is flagged with the warning lamp
(AlertTriangle): that build's server would fail with "address already in use".

The same popover shows Core's execution slots (`ExecutionSlotsSection`, `GET /api/execution-slots`,
the `slots.state` broadcast: a holder can be released after a confirmation, stale entries cleaned up) and, for a
simulator or emulator holding runaway memory, `MemoryNotice` / `DeviceActions` with *Shut down*.

## Spec checkouts on disk

A Spec's checkout is taken off the disk by the server a day after the Spec is closed or
discarded (`server/modules/harness/runtime/checkout-release.ts`): what nobody committed goes
to a branch of its own first, and restoring the Spec mounts the checkout again on its branch.
No screen lists checkouts.

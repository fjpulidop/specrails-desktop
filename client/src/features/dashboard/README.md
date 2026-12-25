# dashboard

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [pages/DashboardPage.tsx](pages/DashboardPage.tsx)

## Feature dependencies

- [cloud-profiles](../cloud-profiles/README.md)
- [integrations](../integrations/README.md)
- [rails](../rails/README.md)
- [settings](../settings/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/dashboard`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## Board structure

[DashboardPage](pages/DashboardPage.tsx) is Board mode: the Specs board ([specs](../specs/README.md)
`SpecsBoard`) on the left and the rails ([rails](../rails/README.md) `SpecRailsList`) on the right,
split by [DashboardSplitter](components/DashboardSplitter.tsx) (width per project,
[useDashboardSplit](hooks/useDashboardSplit.ts)). The page composes focused hooks in [hooks/](hooks/):

- [useBoardSpecColumns](hooks/useBoardSpecColumns.ts): the lists of open and closed Specs, labels and the ticket map.
- [useSpecOrder](hooks/useSpecOrder.ts) and [lib/spec-order.ts](lib/spec-order.ts): the drag order, per project in
  `localStorage` (best-effort).
- [useBoardViewPrefs](hooks/useBoardViewPrefs.ts): sort and view tier per project.
- [useBoardDnd](hooks/useBoardDnd.ts), [BoardDragOverlay](components/BoardDragOverlay.tsx) and
  [lib/dashboard-dnd.ts](lib/dashboard-dnd.ts): drag and drop between the open Specs and the closed ones; what a card's Spec does not allow is said and moves nothing.
- [useSpecBulkActions](hooks/useSpecBulkActions.tsx): the board's bulk handlers (status, Jira move, label, priority,
  delete), each through the single-Spec handler with one grouped Undo. Nothing is launched in bulk: a Spec is
  launched from its own panel or as part of a chain.
- [useSpecDetailPlace](hooks/useSpecDetailPlace.ts) and [BoardSpecDetailModal](components/BoardSpecDetailModal.tsx):
  the spec modal as the `?spec=<id>` place; the page claims the modal host (`claimSpecHost`).
- [useBoardPalette](hooks/useBoardPalette.ts): the `board` ⌘K surface (status moves through the same handlers), without the Specs another computer builds.

A rail row opens the Spec's conversation; one without a conversation opens the spec modal. Keep new board
behaviour in the hook that owns that state instead of growing the page.

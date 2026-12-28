# rails

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/SpecRailsList.tsx](components/SpecRailsList.tsx)

## Feature dependencies

- [cloud-profiles](../cloud-profiles/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/rails`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

## The rails list

A rail is a Spec built alone: the agent works with nobody present until it delivers or a rule
stops it. [`SpecRailsList`](components/SpecRailsList.tsx) is the right half of Board mode: the
project's chains first (`ChainCard` from [specs](../specs/README.md), launched and held there),
then one row per Spec on a rail with its standing, criteria proven, time worked against its limit,
spend and the supervisor's last line (or the rule that stopped it). A banner says when a spending
limit is used up and the rails wait for it.

- **Two tabs.** Active is all of the above. Archived ([`ArchivedRails`](components/ArchivedRails.tsx), read by
  [`useArchivedRails`](hooks/useArchivedRails.ts) from `GET /spec-rails/archived`) is what was completed or cancelled. The server
  decides what is over (`server/modules/specs/domain/rail-archive.ts`); nothing is archived by hand.
- **Data.** [`useSpecRails`](hooks/useSpecRails.ts) reads `GET /spec-rails` through `specApi.rails`
  (`rails`, `capacity`, `limitSpent`), again on every `spec_record_updated` frame of the project and every
  `RAILS_REFRESH_MS` while a rail still moves (time and spend change without a frame). Rows are
  `RailRow` from `specs/lib/spec-record.ts`; words come from `specs/components/spec-panel/spec-words.ts`.
- **A row opens the Spec's conversation** (`requestOpenMission`): writing there is how the person steps
  in. A Spec without a conversation opens through `onOpenSpec`.
- Rows never launch, stop or change rules: a Spec goes on a rail from its panel's launch dialog
  (`SpecLaunchDialog`), a chain from its card (`ChainLaunchDialog`).

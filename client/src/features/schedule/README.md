# schedule

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/LaunchCheck.tsx](components/LaunchCheck.tsx)
- [components/MessageHint.tsx](components/MessageHint.tsx)
- [components/ScheduleBridge.tsx](components/ScheduleBridge.tsx)
- [components/ScheduleFenceCard.tsx](components/ScheduleFenceCard.tsx)
- [components/ScheduleRow.tsx](components/ScheduleRow.tsx)
- [components/ScheduleSelected.tsx](components/ScheduleSelected.tsx)
- [components/ScheduledMark.tsx](components/ScheduledMark.tsx)
- [components/SpecHourLine.tsx](components/SpecHourLine.tsx)
- [components/WhenChoice.tsx](components/WhenChoice.tsx)
- [hooks/useSchedule.ts](hooks/useSchedule.ts)
- [lib/hours.ts](lib/hours.ts)
- [lib/money.ts](lib/money.ts)
- [lib/places.ts](lib/places.ts)
- [lib/said.ts](lib/said.ts)
- [lib/schedule-api.ts](lib/schedule-api.ts)
- [lib/view.ts](lib/view.ts)
- [lib/when.ts](lib/when.ts)
- [pages/SchedulePage.tsx](pages/SchedulePage.tsx)

## Feature dependencies

- [cloud-profiles](../cloud-profiles/README.md)
- [missions](../missions/README.md)
- [providers](../providers/README.md)
- [specs](../specs/README.md)
- [terminals](../terminals/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/schedule`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

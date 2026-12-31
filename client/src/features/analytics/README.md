# analytics

Spend and usage: the project analytics page ([AnalyticsPage](pages/AnalyticsPage.tsx), project
`/spending` and `/invocations`, refreshed on `spending.invalidated`), the all-projects page
([DesktopAnalyticsPage](pages/DesktopAnalyticsPage.tsx), `/api/analytics`) and the budget panel
that sets the spending limits.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/CostValue.tsx](components/CostValue.tsx)
- [lib/format.ts](lib/format.ts)
- [pages/AnalyticsPage.tsx](pages/AnalyticsPage.tsx)
- [pages/DesktopAnalyticsPage.tsx](pages/DesktopAnalyticsPage.tsx)
- [types/spending.ts](types/spending.ts)

## Feature dependencies

- [providers](../providers/README.md)
- [settings](../settings/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Several computers

In a project shared through a cloud profile the server adds `elsewhere` to its answer: what the person's other computers
spent in the same period. [lib/elsewhere.ts](lib/elsewhere.ts) (pure) adds it into the same response shape, so every card shows
the total of all of them without knowing about it; [SpendByComputer](components/SpendByComputer.tsx) says how much is of each one
and has the control to see only this one (`?computers=here`, kept like the other filters). What is told call by call
(Specs, conversations, scatter, the calls) is of this computer and the page says so. Without `elsewhere` nothing of
this is shown. The usage popover (`TodaySpend`) follows the same rule. The limits count only this computer, and
say so when another one can spend too (`onlyThisComputer`).

## Budget panel

[BudgetCard](components/BudgetCard.tsx) (project analytics page and the Desktop overlay) shows spend against the daily,
weekly and monthly caps (project and app-wide), edits them, and shows the month-end projection (an estimate, labelled)
and the what-if pricer ([WhatIfPanel](components/WhatIfPanel.tsx)). Pure parsing and cent arithmetic live in
[lib/budget.ts](lib/budget.ts) (a cap is reached at the exact cent, caution from 80 %). A provider that is not
positively metered (`isMeteredBilled`) shows turns and plan limits instead of dollars, and nothing dollar-shaped
renders while the billing mode is unknown. `?panel=budget` scrolls to the panel; the inbox's *Raise limit*, Settings
and the command palette open it with `openBudgetPanel()` (`lib/app-settings-events.ts`). The spend it shows (and the
caps enforce) includes every agent turn: the turns pinned to the project for a project's caps, every turn for the
app-wide ones.

## All-projects analytics

[DesktopAnalyticsPage](pages/DesktopAnalyticsPage.tsx) counts app-ledger turns in every figure (KPIs, coverage,
timeline, per-project rows). Turns pinned to no loaded project form one "Without a project" row (`kind: 'app'`,
counted in agent turns). The category split reuses the project page's categories, colours (`useCategoryColors`) and
estimated hatching.

Run the adjacent tests with `npm run test --prefix client -- src/features/analytics`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

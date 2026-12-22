# subscription-usage

How much of each provider's subscription plan is used (Claude, Codex): the status-bar meters
([SubscriptionUsageFooter](components/SubscriptionUsageFooter.tsx)), their popover
([SubscriptionUsagePanel](components/SubscriptionUsagePanel.tsx)), Settings ▸ Subscription usage
([SubscriptionUsageSection](components/SubscriptionUsageSection.tsx)) and the enterprise spend meter. The server side is
[server/modules/subscription-usage](../../../../server/modules/subscription-usage/README.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/SubscriptionUsageFooter.tsx](components/SubscriptionUsageFooter.tsx)
- [components/SubscriptionUsagePanel.tsx](components/SubscriptionUsagePanel.tsx)
- [lib/store.ts](lib/store.ts)
- [lib/types.ts](lib/types.ts)

## Feature dependencies

- [provider-quota](../provider-quota/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- **One reading per provider** ([usage-meter](lib/usage-meter.ts)) feeds both the status bar and Settings, so they never
  disagree. It is the machine usage snapshot plus the provider-quota refusal: a provider that refused a turn reads as
  `rejected` until its limit lifts. No reading, no meter.
- **One store** ([store](lib/store.ts)): `GET /api/subscription-usage` while something is visible,
  `POST /api/subscription-usage/refresh` on demand (waiting for the provider's retry time), and the
  `subscription_usage.updated` push (relayed by `ProviderQuotaBridge`), which never fetches. A snapshot from a retired
  server instance is ignored; within one instance only a newer `revision` replaces the current one.
- Snapshots are validated ([types](lib/types.ts)); an invalid one is an error, never a partial meter.

Run the adjacent tests with `npm run test --prefix client -- src/features/subscription-usage`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

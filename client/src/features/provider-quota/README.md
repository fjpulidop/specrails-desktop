# provider-quota

Provider usage limits as a first-class signal in the UI: the client copy of the
machine's quota (kept live by `provider_quota.updated`, no polling), the
escalation announcements (≥80 %, ≥90 %, refused → attention category
`budget`) and the usage-limit card of missions (wait for the reset, or switch
the mission to another provider and continue).

Server side: [`server/modules/provider-quota`](../../../../server/modules/provider-quota/README.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Quota view parsing, warning thresholds, shared-quota rule | [lib/types.ts](lib/types.ts) |
| Live store (one read, then server pushes) | [lib/quota-store.ts](lib/quota-store.ts), [ProviderQuotaBridge](components/ProviderQuotaBridge.tsx) |
| Which changes are announced | [lib/quota-attention.ts](lib/quota-attention.ts) |
| Reset times | [lib/format-reset.ts](lib/format-reset.ts) |
| Mission stopped at a limit (wait, or switch provider and continue) | [lib/usage-limit-row.ts](lib/usage-limit-row.ts), [MissionUsageLimitCard](components/MissionUsageLimitCard.tsx) |

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/MissionUsageLimitCard.tsx](components/MissionUsageLimitCard.tsx)
- [components/ProviderQuotaBridge.tsx](components/ProviderQuotaBridge.tsx)
- [lib/labels.ts](lib/labels.ts)
- [lib/types.ts](lib/types.ts)
- [lib/usage-limit-row.ts](lib/usage-limit-row.ts)
- [lib/useProviderQuota.ts](lib/useProviderQuota.ts)

## Feature dependencies

- [subscription-usage](../subscription-usage/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

Run the adjacent tests with `npm run test --prefix client -- src/features/provider-quota`.

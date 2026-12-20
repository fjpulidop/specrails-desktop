# providers

The client's view of the AI providers: which ones are detected on the machine
([useProviderDetection](hooks/useProviderDetection.ts), `GET /api/providers/detected`, kept current by the
`providers.detected_changed` broadcast), which ones the registry offers to a selector without a project
([useAvailableProviders](hooks/useAvailableProviders.ts), `GET /api/available-providers`), the models each
offers ([provider-models](lib/provider-models.ts)), capability guards ([provider-capabilities](lib/provider-capabilities.ts))
and custom model aliases ([model-alias](lib/model-alias.ts), [CustomModelAliasInput](components/CustomModelAliasInput.tsx)).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/CustomModelAliasInput.tsx](components/CustomModelAliasInput.tsx)
- [hooks/useAvailableProviders.ts](hooks/useAvailableProviders.ts)
- [hooks/useProviderDetection.ts](hooks/useProviderDetection.ts)
- [lib/provider-capabilities.ts](lib/provider-capabilities.ts)
- [lib/provider-models.ts](lib/provider-models.ts)

## Feature dependencies

No direct feature dependencies.

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- `lib/provider-models.ts` mirrors the server's catalogs (`server/modules/specs/runtime/spec-models.ts`) exactly; the
  server refuses a model it does not know with a 400. Change both together. The first entry of each list is that
  provider's default.
- Provider ids are open strings: the server's provider registry owns the set. Guards in `provider-capabilities.ts`
  are pure and safe in any render or test.
- A custom alias is passed as a CLI argument value, never through a shell; `model-alias.ts` keeps its first character
  alphanumeric so it can never read as a flag.

Run the adjacent tests with `npm run test --prefix client -- src/features/providers`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

# integrations

The Jira integration's client: connecting a project ([JiraConnectWizard](components/jira/JiraConnectWizard.tsx),
[JiraConnectedCard](components/jira/JiraConnectedCard.tsx), [useJiraConnection](hooks/useJiraConnection.ts)), a
Spec's Jira details in the Spec panel ([JiraSpecDetailsPanel](components/jira/JiraSpecDetailsPanel.tsx)), the
outbox of writes ([JiraOutboxPanel](components/jira/JiraOutboxPanel.tsx)), and discarding a Spec with its issue
moved to the configured status ([DiscardSpecDialog](components/jira/DiscardSpecDialog.tsx),
[JiraDiscardContext](context/JiraDiscardContext.tsx)). It also holds the signaling codec of the web Companion
pairing ([companion-signal](lib/companion-signal.ts)), used by Settings.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/jira/DiscardSpecDialog.tsx](components/jira/DiscardSpecDialog.tsx)
- [components/jira/JiraConnectWizard.tsx](components/jira/JiraConnectWizard.tsx)
- [components/jira/JiraConnectedCard.tsx](components/jira/JiraConnectedCard.tsx)
- [components/jira/JiraSpecDetailsPanel.tsx](components/jira/JiraSpecDetailsPanel.tsx)
- [context/JiraDiscardContext.tsx](context/JiraDiscardContext.tsx)
- [hooks/useJiraConnection.ts](hooks/useJiraConnection.ts)
- [lib/companion-signal.ts](lib/companion-signal.ts)
- [lib/jira-api.ts](lib/jira-api.ts)
- [pages/IntegrationsPage.tsx](pages/IntegrationsPage.tsx)

## Feature dependencies

No direct feature dependencies.

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- [lib/jira-api.ts](lib/jira-api.ts) is the only client of the project's `/jira/*` routes. It uses `getApiBase()`
  (the active project) unless a caller passes an explicit `/api/projects/<id>` base, as the Plugins page's Jira
  panel does.
- The Jira panel lives on the Plugins page; `/integrations` ([IntegrationsPage](pages/IntegrationsPage.tsx)) only
  redirects to `/plugins`.
- `JiraDiscardContext` fetches the connection once for the specs board, so each card's context menu can offer
  *Move to <status>* without a fetch per card; outside the provider the hook returns null.
- `companion-signal` must stay byte-compatible with the Companion's `SignalCodec`.

Run the adjacent tests with `npm run test --prefix client -- src/features/integrations`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

# user-environment

The person's own Claude Code / Codex setup in Specrails, read-only and discreet:
one summary line ("Using your Claude Code setup: 4 MCP servers, 12 skills,
3 hooks · your Codex setup: …"), expandable for names, how each provider gets
it (carried, native, off), what Specrails sets on purpose instead, and the one
switch (carry my Claude Code setup into Specrails sessions). Shown on the
Welcome screen and in Project settings ▸ Agent instructions; nowhere else.
Server side: [server/modules/user-environment](../../../../server/modules/user-environment/README.md),
design and audit: [user environment](../../../../docs/internals/user-environment.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/UserEnvironmentSummary.tsx](components/UserEnvironmentSummary.tsx)

## Feature dependencies

No direct feature dependencies.

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Files

| File | What |
| --- | --- |
| [lib/user-environment-api.ts](lib/user-environment-api.ts) | `GET/PATCH /api/user-environment`, tolerant parsing |
| [components/UserEnvironmentSummary.tsx](components/UserEnvironmentSummary.tsx) | The line, its details and the switch; renders nothing until something is found |

## Verify a change

```bash
npm run test --prefix client -- src/features/user-environment
```

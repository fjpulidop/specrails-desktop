# project-rules

Project rules inventory. Core's `rules inventory` command writes
`.specrails/rules.json`: the gates the project already runs and every written
rule of CLAUDE.md / AGENTS.md / CONTRIBUTING classified as `enforcedBy`,
`automatable` (with a `proposedCheck`), `humanOnly` or `unclassified`. Desktop
reads it, can start an inventory and can turn a rule into a `todo` Spec; Core
owns the classification. Every write surface is gated on Core announcing
`rulesInventory: 1`.

| Change | Owner |
| --- | --- |
| Parsing, bounds, gate → verification command, rule → spec draft | [domain.ts](domain.ts) (pure, zero imports, pinned by the architecture test) |
| Locating/reading the file (workspace first, then the repository) and running `specrails-core rules inventory --root <repo> [--artifact-root <dir>]` (on the project's provider and default model when Core accepts one) | [runtime/rules-store.ts](runtime/rules-store.ts) |
| One inventory at a time per project, the last inventory's outcome | [runtime/rules-inventory-runs.ts](runtime/rules-inventory-runs.ts) |
| `GET /:projectId/rules`, `POST /:projectId/rules/inventory`, `POST /:projectId/rules/specs` | [adapters/http.ts](adapters/http.ts) |
| Production wiring (capability probe, creating the Spec in the ticket store, `ticket_created` broadcast) | [project-router-rules.ts](../../project-router-rules.ts) |

Consumers: the verification check suggestions of a project
([agent-runtime-settings-router.ts](../agent-runtime/runtime/agent-runtime-settings-router.ts))
offer plain gate commands first.

## Reviewed public entry points

- [adapters/http.ts](adapters/http.ts)
- [domain.ts](domain.ts)
- [runtime/rules-inventory-runs.ts](runtime/rules-inventory-runs.ts)
- [runtime/rules-store.ts](runtime/rules-store.ts)

The [boundary manifest](../boundaries.json) records every production file's
dependencies. Run `npx vitest run server/modules/project-rules server/project-router-rules.test.ts`.
See [existing-project anchoring](../../../docs/internals/existing-project-anchoring.md#project-rules-inventory).

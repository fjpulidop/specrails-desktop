# Existing-project anchoring

What keeps work on an existing project inside its bounds: the Spec's "Out of
scope" list and the project rules inventory. Core owns the inventory; Desktop
gates every inventory surface on the capability the active Core announces in
`runtime api` (`server/modules/agent-runtime/runtime/core-capabilities.ts`,
`GET /api/projects/:id/core/phase3-capabilities`). Without it the surface is
absent or read-only.

## Out of scope

A Spec lists what it does not cover (`outOfScope` in
[`spec-record.ts`](../../server/modules/specs/domain/spec-record.ts)); the
reader of an Intent, the agent that builds it and the reviewer all see it (a
review finding can be about `out-of-scope`). A card from before Spec
records keeps the older ticket field `nonGoals` (rules in
[`non-goals.ts`](../../server/modules/specs/domain/non-goals.ts): list markers
stripped, blanks and duplicates dropped, at most 20 items of 300 characters),
which is read as the Spec's out-of-scope list.

## Project rules inventory

Core `rulesInventory: 1` writes `<artifactRoot>/.specrails/rules.json`
(the directory that holds `.specrails/agent-runtime.json`; Desktop reads it from
the project's `.specrails` directory, then the repository's):
`{schemaVersion: 1, generatedAt, gates[{id, kind, command, source}],
rules[{id, text, source, status: enforcedBy | automatable | humanOnly | unclassified,
enforcedBy?, proposedCheck?}], classification {status, provider?, model?, reason?,
classifiedAt?}}`. Rule ids (`r-<12 hex>`) survive line moves.
The [project-rules module](../../server/modules/project-rules/README.md) owns it.

- **Panel.** Project settings → **Project rules**: gates, rules grouped by
  status (automatable, human only, enforced, unclassified), counts, generation
  time and a note when `classification.status` is not `classified`/`cached`.
  **Re-run inventory** runs `specrails-core rules inventory --root <repo>
  [--artifact-root <dir>]`, classified by the project's provider on its default
  model when Core takes one (`rulesInventoryProvider`); otherwise rules stay
  `unclassified`.
- **Runs.** One run per project at a time
  ([rules-inventory-runs.ts](../../server/modules/project-rules/runtime/rules-inventory-runs.ts)).
  The panel follows a run it did not start (`running`, re-read every 3 s) and
  shows how the last run ended (`lastRun`), with Core's output on failure.
- **Create spec.** An `automatable` rule (addressed by its id) becomes a ticket
  (source `rules`, labels `rules`, `automation`, non-goals set) in one click.
- **Project checks.** `GET /agent-runtime/verification-suggestions` lists the
  inventory's plain gate commands first (shell syntax is skipped, because Core's
  verification runs no shell), de-duplicated against the detected commands. The
  project settings prefill them into the checks editor and the person saves
  them. Those saved checks are what Core runs when it verifies a Spec on the
  host (`readProjectChecks` in `server/project-router-tickets-build.ts`); MCP:
  `specrails_settings`.

## Known limitations

- Without the capability the panel shows an existing file read-only.

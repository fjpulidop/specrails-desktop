# scorecard

The loop scorecard: per attempt and per lineage, where active time went, how many attempts a
piece of work needed and what qualifies a success. Definitions and their traps are in
[docs/internals/loop-scorecard.md](../../../docs/internals/loop-scorecard.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Buckets, node classification, the first / repeat suite rule, clipping step time to Core invocations, lineage summary, aggregation and grouping | [domain.ts](domain.ts) (pure) |
| Reading one project's attempts, step events, invocation windows and recorded model usage | [adapters/sqlite.ts](adapters/sqlite.ts) |
| `GET /:projectId/analytics/scorecard` and `/analytics/scorecard/runs/:runId` | [adapters/http.ts](adapters/http.ts) |
| Public imports | [index.ts](index.ts) |

The facts are written by the loops module: `loop_runs.lineage_id`, `attempt_number`, `active_ms`,
`end_node_id`, `failure_code`, `evidence_flags` (`unverified` at settlement), the `loop_activity`
events ([loop-runs-store.ts](../loops/runtime/loop-runs-store.ts), migration 107) and the applied
effort frozen at launch (`runtime_metadata_json.launchEffort`). The routes are mounted by
`server/project-router.ts` (`adapters/http.ts` is this module's public entry); the MCP surface
is `specrails_insights(analytics, report: "scorecard")`, which reads them.

## Invariants

- One `loop_runs` row is one attempt. Nothing is read from Core's ledger and nothing sums
  `loop_runs.total_duration_ms`: a fork's ledger and that counter include its source.
- A step counts only while a Core process of the attempt was alive (`loop_activity` windows).
  A row without windows (recorded before migration 107, or the legacy engine) is reported with
  `activeSource: "derived"` and `bucketSource: "unclipped"`, never silently mixed in as measured.
- Lineage metrics read every attempt of a lineage the window touches; a window never shortens
  attempts-to-success or the failed-attempt tax.
- An unknown value is `null` or counted as unrecorded: a provider that reports a zero cost with
  tokens is `costUnrecorded`, not free. A terminal cause is Core's typed code or `null`.
- A new model-running node of a built-in loop needs an entry in `NODE_BUCKET`, or it is `other`.

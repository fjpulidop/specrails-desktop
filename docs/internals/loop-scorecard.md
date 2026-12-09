# Loop scorecard

The scorecard answers, from recorded facts only: where did the time of a loop run go, how many
attempts did a piece of work need, and what did the failed attempts cost. It is the measure every
change to the Implement and Intent → Spec loops is judged by.

Code: [server/modules/scorecard](../../server/modules/scorecard/README.md) (rules and read model),
[loop-runs-store.ts](../../server/modules/loops/runtime/loop-runs-store.ts) (the facts),
migration 107 in [migrations.ts](../../server/db/migrations.ts).

## Vocabulary

| Term | Meaning |
| --- | --- |
| Attempt | One `loop_runs` row: one launch, Continue fork or relaunch. |
| Lineage | The attempts of one piece of work. `loop_runs.lineage_id` is the id of its first attempt; `attempt_number` is 1-based. |
| Active time | Time a Core process of the attempt was alive (`loop_runs.active_ms`). Waiting for a person, a usage-limit reset, a spend limit or an app restart is not active time. |
| Candidate | The code the checks run on. It changes when a step that writes code ends. |

### Lineage rule

1. A fork (`fork_of`) continues its source's lineage, always.
2. A launch joins the lineage of the latest earlier attempt of the same loop for the same exact
   ticket set in the project, unless that attempt succeeded. Work after a success is a new lineage.
3. A launch without tickets starts its own lineage.

Rows recorded before migration 107 were backfilled from `fork_of` chains only (rule 1): an old
relaunch of the same ticket is its own lineage. The fork-only "attempt N" shown on run cards
([run-attempts.ts](../../server/modules/loops/runtime/run-attempts.ts)) is a display rule and is
unchanged.

## Per attempt

| Field | Definition |
| --- | --- |
| `activeMs`, `activeSource` | `measured`: the sum of the attempt's `loop_activity` windows, one per Core process. `derived` (rows from before migration 107, legacy engine): wall clock minus `held_ms`. |
| `bucketsMs` | Step time by bucket (below). `bucketSource: clipped` counts a step only inside the activity windows; `unclipped` is the raw step time of an older row. |
| `overheadMs` | Active time outside every step: start-up and gaps between steps. |
| `suiteRuns`, `verifyRepeatRuns` | Executions of a `verify` node, and those on a candidate an earlier suite run of this attempt already covered. |
| `reviewRounds`, `correctionRounds` | Review steps and fix steps of this attempt. A fork starts at zero. |
| `tokens` | Per role bucket: input, cache read, cache write and output tokens as Core recorded them, with the number of invocations and of invocations without usage. No normalisation between providers. |
| `costUsd`, `costUnrecorded` | Sum of the recorded invocation costs. An invocation with tokens and a missing or zero cost is counted in `costUnrecorded`; the sum is then a lower bound. |
| `endNodeId` | The last node the attempt started (an `end` node on an ordinary finish). |
| `failureCode`, `failureClass`, `failureActor` | Core's typed terminal cause. `failureCode` is Core's `failure.code`, else Core's `failure.kind` when Core is certain of it; `null` otherwise. Never derived from text. |
| `evidence` | `flags` from `loop_runs.evidence_flags`; `clean` is a success with no flag. |
| `effort`, `effortRequested` | `effort` is the level the roles were really given, from the facts the run froze at launch (`runtime_metadata_json.launchEffort`); `null` is the provider default. `effortRequested` is what the launch asked for: the two differ when a Settings default was not applied. A Settings default sent to Core as a preference (`default-preferred`) is applied per provider call: `effort` is the level when every call that asked for one was given it (from the calls' efficiency events), `null` otherwise. A run that froze no facts (an earlier build, the legacy engine) reports the requested level in both. |

### Buckets

| Bucket | Steps |
| --- | --- |
| `plan` | Planning and spec derivation: `architect`, `derive`, role `plan` / `architect`. |
| `build` | First implementation: `developer`, `unblock`, `tag`, role `build` / `developer`. |
| `verifyFirst` | A suite run that is the first on its candidate (the baseline run on the unchanged checkout included). |
| `verifyRepeat` | Any later suite run on the same candidate. Archiving does not start a new candidate, so the suite run after the archive is a repeat. |
| `review` | `reviewer`, `review`, role `assess` / `reviewer`. |
| `fix` | `fixer`, `fix`, `resolver`, role `correct` / `fixer`. |
| `control` | Conditions, assignments, questions, approvals, contracts, archive, end nodes. |
| `hostTask` | `host-task` nodes: work Desktop performs for the run, such as waiting for remote CI. |
| `other` | A model-running node that matches no rule (a custom loop's own roles). |

A node is classified by its id for the built-in loops, then by its role id, then by its kind, from
the graph frozen with the attempt.

## Per lineage

| Field | Definition |
| --- | --- |
| `attemptsToSuccess` | Concluded attempts up to and including the first success. |
| `firstAttemptSucceeded` | Whether attempt 1 succeeded. |
| `failedAttemptTaxMs` | Active time of the non-successful attempts before the first success; all of them when there is none. |
| `activeToSuccessMs` | Failed-attempt tax plus the successful attempt's active time. |

Aggregates (`total` and one group per `groupBy` key: loop, provider, project, day, week) add success
rate over concluded attempts, the active-time distribution, bucket shares, the share of active time
spent in non-successful attempts, first-attempt success rate, delivery rate, the evidence split of
the successes and the end nodes of the non-successful attempts. An attempt is grouped by its own
row. A lineage is grouped by its final attempt (the first success, else the latest) and always
read whole: a window never shortens it.

## Double-counting traps this model avoids

| Trap | What the scorecard reads instead |
| --- | --- |
| A fork's Core ledger holds its source's rows, and `loop_runs.total_duration_ms` of a fork is cumulative over the chain. | The attempt's own `active_ms` and its own step events. `total_duration_ms` is never summed. |
| A step that spans a question, a restart or a sleeping app carries the wait in its duration. | Step time clipped to the Core invocation windows. An invocation whose process died ends at the run's last recorded event. |
| A resumed Core process replays the run's events. | Durable events are stored once (by event id). The replayed `[runtime] …` log line is dropped only when its event is proven stored; an event that was never stored is never treated as a replay. |
| Review and correction rounds counted over a chain look like a broken limit. | Rounds of the attempt's own steps. |
| A delivery of one repository is stored as a parent and a child row (`rail_pr_deliveries`). | The scorecard counts attempts and lineages, not delivery rows. |
| A person's decision or stop is stored as `failed` / `stopped`. | `ends` lists the end node and Core's typed code of every non-successful attempt, so those ends can be told apart without guessing. |

## Evidence flags

`loop_runs.evidence_flags` is a JSON array, empty by default. Values: `accepted_with_open_findings`,
`flaky_pass`, `unverified`, `carried_receipt`.

- `unverified` is written at settlement, in the same commit as the outcome, when a successful
  attempt ended through the Intent → Spec end `done-unverified` (verification left to CI and a
  check could not run here). Such a delivery is never counted as clean.
- The other three have no writer yet: `setLoopRunEvidenceFlags` (or `terminalFacts.evidenceFlags`
  at settlement) is the writer for the changes that introduce those cases. Until then `clean`
  means "a success that did not end unverified", not "no open finding, no flaky pass".

## Reading it

- HTTP: `GET /api/projects/:projectId/analytics/scorecard` and
  `/analytics/scorecard/runs/:runId` ([API reference](api-reference.md)).
- MCP: `specrails_insights(analytics, report: "scorecard")`; `options.run` for one attempt.
- SQL: the view `loop_run_attempts` (one row per attempt, `active_measured` says how the active
  time is known) for benchmark scripts.

## Limits

- Active time is Core process time: it still includes a system sleep that happens while a Core
  process is alive.
- Lineages match on tickets. A run without tickets, relaunched by hand, is a new lineage.
- Rows from before migration 107 have a derived active time and unclipped buckets; `sources`
  reports how many attempts of a response are measured.

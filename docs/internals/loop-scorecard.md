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
| `evidence` | `flags`: every relaxation recorded for the attempt (`loop_runs.evidence_flags` and its `loop_evidence` record). `clean` is a success with no flag; `stacked` is a success with more than one. |
| `experiments` | The speed rules the attempt's graph was built with (`SPECRAILS_LOOP_EXPERIMENTS`, see [loop-experiments.ts](../../server/modules/loops/runtime/loop-experiments.ts)), read from the graph frozen in `run_request_json`; only the ones that changed it. Most are on by default; `none` in the variable turns them off. |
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

| `deliveredClean`, `deliveryFlags` | Whether the attempt that delivered the lineage (its first success) rests on no relaxation, and the relaxations it rests on. |

Aggregates (`total` and one group per `groupBy` key: loop, provider, project, day, week) add success
rate over concluded attempts, the active-time distribution, bucket shares, the share of active time
spent in non-successful attempts, first-attempt success rate, delivery rate, the evidence split of
the successes and the end nodes of the non-successful attempts.

`lineages.deliveryRate` counts every delivery. `lineages.cleanDeliveryRate` counts only the
lineages delivered by a success without a relaxation, over the same lineages, so the two can be
read side by side: a change that turns failures into person decisions or flaky passes raises the
first and leaves the second where it was. `deliveredByFlag` and `deliveryFlagRate` give each
relaxation's count and its share of the delivered lineages (flaky pass, carried receipt, accepted
with open findings, unverified, apart); `deliveredStacked` counts deliveries that rest on more
than one. `evidence.cleanRate` and `evidence.flagRate` are the same split over successful
attempts. First-attempt success and the failed-attempt tax do not read the flags. An attempt is grouped by its own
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

A relaxation is a shortcut a successful run took. Each one is recorded on the attempt and shown to
the person; a success without any is the only clean delivery.

| Flag | Meaning | Read from |
| --- | --- | --- |
| `flaky_pass` | A check failed and then passed on the same unchanged candidate. | The committed `verify` outputs (`flaky`, `evidenceFlags`), and the step a recipe takes only then (`record-flaky-pass*`). A baseline run does not count. |
| `carried_receipt` | The delivered tree stands on the receipt of the verification before the archive; the suite did not run again after it. | Core's `completion.evidenceFlags` / `receiptCarry.carried` (trusted mode). |
| `unverified_merge` | The person integrated the delivery locally on a base that had moved, since its verification, in files the delivery changes too, without verifying the merged result. | `merge-local` with `mergeUnverified` on a `base_moved` refusal ([base-drift.ts](../../server/modules/delivery/runtime/base-drift.ts)). |
| `accepted_with_open_findings` | The person chose to deliver with review findings still open. | The run ended through `done-open-findings` (Implement) or `done-with-findings` (Intent → Spec); the findings are the issues of the last committed review. |
| `unverified` | No verification receipt for the delivered candidate. | `completion.verified === false` on a success, and the `done-unverified` end (verification left to CI). |
| `dropped_check` | A check the run's own plan proposed could not launch and the person dropped it: only the configured checks passed on the delivered tree. | The step a recipe takes only then (Intent → Spec's `use-configured`, `DROPPED_CHECK_NODES`). |
| `structured_reemit` | A role's reply was not in the required format and a separate turn re-emitted it. | The role turn's output `evidenceFlags`. |
| `evidence_unread` | The node outputs were needed to rule out a flaky pass and could not be read back. | The settlement's own probe failing. |

The first four are stored in `loop_runs.evidence_flags` (the values the store accepts). All of them,
with their detail (which commands, which findings, the carry mode, what the comparison said), are
stored as one `loop_evidence` event per settlement; readers take the latest. A carry that was only
compared (`carry_compare_agreed | disagreed | inconclusive`) is recorded in that detail and is not
a relaxation: the suite ran after the archive.

`baseMovedMerge` (in the `loop_evidence` record) is a note, **not** a flag: the delivery was integrated
locally on a base that had moved since its verification, only in files the delivery does not touch.
The merged result was not verified, and the packet (`watch.baseMovedMerge`) and MCP say so, but
**the delivery stays clean**: integrating several deliveries one after another is ordinary, and
blocking or discounting each would cost a suite run or a click per merge for a risk the files do not
show. Overlapping files, or files that cannot be read, are `unverified_merge` instead.

Writers: [loop-run-evidence.ts](../../server/modules/loops/runtime/loop-run-evidence.ts)
(`settleRunEvidence`) and the settlement's own `unverified` for the `done-unverified` end.
`settleLoopRun` ([loop-run-settlement.ts](../../server/modules/loops/runtime/loop-run-settlement.ts))
calls it for every Core definition run BEFORE the run is stored as settled, so a success is never
visible without its record (`loop-run-evidence-settlement.test.ts` runs it through the real run
manager). Flags qualify a success only; a failed run records none. The node outputs are read from
Core (`status` without `--compact`) only when the run can depend on them: its graph asks for
`flakyConfirm`, it carried or compared a receipt, it ended through one of the ends or steps above,
or the project's runs are sent `resilience.structuredReemit` (the manager option
`evidenceOutputs`). Outputs that were needed and could not be read are recorded as
`evidence_unread`, never assumed clean.

`settleRuntimeContinuation`
([agent-runtime-settlement.ts](../../server/modules/agent-runtime/runtime/agent-runtime-settlement.ts)),
the host's local settlement after a Core recovery, turns a run that settled as failed into a
success, so it makes the same call once the run is a success: Core's own completion decides
(`verified` stands as a full verification; `with-exceptions`, or a completion that cannot be read
back, is recorded as `unverified`). A flag the failed attempt already recorded stays and now
qualifies the success, and so does a flaky pass the run stepped through: such a recovered delivery
is flagged and is not a clean delivery in the scorecard, while one with nothing to qualify it is
clean. The record is numbered after the events the settlement appends and is broadcast with them.
This path settles the pipeline engine only (a Core definition run has its own settlement), so no
node outputs are read. A settlement that is refused records nothing
(`agent-runtime-settlement.test.ts`).

### Evidence strength

`evidenceStrength` ([same module](../../server/modules/loops/runtime/loop-run-evidence.ts)) turns
the evidence of a delivery's runs into one statement: `full` (the verification plan passed on the
delivered tree), `qualified` (one relaxation, said in a sentence), `unverified`, or `stacked` (more
than one relaxation at once). The review packet carries it as `evidenceStrength` and puts a
qualified or stacked delivery first in "watch out" (`watch.evidenceQualified`,
`watch.evidenceStacked`); the scorecard counts a stacked delivery in `deliveredStacked`. A delivery
whose runs recorded nothing (an earlier build, the legacy engine) has no statement: nothing is
claimed about it.

## Receipt carry policy

Core can skip the second full suite run after the archive when only OpenSpec artifacts changed
(`openspec-archive` param `carryReceipt`). Whether a project lets it is this policy
([receipt-carry-policy.ts](../../server/modules/loops/runtime/receipt-carry-policy.ts)), stored in
the project's own database:

- The mode is `off`, `compare` (default) or `trusted`. In `compare` the suite still runs after the
  archive and Core only reports whether it agreed with the carry decision.
- A loop earns trust with `promoteAfter` (default 5) consecutive successful deliveries whose
  comparison agreed on the same verification plan. `autoPromote` is **on by default**: the
  project then moves to `trusted` by itself and that loop skips the second run. The person's
  setting wins: `off`, `autoPromote: false`, or `compare` set by hand (which turns `autoPromote`
  off) keep the suite running. A delivery step that needs fresh evidence never relies on the
  carry: a base refresh and a conflict recovery fork a carried run at `archive-carried` with
  `carried: false`
  ([delivery-verification-cut.ts](../../server/modules/delivery/runtime/delivery-verification-cut.ts)),
  so the suite runs on the merged candidate. Trust is per loop.
- Every fresh launch reads the policy once (`launchGraphWithReceiptCarry`, called by
  `LoopRunManager`): the archive step of the graph gets `off`, `compare` or, for a loop that earned
  it in a project that allows it, `trusted`. A resumed run and a fork keep the mode they froze. A
  graph built for a Core without `receiptCarry` has no such param and is left as it is.
- The plan trust is bound to is the project's own: Core's `configuredPlanHash` (the configured
  checks, without the commands a role proposed for the ticket), read from the carried record and
  from the comparison (`receiptCarryTrustKey`). Core's `planHash` covers every command of the
  receipt, proposals included, so it differs from ticket to ticket; it is the key only when Core
  names no configured plan (a plan made only of proposals, or an older Core), and such a loop
  never earns trust. The run evidence keeps both hashes.
- A trusted run names its verification plan too: when it differs from the plan the trust was
  earned on (a configured check was added or removed), that loop goes back to `compare` from zero
  on its very next launch.
- One disagreement moves the project back to `compare` and every loop starts over. A different
  plan hash starts that loop over. Setting `compare` by hand starts every loop over; setting
  `trusted` allows promotion and never skips the earning.
- A trusted loop is compared again once every `sampleEvery` (default 20) deliveries, inside the run.
- A Core that does not announce `receiptCarry` never receives the param.

Routes: `GET` / `PUT /api/projects/:projectId/analytics/receipt-carry`. MCP:
`specrails_insights(receipt_carry_get | receipt_carry_set)`; allowing trust or asking for fewer
agreeing deliveries is a confirmed change.

## Reading it

- HTTP: `GET /api/projects/:projectId/analytics/scorecard` and
  `/analytics/scorecard/runs/:runId` ([API reference](api-reference.md)).
- MCP: `specrails_insights(analytics, report: "scorecard")`; `options.run` for one attempt.
  `specrails_runs(get)` says what a run's result rests on (`evidence`, and `verification.basis` in
  detail); `specrails_deliveries(get)` carries the delivery's evidence strength (`review.evidence`,
  `packet.evidence`).
- SQL: the view `loop_run_attempts` (one row per attempt, `active_measured` says how the active
  time is known) for benchmark scripts.

## Limits

- Active time is Core process time: it still includes a system sleep that happens while a Core
  process is alive.
- Lineages match on tickets. A run without tickets, relaunched by hand, is a new lineage.
- Rows from before migration 107 have a derived active time and unclipped buckets; `sources`
  reports how many attempts of a response are measured.

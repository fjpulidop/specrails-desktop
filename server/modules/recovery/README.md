# recovery

Failure diagnosis: why a run ended `failed`, `blocked` or `stalled`, and which remedies fit.
The client feature is [recovery](../../../client/src/features/recovery/README.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Diagnosis vocabulary, Core record validation, derivation from Desktop's own signals, remedy ranking | [domain.ts](domain.ts) (pure) |
| Continuing a run: the cause's guidance, person-only checks, a picked resolution's guidance, the same-cause-twice rule, the automatic-continuation guards | [continuation.ts](continuation.ts) (pure) |
| Failing and flaky tests from the recorded verification output of an attempt chain | [verification-tests.ts](verification-tests.ts) (pure) |
| Core's typed stop record: the code table (kind, remedies, what Specrails may do by itself), parsing and merging it into the failure record | [domain.ts](domain.ts) `STOP_CODE_TABLE`, `parseCoreStop`, `mergeCoreStop`, `stopAutomation` (pure) |
| The budgets a definition declares and what a lineage has spent | [lineage-budget.ts](../loops/runtime/lineage-budget.ts) |
| The durable record of an automatic continuation, and whether a failed run's work must be left with it | [continuation-intents.ts](../loops/runtime/continuation-intents.ts) |
| How a Continue goes on (resume, fork from which step, with which state) | [run-continuation.ts](../delivery/runtime/run-continuation.ts) |
| When Specrails continues by itself, the restart replay | [project-context-auto-continue.ts](../../project-context-auto-continue.ts) |
| Reading a run's / job's diagnosis from one project's database | [adapters/sqlite.ts](adapters/sqlite.ts) |
| Public imports | [index.ts](index.ts) |

Producers and consumers live with their streams: `LoopRunManager` computes and persists the record
when a run settles (`loop_runs.failure_diagnosis`, migration 84, written by `finishLoopRunAndJob` in
the outcome's commit); `GET /jobs/:id` and `GET /loop-runs/:id` serve it; the
[inbox](../inbox/README.md) projects it. See the [API reference](../../../docs/internals/api-reference.md#failure-diagnosis)
and [programmatic runtime](../../../docs/internals/programmatic-agent-runtime.md).

## Invariants

- No invented cause. Core's classification (contract 5.8) wins; otherwise only certain signals
  produce a kind: the loop's stall reason, the provider-limit classifier, Core's fixed
  "Baseline blocked" / "Verification cannot run in this environment" sentences and
  `completion.blocker`, and a port collision (`EADDRINUSE`, "address already in use",
  "Port N is in use") printed by the run in the very step that failed. That collision
  is `port_in_use` (with `port` when named) and replaces Core's `tests_failed`/`unknown`
  for the step: the checks did not fail on the change. Collisions inside the agent's own
  conversation never count. The Implement recipe's own end reasons (`completion.reasons`) are
  fixed templates too: unfinished tasks (`incomplete_tasks`, with `incompleteTasks`), a spec
  OpenSpec rejects (`spec_invalid`), host blockers (`environment`) and exhausted or unchanged
  corrections (`blocked`). A low-confidence Core record never hides them. Everything else is
  `unknown` with `confidence: 'low'`.
- `provider_unavailable` (Core 5.17; an unreachable provider API since 5.25) is the provider's
  service, or the network to it, failing for a moment: it waits `PROVIDER_OUTAGE_WAIT_MS` and
  continues. An older Core calls it `crash`; Desktop reads the provider CLI's own sentence with
  the same rule ([provider-outage.ts](../../provider-outage.ts), a mirror of Core's
  `src/shared/provider-outage.ts`). Network codes (ENOTFOUND, ECONNREFUSED…) count only inside
  the CLI's API error wording ("API Error: … ENOTFOUND", "Can't reach the API server"), so a
  local test server or the package registry is never the provider being unreachable.
- `workflow_protocol` (Core 5.16, or Core's fixed "Required OpenSpec role workflow was not executed"
  sentence from an older Core) is continuable; reads present it with `strongerModel`, the provider's
  default model when the provider catalog marks the model that ran `small` (`strongerModelFor`,
  catalog injected by [adapters/sqlite.ts](adapters/sqlite.ts) so the domain stays pure).
- `continue` is the one primary remedy of a run that can go on: it keeps the work and goes on from
  the step that failed or stopped, with the cause's guidance (`continuationGuidance`). `retry` is
  "Start over" from the base. `continue-to-review` is ranked only when every unfinished task reads as
  a person's check (`remainingAreHumanChecks`). `resume` and `retry-with-browser` are older ids of
  `continue` (the route maps them). `POST /loop-runs/:id/remedy` applies them
  ([run-continuation.ts](../delivery/runtime/run-continuation.ts) plans how, never from an `end` node: a
  host blocker's end goes on from the step that reported it (`blockerFrom`), `continueDefinitionRun`
  in `server/project-router-loop-runs.ts` applies it).
- `copy-env-files` is ranked first for a high-confidence `environment` diagnosis that names a
  missing `.env` / `APP_KEY` (`needsEnvFiles`) while the project's `worktreeEnvFiles` setting is off
  (`presentFailureDiagnosis(…, { envFilesEnabled })`, read by [adapters/sqlite.ts](adapters/sqlite.ts)).
  The route turns the setting on, copies the files into the run's worktrees and continues; the
  guidance names the copies (`envFilesCopied`), never their values. `failureEvidence` takes a
  `redact` so the copied values never reach the analysis provider.
- Automatic continuation (`autoContinueVerdict`): once per attempt chain, only for a high-confidence
  cause more work can fix (unfinished tasks, a `toolchain`/`setup` host blocker, a crash, timeout or
  silence, a stall), never for a usage limit, `spec_invalid`, credential / secret / policy / budget
  wording, a person's stop, the loop's own caps, an unknown cause, a repeat of the attempt before, or a
  verification command stopped at its wall-clock limit (the same suite is as slow on the next attempt;
  a silent, hanging test stays transient).
  The coordinator is `server/project-context-auto-continue.ts`; the app setting is `autoContinueRuns`.
- A low-confidence record is always `unknown`, whatever kind it claimed, and its remedies are only
  `open-logs` and `retry`.
- Remedies are ids of actions the app already has; the client offers only those its surface can run.
- The record is written in the same transaction as the run outcome and cleared when the run
  later finishes without one (a resumed run that succeeds).
- Read-only after settlement; project isolation: every read is bound to one project's database.

## AI failure analysis

[analysis.ts](analysis.ts) (pure) builds the evidence a model reads (log tail, job metadata, the
diagnosis), the prompt and the validated answer. [adapters/sqlite.ts](adapters/sqlite.ts) keeps one
analysis per job (`job_failure_analyses`). The HTTP route and the provider call live in
`server/project-router-jobs.ts` (see the [API reference](../../../docs/internals/api-reference.md#failure-analysis)).

- It is an AI reading shown beside the diagnosis, labelled as such; the diagnosis keeps its kind,
  confidence and remedies, so "no invented cause" still holds for the record.
- Quoted evidence survives only when it appears verbatim in the log.
- A next step may name a remedy (`nextStepActions`: `continue`, `continue-to-review`, `edit-spec`,
  `change-model`); anything else, or an unknown kind, is plain advice.
- Prompt v4 adds `options`: 2-4 ways to resolve the failure, each `{ id, kind, label, does, consequence,
  risk?, recommended?, guidance }`. `kind` is an executable remedy (`RESOLUTION_KINDS`:
  `continue-with-guidance`, `continue-to-review`, `mark-human-check`, `edit-spec`, `change-model`,
  `start-over`), limited per run by `resolutionKindsFor(diagnosis)` (sent as `context.optionKinds`);
  other kinds, a fifth option, a second recommendation and unreadable options are dropped
  (`parseResolutionOptions`). Older cached analyses have no options and keep their plan.
- The evidence carries `context`: the failing / flaky tests and the chain's attempts (count, spend,
  `repeated`), so options cite the tests and do not recommend more of the same after a repeat.
- `POST /loop-runs/:id/remedy` takes `{ optionId }` (the option's kind and guidance are read from the
  stored analysis, never from the request) or `{ instruction }` (1-4000 chars). Continue kinds send
  `resolutionGuidance` with the cause's guidance; `mark-human-check` tells the agent to add `[human]`
  tasks (the human-check contract) and keep those tests out of host verification. `edit-spec`,
  `change-model` and `start-over` run on the client. With options present a plain Continue no longer
  carries the analysis' steps: it is "keep going".

## Flaky tests and repeated stops

- `readVerificationTests` (adapter) reads the `verification-output` events of the run and the attempts
  it continued, one round per verification visit, and classifies the latest round's failing tests:
  flaky when they passed and failed on the same candidate, the runner reported them flaky, their
  outcome flipped twice, or they passed in two earlier rounds and now fail on a timeout / closed
  process. Nothing is re-run. Presented diagnoses carry `failingTests` / `flakyTests`; Continue adds
  `flakyTestsGuidance` (make them deterministic, never lengthen timeouts).
- `repeatedStop`: two consecutive attempts with the same cause (same kind and step, and the same words
  or the same failing tests / review finding ids), or three budget stops (`blocked`) in a row at one
  step. `readChainResolution` serves it with the chain's spend on `GET /loop-runs/:id/attempts`
  (`resolution`); the card then leads with the options, and automatic continuation refuses it.
- It runs on the provider and model that ran the job, so the account can run it.

Run `npx vitest run server/modules/recovery server/modules/inbox server/project-router-failure-analysis.test.ts server/project-router-loop-runs-resolution.test.ts`.

## Typed stop codes

Core 5.21 (`stopRecord: 1`, `failureClassification: 5`) names why a run stopped with a closed
code, the node, the attempt, `retryable` and `actor` (`engine`, `host`, `person`, `provider`).
`STOP_CODE_TABLE` in [domain.ts](domain.ts) is the only place that turns a code into Desktop
behaviour. [stop-codes.test.ts](__tests__/stop-codes.test.ts) fails when Core's contract lists a
code the table lacks (it reads every `integration-contract.json` in reach: the installed package, a
sibling Core checkout, `SPECRAILS_CORE_CONTRACT`).

- The stop reaches the diagnosis on Core's `failure` record. `loop-definition-execution.ts` merges
  the run's `stop` into it (`mergeCoreStop`): the one on the runtime result when the bridge passes
  it, else the one on Core's durable `workflow_failed` / `workflow_cancelled` event. An interrupted
  or cancelled run has no `failure`, so its stop becomes the record.
- Core's own high-confidence `kind` still wins. The table names the kind only when Core's
  classification has none (a silent engine 2 turn, an invalid reply, a scope decision, an invalid
  definition). The stored record always carries `code`, `actor`, `retryable`, `attempt` and
  `classifiedBy: 'code'`; `loop_runs.failure_code` / `failure_actor` are filled from the same record.
- Reading the run's own words is the last resort for a Core without codes and for custom loops, and
  is marked `classifiedBy: 'text'`.
- Automation column: `in-place` (the same step re-runs in the same run, once), `continue`, `wait`
  (the provider must recover first), `by-kind` (a recipe's own end: the kind rules below decide, as
  before), `never`. Core's `retryable` is a ceiling: a stop Core calls not retryable is never
  continued by its code. A code this Desktop does not know is treated as not understood.
- A stop nobody could classify (`unknown`, an engine fault, no cause at all) is a defect of the loop
  design, not a cause to act on: settlement counts it (`unclassifiedStopCount`), logs
  `[loop] defect unclassified_stop` and writes a `loop_defect` event on the run.
- A stop Specrails itself asked for is recorded as `cancelled_by_person` even though Core, whose
  process Desktop ends, reports a signal.

## One budget per lineage

Budgets belong to the piece of work (`loop_runs.lineage_id`), never to one attempt. A fork starts
from its source's state, so a continuation that does not reset the counters carries what was spent.

- No continuation resets a correction, implementation or unblock counter
  (`carryLineageBudgets`). The unfinished-tasks fork keeps only its non-budget state.
- A run that took the end of a spent budget goes on only when a PERSON continues it, and that
  grants exactly one round: from the budget's own check with one round of room when that check ends
  the run (corrections: the fixer gets the latest findings), otherwise by running the round's step
  once more with the counters untouched (implementation). The automatic continuation refuses it
  (`budget_spent`).
- A correction stall re-runs the verification on the same candidate with the rounds the ledger
  shows as spent, carried explicitly because the verification's checkpoint predates the stalled round.
- A run that stopped at a step that judges a verified candidate (an agent turn reached from a
  verify node's `pass`) goes on from that step only when that verification passed and the fork
  carries no state patch (Core then keeps the receipt, and its delivery gate still checks it against
  the candidate). Otherwise it goes on from the verification.
- `readLineageBudget` counts the rounds every attempt really ran (from each attempt's own step
  events), the rounds a person granted and the continuations Specrails made by itself. Settlement
  stores it on the diagnosis (`lineage`) and writes one line in the run log.
- `AUTO_CONTINUATIONS_PER_LINEAGE` (4) caps automatic continuations of one lineage, on top of one
  per fork chain. A step re-run in place counts.

## Continuation intents and the in-place re-run

- An automatic continuation is a `loop_continuation` event on the failed run: `pending` when the
  run fails, then `continued`, `declined` or `failed` with the reason. A restart replays the runs
  still pending (`pendingContinuationRuns`), 5 s after the project loads. The outage wait counts
  from the failure, so a restart does not start it again.
- The decision starts with the run's `loop.run_completed`, with no fixed first wait. While the
  run's settlement is still finishing, it tries again on the project's next `rail.pr_state` /
  `job.finalized` event or after the retry step.
- In-place: a failed run whose stop is `in-place` in the table, retryable and the host's, re-runs
  its stopped step once before it settles (`resume` with the interrupted attempts authorised). No
  fork, no new attempt, no budget touched. The host switch is the `LoopRunManager` option
  `inPlaceContinuation: () => ({ enabled })`, which the project composition
  (`project-context-loops.ts`) binds to the person's "continue runs automatically" setting; a
  host that does not pass it lets the run settle and the fork-based continuation handles the
  same cause. Only a typed stop triggers it, so a Core without `stopRecord` never does.
- The Intent's automatic return asks `continuationHold` first (`rails.continuationHold`, bound in
  the Intent bindings to the run behind the delivery and the same setting): it returns the
  worktree at once for a cause a person or the Intent agent must act on, and waits, bounded,
  while a transient cause's continuation is pending.
- `POST /loop-runs/:id/remedy` tells the plan who continues (`{ automatic }`): Specrails by itself
  never extends a spent budget and never continues a run the person stopped on a failing check.
  Its response carries the `grant` of a person's Continue.

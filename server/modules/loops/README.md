# loops

## Legacy retirement observations

`runtime/legacy-launch-telemetry.ts` is a focused public SQLite adapter consumed
by Loop Manager, Queue Manager and isolated delivery. Migration 66 records
admission to legacy graph traversal, slash-command process launch and merge-back.
Run-scoped observations are idempotent; timestamps are normalized to UTC.
`GET /api/projects/:projectId/analytics/legacy-launches?since=<ISO timestamp>`
returns per-kind counts and the latest observation. Invalid windows return 400;
unavailable storage returns 503 rather than a fabricated zero. These are local
observations, not proof that two published releases have zero legacy usage.
Project Analytics displays these all-time counters with explicit refresh. Raw
Codex `$skill` commands are counted alongside slash commands at spawn admission.

This module owns the loops capability and its adjacent regression tests.
Runtime files contain effectful coordination and adapters. Domain/application
subdirectories, where present, enforce inward dependency rules.

## Reviewed public entry points

- [runtime/builtin-loops.ts](runtime/builtin-loops.ts)
- [runtime/loop-command-catalog.ts](runtime/loop-command-catalog.ts)
- [runtime/loop-constants.ts](runtime/loop-constants.ts)
- [runtime/loop-definition-recovery.ts](runtime/loop-definition-recovery.ts)
- [runtime/loop-delegated-step-recipe.ts](runtime/loop-delegated-step-recipe.ts): `factory:delegated-step`, one orchestrator's plan step built per step (work role-turn, the verify piece or a verifier role-turn, one fix round); never listed or launchable by hand, only [delegation](../delegation/README.md) starts it
- [runtime/loop-spec-sync-recipe.ts](runtime/loop-spec-sync-recipe.ts): `factory:pre-hand-off` (the hand-off's first verification on a snapshot of an Intent's work, after deriving its OpenSpec change when the scribe is on; delegated step role `preflight`) and `factory:spec-sync` (the derivation and a static trace alone; role `scribe`). Never listed. Also what each run left, read from its outputs (`preHandOffChecksOf`, `specHealthOf`) and the notes for the agent.
- [runtime/loop-effect.ts](runtime/loop-effect.ts)
- [runtime/loop-executors.ts](runtime/loop-executors.ts)
- [runtime/loop-factory.ts](runtime/loop-factory.ts)
- [runtime/loop-graph.ts](runtime/loop-graph.ts)
- [runtime/loop-role-engines.ts](runtime/loop-role-engines.ts)
- [runtime/loop-run-hold.ts](runtime/loop-run-hold.ts): why a run whose job row stays `running` is not working (restart, interrupted write, usage limit, budget, question). `GET /jobs` and `GET /jobs/:id` return it as `hold`; every client surface reads the job through it (`jobStatusLook(job)`), so a stopped run never shows as running. Runs startup recovery has not reconciled yet (`ProjectContext.restartPendingRunIds`) read as paused by the restart from the first request. A hold's `since` (the run's last event time) is one seek of `idx_events_job_timestamp (job_id, timestamp)` (project migration 109), never a walk over the run's events
- [runtime/loop-run-manager.ts](runtime/loop-run-manager.ts)
- [runtime/loop-runs-store.ts](runtime/loop-runs-store.ts): besides the run row itself, the per-attempt facts the [loop scorecard](../../../docs/internals/loop-scorecard.md) reads: lineage (`lineage_id`, `attempt_number`: a fork continues its source's lineage, a relaunch of the same loop and ticket set joins it until a success), active time (`active_ms` plus one `loop_activity` start/end event pair per Core invocation, written around `runDefinition` by `runDefinitionEngine`; never inherited by a fork, never the time between invocations), terminal facts (`end_node_id`, Core's typed `failure_code`) and the reserved `evidence_flags`. `total_duration_ms` stays Core's cumulative role time and is not a per-attempt figure. A resumed Core replays its events: `createReplayedLineFilter` ([runtime/loop-definition-execution.ts](runtime/loop-definition-execution.ts)) drops the log line of an event already stored, and only of those
- [runtime/run-attempts.ts](runtime/run-attempts.ts): attempt chains along `fork_of`, the one superseded-attempt rule every list shares, and the `run_continuations` record
- [runtime/loop-turn-limits.ts](runtime/loop-turn-limits.ts) — effective per-step Maximum turns (`GET /loops/:id` `turnLimits`; `null` = no limit on a Core advertising `unlimitedTurns`, where Implement/PR-CI write roles also drop their 300 ceiling) and the turn-limit failure hint the runtime bridge appends
- [runtime/loops-router.ts](runtime/loops-router.ts)
- [runtime/loops-store.ts](runtime/loops-store.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/loops` and any affected consumers.

Rail launches carry `launchConfig` with admitted workflow, engine/model/effort,
profile, repository/workspace and target choices. The launch transaction writes
it to `loop_runs.launch_config_json` before any executor starts, for both legacy
graphs and Core definitions. Fresh mission relaunches read these options through
delivery admission; recovery still uses the original frozen runtime request.

### Reasoning effort of a launch

`runtime/launch-effort.ts` owns the rule. Precedence, most specific first:
explicit launch choice, then the project's (or the loop's own) role setting,
then the global Settings default (Specrails Agents `pipelineEffort`), then
none (the provider CLI's default).

- The plan stage (`delivery/runtime/rail-launch-loop-plan.ts`) resolves the
  level and who chose it, and freezes
  `launchConfig.effortResolution = { requested, source, onUnconfirmed }`
  (`source`: `launch`, `loop`, `role-engine` or `settings-default`).
  `loop_runs.reasoning_effort` is the requested level; the applied one is
  frozen with the run (below).
  `launchConfig.reasoning_effort` and `runtimeProviderOverride.effort` hold an
  explicit choice only, so a Relaunch (and the Intent hand-off's relaunch
  options) never replays a Settings default as a must-confirm choice: the
  default is read again at the next launch.
- A launch door that freezes no launch configuration (a standalone loop from
  the Loops tab or `POST /loop-runs`, Fix PR CI, Test in Mobile Device) says
  who chose the effort on the request itself: `LoopRunRequest.effortSource`
  (`settings-default` when the level came from Specrails Agents, `launch`
  when the caller passed one). The executor builds the same record from it;
  a frozen `launchConfig.effortResolution` wins. A request with an effort
  and no source is an explicit level. Every door that fills the effort from
  the Settings default must declare it, or the default would reach Core as a
  must-confirm level.
- An explicit choice reaches Core in `runtimeProviderOverride` as admitted,
  without an `effortMode`: for Core that is a `required` effort. Core's bridge
  refuses the launch when the installed provider does not confirm the level
  (`RoleEffortUnconfirmedError`, before anything is frozen or spawned;
  `onUnconfirmed: 'refuse'`, unchanged), and Core refuses it again when it
  admits the run, before any spend.
- A Settings default is a preference. When the Core definition run starts
  (`resolveCoreLaunchEffort`, called by `runDefinition`) it is completed into
  the override as `{ effort, effortMode: 'preference' }`, only where no closer
  setting owns the effort (a project role that keeps its own effort, per-role
  providers and a local engine chosen at launch are left alone; a loop with
  its own agents hands it to its `inherit` roles, on a local connection only
  when it declares `supportsReasoningEffort`). Core (capability
  `effortPreference`, contract 5.20) then decides per role invocation: it asks
  the installed provider once in the process that makes the call and either
  sends the level or runs that role at the provider default. Nothing about a
  default can fail a run: not the launch, not Core's admission, not a role
  turn hours later (`onUnconfirmed: 'provider-default'`).
- Desktop does not probe the provider for a default. The decision has one
  owner (Core's executor registry, on capabilities memoised per process), so
  there is no second answer that can disagree with the first. Launch
  validation (`validateRequestedRoleEfforts`) asks Core only about explicit
  efforts; a launch whose only efforts are preferences spawns no probe.
- The default is sent only to a Core that advertises `effortPreference`
  (`coreSupportsEffortPreference`). A Core without it (an older bundled
  release) would treat the level as required and could refuse it after the
  run had spent, so it is sent nothing: the roles keep their own effort or
  the provider default, and the run records `default-not-forwarded` with
  reason `core-unsupported`. The bridge applies the same gate to any
  configuration (`applyEffortModeGate`): without the capability it removes
  `effortMode`, and an effort that was only a preference with it, and says so
  in the run log.
- This is a behaviour change for a Desktop paired with a Core that predates
  `effortPreference`. Until now a Settings default travelled as a plain,
  must-confirm effort on three paths: the prompt steps a loop compiles, the
  legacy Decider binding, and the `inherit` roles of a loop that defines its
  own agents. On such a Core those three now run at the provider default
  (the run log and `launchEffort` say so) until Core is updated. It is the
  price of the rule that a default never refuses a run: release the Core
  that advertises `effortPreference` before, or together with, this Desktop.
- The prompt steps the loop compiles and the legacy Decider binding carry a
  Settings default only with its `preference` mark
  (`params.engine.effortMode`), never as a bare level; an explicit choice
  reaches them unmarked, as before.
- The Loop Decider of a roles launch (`LoopRunRequest.deciderEngine`): a
  Decider engine the project stores keeps its own effort, unmarked. When the
  project stores none the engine is the launch's fallback, marked
  `takesLaunchEffort`: it carries an explicit launch effort as its own, and
  for a Settings default it follows the launch's decision (the level with its
  `preference` mark, or nothing when the default is not forwarded).
- One `effortMode` qualifies a role's base and escalation effort. An
  `inherit` role of a loop that sets its own `escalation.effort` therefore
  owns its effort: the preferred default is not laid under it
  (`loadLoopRuntimeConfig`), so its escalation level stays a must-confirm
  choice.
- What a role really got is Core's record of each provider call: its
  `runtime-efficiency-event` (`kind: 'role-context'`) carries `role`,
  `requestedEffort`, `appliedEffort` (`null` is the provider default),
  `effortMode`, `effortOutcome` (`confirmed`, `unverified`,
  `provider-default`) and `effortReason`. An outcome other than `confirmed`
  is also a run-log line from Core, for example
  `Reasoning effort: requested 'high' (preference), applied provider default (support not confirmed: codex-cli did not report its effort levels).`
  `unverified` is an explicit level that Core confirmed at launch and could
  not re-confirm mid-run: it is still sent, because failing the run then
  would cost the spend already made.
- The launch says once what it handed over:
  `[runtime] Reasoning effort: 'high' (Settings default for codex) is requested as a preference; each role applies it when its provider confirms the level and otherwise runs at the provider default, and says so.`
  or `[runtime] Reasoning effort: the Settings default 'high' for codex is not applied to this run (<why>); those roles keep their own effort or the provider default.`
- The same decision is frozen with the run, as
  `loop_runs.runtime_metadata_json.launchEffort = { requested, applied,
  outcome, source?, reason? }`. `outcome` is `none`, `explicit`,
  `default-preferred` (sent as a preference; `applied` is null because Core
  decides per invocation) or `default-not-forwarded` (`applied: null` is the
  provider default; `reason` is `role-settings`, `mixed-providers`,
  `local-engine`, `config-unavailable` or `core-unsupported`). No database
  column was added: the per-call facts live in the run's stored events.
- MCP v2 `specrails_runs(get)` reads both: `effort` is the level the roles
  really got; when that is not simply the requested level it adds
  `effortRequested`, `effortOutcome` (`default-preferred` before any call,
  `default-not-forwarded`, `provider-default`, `unverified`, `mixed`) and
  `effortByRole` (`requested`, `applied`, `outcome`, `mode`, `reason` per
  role). A role makes many calls (base and escalation tiers; every prompt
  step shares the role `prompt`), so a role reports its worst call
  (`provider-default`, then `unverified`, then `confirmed`), with `calls` and
  `callsNotConfirmed` when only some were not confirmed: a degraded call is
  never hidden by a later confirmed one. A default the launch did not send
  stays visible (`default-not-forwarded`) when the roles confirmed their own
  level. After a provider switch the fields describe the calls made since it,
  and the level the switch asked for is `effortRequested` until a call says
  what a role really got. The loop scorecard reports `effort` for a preferred
  default only when every call was given the same level.

### Effort of a provider switch

Continuing a run on another provider (the limit pause card, the failure
card, `specrails_runs(limit | remedy)`) moves roles for the rest of the run
(`loop-provider-switch.ts`). The offer names a starting effort per target
(the project's for those roles on that provider, else the model default).

- An answer that names an effort is the person's choice: it travels
  unmarked and Core must confirm it, as before.
- An answer that names none (`effort` absent: the card's selector was not
  touched, an agent passed no effort) starts the moved roles at the offered
  level as a preference (`ProviderSwitchChoice.effortMode: 'preference'`,
  `routes.<role>.effortMode`). Nobody picked it, so it cannot refuse a run
  that already spent: Core applies it when the new provider confirms the
  level and runs the role at the provider default otherwise. `effort: null`
  asks for no effort at all.
- A run resumes on the Core it started with. The bridge asks that Core
  (`runtime api`) only when a route carries a mark, and for one without
  `effortPreference` removes the mark and the preferred effort with it
  (`gateRouteOverrideEffortMode`), with a run-log line.
- "Remember for this project" stores the route as it ran: a preferred effort
  keeps its mark in the project's role settings.
- The `provider_switched` event carries `effortMode` for a preferred effort.

Not changed: the run log says "Switched to ..." and "remember" is applied
when the answer is accepted, before Core admits the override. An explicit
level the new provider cannot confirm is still refused by Core at that
point, which is the contract of an explicit choice.

Consequence: a provider whose Settings default is a high effort really runs
Core's roles at it when the provider confirms the level (slower and costlier
than the CLI default those runs used before), on a Core that advertises
`effortPreference`. The run's `effortByRole` and the run log are how that is
seen per run.

### Host facts of a run

`runDefinition` reads what the host provisioned from the env the run's
processes receive and compiles the recipe's `{{host:*}}` tokens with it
(`runtime/loop-host-facts.ts`). Today the one fact is the headless browser
tool: without `SPECRAILS_BROWSE` the architect plans no browser task and
visual checks go to the person. That is never silent: the run log gets
`[runtime] browser tool unavailable: …`, the fact is frozen as
`runtime_metadata_json.hostFacts`, MCP v2 `specrails_runs(get)` adds
`browserTool: "unavailable"`, and a Continue of the run is not told to use
the tool (`recovery/continuation.ts`).

Implement is the default for delivery changes and addenda; an explicit loop
selection takes precedence. Each addendum launch seeds a distinct delta target,
briefs each AI phase, and requires per-addendum coverage before validation/archive.
The retired `factory:revision` id is refused with `builtin_loop_retired`, like the other retired built-in ids (see "Retired built-ins").

When the selected Core advertises both `engineV2: 1` and `workflowDefinitions: 1`,
the `factory:implement` resolves through `loop-core-factory.ts` to an editable Core
definition (the Freestyle and Quick SDD recipes live there too, but only as gallery templates). With `implementationSteps: 1`, Implement expands into independent
architect/developer/fixer/verify/reviewer/archive operations and the recipes
carry loop-owned agents. Older Core packages retain the native implementation
wrapper. See [Desktop workflow ownership](../../../docs/internals/desktop-owned-workflows.md).
With `hostBlockers: 1` (paired Core `engine-environment-repair-and-host-blockers`),
`loop-implement-recipe.ts` compiles both `verify` nodes with `hostBlockers: true` and
`setup: 'configured'`: Core repairs a missing dependency or Playwright browser once
on the host (`[environment] …` lines on the verification channel), runs the project's
`setup` commands before every verification, and routes a precondition it cannot satisfy
to the `blocked` outcome. The recipe maps `blocked` to the `host-blocked` /
`host-blocked-archive` end nodes (`blockerFrom`), whose reason renders the structured
blocker (`kind`, `reason`, `requiredAction`) and whose completion carries
`completion.blocker` for the loop log. The fixer structured output accepts an optional
`blocker`; the `correction-blocker` condition routes it before the candidate-hash
progress check, so an intentionally unchanged candidate is no longer reported as
`correction-stalled`. As for the developer (`developer-blocker-kind`),
`fixer-blocker-kind` ends at `fixer-blocked` only for what the person must provide
(`credential`, `network`, `environment-variable`); any other fixer blocker goes to
`verify`, so a stale or unreproduced one cannot end the run without the host's own check.
An unchanged fixer candidate is not a stall yet when it repaired the environment instead of the
code (a missing dev tool installed into the ignored `node_modules`, a gitignored env file):
`correction-environment` (`ENVIRONMENT_REPAIR_EXPR`) sends it back to `verify` once per candidate
(`mark-environment-reverify`) when verification failed and Core reported the surviving failure as
environmental (`environmentRepairSignal`, `$outputs.verify.environmentFailure`) or the fixer filled
its optional `environmentRepair`. The fixer turn already spent its correction attempt, so the budget
still bounds the loop, and a second unchanged correction on the same candidate stalls. With Core
`reviewTriage: 2` the reviewer prompt asks for `[advice] ` / `[out-of-scope] ` findings, which Core
moves to `reviewNotes` (shown in the review packet) so they never start a correction round. Developer and fixer turns receive
`verificationProposalsFrom: 'architect'` so write roles see the complete host plan.
A failed `validate` (OpenSpec validation or archive preflight) or a `freeze` the artifact
contract refuses (for example tasks that edit frozen artifacts) sends the architect back
only within `PLAN_REPAIR_LIMIT` = 2 repairs (`plan-repair-budget` / `count-plan-repair`);
a failure planning cannot repair, such as a legacy main spec without `## Purpose` /
`## Requirements` (main specs are read-only to the plan role), ends at `plan-invalid`
instead of re-planning until `maxIterations`. The architect prompt also keeps tasks to
repository work (proposal, design and specs freeze before implementation) and turns a
need only the person can meet into a low-confidence question, never an invented gate. It also ties each acceptance criterion to the check that proves it (host verification runs
proposals outside the role sandbox, so it can use Docker when the environment facts say the host
reaches it), and the reviewer judges criteria by that evidence. With Core's `verificationSummary: 1`
(and host blockers) a `baseline` verify node runs the host checks on the unchanged code before the
developer: a broken setup or host precondition ends at `host-blocked-baseline` before any AI spend,
and `{{outputs.baseline.summary}}` tells the developer, fixer and reviewer which failures predate
the change.
With Core's `questionOptions: 1` the architect also returns `questionOptions` (ending with
`not-here`), `recommendedOption` and `questionWhy`, the `clarify` question carries them
(`optionsFrom: 'architect'`, `endsRun: ['not-here']`) and a rejected approval ends at `rejected`
with the person's reason; every pause a person answers is rendered as one card
([run questions](../../../docs/internals/run-questions.md)).
#### Implement on a Core with the loops phase-1 capabilities

Each item below is opted into only when Core advertises its capability; without it the recipe
compiles exactly the graph described above (the pinned Core gets today's graph, byte for byte:
`loop-implement-recipe.test.ts` and the recorded generation 6.13.0 pin that). Nothing here waives
a check: every shortcut is recorded and shown.

- **Baseline first** (`verificationBaseline`, with `hostBlockers` and `verificationSummary`).
  `initialize-plan` → `baseline` → `architect`: the configured checks run on the unchanged code
  before any role turn, with `baseline: true` and without `additionalCommandsFrom` (an architect
  proposal is expected to fail on the unchanged code, so it never runs there). A host blocker ends
  at `host-blocked-baseline` before any model spend; a project with no configured check skips
  cleanly. What only the plan can show is still found before the developer: when the architect
  proposed commands, or the baseline skipped because the project configures no check
  (`PREFLIGHT_NEEDED_EXPR`), `preflight` runs the whole plan once on the unchanged code and a
  host blocker (a proposal whose toolchain is missing, a repository no command covers, no check
  at all) ends at `host-blocked-preflight` with no write-role turn spent; a red result there is
  expected (the proposed test does not exist yet) and never fails the run. When the plan adds
  nothing to the configured checks the preflight is skipped, so the common case stays at one
  suite run before the developer. `{{run.baselineSummary}}` is Core's `baselineNote` (red twice = pre-existing, red then
  green = an unreliable check) and reaches the developer, unblock, fixer and reviewer as context
  that waives nothing. `verify` and `verify-archive` carry `baselineFrom: 'baseline'`, so each
  failed command is placed against the baseline in their output. Without the capability the
  baseline stays after the plan, as before.
- **Flaky confirmation** (`verificationFlakyConfirm`). `verify` and `verify-archive` send
  `flakyConfirm: 'auto'`: Core runs the plan once more for a red result with a port, launch or
  timing signature, never for a test the change added, modified or tagged. A pass on re-run goes
  through `record-flaky-pass` / `record-flaky-pass-archive` (`IMPLEMENT_FLAKY_PASS_NODES`), which
  put Core's `flakyNote` in the reviewer prompt as a note for the person, never a defect.
- **Unreproduced failure** (same capability). An unchanged fixer candidate after a red
  verification is verified once more (`correction-unreproduced` → `mark-unreproduced-reverify`,
  `UNREPRODUCED_REVERIFY_EXPR`: once per candidate, never on top of an environment
  re-verification) instead of ending at `correction-stalled`. Core decides what a pass then
  means: a flaky pass on record, or `intermittent` for a test the change owns (still a failure).
  An intermittent test of the change goes to the fixer FIRST, once per candidate and inside the
  correction budget, with both executions (`verify-intermittent`, `INTERMITTENT_FIRST_EXPR`);
  the person is asked only when the fixer could not make it deterministic. The same failure
  again goes to the person (`verify-unsettled`, `UNSETTLED_RED_EXPR` → `checks-decision`). The
  two cases are two questions (`CHECKS_DECISION_NODES`). On a Core without
  `verificationReverify`, "run the checks again" is offered only for the same failure, and says
  that a third identical red ends the run (Core stops it itself, `verification_no_progress`);
  for an intermittent test it is not offered at all, because a third verification of the same
  code fails whatever it prints. A red `verify-archive` is
  verified once more (`archive-reverify`) unless Core already settled it inside the visit
  (`archiveReverifyExpr`: its own confirmation run reproduced the failure, or the failing test
  is the change's), and then ends at `archive-verification-failed`; the recipe has no
  correction after the archive, so nothing changed after the review can be delivered.
- **Requested re-verification** (`verificationReverify`, `supportsRequestedReverify`). `verify`
  names two run variables (`REVERIFY_REQUEST_VARS`): the recipe sets one to the receipt id of the
  red result it sends back on purpose, when the person answered "run the checks again"
  (`request-person-reverify`) and when the environment was repaired outside the candidate
  (`mark-environment-reverify`). Core is told who asked: the person's variable goes in
  `personReverifyVars` (`PERSON_REVERIFY_VARS`) and the environment one in `reverifyVars`
  (`RECIPE_REVERIFY_VARS`). Both keep an identical failure out of Core's no-progress count. Only
  the person's request lifts the rule that a test this change owns which failed and then passes
  is `intermittent`: the environment request may rest on nothing but the fixer's word that it
  repaired something, so after it such a test is still a failure for the fixer and then for the
  person. Every red result records its receipt first
  (`verify-red` → `record-red-receipt`, `redReceipt`); an intermittent visit keeps the red one,
  as Core does, because its own receipt is green. On such a visit Core does not count an
  identical failure toward its no-progress stop (at most three requests of one failure), so the
  failure comes back to the question instead of ending the run, bounded by the decision cap:
  `request-person-reverify` records the candidate (`personReverifyCandidate`) and `verify-unsettled`
  also holds when Core reports the failure as the one that request sent back
  (`PERSON_REVERIFY_RED_EXPR`), on every route (after an environment failure too), so the
  person's request never becomes a correction round nobody asked for. A pass the person asked
  for is a pass on a re-run that was asked for (`flaky_pass`, through `record-flaky-pass`, so the
  delivery says it), also after a failure of the environment. With the capability both questions
  offer "run the checks again".
  The automatic re-verification of a failure the fixer did not reproduce is not a request: a
  pass there on a test the change owns stays `intermittent`. `verify-archive` never takes the
  param. Intent → Spec sends the request of "I repaired it: run the checks again"
  (`FLOW_REVERIFY_REQUEST_VAR` on `check`, set in `count-environment-retry`) as the recipe's
  (`reverifyVars`): its question promises no mark, a pass after a failure of the environment is a
  repaired environment, and a test of the change that failed for another reason stays intermittent.
- **Ceiling of node visits.** Core counts every visit of a node (`maxTransitions`) and a fork or
  a Continue inherits the count of the run it starts from. The graph a Core released before
  phase 1 compiles keeps 200 (`IMPLEMENT_MAX_TRANSITIONS`). The phase-1 graph has more bounded
  budgets and routes each through more nodes: every budget spent in one run is some 260 visits,
  so its ceiling is `IMPLEMENT_EXTENDED_MAX_TRANSITIONS` (800), which also leaves room for a
  dozen rounds a person grants with Continue. The recipe test walks that run and fails if the
  ceiling stops leaving that room.
- **Requirement trace gate** (`requirementTrace`, and the piece listed in `CORE_NODE_KINDS`,
  which lists it: `supportsRequirementTrace`). `tasks` → `trace` → `verify`: gaps (a requirement without a
  tagged test, a hollow test, an unknown tag) go back to the developer with the exact list
  (`{{run.traceGaps}}`) before any verification or review is spent, only when the candidate
  moved since the last return (`traceReturnExpr`) and within a budget of its own:
  `trace-budget` / `trace-receipt-budget` are plain `traceRepairs < traceRepairLimit`
  conditions (`TRACE_BUDGET_EXPR`, `TRACE_REPAIR_LIMIT` = 2 per lineage), so the lineage reader
  names it as a budget and a continuation never resets it. A trace return never spends an
  implementation attempt: that budget counts unfinished tasks only, and its ends
  (`implementation-exhausted`, `implementation-stalled`) keep saying exactly that. No end closes
  the trace budget: when it is spent the run goes on to verification and review, where the
  correction rounds can still close a gap. After a passing verification `trace-receipt`
  (`mode: 'receipt'`) runs against the receipt; a tagged test no passing command reached
  (`not-executed`) is returned to the developer once per candidate inside the same budget, and
  is otherwise the reviewer's to judge. Its summary is the reviewer's `{{run.traceSummary}}`
  with the rule that a tag proves presence, never demonstration. With
  `requirementTraceUntestable` (`supportsDeclaredUntestable`) both trace nodes send
  `untestableFrom: 'developer'` and the developer's schema gains the optional `untestable`
  list (`[{requirement, reason}]`): a requirement no automated test can demonstrate is then
  `attention` (the author's claim, listed for the reviewer), neither a gap nor clean.
  `attention`, `incomplete`, a trace that could not run and a candidate whose verification
  failed are never read as clean and never sent back to the author; the run never fails on a
  trace.
- **Receipt carry** (`receiptCarry`). `archive` sends `carryReceipt` (`ImplementRecipeOptions`,
  default `compare`; `withReceiptCarryMode(graph, mode)` sets it on an already built graph).
  `compare` certifies nothing: `archive-carried` is false, `verify-archive` runs as before and
  the completion reports `carry_compare_*`. Only `trusted` with an eligible carry
  (`$outputs.archive.carried == true`) skips `verify-archive`; the completion then carries
  `carried_receipt`. The mode of a launch is the project's policy, not the recipe's:
  `LoopRunManager` sets it on every fresh launch (`launchGraphWithReceiptCarry`,
  `receipt-carry-policy.ts`): a loop reaches `trusted` by earning it, unless the person said no (see [loop scorecard](../../../docs/internals/loop-scorecard.md#receipt-carry-policy)).
- **Decisions instead of failure ends** (`questionOptions`, `verificationSummary` and
  `endStopCode`). With the correction budget spent, or a correction that changed nothing, and
  every host check green on the candidate the reviewer judged (`REVIEWED_GREEN_EXPR`), the run
  asks the person (`review-decision`): one more round (`grant-correction` raises the limit by
  one) or stop (`stopped-by-person`, stop code `policy_end`). With red checks the budget end
  stays `correction-exhausted`. `checks-decision` offers correct once more, run the checks
  again, or stop (`stopped-on-checks`, `verification_failed`); it never offers a delivery. A
  question waits for the person: no option is chosen for them, a free-text answer means one
  more round with their words in the history, and an unanswered question is still pending
  after a resume. `PERSON_DECISION_LIMIT` = 3 questions per ticket lineage (the counter is a
  run variable, kept by forks and continues; the cap is a literal in the condition, because
  `counter < $vars.limit` is how a recipe declares a budget of rounds a Continue may extend,
  and a question is not one); after that `correction-exhausted`, `correction-stalled` or
  `checks-unresolved` end the run. Answers arrive through the ordinary question path
  (`specrails_inbox` / `specrails_runs` `answer` with `optionId`).
- **Delivery with open findings** is off unless the launch passes `openFindingsDelivery: true`.
  Then `review-decision-deliverable` adds the option `deliver-open-findings`, offered only
  under `OPEN_FINDINGS_ELIGIBLE_EXPR` on top of the green check: the reviewer's typed
  `requirementIssues` list is present and empty, security met its threshold, and the
  receipt-mode trace of that same candidate is `clean`. Only the explicit choice delivers
  (approval, archive and the verification after it still run), and the run ends at
  `done-open-findings` (`IMPLEMENT_OPEN_FINDINGS_END`), whose reason starts with
  `accepted_with_open_findings`: never a clean delivery. The acceptance belongs to the candidate
  the person saw (`openFindingsCandidate`). When the archive sends the run back through
  verification and review (`archive-retry`), the same verified candidate goes on to the archive
  without another round on findings already accepted (`open-findings-standing` →
  `open-findings-same-candidate`); a candidate that changed since is judged from scratch
  (`clear-open-findings`), and any correction round withdraws the acceptance (`begin-correction`),
  so a change that is corrected and approved afterwards is delivered as a clean one. Over MCP the
  confirmation of that choice is bound to the pending question (its interrupt id and words):
  a token issued for an earlier question of the run answers `stale`
  (`server/mcp/v2/core/question-binding.ts`).
- **Read-turn retry** (`nodeRetryCodes`). The architect and reviewer (and the Intent → Spec
  review: one shared list) carry `READ_ROLE_RETRY`: two attempts (Core's own default) for a
  provider execution error, a cut-off reply, an idle timeout or a request error: a fresh full
  turn. A provider outage is not in the list: Core's CLI executor already waits it out (15 s,
  45 s) and is the only layer that owns that retry. Write turns are never retried by a node; a start that
  failed before any work is the executor's retry (runtime config `resilience.launchRetry`).
- **Typed ends** (`endStopCode`). The ends added above name their stop code as Core `end`
  pieces. Existing ends are unchanged; Core derives their code from the node id.

Not consumed: a verification digest in prompts (Core's `summary` has no test counts or
executed test files for passing commands, so the reviewer and fixer still read the whole
`{{outputs.verify}}`), `failureSet: 'complete'`, and `archiveFrom` on `done` (the base refresh
re-verifies a merged candidate from `verify-archive`, which that binding would refuse).
Tests: `loop-implement-recipe.test.ts` (every branch, every capability alone and without each
one), `loop-implement-phase1-paired.test.ts` (real Core, `SPECRAILS_CORE_SOURCE_DIR`).

`configurableImplementGraph(capabilities)` omits `hostBlockers`, `setup`, `blockerFrom`
and the `blocked` edges on an older Core; `effectivePieceOutcomes` in `loop-graph.ts`
(and the client `effectiveOutcomes`) advertise `blocked` for `verify` only with the flag.
`loop-agent-defaults.json` shares the developer/fixer environment sentences with Core's
builtin prompts (`loop-agent-defaults-environment.test.ts`).
Quick SDD and Freestyle prompts explicitly pause on `LOOP_BLOCKED` questions;
resume forwards the answer without replaying completed phases.
Quick SDD uses two native skill prompts plus real validation, archive and host
verification before and after archive. Freestyle alternates verified edits with
an evidence-based decision and preserves the no-progress bound. Every successful
factory exit requires verified delivery. Empty configured checks cannot fabricate
a verification receipt. New definition launches detect existing workspace checks
when configured checks are absent; Quick SDD rejects a missing verification plan
before any AI step. Resumes retain their original checks. Older retained Core
packages receive the legacy graphs.

The Freestyle gallery template needs `{{cmd:freestyle}}`, which `project-router-loop-runs` and the launch checks gate on an adapter whose `capabilities.freestyle` is true:
Claude, Codex, Gemini, Kimi and local engines. Codex and Gemini were enabled
only after real end-to-end runs (`openspec/changes/freestyle-codex-gemini`); the
opt-in `loop-factory-freestyle.live.test.ts` reproduces that evidence through
`createLoopExecutors().runDefinition`, the real bridge and a built Core with
real provider CLIs (`SPECRAILS_LIVE_FREESTYLE_PROVIDERS=codex,gemini`,
`SPECRAILS_CORE_SOURCE_DIR`, optional `SPECRAILS_LIVE_REPORT_DIR`). Interactive
Freestyle (in-job chat + Finalize) still requires `persistentStdin` (Claude).

Legacy Quick SDD also implements full specs without addenda or a PR. Its normal path is
prepare → strict preflight → apply/tests → strict validation → archive (two AI
phases). `failureRecovery` allows one in-run phase retry or an artifact-only repair
followed by revalidation; it never resets run budgets or changes the frozen target.
See [scope, recovery and metrics](../../../docs/internals/spec-addenda.md#quick-sdd-scope-and-efficiency).

## Run execution structure

`runtime/loop-run-manager.ts` is the public entry: `LoopRunManager` owns the
resident per-run state (spawned children, interactive sessions, pauses,
cancellation, definition claims, run caps) and re-exports the contract and
helpers below, so consumers keep importing from it. `_run` only orchestrates
admit → launch → execute → settle over a shared `LoopRunContext`
(`loop-run-context.ts`: the narrow `LoopRunHost` port, resolved limits,
mutable run state and the `NodeStep` routing result).

| Unit | Responsibility |
| --- | --- |
| `loop-run-contract.ts` | Executor port, request/result, run-event payloads, budget-pause types |
| `loop-run-launch.ts` | Request freezing, limits, launch transaction, run header and `loop_graph`, run cap |
| `loop-run-events.ts` | Seq allocator, `loop_step` / `loop_step_end` / log / raw-frame emission |
| `loop-run-ledger.ts` | Stage `loop_step_recovery` before a spawn; record the settled step and totals |
| `loop-step-accounting.ts` | `ai_invocations` rows and orphan step recovery (startup, teardown, settle) |
| `loop-run-pauses.ts` | Human-decision, `budget_paused`, `limit_paused` and `user_paused` pauses |
| `loop-limit-pauses.ts` | Durable `limit_paused` record (`queue_state` `limit_pause:<runId>`: provider, `resumeAt`, automatic resume) that survives a restart |
| `loop-user-pauses.ts` | The person's Pause of a Core definition run: durable record (`queue_state` `user_pause:<runId>`) written when Pause is asked, stamped when Core parks at the next step boundary (`runtime pause`, reason `requested`, unique request ids), cleared by any resume or the settlement. While it exists the run holds as `paused` by you (`hold.byYou`), gives its capacity slot back, survives a restart as paused and never resumes by itself (startup recovery skips it); Resume continues the same attempt in place. `LoopRunManager.requestUserPause` / `resumeUserPause` / `userPauseControl` |
| `loop-budget-pauses.ts` | Durable record (`queue_state` `budget_pause:<runId>`) that a restart retained a run parked at its budget, so the run stays held by the budget instead of a generic restart Resume; cleared when a resume moves the run on; `budget_hold:<runId>` records which cap holds it and when it resets |
| `loop-budget-reset-resume.ts` | A run held on the DAILY budget resumes by itself at the budget's own reset (`resetsAt`, local/UTC midnight per scope), setting `resume_runs_on_daily_reset` (default on, `resumeOnDailyReset` option). Resident: `awaitBudget` schedules it on the wake-aware clock and re-checks every cap when it fires. Retained over a restart: `budget_hold:<runId>` (which cap, when it resets) is scheduled at startup (`scheduleRetainedDailyBudgetResumes`) and resumes through the person's Resume path (budget gate, capacity admission). Never a run paused by you, held by its per-run cap or a weekly/monthly cap. Log line + `run-budget-reset-resume` run event |
| `loop-restart-resume.ts` | Why a run was NOT continued is kept with the run as a structured code (`queue_state` `restart_resume_wait:<runId>`, `RESTART_WAIT_CODES`: `disabled`, `interrupted_write`, `repeated_interruption`, `resume_cap`, `status_unavailable`, `resume_failed`) and travels on its hold (`RunHold.code`, `RunHold.restartResume { attempts, limit, last }`), so the app and MCP read the reason as a field, not from the log. A Core run that was executing when the app stopped continues by itself once after the restart (setting `resume_runs_after_restart`, default on), through the person's Resume path. `planRestartResume` (pure) never resumes a run the person paused, one with an open question/approval/gate, one a budget or usage limit holds, one that was already waiting, or one whose write step was cut mid-flight (that stays the person's Resume, with a log line saying so). One automatic resume per run per server process (`queue_state` `restart_auto_resume:<runId>`); interrupted again within 5 minutes, it waits for the person; and never more than `RESTART_AUTO_RESUME_LIMIT` = 3 automatic resumes of one run in all (the native shell relaunches a server that dies, so a restart is not always a person's act). Log line + `run-restart-auto-resume` run event. Composed by `resumeRunsInterruptedByRestart` in `project-context-recovery.ts` |
| `loop-budget-resume.ts` | Per-run cap gate for resuming such a retained run (`{ runCap: 'ignore' }` / `{ runCap: 'once' }` / `{ runCapUsd: n }`, 409 while the cap stands), same answers as a resident budget pause |
| `loop-run-turn-estimates.ts` | What a Core run's next AI step is expected to cost, for the per-run cap. A turn already started cannot be stopped, so the cap is enforced BEFORE a step, against that step's estimate: its largest earlier turn in this run, else the median of its turns in the project's recent runs on the same provider/model (`runtime-efficiency-event` role-context rows joined to `ai_invocations`), else a rate-card estimate of a typical turn of its kind. The next step comes from Core's `runtime-graph` (nodes + edges; the loop definition before Core starts): AI nodes reachable through non-AI nodes, preferring steps the run has not run (a way back is a retry), the most expensive one when it branches. Checked before Core starts the first AI step, armed as a cooperative pause while each AI step runs (this step's + the next step's estimate), and decided at the pause with what the step really cost. A Core graph without edges, and legacy traversal, keep the largest-turn projection. **Run this step once** (`{ once: true }`) waives the cap until the next AI step starts |
| `loop-legacy-traversal.ts` | Engine-1 traversal: between-step guards and node dispatch |
| `loop-node-ai-step.ts`, `loop-node-shell.ts`, `loop-node-decider.ts` | One executor per executable node kind |
| `loop-phase-recovery.ts` | Single in-run `failureRecovery` retry/repair routing |
| `loop-ai-step-signals.ts`, `loop-run-vars.ts` | Pure step judgments; history, `{{run.*}}` variables, change identity |
| `loop-interactive-ai-step.ts` | Resident interactive session for one AI step |
| `loop-definition-execution.ts` | Core definition delegation (engine 2) |
| `loop-run-settlement.ts` | Accounting reconciliation, outcome acceptance, `finishLoopRunAndJob`, terminal broadcasts |

`loop-run-characterization.test.ts` pins full run traces (event order, seqs,
payloads, broadcasts, accounting rows, terminal rows) and traversal routing;
a snapshot change there is a behaviour change.

## Template catalog

`runtime/loop-templates.ts` serves the eight starters in
`CORE_STARTER_TEMPLATE_IDS` plus the two former built-ins, `quick-sdd-openspec`
("SDD Quick (OpenSpec)") and `freestyle`, built by the same recipes the factory
used (`opsxLifecycleGraph`/`fixLoopGraph` on older Core, `coreFactoryGraph` with
engine 2). With `engineV2` + `workflowDefinitions` they are
Core definition graphs; older Core packages receive the legacy graphs. Legacy-only
templates are not bundled, because a Core without engine 1 refuses them.
`opsxLifecycleGraph` is the legacy-Core Quick SDD template graph.

## Editable built-in loops

Desktop migration 31 adds `builtin_id`, `builtin_default_hash` and
`published_graph` to `loops`. `runtime/builtin-loops.ts` (effectful coordinator)
seeds one Published row per built-in whose id IS the canonical factory id
(`factory:implement` only). `factory:batch` is never seeded. Seeding runs when the desktop router registers the loops routes (startup)
and again on `GET /loops` and `GET /loops/factory`; it is idempotent
(`INSERT OR IGNORE` in an immediate transaction).

- A row is **unedited** while the hash of its name, description and graph equals
  `builtin_default_hash`. When Core capabilities are known and the default variant
  changed (Core upgraded or an older package retained), unedited rows are refreshed.
  User edits are never overwritten. If Core cannot be loaded, missing rows get the
  legacy variant and existing rows stay as they are. A Freestyle row is kept when
  the capability disappears; launch then fails with the existing provider check.
- `publishLoop` writes `published_graph` for every loop, and migration 31
  backfills it for loops that are already published.
- `resolveBuiltinLoop` is used by every factory-id launch (`rails-router`) and by
  `GET /loops/factory`. An edited Published row runs its graph. An edited Draft
  runs its `published_graph`, so rails keep working during an edit. An unedited or
  missing row runs the current code default. Edited graphs pass graph validation
  and `assertEngineSupport` before any run or worktree is allocated.
- Built-ins are edited through the normal `PUT`/`publish` flow. `PUT` is allowed
  while a run uses a built-in: `normalizeLoopRunRequest` (`loop-run-launch.ts`) clones the request graph and
  definition runs resume from their frozen request, so an edit cannot reach a live
  run. Other loops keep the running guard. `DELETE` and `unpublish` return
  `409 builtin_loop`. `POST /loops/:id/restore-builtin` resets a built-in to the
  current default and publishes it (409 while running). `POST
  /loops/factory/:id/fork` duplicates the built-in's current content.

## PR CI loop (`factory:pr-ci`)

`runtime/loop-pr-ci-recipe.ts` is the graph Core runs to keep an attached PR green: `host-task` nodes (`pr.update-base`, `pr.checks`, `pr.sync`) for host effects, `role-turn` fixer (`correct`) and conflict resolver (`resolve`), local `verify`, bounded budgets, and no human piece. It is listed only with Core `hostTasks` (`launchable: false`) and is an editable built-in like Implement: seeded as the row `factory:pr-ci` (only with `hostTasks`), shown in Loops, edited, published and restored in place. Every door runs `resolveBuiltinLoop`: the delivery's `POST /rails/:railIndex/pr-ci` and the mission offer (`prCiLaunchGraph`). It keeps its id (the CI offer, settlement and host-task targets key on it), so it is never copied (`409 pr_ci_not_copyable` on duplicate/fork) or run as a generic loop (`400 pr_ci_requires_delivery` on `POST /:projectId/loop-runs`); its on-demand door is **Run on a PR** on its Loops card (`POST /api/pr-ci/runs`, a mission-origin admission in the project that owns the PR's repository). Publishing an edit checks `prCiGraphContractErrors` (`422 pr_ci_contract`): it keeps a `pr.checks` wait and a `pr.sync` push, every push `requiresVerified`, only the host tasks Desktop performs, and `change: none`; prompts, budgets, waits and shape are free. `graph.config.deliveryRequiresVerified: false` because success is CI green on GitHub; every push is gated by a verified candidate inside the graph. `runDefinitionLoop` resolves `host-task` interrupts through the `resolveHostTask` port (LoopRunManager option `hostTasks`), never `awaitHumanDecision`. Tests: `loop-pr-ci-recipe.test.ts`, `loop-pr-ci-paired.test.ts` (real Core, `SPECRAILS_CORE_SOURCE_DIR`), `loop-definition-host-task.test.ts`.

## Retired built-ins (Freestyle, Quick SDD)

Only Implement (and the platform-run Intent -> Spec) is built in. Freestyle and
Quick SDD (OpenSpec) are gallery templates the user adds explicitly
(`POST /loops/from-template/:id`); nothing in the app, MCP tools or agent prompts
offers or launches them. Compatibility rules:

- **Launch.** `mode: freestyle` / `ultracode` and the ids `factory:freestyle`,
  `factory:sdd-quick-openspec`, `factory:openspec`, `factory:revision` get
  `400 builtin_loop_retired` (`replacement: factory:implement`) from the rails
  launch and relaunch routes, before any engine validation. We refuse instead of
  silently running Implement, a heavier and costlier workflow than the one asked for.
- **Stored rails.** Project migration 87 and the rails routes fold a stored
  `freestyle` mode to `implement`; the client reads a persisted pick on a retired id as Implement.
  Agent `rail-launch` proposals do the same when parsed.
- **Seeded rows.** `ensureBuiltinLoops` runs `retireBuiltinRows` on every pass:
  an unedited row is deleted (the template replaces it); an edited row becomes an
  ordinary user loop with a fresh id, keeping name, graph and Draft/Published
  state, so no edit is lost. `GET /loops/factory` and `/loops/factory/:id/fork`
  no longer know the retired ids.
- **History and in-flight work.** Loop runs, jobs and deliveries keep their stored
  `loopId`; runs resume from their frozen request, and queued legacy
  `/specrails:freestyle` jobs still execute (QueueManager keeps that path).
  `LoopChip` still labels the retired ids.
- **Not preserved for gallery copies:** the primary-repository pin of the Quick SDD
  `archive` step is detected by its `openspec archive` command, so copies keep it.

## Core definition authoring

`loop-definition.ts` is a pure adapter from persisted visual graphs to Core JSON.
It resolves host tokens once, preserves component interfaces and derives a bounded
transition budget. `loops-router` obtains the authoritative piece and definition
schemas from the selected Core CLI and performs structural validation before
publication. Launch must bind and validate the actual project configuration again.
`loop-effect` conservatively isolates Core writes before role bindings are known.
The builder never mixes Core pieces with legacy Desktop execution nodes.

AI steps (`role-turn`, `decider`, `derive-change`, `prompt`) compile with a
total time budget, unless the step sets its own `timeoutMs`. If the loop's
`aiStepTimeoutMinutes` is positive, that is the budget. Otherwise the loop
agents' `limits.timeoutMs` applies (left to Core); with neither set, the
budget is `0`, which means no total limit. Core's own default of one hour
therefore never stops an Implement agent. Core's idle timeout still stops a
step that goes silent.

The client schema forms, outcome handles and component navigation consume this
catalog. Saved legacy graphs continue to use their existing editor and execution
path. See the [authoring protocol](../../../openspec/changes/core-agent-engine/desktop-authoring-protocol.md)
for publication identity and nested-budget decisions.

Catalog version 3 adds `assign`, a non-AI scoped variable update. Its inspector
offers typed JSON values and signed integer counter adjustments. Core validates
variable names and commits the entire update atomically; invalid counters cannot
partially apply companion assignments. Publication rejects this piece when the
selected Core catalog does not support it. Assignments inside mapped components
remain local to that component scope.

## Definition recovery ownership

`loop-definition-recovery.ts` probes the retained Core CLI using frozen host inputs with four subprocesses at most, a 15-second timeout per run and bounded output. Startup waits for these observations before orphan reconciliation and worktree recovery. If the frozen mounts are unavailable, read-only inspection uses the owned retained
journal via `status --run-dir`; redirected journals are rejected. It preserves
Core's actual terminal/pause state and reports `runtime_scope_unavailable` with
resume disabled. Execution still requires the original validated host scope.
An unavailable probe is not evidence that implementation failed. Completed Core work remains pending Desktop settlement, and restart-paused v2 deliveries retain their building state and worktrees.

The manager acquires a durable per-project execution claim before asynchronous admission. Claims fence overlapping checkout paths across distinct runs and forks, canonicalize existing symlinks and are released on errors and terminal completion. A human pause releases the claim; continuation reacquires it. Startup clears pre-allocation/terminal dead claims, preserves live or uninspectable Core owners, and keeps the exact recoverable attempt IDs supplied by Core. The per-run Core lease and the host's cross-run worktree claim enforce different ownership boundaries.

After fork adoption, the parent is immutable history. Startup reconciles the
child's ownership and clears obsolete parent host claims without rewriting the
parent run or job. Live-run lists, edit guards and repository references exclude
adopted parents; historical run listing continues to include them.

Definition resume admission is synchronous through `beginDefinitionResume`;
the returned promise represents execution completion, so HTTP can acknowledge
admission without waiting for a human question. `resumeDefinition` retains the
promise-rejection contract for existing callers. `loop-definition-controls.ts`
validates pending question/approval IDs and exact recoverable attempt IDs from
the retained Core journal. Resuming clears the restart marker so a later
recovery request cannot release an active writer's claim.

`runtime/definition-cancellation.ts` coordinates cancellation acknowledgement
and terminal settlement through narrow observation/control/settlement/clock
ports. It waits for Core's lease, reissues the same idempotent request when an
expired writer leaves unfinished work, and defers to startup recovery on shutdown.
Project HTTP composition owns observer deduplication and durable diagnostics.

## Original graph preservation

Desktop database migration 30 adds an original-graph snapshot. On the first save
from legacy execution nodes to Core pieces, `updateLoop` preserves the exact
stored JSON and its timestamp in the same immediate transaction as the edit.
The result is Draft; later edits and conversion retries cannot overwrite the
original. New Core definitions and incomplete drafts have no invented backup.

`GET /api/loops/:id/legacy-graph` exposes an existing backup without modifying or
publishing the loop. The library offers **Export original graph** only when a
backup exists. Importing that export creates a separate draft under the existing
import rules. This protection does not automatically migrate saved graphs or
permit removal of the legacy engine before the measured rollout gate.

Publication freezes the content that Core validated. The final immediate
transaction refuses a changed name, description, graph or publication state
with `409 loop_changed`; the newer edit remains Draft. Second-resolution edit
timestamps are not used as a concurrency token.

## Reviewable legacy conversion

`POST /api/loops/:id/convert` runs the pure `runtime/loop-compat.ts` projection,
then the existing compiler and Core structural validator (catalog version 5 or
newer). The optional `repositoryId` supplies an explicit scope for unbound legacy
shell nodes. Running loops and concurrent content changes return conflicts.
Successful conversion saves a Draft and its immutable original in one transaction;
retrying that conversion returns the same saved draft. Publication stays explicit.

The projection uses ordinary Core assignments and conditions to preserve sticky
failed-pass state, iteration/step bounds and single-use repair allowances. Decider
provider choices are frozen through the bridge's declared-role binding port.
Native batch work uses ticket maps; canonical OpenSpec validation/archive commands
use pinned pieces with exact archived-target support. Arbitrary shell commands
retain their selected repository and are not rewritten by substring matching.
All converted writers require host verification. The policy stops after two
consecutive failed AI attempts; successful AI attempts reset that counter.

## Migration assessment

`GET /api/loops/migration` ([loop-migration.ts](runtime/loop-migration.ts)) reports
every saved loop against the installed Core (catalog 5 or later, else 409):

- `current`: a Core definition that still validates;
- `invalid`: a Core definition, possibly published, that the installed Core no
  longer accepts. It stays published until someone fixes it;
- `convertible`: a legacy loop that converts and validates, so it can be converted
  explicitly with `POST /loops/:id/convert`;
- `needs_attention`: a legacy loop with conversion issues, for example a missing
  repository binding (the migration never infers one);
- `running`: an executing loop, which is not validated.

The assessment is read-only. It never converts, publishes, unpublishes or writes
backups; conversion keeps its atomic original-graph backup and returns the loop
to Draft for review.

## Recipe version skew

Core validates a definition against closed schemas: one param, node kind or
top-level field the installed Core does not know rejects the whole definition
(`definition_invalid: /nodes/<id>/params: must NOT have additional properties`)
and every launch of that loop fails before its first step. A recipe therefore
adds anything newer than its baseline only behind the Core capability that
proves the installed Core accepts it, and compiles to a smaller but valid
definition otherwise.

| Recipe | Offered with | Baseline (needs no gate) | Gated additions |
| --- | --- | --- | --- |
| Implement (`configurableImplementGraph`) | `workflowAgentSteps` | what Core 6.2.0 accepts | `hostBlockers`, `verificationSummary`, `unlimitedTurns`, `humanTasks`, `roleDecisions`, `machineInstalls`, `questionOptions`, `reviewTriage`; loops phase 1: `verificationBaseline`, `verificationFlakyConfirm`, `requirementTrace`, `receiptCarry`, `endStopCode`, `nodeRetryCodes` |
| Intent → Spec (`flowSpecGraph`) | `deriveChange` | what Core 6.7.0 accepts: the fixer stance, `setup`, `additionalCommandsFrom`, `allowArchived` | `hostBlockers` (blocked checks, leaving verification to CI); `hostTaskInline` (the tag step's `artifacts: 'test-evidence'`); loops phase 1, each on its own flag (`flowSpecFeatures`): `endStopCode` (typed ends, separate budgets, the no-progress stop), with `questionOptions` and `verificationSummary` the questions to the person, with `environmentRepairSignal` the environment branch, `verificationFlakyConfirm`, `verificationReverify` (the person's retry after an environment repair is a requested re-verification), `requirementTrace`, `receiptCarry`, `nodeRetryCodes`; with `endStopCode` an archive refused as `unverified` / `candidate_changed` is checked and reviewed again (`archive-retry`) |

Intent → Spec and loops phase 1: a Core that does not advertise `endStopCode`
(6.13.0 and every earlier one) receives the definition it received before,
node for node, even though it already has questions and the environment
signal. `__fixtures__/flow-spec-legacy-definitions.json` is that definition as
recorded before phase 1, and `loop-flow-spec-recipe.test.ts` compares it for
every capability set of every recorded generation. What each flag adds, and
the routes, are in [Intent mode](../../../docs/internals/intent-mode.md#loops-phase-1-routing).

`role-turn`'s `artifacts` param has no capability of its own: Core added it in
the same change as `hostTaskInline` (first release 6.12.3), so
`supportsTestEvidenceArtifacts` reads that one. Without it the tag step still
tags and adds tests, and is not asked to edit `tasks.md` or `design.md`.

[`loop-recipe-core-compat.ts`](runtime/loop-recipe-core-compat.ts) compiles
every built-in loop as the factory selects it, and the two recipes on their own
(Implement also with its launch options, `recipe:implement+options`: trusted
carry and the open-findings offer), for three kinds of capability set: everything a Core advertises, only the
definition engine (`minimal`), and everything but one capability at a time. The
result is checked two ways:

- **Against recorded Core generations**, in every test run
  (`loop-recipe-core-compat.test.ts`). Each file in
  `runtime/__fixtures__/core-generations/` is what one released Core accepts
  (its capabilities, its definition schema and every piece's params schema),
  written by `node scripts/snapshot-core-generation.mjs <built Core directory>`
  from that Core's own CLI and never by hand. Kept: 6.2.0 (first with role
  steps), 6.7.0 (first with `derive-change`), 6.12.2 (last without
  `test-evidence`), 6.13.0 (the pinned release, last before loops phase 1) and
  6.13.1 (first with the phase-1 capabilities and the `requirement-trace` piece;
  recorded from the development build, to be recorded again from the release). This is the only check that sees an older Core, so it is
  the one that catches a new param added without a gate. It covers the schema
  half of Core's validation, not routing or expressions.
- **Against the real Core**, through `runtime workflows validate`
  (`validateRecipesWithCore`): in `npm run check-core-compat` for whichever
  Core that script resolves, and in `loop-recipe-core-compat-paired.test.ts`
  for the pinned release the paired CI job checks out (or an assembled
  `src-tauri/core`), never a sibling development checkout.

When a recipe starts to depend on something a released Core lacks: gate it,
record the last release without it, and add the gate to the table above.

## Engine availability

Core advertises the engines it can launch in `runtime api` (`engines`; Cores that
predate the field are read as `[1, 2]` with `engineV2`, else `[1]`). A Core
without engine 1 runs only definitions, so `LoopRunManager.assertEngineSupport`
refuses a fresh legacy traversal with `legacy_engine_unavailable` before anything
is persisted. The rails launch route answers 409 before allocating worktrees.
Resumes keep their retained package and are never re-checked. A missing Core does
not block legacy traversal.

New agent steps use loop-defined roles and editable task/schema/permissions rather
than Core phases. Implement and Ship recipes are capability-gated by
`workflowAgentSteps: 1`. See [the workflow guide](../../../docs/internals/desktop-owned-workflows.md) for generic gates, compatibility and recovery.

Loop recipes use `inherit` for default agent engines. The runtime binds that
assignment to the mission/rail launch before freezing the run; explicit loop
provider selections remain independent of the launch provider.

Implement receives a fresh frozen OpenSpec delta target for addenda and delivery
changes. On delivered work, its planner preserves the existing implementation
and plans only the delta. Its reviewer must report every frozen addendum with
files and tests; partial or missing evidence cannot pass the acceptance policy.

## Projects and code workspace verification

A project owns the shared backlog and settings. Its repository memberships own Git
delivery; `workspacePaths` names one or more code directories within each checkout.
Omission uses the registered folder. Code workspaces are distinct from the internal
agent/artifact workspace under `~/.specrails`.

Project registration and settings accept one directory per line. Rails and mission
implementation cards can narrow this with `workspaceSelection`, a map from selected
repository IDs to registered code workspace paths. The operator sees registered
paths in project context and may set the same field in `rail-launch` proposals or
`specrails_rails(action: launch)` calls. The server rejects unknown, duplicate, empty
or foreign selections before allocating execution resources.

Implement, Quick SDD and Freestyle freeze the selected workspace scopes, map them
into the isolated worktree and brief agents with exact absolute paths. Configured
checks without `cwd` expand once per selected workspace. Explicit checks for an
unselected registered workspace are excluded; other explicit paths must stay inside
one selected workspace. Multiple workspaces cannot use an ambiguous relative `cwd`.
The log prints actual directories, commands and arguments. Several workspaces in one
Git repository share its branch, worktree and delivery. Independent nested Git
checkouts use separate memberships. Workspace configuration changes are blocked
while unfinished runs or deliveries still reference the project.

A verification node ending with outcome `fail` is displayed as failed even when
the workflow operation itself completed. Core retains the failed-check diagnostics
and stops three repeated failures on an unchanged candidate instead of spending
further fixer turns on that same state.
Before it reports, the recipe's developer checks its own tests the way the reviewer
will (`DEVELOPER_SELF_REVIEW`): every delta-spec scenario and every example, input or
error case tasks.md names has a test, then the configured checks run again. Most first
reviews that rejected a candidate named such a gap, and each one cost a fixer, verify and
review round.
The configurable Implement recipe stops after any correction that leaves the
candidate unchanged, including a rejected review whose host checks passed (on a
Core with the phase-1 capabilities it verifies an unreproduced failure once more
and asks the person instead: see "Implement on a Core with the loops phase-1
capabilities").
Changed corrections must pass host verification and review again. A scoped counter
limits each frozen plan to three automatic fixer turns and survives pause/resume;
a forked recipe can edit its declared correction limit. Stalled or exhausted runs
retain the current review, acceptance thresholds and fixer diagnosis in the failure
reason, which also appears in the bounded readable runtime log. Passing commands
cannot bypass rejected acceptance obligations or below-threshold aspect scores.
Correctors receive bounded failure facts with complete evidence references and
the current candidate's reviewer output directly, clearing missing or outdated
review feedback before correction. Core's diagnostic classifier preserves
file-located compiler errors in these summaries; warning-only lint reports do
not displace actual errors. The paired factory suite verifies the fixer's real
prompt, nonzero exit code and evidence reference through a noisy subprocess.
Candidate fingerprints and unchanged-correction termination still apply; better
diagnostics do not install dependencies or certify a failing candidate.
Default instructions allow proven minimal
test compatibility repairs in admitted workspaces, preserve safety assertions,
and require focused reproduction with original exit codes and negative cases.

## Paused at a provider usage limit

A step the provider refuses on its usage limit (typed report from
[provider-quota](../provider-quota/README.md), else the provider-limit
classifier) closes as failed and the run pauses (`limit_paused`) instead of
settling. Legacy steps (`loop-node-ai-step.ts`) retry the same step in the same
session after the reset, or, when the person continues on another provider,
in a fresh session of that provider whose prompt carries the run record as
historical data; later steps keep that provider (`state.engineOverride`).
Core workflow runs (`loop-definition-execution.ts`, port `awaitProviderLimit`
of `runDefinitionLoop`) resume the retained Core run, which runs the refused
step again. When the retained Core advertises `routeOverrides` and the project
has another usable provider that does not share the limited one's quota (and is
not refusing too), the pause also offers **Continue now with another provider**
(`loop-provider-switch.ts`): `switchRoles` are the roles whose current route
(frozen `desktop-runtime-config.json` plus the overrides Core accepted,
`agent-runtime-route-overrides.ts`) spends that quota, `switchTargets` the
providers with their starting model/effort (the project's route for those roles
on that provider, else the provider default). The person's choice is validated
server-side (`POST …/limit {action:'switch', provider, model, effort, remember}`),
answers the pause (so the automatic resume for the old provider is gone), moves
the capacity slot to the new provider (`admission.reassign`) and resumes Core
with `--route-overrides`: the refused step and every later step of those roles
run there with a fresh session; the worktree is kept and the frozen files are
never edited. `Remember for this project` also saves the routes as the
project's agent runtime role routes. The run log and the `provider_switched`
run event say `Switched to <Provider>/<model> (<effort>) after <Old>'s usage
limit`. A run retained over a restart switches through the retained-run resume
(`routeOverrides` resume control). An older Core offers no switch. A run that
already SETTLED on the limit (an older Core failed it, or the pauses ran out)
offers the same choice on its failure card (`loop-provider-switch-settled.ts`):
the refusing provider comes from the diagnosis, the run's own refusal lines or
the AI analysis, and `POST …/remedy {remedy:'continue', switch}` forks the next
attempt from the same step as Continue with the moved routes on the fork itself
(Core `forkRouteOverrides`), then resumes it with the same request (Core applies
it once; an older Core with only `routeOverrides` moves them there). The
fork's first resume logs the switch, emits `provider_switched` and admits the
run on the new provider. The pause resumes by itself at
`resumeAt` (default on, per-run off switch) on the wake-aware clock, never
during sleep or a dark wake. After a restart a Core run is retained paused and
resumed at `resumeAt` (`project-context-recovery.ts`); a legacy run cannot
survive a restart and its record is dropped. At most `MAX_LIMIT_PAUSES` (3)
pauses per run; then it settles `stalled` / `provider_limit` as before. Tests:
`loop-run-manager.test.ts` (usage limit), `loop-definition-run.test.ts`,
`loop-definition-store.test.ts`, `project-router-loop-runs.test.ts`,
`loop-provider-switch.test.ts`, `loop-provider-switch-paired.test.ts` (real Core),
`loop-provider-switch-settled.test.ts`, `loop-provider-switch-settled-paired.test.ts` (real Core).

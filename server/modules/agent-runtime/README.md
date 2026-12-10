# agent-runtime

This module owns the agent-runtime capability and its adjacent regression tests.
Runtime files contain effectful coordination and adapters. Domain/application
subdirectories, where present, enforce inward dependency rules.

## Reviewed public entry points

- [runtime/agent-runtime-accounting.ts](runtime/agent-runtime-accounting.ts)
- [runtime/agent-runtime-bridge.ts](runtime/agent-runtime-bridge.ts)
- [runtime/agent-runtime-controls-router.ts](runtime/agent-runtime-controls-router.ts)
- [runtime/agent-runtime-controls.ts](runtime/agent-runtime-controls.ts)
- [runtime/agent-runtime-events.ts](runtime/agent-runtime-events.ts)
- [runtime/agent-runtime-history.ts](runtime/agent-runtime-history.ts)
- [runtime/agent-runtime-loader.ts](runtime/agent-runtime-loader.ts)
- [runtime/agent-runtime-package.ts](runtime/agent-runtime-package.ts)
- [runtime/agent-runtime-package-schedule.ts](runtime/agent-runtime-package-schedule.ts)
- [runtime/agent-runtime-paths.ts](runtime/agent-runtime-paths.ts)
- [runtime/agent-runtime-recovery.ts](runtime/agent-runtime-recovery.ts)
- [runtime/agent-runtime-retention-records.ts](runtime/agent-runtime-retention-records.ts)
- [runtime/agent-runtime-settings-router.ts](runtime/agent-runtime-settings-router.ts)
- [runtime/agent-runtime-settings.ts](runtime/agent-runtime-settings.ts)
- [runtime/core-capabilities.ts](runtime/core-capabilities.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/agent-runtime` and any affected consumers.

Failure diagnosis accepts both legacy `stepId`/text errors and Engine 2
`nodePath`/`{code, message}` errors. The HTTP projection retains a bounded text
error and step id, so a structured provider failure cannot turn diagnosis into
a 503. Repetition detection uses the failed attempt when Core omits a run-level
error. Reading diagnosis never resumes an execution.

## Phase-3 Core capabilities

[`runtime/core-capabilities.ts`](runtime/core-capabilities.ts) projects the
active Core's `runtime api` into `{ architectClarifications, specTrace,
baselineOnTouch, rulesInventory }`; any failure reads as "not announced".
`applyPhase3RuntimeSwitches` (bridge) forwards the project's `baselineOnTouch`
to Core only with `baselineOnTouch: 1` and strips `architect.clarifications`
for a Core without `architectClarifications: 1` (older Cores reject unknown
keys). `runtimeErrorText` spells out the `baseline_characterization_failed`
blocker. The efficiency summary reader accepts the `baseline` invocation kind
and keeps `efficiencySummary.baseline` spend. Loop executors receive the
project switches through `projectRuntime`. See
[existing-project anchoring](../../../docs/internals/existing-project-anchoring.md).

`applyResilienceSwitches` (bridge) sends Core's opt-in `resilience` switches with the config of
every new run, each one only to a Core that announces the capability of the same name:
`launchRetry` (a provider process that died before any work is launched again), `structuredReemit`
(one fresh read-only turn re-emits a reply that stayed invalid; the settlement records it as the
relaxation `structured_reemit`) and `toolIdleWindow` (a longer silence limit while a tool call
runs). A Core released before them receives no `resilience` key.

Readable verification logs fold long quoted assertion-input blocks, including
blocks spanning runtime events, while preserving the assertion, expected value,
application stack and original raw events. Failed results without an explicit
Core error or completion reason retain the latest unresolved step failure instead
of replacing it with a generic exit message; successful results ignore that
fallback, so a recovered step does not make the whole job fail. Recovery clears
that step's fallback only in its own scope; failed projections preserve the
resolved diagnostic for later history reads.

## Host tasks

`runtime/host-task-dispatcher.ts` resolves Core `host-task` machine interrupts (capability `hostTasks`, contract 5.11): a registry `task → handler` bound at composition (project-context-loops, wired by project-registry), dispatches persisted in `host_task_dispatches` (migration 88) before acting and their results before Core resumes with `--host-result`, replay of a recorded result after a restart, and cancellation per run. Handlers live in their capability module (PR CI: `delivery/runtime/pr-ci`).

Short tasks run **inline** (Core `hostTaskInline`, contract 5.18): the dispatcher's `inline` list (the mobile build and Tapflow delivery) marks them, and when the run's Core announces the capability the bridge starts it with `--host-tasks inline`, answers each `runtime-host-task` line on Core's stdin after the same dispatch (persisted, idempotent) and pauses the run timeout meanwhile. Core resumes in the same process: no respawn and run reopen per task (1.2–1.7 s each, measured). Any other task, a Stop or a failure replies `{release: true}` and takes the paused path above; a Desktop restart closes Core's stdin, which leaves the run paused for startup recovery.

## Effort mode

A role assignment, the launch's `runtimeProviderOverride`, a route override and
a compiled prompt engine may carry `effortMode: 'preference' | 'required'`
beside their `effort` (Core capability `effortPreference`, contract 5.20).
Unset is `required`: an explicit choice, which Core refuses at launch when the
provider does not confirm it. `preference` marks an effort that came from a
default: Core never fails anything for it and runs the role at the provider
default when it cannot confirm the level. Who sets it is the loops module
(`loops/runtime/launch-effort.ts`, see its README).

- `resolveEffectiveRuntimeConfig` and `loadLoopRuntimeConfig` carry the mode
  with the effort it qualifies: the override's with the override's effort, a
  role's own with its own.
- `applyEffortModeGate` (bridge, before compiling and before validating) and
  `forCoreRuntime` (settings check) send the key only to a Core that
  advertises the capability (`coreSupportsEffortPreference`). For any other
  Core the key is removed and an effort that was only a preference is removed
  with it, so an older Core can neither reject the configuration nor refuse
  the level; the bridge says so in the run log.
- `validateRequestedRoleEfforts` asks Core only about `required` efforts and
  spawns nothing when there are none. A preference is settled by Core per
  role invocation; Desktop does not probe the provider for it.
- `runtimeEfficiencyEventLine` keeps `role`, `appliedEffort`, `effortMode`,
  `effortOutcome` and `effortReason` of a provider call, which is where the
  applied effort of a run is read from (MCP v2 `specrails_runs(get)`).
- The vendored `server/schemas/agent-runtime.schema.json` is Core's, byte for
  byte, and knows the field.

## Role definitions and global overrides

Core owns the built-in definition of every role (`rolePromptDefaults()`). The
global overrides in `~/.specrails/runtime-role-prompts.json` sit on top of them
(`runtime/agent-runtime-settings.ts`), with explicit semantics:

- **Addition (default).** A value that is plain text, or `{ "mode": "append",
  "text": … }`, is joined after the built-in definition under an
  `## Additional instructions` heading. The built-in text is never lost.
- **Full replacement.** Only `{ "mode": "replace", "text": … }` swaps the whole
  definition, and only when the text is a plausible definition (at least
  `ROLE_PROMPT_REPLACEMENT_MIN_CHARS`, 200 characters). A write that fails this is
  refused with 400. A file edited by hand to hold a shorter replacement is not
  honoured as one: it is applied as an addition and flagged
  `implausible-replacement`.
- **Files from earlier builds** hold bare strings. They load unchanged and are
  read as additions: earlier builds spread the string over the built-in
  definition, so a short test string could silently become a role's whole
  definition. Someone who relied on that to replace a definition now gets the
  built-in text plus theirs, and can re-save it with `mode: "replace"`.
  Additions are still written as bare strings, so a file with only additions
  stays readable by an earlier build (which would apply it the old way); a file
  holding a marked replacement is rejected by an earlier build.
- The joined text must fit Core's 20 000-character ceiling. A write that would
  exceed it is refused. A stored value never fails a launch or the settings
  read (`composeRoleDefinition` throws only with `strict`, the write path): a
  text at least as long as the built-in definition is applied as the whole
  definition and flagged `oversized-addition` (this is how a full replacement
  saved by an earlier build, up to 20 000 characters, keeps working); a
  shorter one is left out and flagged `addition-dropped`, so the built-in
  definition is never lost. `GET /runtime-role-prompts` therefore always
  answers, and the value can be re-saved with `mode: "replace"` or removed.

Project runtime settings (`rolePrompts`) and a loop's own agent settings still
carry complete definitions and win over the global layer, as before, with one
exception: a project text under 200 characters for a built-in role cannot be
a definition, so it is added to the role's effective definition instead of
replacing it (`mergeProjectRolePrompts`; fact `source: project`,
`mode: append`, flag `short-definition`). A loop's own short agent text is
still that role's whole definition (loops define their agents) and is only
flagged. Loop recipes that say `inherit` / `inherit:<role>` resolve to the
built-in definition with the global override applied.

`loadRuntimeRolePrompts()` returns full replacements only (safe to spread over
the defaults). Use `effectiveRuntimeRolePrompts(defaults)` for the texts a run
uses; the Agent catalog and the loop editor's `inherit` preview do.

**Recorded per run.** At launch the bridge classifies the definition every role
of the run received (`runRoleDefinitionFacts`): `source` (`built-in`, `global`,
`project`, `loop`, `workflow`), `mode` for a global override, `follows` for a
declared role that inherits a built-in one, a 12-hex SHA-256 prefix of the exact
text and its length; `short-definition` flags a project or loop text under 200
characters for a built-in role (added to the definition for a project, the
whole definition for a loop). The facts are

- written once to the run log: `[runtime] role definitions: plan: overridden
  (global, addition) as architect 078d4860c865; …` (every engine);
- frozen with definition runs as `roleDefinitions` in
  `loop_runs.runtime_metadata_json` (through `onPrepared`; forks inherit the
  source run's metadata), which `GET /projects/:id/loop-runs/:runId` returns;
- shown by MCP: `specrails_runs(get)` adds `roleOverrides` (roles not on the
  built-in definition) to every read and `roleDefinitions` (all roles) in the
  detail view.

Before a launch, `GET /runtime-role-prompts` and `specrails_settings(get,
role_prompts)` return `effective`: the same facts for the global layer. Through
MCP a full replacement is a risky change and always asks for confirmation.

## Loop admission

For graphs with `config.agents`, the bridge validates explicit loop definitions,
resolves global connections, and reads only verification commands from the
project runtime file. Project agents, global prompt overrides and launch model
choices do not replace the loop assignments. The compiler receives the resolved
loop engines, including connection defaults. Selection provenance uses
`loop-role`. New independent implementation graphs require loop-owned agents.
Resume refuses replacement configuration and uses the retained run snapshot.
See [workflow ownership](../../../docs/internals/desktop-owned-workflows.md).

Runtime controls restore the frozen host identity and worktree scope while resolving
current environment passthrough names from the owning project's database. This uses
the same scoped login-shell overlay as new rails, including parent projects with
multiple repositories. Credentials remain outside frozen context/config/host files;
restoring a retained run after a Desktop restart can recover them again.

For new definition runs, repositories without selected configured checks reuse
Desktop's offline verification detector against their admitted worktrees and code
workspaces. Explicit checks take precedence. Detected commands are frozen in the
run configuration, never persisted to project settings or rediscovered on resume.
Configured-only verification gates reject missing repository checks and plans over
100 commands before spawning Core. Gates consuming structured agent proposals
retain their existing admission policy.

## Configured roles

`workflowRoleDefaults` exposes app-owned read-only decision-role defaults.
`bindWorkflowRoleDefaults` applies only descriptors declared by a compiled graph,
preserves explicit project engine selections and rejects incompatible policies.
Admission freezes these defaults after launch overrides; saved runs reuse them.

For converted workflows, the bridge accepts explicit custom-role bindings owned
by the launch. The pure compiler sees those same effective assignments. Only
roles declared by its definition can be selected; built-in roles cannot be
replaced through this path. Core validates provider, model and policy before
admission. Selection provenance records `explicit-workflow-selection`, and the
frozen run configuration keeps the selected decision engine through pause and
resume without changing project role settings. Resume rejects replacement
bindings and uses the retained configuration.

The three built-in assignments remain in `agents`. Additional role descriptors
live in `roles` and declare source access, artifact access, provider/model, optional
OpenSpec skill and instructions. Settings reuse the provider and effort controls;
new custom roles default to read access with no artifact writes. Built-in policy
cannot be overridden. Settings validation, global connection migration and launch
resolution preserve every declared assignment. Saving custom roles requires the
paired Core's `openRoles: 1` capability; unsupported settings fail before writes.

Capability rows must match all submitted role/engine selections, including
escalations, with no fixed row ceiling. Frozen runs keep their original role map.
See [the role and factory decisions](../../../openspec/changes/core-agent-engine/desktop-role-factory-protocol.md).

## Runtime catalog compatibility

The CLI loader accepts optional engine, node kind and builtin descriptors while
retaining API 1 compatibility. `validateWorkflowDefinition` is capability-gated;
Core owns definition validation and hashing, including structured validation
errors returned with exit 1. Catalog metadata alone never enables execution.

Launch cost: the loader probes `api` and `prompts` once per package revision, and
keeps the accepted `validate --stdin` and `workflows validate --config` results by
package revision and input bytes (the configuration file's content, not its path;
at most 64, rejections never kept). A repeated launch of the same loop then starts
Core without those two processes (~0.5 s each); Core validates both again in `run`.

Compact v2 status supplies the run's step catalog and `nextNodePath`, normalized
to existing Desktop controls. Resume first validates safe node paths, then exact
membership in the saved run. Metrics use those steps and role IDs from the frozen
runtime configuration. Legacy runs retain their six phases and three-role
summary validation. Historical projections without an authoritative catalog keep
the legacy fallback until D2 supplies the graph projection.

## Status read cost

Every Core `status` read is a Node child process, and the Board asks for one
run per rail (`GET /agent-runtime/runs?railIndex=N`) on every mount and poll.
`agent-runtime-status-cache.ts` (one per project controller) keeps that cheap:

- Legacy runs are keyed by the checkpoint's content hash, as before.
- Engine v2 runs are keyed by a stat fingerprint of `agent-workflow/run.sqlite`,
  its `-wal` (not the read-side `-shm`), the checkpoint and the frozen
  selection/config files. A cached answer is reused only while the run is
  settled — no live Core lease, not `running`, no host task in progress, not
  active in Desktop and its loop run neither running nor paused — and for at
  most 5 minutes. Seeing the run live drops the entry.
- Concurrent reads of one run share a single Core process; at most four status
  processes run per project. Resume, settle, steer, dismiss, cancel and
  retention collection invalidate the run's entry.

Read-only inspection (`status`, `evidence`) resolves the retained Core package
with `resolveRetainedAgentRuntimeForInspection`: the same pin rules, but the
package digest (the whole production dependency closure, ~16k files) is computed
with async I/O and reused per retained root for 5 minutes. The uncached
`resolveRetainedAgentRuntime` remains the gate for anything that runs the package
(resume, recovery, signal, fork, cancel, pause). Before this split each rail read
hashed the package synchronously (~2 s of blocked event loop per request).

The execution gate is async too: it digests the whole package with async I/O
(~0.8 s of blocked event loop per resume before; a 6-resume burst froze the app
~4.4 s). It never reuses a result: every caller gets a digest whose reads all
start after its request. Concurrent resumes of one shared package join only the
single digest queued behind the running one, never the running one itself, so a
burst costs at most two digests. Only the synchronous retention path for a context
that already has a pin (`retainAgentRuntime`) still digests synchronously.

Launches retain Core once per build in the shared cache
`<data home>/.specrails/runtime-packages` (`<digest>/`, plus `.refs/<digest>/` records
naming every pin file written into it). `agent-runtime-package-schedule.ts` collects it
five minutes after boot and every six hours: it keeps the three most recently used
builds, every build a pin still names (recorded references, the data home's workspaces
and worktrees, each project's own `.specrails/pipeline`) and anything used within the
last hour; the rest is renamed aside under the package lock and deleted asynchronously.

The first launch on a Core build that is not in the cache yet (normally the first run
after a Core update) copies and digests the package with async I/O before retention
(`prepareRetainedAgentRuntime`, ~7–9 s for ~16.5k files). The run log says so:
`[runtime] Preparing the updated Core runtime …` when the wait starts (also for a launch
that joins another launch's preparation) and `[runtime] Core runtime ready (N s)` when
it ends. Launches of an already retained build log nothing.

## Recovery diagnosis

`GET /agent-runtime/runs/:runId/diagnosis` is a read-only assessment of the
original run. It reports completed phases, original worktree scope, bounded
Core failure history and verification/acceptance invalidation reasons. Repeated
identical failures recommend repairing the precondition before retrying;
`canResume` remains an admission flag, not a claim that retry fixes the error.
Older retained Core packages without failure history report unknown counts.
No provider, mutation, automatic retry or checkpoint migration is performed.
`reviewer` (also on the `/evidence` overview page) is the latest reviewer
verdict — approved, score, bounded issues, summary lines, failing host checks
and Intent → Spec derivation coverage — read through delivery's
[`readRunReviewDiagnosis`](../delivery/runtime/run-review-diagnosis.ts) for
engine 1 and engine 2 runs alike (`null` when no review attempt recorded one).

## Scoped recovery

The recovery adapter owns the strict HTTP request contract and retained-Core
transport. The controller reserves the stopped run/rail and records mutation
outcomes. Core's `scopedRecovery: 1` capability owns filesystem access, the shared
workflow lease, guarded exact patches, registered checks and durable idempotency.
The new adapter dependency and MCP public subpath are reviewed in boundaries.json;
no lifecycle ownership moves into MCP. Older retained runtimes fail explicitly.

## Durable steering

`POST /agent-runtime/runs/:runId/steer` validates text and a stable request id, checks the project and frozen context, then sends stdin to the retained Core signal command. Core owns idempotency and receipt timestamps. Status projects pending versus consumed receipts with bounded previews; missing older-runtime reporting remains unknown. MCP exposes the same operation as `specrails_runs(steer)` with write permission. See [live steering](../../../docs/agent-live-steering.md).

## History retention

Saved runtime history is kept indefinitely unless a project sets a retention
policy. Routes (project scoped):

- `GET /agent-runtime/retention` → `{ policy: { days: number | null } }`
- `PUT /agent-runtime/retention` with `{ days }` (null or 1..3650); 400
  `invalid_retention_policy` otherwise.
- `POST /agent-runtime/retention/collect` with optional `{ dryRun: boolean }`
  (default `true`). Returns `{ dryRun, runs: [{ runId, collect, reasons, state }],
  packages, errors }`; 409 `runtime_retention_busy` while another collection runs.

`agent-runtime-retention.ts` is the pure policy and coordinator,
`agent-runtime-retention-host.ts` binds claims, fresh Core status and delivery/
fork evidence, `agent-runtime-retention-quarantine.ts` owns the crash-safe
journal protocol and `agent-runtime-package-gc.ts` collects unreferenced
packages under `agent-runtime-package-lock.ts`. Expired runs keep a
`runtime_retention_records` row and report `status: 'expired'`; resume, fork and
execution claims reject them with 410 `runtime_history_expired`. Jobs, cost
records and repository content are never touched. See
[the retention decision](../../../openspec/changes/core-agent-engine/RUNTIME-RETENTION-DECISION.md).

Readable verification logs compact passing Node spec (`✔`), TAP and Jest cases,
warning stacks and long assertion/source dumps. The presentation has bounded
context, reserved diagnostics and final summaries, plus explicit omission notices.
Recorded check lifecycle events provide command outcomes when available; display
compaction never changes verification validity, correction decisions or settlement.
Original runtime events still follow the existing persistence path unchanged.
The Details → Verification evidence panel exposes retained stdout/stderr with
pagination. Core currently retains up to 1 MiB per output stream, with an explicit
truncation indicator; evidence retention is separate from readable-log compaction.
Failed gate outcomes and role error messages are reported explicitly in the readable log.
Failed terminal completion reasons are preserved as the job error when Core has no
more specific runtime error, so a scoped correction blocker is not replaced by a
generic unsuccessful-Core-exit message.

## Headless guard for older retained Cores

[`runtime/agent-runtime-headless-guard.ts`](runtime/agent-runtime-headless-guard.ts)
keeps Electron windows of a run hidden when its retained Core predates Core's
Electron headless guard: the bridge copies the installed Core's guard into the
run's runtime directory once and loads it through `NODE_OPTIONS` of the Core
process. A retained Core with its own guard, or `SPECRAILS_HEADLESS=0`, leaves
`NODE_OPTIONS` untouched. The paired suite
(`agent-runtime-headless-guard-paired.test.ts`) continues a real pre-guard run
on a guard-carrying Core and checks the verification command loads the guard;
`SPECRAILS_PREGUARD_CORE_SOURCE_DIR` selects a real older Core build instead of
the paired Core with its guard removed.

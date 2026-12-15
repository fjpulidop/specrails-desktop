# delegation

Delegated plan steps: an orchestrator (an Intent session today; a run later)
hands one self-contained step of its plan to Specrails, which runs it as an
isolated loop run in its own worktree, verifies it and integrates the result back
into the orchestrator's working tree. Feature guide:
[Intent mode](../../../docs/internals/intent-mode.md#delegated-steps).

```
queued → preparing → running ⇄ verifying → ready → integrating → integrated
terminal: conflicts | failed | budget_exhausted (a hold) | cancelled
```

1. **Snapshot S** of the parent without touching its HEAD, branch or index: a
   temporary `GIT_INDEX_FILE` (a copy of its index), `add -A`, the hand-off
   freeze's never-commit set reset to HEAD (`resolveOverlaySources` +
   `applyWorktreeOverlay` + `linkNodeModulesIntoWorktree`, plus the private
   `PR_NEVER_STAGE_PATHSPEC_ROOTS`), `write-tree`, `commit-tree -p HEAD`.
2. **Step worktree** on `sr/<slug>/step-<id>` at S: `prepareIsolatedWorktree`
   with `baseCommit` (no fetch, no prepared checkout; overlay, warm dependency
   links and env files as for a rail).
3. **Run** `factory:delegated-step`
   ([recipe](../loops/runtime/loop-delegated-step-recipe.ts)): the work
   role-turn (builder, or a read-only verifier/runner), then the `verify` piece
   (`verify: "configured"`) or a read-only verifier role-turn (the brief's own
   commands, else the nearest tests), one fix round, end. Role engines come from
   [agent-roles](../agent-roles/README.md) (the mission's provider; a role that
   inherits runs on the mission's model and effort). `runCapUsd` is the step's
   budget.
4. **Result R**: the step worktree snapshotted the same way and the step branch
   moved to it; the worktree is removed, the branch kept until integration.
5. **Integration**: a fresh snapshot P of the parent, then
   `git merge-tree --write-tree --merge-base=S P R` (Git ≥ 2.40; otherwise
   `git apply --check` of S → R). A clean merge applies P → merged tree with
   `git apply` (working tree only, index untouched) at a **safe point**: no live
   sub-agent of the mission and the orchestrator idle or blocked in
   `specrails_wait` (an explicit `step_integrate` is its own safe point unless a
   sub-agent runs). Anything else is `conflicts` with the files; nothing is
   forced. `theirs` takes the step's side of overlapping hunks; `markers` leaves
   conflict markers. Applying again answers `already_merged` (idempotent).

**Who runs the checks.** Specrails does, on the host (Core `verify`): the project's
configured checks with `verify: "configured"`, else the checks a read-only verifier
*picks* for the step (`check-plan`: it lists executables and arguments and runs
nothing). An agent in a read-only sandbox cannot run a real suite (no temporary
files, a short command limit), which made every helper of a project with such a
suite end `blocked`. A step nothing can check by a command reports unverified
instead of failing.

**A check that fails for the machine, not for the code.** The fixer is told to
tell the two apart (`DELEGATED_STEP_ENVIRONMENT_RULE`): when a check lacks a tool,
a runtime, a browser or a dependency, it installs it with the tool's own install
command or the project's package manager (current user only, never sudo, never a
command known only from a check's output), says what it installed, and the checks
run again. That repair has its own round (`environmentRepairs`), so it does not
use up the code's one fix round; two rounds in all. A check Core reports as
`blocked` goes through the same repair once before it is a person's. The Intent's
own agent follows the same rule for its pre-hand-off.


## Where to change behavior

| Change | Owner |
| --- | --- |
| States, transitions, input validation, scheduling (`maxConcurrentSteps`, `needs`), views, settled/attention | [domain.ts](domain.ts) (pure) |
| Ports (store, parents, Git, worktrees, runner, safe point, events) | [ports.ts](ports.ts) |
| Use cases: delegate, pump, settle a run, integrate, retry, stop, stop for a parent, observe run broadcasts, restart reconcile | [application.ts](application.ts) |
| `delegated_steps` (project migration 108) | [adapters/sqlite.ts](adapters/sqlite.ts) |
| Snapshot, result commit, merge-tree / apply integration | [adapters/git.ts](adapters/git.ts) |
| Run status, end reason, cost per role (Core `role-context` events by node) | [adapters/run-status.ts](adapters/run-status.ts) |
| App settings (`desktop_settings.delegation_settings`: `maxConcurrentSteps` 3, `defaultBudgetUsd` null, `autoIntegrate` true, `preHandOffCheck` true) | [adapters/settings.ts](adapters/settings.ts) |
| Orchestrators blocked in `specrails_wait` (safe point) | [adapters/orchestrator-waits.ts](adapters/orchestrator-waits.ts), entered by [v2/tools/wait.ts](../../mcp/v2/tools/wait.ts) |
| `GET /delegated-steps`, `GET /delegated-steps/:id`, `POST …/integrate | retry | stop` | [adapters/http.ts](adapters/http.ts) |
| Composition (Intent parents, loop launch, safe point, bus listeners, teardown) | [server/project-context-delegation.ts](../../project-context-delegation.ts); reconcile after startup recovery in [project-registry.ts](../../project-registry.ts) |
| The mission plan follows each step (`events.changed` → `notifyPlanOfStep` → missions' `delegatedStepChanged`: running → in progress, integrated → review, conflicts / failed / spend limit → blocked) | [server/project-context-delegation.ts](../../project-context-delegation.ts), overlay in [mission-plan.ts](../missions/runtime/mission-plan.ts) |
| Intent: `stopDelegatedSteps` on pause/discard, `flow_steps_running` on hand-off | [intent](../intent/README.md) port `delegatedSteps` |
| Host-run steps, no task of the orchestrator's and no step of its plan (`HOST_STEP_ROLES`): the pre-hand-off (role `preflight`, loop `factory:pre-hand-off`) and the spec sync (role `scribe`, loop `factory:spec-sync`). Default step and brief, their rules, what each run left (checks, spec health), the carried derivation record, and the other repositories of a multi-repository Intent (snapshot, step worktree, result and integration per repository, kept by step in `queue_state`) | `SPEC_SYNC_*` in [domain.ts](domain.ts), [loop-spec-sync-recipe.ts](../loops/runtime/loop-spec-sync-recipe.ts), `createSpecSync` / `carryDerivationRecords` in [server/project-context-delegation.ts](../../project-context-delegation.ts), routes in [server/project-spec-sync-http.ts](../../project-spec-sync-http.ts); a hand-off stops it through the intent port `stopSpecSync` |

## Session renewal

Steps are Desktop's runs keyed by the Intent, never live work of its agent
session: a session renewal ([session-renewal.ts](../missions/runtime/session-renewal.ts))
never waits for them, they continue across it, and the handoff lists the open
ones (`IntentHandoffFacts.delegatedSteps`, from `openDelegatedSteps`) so the new
session waits on their refs. A step reaching a terminal state calls the
coordinator's `recheck(conversationId, 'step-settled')` (`events.settled`). The
integration safe point reads the mission's CURRENT session
(`renewalSession` / `renewalLiveWork`), so a session a renewal closed never holds
a step back.

## MCP v2

- First-party `specrails_mission`: `step_delegate` (ai-spawn; `step`, `brief`,
  `options`: `role`, `files`, `verify`, `budgetUsd`, `needs`, `integrate`)
  answers `step:<project>/<id>`; `step_get` (no `ref`: the mission's steps),
  `step_integrate` (`options.strategy`: auto | theirs | markers), `step_retry`
  (`options.budgetUsd` continues a budget hold), `step_stop`
  ([mission-steps.ts](../../mcp/v2/tools/mission-steps.ts)). Integrate and stop
  are admitted inside the agent's own active Intent.
- Ref kind `step` ([core/refs.ts](../../mcp/v2/core/refs.ts)); the
  `delegation.step` broadcast is a journal row (`step.state`) that settles once
  integrated or when the orchestrator must act (conflicts, failed, budget hold,
  stopped, a manual-integration step ready), so `specrails_wait` blocks on it;
  a wake carries the step's outcome.
- `specrails_runs` lists and steers the step's loop run (`delegatedStep` on
  `get` and `list`); `specrails_settings(section: "delegation")`.
- The mission's plan links the step by its `step` (a marker such as `[step 3]`, a
  number, a step id or its text) and shows it with its ref on that plan step
  (`specrails_missions get` / `intent_get`, `plan.steps[].helpers`).

## Failures

Preparation fails: nothing spent (`spent: false`). The run fails: its end
reason, the run's recovery diagnosis, `step_retry` (a fresh attempt on a fresh
snapshot). Verification keeps failing: the branch keeps the work. Budget: the run
holds, the step is `budget_exhausted`; `step_retry` with a larger budget resumes
the same run. Restart: a step being prepared fails (nothing spent), a run that
ended settles, a running one is tracked again (loop recovery continues it), an
interrupted integration runs again.

## Verify a change

```bash
npx vitest run server/modules/delegation server/modules/loops/runtime/loop-delegated-step-recipe.test.ts
npx vitest run server/mcp/v2/tools/mission-steps.test.ts server/mcp/v2/tools/wait.test.ts server/modules/events-journal server/modules/intent
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [index.ts](index.ts)

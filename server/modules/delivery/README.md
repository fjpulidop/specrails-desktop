# Delivery decision core

The [public API](index.ts) exposes the existing lifecycle vocabulary and
[decision policy](domain/decision-policy.ts). Legality depends on a narrow set
of facts rather than a SQLite delivery row. Domain types live in [state](domain/state.ts);
[the store](runtime/rail-pr-store.ts) reexports them for existing consumers.

[PR decision entry](runtime/rail-pr-decision.ts) delegates to focused
[workflow adapters](adapters/decisions/): dispatch/admission, transitions,
publication, creation, discard, local merge, recovery, retry, ownership evidence
and chain settlement. These adapters preserve the existing Git/SQLite contracts,
leases, transaction ownership and durable ticket effects. The workflow import
graph is checked for cycles. The public policy remains independent of effects.

[The background merge watch](runtime/pr-merge-watch.ts) settles a PR merged or
closed on GitHub without anyone pressing Verify PR: per project, it reads the
due open PRs of each repository in one GraphQL call (age back-off) and runs
the same `poll-merge` decision only for a terminal PR.

Run `npx vitest run server/modules/delivery server/modules/delivery/runtime/rail-pr-decision.test.ts`.
[Pure policy tests](__tests__/decision-policy.test.ts) protect remote PR authority,
degraded drafts and continuation recovery prerequisites.

## intent.md in the delivered change

Before the isolated settlement commits a one-spec run (`commitWorktreeAndVerify`
in [rail-isolated-run-settlement.ts](runtime/rail-isolated-run-settlement.ts), fresh runs and
reattached ones alike), the spec's intent (intent-mode) is rendered into the
ONE OpenSpec change the run created — `openspec/changes/<name>/` or its
`archive/<date>-<name>/` — as `intent.md`
([intent-materialization.ts](runtime/intent-materialization.ts)). It rides in
the same commit and counts as the run's own change for the hygiene guard. A run
that failed, a batch run, a run without a new change or a project without
OpenSpec writes nothing; several new changes or a Git failure only log a
warning. Delivery outcomes never depend on it.

## Local integration with uncommitted work

`merge-local` stashes the person's uncommitted work when it overlaps the
delivery, integrates, then re-applies it. The stash is identified by commit
sha, recorded in `rail_pr_deliveries.local_stash` (migration 83), applied
(never popped) and dropped only after a clean apply. On conflict, only the
stash's own paths go back to `HEAD`. The stash is kept, the delivery becomes
`merged` / `local_changes_attention`, the origin mission is informed (report
only — missions are read-only) and Specrails restores the stash itself on
`specrails/restore-local-<sha8>` in its own worktree: clean ⇒ committed;
otherwise the write-capable AI merge-resolver runs confined to that worktree
and Specrails verifies and commits. The person brings it back (fast-forward)
or discards the branch; the stash is dropped only after bring-back.
Specrails-managed generated files (OpenSpec skills/commands) take the
integrated version instead of counting as conflicts.
Git effects: [`runtime/local-stash.ts`](runtime/local-stash.ts),
[`runtime/local-restore-branch.ts`](runtime/local-restore-branch.ts); resolver:
[`runtime/local-restore-resolver.ts`](runtime/local-restore-resolver.ts). Body,
briefing, `POST /rails/pr-local-changes/{restore,bring-back,discard-branch}`
and startup recovery:
[`adapters/decisions/local-changes.ts`](adapters/decisions/local-changes.ts).
Real-Git tests: [`runtime/local-stash.test.ts`](runtime/local-stash.test.ts). See the
[safe PR guide](../../../docs/internals/safe-pr-review-flow.md).

### Pushing the integration branch after `merge-local`

A repository with `pushAfterLocalMerge` (`project_repositories.push_after_local_merge`,
desktop migration 44; settings UI and MCP `specrails_projects repository_update`)
pushes its integration branch after a successful `merge-local`:
`git push --porcelain origin refs/heads/<b>:refs/heads/<b>` with
`credential.interactive=never`, never forced. The local merge stands either way.
A rejected push adds a cleanup warning naming the reason and
`git push origin <b>`. It keeps status `merged`, because the delivery landed.
The response carries `pushed` / `pushError`, and the card titles those warnings
as notices, not as incomplete cleanup.
`pushIntegrationBranch` lives in
[`adapters/decisions/merge-local.ts`](adapters/decisions/merge-local.ts). The
resolver is wired in [`runtime/rails-review-http.ts`](runtime/rails-review-http.ts).

Before integrating, the same repositories catch the local `<b>` up with origin
(`catchUpIntegrationBranch`): fetch, then fast-forward only when the local
branch lags behind (after a release brought `main` back into it): `merge
--ff-only` in the project checkout, `update-ref` with the old value when the
branch is not checked out. A branch with its own commits, one open in another
worktree, or uncommitted work the fast-forward would overwrite is left alone;
the push then reports it.

New worktrees start from `origin/<b>` unless the local `<b>` has commits origin
lacks (integrated, not pushed): then from the local branch, with a notice, or a
warning when it also lacks origin commits (`resolveWorktreeBaseRef`,
[`server/integration-branch.ts`](../../integration-branch.ts)).

## Review WIP limit

[`domain/review-wip.ts`](domain/review-wip.ts) is the pure rule. `countPendingReview` counts
top-level deliveries in `building`, `on_review`, `pr_draft` or `pr_ready`, and
`launchAddsReviewWip` exempts continuations (a revision, a Relaunch of a recorded delivery, a target
PR or follow-up, or a rail that still owns an active delivery). The snapshot is read by
[`adapters/review-wip-store.ts`](adapters/review-wip-store.ts). The per-project
[`runtime/review-wip-gate.ts`](runtime/review-wip-gate.ts) adds launch reservations and fails open.
The registry binds it with the project's `reviewWipLimit`, and the rails launch route calls it after
the daily budget gate. Tests: [`__tests__/review-wip.test.ts`](__tests__/review-wip.test.ts) and the
`review WIP limit` block in `runtime/rails-router.test.ts`. See the
[safe PR guide](../../../docs/internals/safe-pr-review-flow.md#review-wip-limit).

## In-app changes review

[`runtime/delivery-changes.ts`](runtime/delivery-changes.ts) is the read model
behind the review packet's Changes tab: delivery head against its merge-base
(file list, counts, per-file content hash, lazily parsed hunks) plus the
annotations the delivery already holds. Read-only; git runs through the hardened
`gitExecEnv` reader and the file endpoint only accepts listed paths. Routes
`GET /rails/pr-deliveries/:id/changes[/file]` are in `rails-review-http.ts`. Reviewer
finding anchors come from Core contract 5.9 (`readFindingLocations` in
`delivery-evidence.ts`); older evidence stays unanchored. Real-Git tests:
[`runtime/delivery-changes.test.ts`](runtime/delivery-changes.test.ts). See the
[review packet guide](../../../docs/internals/review-packet.md#changes-tab-in-app-diff-review).

## Merge preview

[`domain/merge-preview.ts`](domain/merge-preview.ts) is the pure vocabulary (status,
summary, worst-of aggregation, merge-back comparator);
[`runtime/merge-preview-git.ts`](runtime/merge-preview-git.ts) runs
`git merge-tree --write-tree --name-only -z --no-messages` (Git ≥ 2.38, probed once;
older Git reports `unknown` / `supported: false`) with `GIT_OBJECT_DIRECTORY` set to a
temp dir and the repository's objects as an alternate, so a preview writes no object
into the person's repository and the temp dir is deleted afterwards. No index, working
tree, ref or lock is touched and nothing is fetched (the base is `origin/<base>` as last
fetched, else `<base>`). A clean result whose tree equals the base tree is
`already_merged` (squash and rebase merges included). Pair results are cached by
(repository, base sha, head sha) — failures are not cached — and at most three Git
children run at once.

[`runtime/merge-preview.ts`](runtime/merge-preview.ts) previews every active delivery
(`building`, `on_review`, `pr_draft`, `pr_ready`, `pr_failed`; primary-repository
branches; a multi-repository group is not previewed): each branch against the base,
`rev-list --count head..base` for the base lead, and every pair of pending deliveries
on the same base against each other (siblings — any pending delivery on that base, not
only one Launch all batch). The last summary per delivery is kept for read-only
surfaces: the live board attaches it to delivery cards and asks for a throttled (10 s)
background refresh that broadcasts `rail.merge_preview` when a summary changed. Route:
`GET /rails/merge-preview[?deliveryId=]` ([rails-merge-preview-http.ts](runtime/rails-merge-preview-http.ts)).
Clients refetch it on `rail.pr_state`, `rail.job_completed`, `rail.job_stopped` and
`rail.merge_preview`.

The legacy merge-back ([rail-merge-orchestrator.ts](runtime/rail-merge-orchestrator.ts)
`withMergePreview`) previews the succeeded branches under the repository lock and
[merge-manager](runtime/merge-manager.ts) `orderBranches` merges clean candidates first,
unknown next, conflicting last (fewest conflicted paths first), then fewest sibling
conflicts, then the touch-list overlap and ticket id as before.
Tests: [`runtime/merge-preview.test.ts`](runtime/merge-preview.test.ts) (real Git).

## Environment files in run worktrees (opt-in)

With the project setting `worktreeEnvFiles` on (off by default), `materializeIsolatedWorktree`
calls `syncWorktreeEnvFiles` ([server/worktree-env-files.ts](../../worktree-env-files.ts)) on
every run checkout of every repository (rail allocation, `prepareIsolatedWorktree`, PR CI):
regular files named `.env` / `.env.<name>` directly in the repository root (never
`.env.example|sample|template`, links, directories, files over 256 KB, or files tracked in the
checkout or the worktree) are recopied atomically with mode 0600; copies whose source is gone, or
all copies when the setting is off, are removed. Only files Git ignores in the worktree are
copied; one the repository does not ignore is first added by exact path to a marked Specrails
block of `info/exclude` (common dir, like the never-stage block; never a `.gitignore`). The copies
join `overlayExcludes` and a manifest in the worktree's private git dir
(`specrails-env-files.json`, read by `copiedEnvFilePaths`), so settlement's ignored snapshot,
retained-worktree evaluation and recovery never count them as the run's output, and release
deletes them with the worktree (`via: 'env-copy'`, never the safety archive). The environment
blocker remedy `copy-env-files` ([runtime/run-env-files.ts](runtime/run-env-files.ts)) enables the
setting and copies into a stopped run's existing worktrees before Continue. Values are redacted
from failure-analysis uploads and problem reports. Tests:
[`server/worktree-env-files.test.ts`](../../worktree-env-files.test.ts),
[`runtime/run-env-files.test.ts`](runtime/run-env-files.test.ts).

## Submodules in run worktrees

`git worktree add` leaves submodules empty, so a repository whose code or tests import
from one failed at baseline. `materializeIsolatedWorktree` calls
`initializeWorktreeSubmodules` (in `server/worktree-manager.ts`) on every run checkout,
before HEAD is proven and before any agent runs. Each recorded submodule, recursively, is
cloned from the person's own checkout (`<common git dir>/modules/<name>`: local objects,
no network) and only falls back to its configured or `.gitmodules` URL when that copy is
missing or lacks the recorded commit (a local-path URL then needs the person's own
`protocol.file.allow`, as with plain Git). Activation and the URL are passed as `-c`
options, so the repository config is never written; the clones live in the worktree's
private git dir. A submodule already populated in the checkout is left as is (a resumed
run may have moved it). When neither source works the launch fails with
`submodule_unavailable: … needs submodule <path> at <sha> …` naming both sources, Git's
reason and the fix, and the created worktree and branch are rolled back. Injected Git
doubles disable it (`IsolatedWorktreeIO.submodules`).

Git refuses every non-force `worktree remove` of a checkout with populated submodules.
`removeWorktree({ force: false })` then applies Git's own guard itself (`status
--porcelain --ignore-submodules=none` must be empty, so changed submodule content or new
submodule commits still block removal) and only then unmounts with `--force`.

## Faster run worktrees

- `createWorktree` adds `-c checkout.workers=4` unless the person configured
  `checkout.workers` (any scope). Measured on a 5,245-file repository: 2.2–2.5 s → 1.0–1.2 s.
- [`runtime/worktree-preparation-pool.ts`](runtime/worktree-preparation-pool.ts) keeps
  prepared run checkouts: detached linked worktrees under
  `<worktreesRoot>/.prepared/<id>` created with `worktree add --no-checkout` and
  populated with `reset --hard` (neither runs hooks). The Launch all dialog asks for up
  to three (`POST /rails/worktree-preparation`, released on dismiss), and a fresh launch
  with none prepared starts one before awaiting its fetch, so file writes overlap the
  network. A fresh unit adopts one (`claimPrepared`): reset to the exact base (only the
  delta is written), `worktree move` to the run path, then
  `git checkout --no-track -b <branch>`, which runs the `post-checkout` hook exactly once
  as `worktree add` would (its previous-HEAD argument is the base sha instead of the null
  sha). Any failure falls back to a plain `worktree add`; continuations, revisions and
  Intent adoptions never use it. Unclaimed checkouts expire after 5 minutes, and a new
  process sweeps `.prepared` leftovers the first time it touches the repository.
  Injected Git doubles disable it (`IsolatedWorktreeIO.preparation`); kill switch
  `SPECRAILS_WORKTREE_PREPARATION=false`.
- Overlay copies use [`util/clone-copy.ts`](../../util/clone-copy.ts): Node's
  `COPYFILE_FICLONE` does not clone on macOS, so large files and directories are cloned
  with `cp -c` (APFS clonefile), falling back to a normal copy.

## PR CI loop

`runtime/pr-ci/` holds the host adapters of `factory:pr-ci`: `pr-ci-handlers.ts` (`pr.update-base`, `pr.sync`, `pr.checks`, `pr.rerun-failed`: merge never rebase, push never forced, only a verified candidate, bounded and redacted CI evidence), `pr-ci-target.ts` (PR identity from the frozen isolated-settlement snapshot), `pr-ci-offer.ts` / `pr-ci-projection.ts` (the optional `pr-ci-offer` mission row). `domain/decision-policy.ts` owns `ciFixAllowed`. Routes: `POST /rails/:railIndex/pr-ci`, `POST /rails/pr-ci-offer/dismiss`, `GET /rails/pr-ci-availability`. See [safe PR flow](../../../docs/internals/safe-pr-review-flow.md#pr-ci-loop-pr-ci-loop).

### Mission-origin CI repair (PR without a delivery)

A mission can offer the same card for any open same-repository PR of a project repository without a ticket, run or delivery. The host owns the target: `pr-ci-resolver.ts` matches the PR URL to exactly one project repository by its `origin` remote and validates the PR (`pr_repository_not_in_project`, `pr_repository_ambiguous`, `pr_not_open`, `pr_fork_unsupported`, `target_pr_invalid`, `pr_no_push_access` when the signed-in GitHub account cannot push to the repository; `pr_github_unavailable` for authentication/connection failures, never reported as `target_pr_not_found`). `pr-ci-admission.ts` persists the frozen admission in `pr_ci_admissions` (unique per project + repository + PR number, so repeated prepares, retries and double clicks reuse one row and one run). `pr-ci-admission-start.ts` re-validates the PR (repository, head and base must match the offer), claims the admission atomically, refuses while a delivery is building on the same PR (and the delivery-backed start refuses while an admission runs), mounts an isolated worktree on the PR head and starts the canonical `factory:pr-ci` graph from `loop-pr-ci-recipe.ts` (no library loop needed); `pr-ci-admission-runtime.ts` wires it to the project. `resolvePrCiTargets` resolves such a run from its persisted admission, never from workflow input. `settleAdmissionRun` / `replayPrCiAdmissions` (in `pr-ci-settlement.ts`) record green, no checks or needs-attention (with reason, pushes, rounds), keep unverified work on a ref and replay after a restart. Nothing merges the PR or changes a spec or ticket. `pr-ci-on-demand.ts` is Loops' **Run on a PR** (`POST /api/pr-ci/runs`, `server/desktop-router-pr-ci.ts`): the PR repository picks the project, then it validates, creates or reuses the PR's mission, admits and starts. Routes: `POST /rails/pr-ci/admissions` (prepare; MCP `specrails_rails(ci_fix, prUrl)`), `POST /rails/pr-ci/admissions/:admissionId/start`, `POST /rails/pr-ci/admissions/:admissionId/dismiss`.

**Fork PRs are rejected.** Specrails pushes with the project repository's own rights; a fork head is not writable by that mechanism, so the request is refused before any work starts (same rule as `explicit-pr-target`).

## Retained run worktrees (Settings ▸ Storage)

[`domain/retained-worktrees.ts`](domain/retained-worktrees.ts) is the pure "Nothing to lose / Waiting for you" decision.
[`runtime/retained-worktrees.ts`](runtime/retained-worktrees.ts) lists one project's retained mounts, gathers their Git evidence, lazily measures disk use, and removes confirmed ones. Removal always goes through `releaseRailWorktrees`, never a second removal path; it uses the cleanup-only opt-ins `acceptIgnoredBaseCopies` and `reclaimTerminalMounts`, and branches are deleted with compare-and-delete `update-ref -d`.
[`adapters/retained-worktrees-http.ts`](adapters/retained-worktrees-http.ts) serves `/api/worktrees/retained*` across projects, and [desktop-router.ts](../../desktop-router.ts) registers it.

### Overlay kit and safety archives

Release deletes Specrails's own overlay kit when it is provably unchanged (allocation fingerprint, or the v2 manifest record while the manifest itself is unchanged) and moves only changed, unknown or unprovable paths to a safety archive `<worktree>.specrails-overlay-quarantine-XXXXXX`; no folder and no notice when nothing had to be kept. Rules: [safe PR flow › Overlay kit on release](../../../docs/internals/safe-pr-review-flow.md#overlay-kit-on-release); code: [`runtime/rail-worktree-release.ts`](runtime/rail-worktree-release.ts) (`clearVerifiedOverlayEntries`), records in [`worktree-overlay.ts`](../../worktree-overlay.ts).
[`runtime/overlay-quarantines.ts`](runtime/overlay-quarantines.ts) lists a project's archives and deletes a confirmed one (a real archive directory inside that project's worktrees root only, links never followed, logged); the same HTTP adapter serves `/api/worktrees/quarantines*`. Tests: [`runtime/overlay-kit-release.test.ts`](runtime/overlay-kit-release.test.ts) (real Git: unchanged kit, edited `CLAUDE.md`, replaced/re-pointed links, v1 manifest, edited manifest, settings with Specrails-owned vs foreign keys, mixed ignored `.claude/`) and [`runtime/overlay-quarantines.test.ts`](runtime/overlay-quarantines.test.ts).

Real-Git tests:
- [`runtime/retained-worktrees.test.ts`](runtime/retained-worktrees.test.ts): dirty, unique commits, pushed, an identical vs a different `.env`, a moved HEAD, a branch raced between the check and the deletion, and terminal-row reclaim.
- [`adapters/retained-worktrees-http.test.ts`](adapters/retained-worktrees-http.test.ts).

See the [safe PR guide](../../../docs/internals/safe-pr-review-flow.md#retained-run-worktrees).

## Reviewed public entry points

- [runtime/delivery-evidence.ts](runtime/delivery-evidence.ts)
- [runtime/flow-review-legacy.ts](runtime/flow-review-legacy.ts)
- [runtime/flow-review-outcome.ts](runtime/flow-review-outcome.ts)
- [runtime/flow-worktree-handoff.ts](runtime/flow-worktree-handoff.ts)
- [runtime/flow-worktree-return.ts](runtime/flow-worktree-return.ts)
- [runtime/isolated-settlement-reconstruction.ts](runtime/isolated-settlement-reconstruction.ts)
- [runtime/isolated-worktree.ts](runtime/isolated-worktree.ts)
- [runtime/merge-preview.ts](runtime/merge-preview.ts)
- [runtime/multi-repo-execution-store.ts](runtime/multi-repo-execution-store.ts)
- [runtime/multi-repo-execution.ts](runtime/multi-repo-execution.ts)
- [runtime/pr-merge-watch.ts](runtime/pr-merge-watch.ts)
- [runtime/pr-publisher.ts](runtime/pr-publisher.ts)
- [runtime/rail-isolated-launch.ts](runtime/rail-isolated-launch.ts)
- [runtime/rail-isolation.ts](runtime/rail-isolation.ts)
- [runtime/rail-pr-decision.ts](runtime/rail-pr-decision.ts)
- [runtime/rail-pr-store.ts](runtime/rail-pr-store.ts)
- [runtime/rail-pr-ticket-effects.ts](runtime/rail-pr-ticket-effects.ts)
- [runtime/rails-router.ts](runtime/rails-router.ts)
- [runtime/rails-store.ts](runtime/rails-store.ts)
- [runtime/review-wip-gate.ts](runtime/review-wip-gate.ts)
- [runtime/run-records.ts](runtime/run-records.ts)
- [runtime/run-review-diagnosis.ts](runtime/run-review-diagnosis.ts)

## Rails HTTP routes

[`runtime/rails-router.ts`](runtime/rails-router.ts) only composes the per-project
`/rails` router and fixes registration order; each concern registers its own
routes:

| File | Owns |
| --- | --- |
| [`rails-state-http.ts`](runtime/rails-state-http.ts) | list, create and delete rail slots; open-PR candidates |
| [`rails-settings-http.ts`](runtime/rails-settings-http.ts) | tickets/mode, profile, engine and name of a rail |
| [`rails-launch-http.ts`](runtime/rails-launch-http.ts) | launch/relaunch admission door, PR CI start on a rail, stop |
| [`rails-pr-ci-http.ts`](runtime/rails-pr-ci-http.ts) | PR CI status/availability, mission-origin admissions, offer dismiss |
| [`rails-merge-preview-http.ts`](runtime/rails-merge-preview-http.ts) | merge preview of pending deliveries |
| [`rails-preparation-http.ts`](runtime/rails-preparation-http.ts) | prepared run checkouts for Launch all (prepare / release) |
| [`rails-review-http.ts`](runtime/rails-review-http.ts) | review packet, Changes tab, PR decision, local-changes actions, PR checkout |
| [`rails-http-shared.ts`](runtime/rails-http-shared.ts) | request context, mode normalization, rail/PR broadcasts, `:railIndex` guard |
| [`rail-delivery-revision.ts`](runtime/rail-delivery-revision.ts) | pure delivery-snapshot predicates (continuation, revision, checkout target) |

Route tests stay in `rails-router*.test.ts` and exercise the composed router.

The rail launch door (`launchRail` in rails-launch-http.ts) only sequences
stages, each answering a refused request itself: relaunch source and request
validation ([rail-launch-request.ts](runtime/rail-launch-request.ts)); admission,
spec/repository scope, bases, capacity, loop recipe and engine
([rail-launch-admission.ts](runtime/rail-launch-admission.ts)); loop graph, run plan
and PR continuation ([rail-launch-loop-plan.ts](runtime/rail-launch-loop-plan.ts));
then the isolation gate and the isolated, shared-cwd or legacy queue launch
([rail-launch-run.ts](runtime/rail-launch-run.ts)). Stages are synchronous except
the door's explicit awaits, so a launch needing none still checks in-flight
tickets and registers its run in one tick. Characterization tests:
[rails-launch-http.characterization.test.ts](runtime/rails-launch-http.characterization.test.ts).

## Phase-3 run records

[`runtime/run-records.ts`](runtime/run-records.ts) parses Core's
`spec-trace.json`, `baseline.json` and `clarifications.json` (run dir first,
then the newest engine-2 `<runId>-impl-*` dir; schema 1 only, bounded, a
malformed file reads as absent) and builds the packet sections "Requirements
demonstrated X/Y" and "Spec created where the work passed".
[`runtime/phase3-harvest.ts`](runtime/phase3-harvest.ts) turns the active Core's
capabilities into harvest options: `specTrace`, `baselineOnTouch` (with the
run's baseline spend) and the project's human-only rules frozen into
`settle_evidence.humanRules`. Without a capability the evidence is
byte-identical to before. See
[existing-project anchoring](../../../docs/internals/existing-project-anchoring.md).

### Isolated worktree preparation

[`runtime/isolated-worktree.ts`](runtime/isolated-worktree.ts) owns the single
worktree machinery. `materializeIsolatedWorktree` (caller holds the repository
lock) creates or resumes the mount, verifies its HEAD, applies the per-run
overlay, links warm `node_modules` and freezes the provenance snapshot; a
verification failure removes only resources the call created.
`launchIsolatedRail` calls it once per allocation unit and keeps batching, PR
continuation, delivery rows and the rail ledger. It composes explicit stages:
scope ([repository routing, frozen revision/addenda/PR mode/units](runtime/rail-isolated-launch-scope.ts);
a single-repository launch is routed synchronously), [allocation](runtime/rail-isolated-launch-allocation.ts)
(repo-locked, all-or-nothing worktree preparation and generation opening),
[runs](runtime/rail-isolated-launch-runs.ts) (fan-out with guarded per-run settlement) and
[settlement](runtime/rail-isolated-launch-settlement.ts) (PR-mode persistence before release,
legacy merge-back, aggregate failure parking), with the continuation push and
outcome derivation in [the PR decision](runtime/rail-isolated-launch-pr-decision.ts).
Contracts, helpers, the [per-run Git settlement](runtime/rail-isolated-run-settlement.ts) and
[restart recovery](runtime/rail-isolated-recovery.ts) live in their own files;
`rail-isolated-launch.ts` keeps every public export. Characterization tests:
[rail-isolated-launch.characterization.test.ts](runtime/rail-isolated-launch.characterization.test.ts). `prepareIsolatedWorktree` is
the self-contained entry for a second consumer (Intent): it takes the repository
lock, fetches, resolves the integration base and a fresh conventional branch,
then materializes. It writes no `rail_worktrees` row; the caller owns release
using the returned ownership flags. Intent mode is its second consumer.

### Intent hand-off

`IsolatedLaunchInput.requiredFlowWorktree` ([contract](runtime/flow-worktree-handoff.ts))
makes a launch adopt an Intent session worktree instead of allocating one: the exact
mount is reused (`reuseBranchWorktree: true`, `fresh: false`) and its path,
branch and HEAD must equal the frozen Intent values, else
`IntentWorktreeMismatchError` (409). Branch and worktree ownership become
`adopted`: release treats it like `created` (the rail owns it after the
hand-off) while allocation rollback never removes it. The `rail_worktrees`
row and the Intent's `handed_off` state commit in one transaction through the
contract's `adopt` callback; a rollback after adoption deletes the row and
calls `release`. The rails launch route accepts `flowId` and resolves the
contract through `ProjectContext.flowHandOff`. Delivery never imports the
Intent module. See [Intent mode](../../../docs/internals/intent-mode.md).

An Intent session → Spec run that settles `implementation_failed` while its evidence
shows a rejected review or failing checks
([`flowReviewOutcome`](runtime/flow-review-outcome.ts)) records
`status_code = review_changes_requested` with the reviewer's first issue,
and every snapshot/envelope carries `flowReview` (issues, score, failing
checks). Back to Intent is the inverse of the adoption
([`returnFlowWorktree`](runtime/flow-worktree-return.ts)): one transaction
deletes the adopted `rail_worktrees` row, closes the delivery as
`discarded` / `returned_to_flow` and runs the Intent's commit callback; the
worktree is never removed. Tests:
[`runtime/flow-worktree-return.test.ts`](runtime/flow-worktree-return.test.ts).

Deliveries settled as a generic `implementation_failed` before that
classification existed are re-evaluated on read: `toPrDeliverySnapshot`
applies `legacyFlowReviewReclassification`, so the strip, the mission card and
Back to Intent / Relaunch see exactly a `review_changes_requested` delivery when
the stored evidence shows a rejected review or failing checks; any other
failure stays a failure. After startup admission,
[`healLegacyFlowReviews`](runtime/flow-review-legacy.ts) persists that once
(one transaction: evidence + status) and, when the stored evidence lacks the
reviewer verdict, re-reads the retained run read-only through the settle
harvest (`probeDefinitionRuns` + `healRuntimeEvidence({ refreshMissingReview })`).
Tests: [`runtime/flow-review-legacy.test.ts`](runtime/flow-review-legacy.test.ts).

[`readRunReviewDiagnosis`](runtime/run-review-diagnosis.ts) gives the
operator's diagnosis tools (`specrails_runs(diagnose)`, the `specrails_runs(evidence)`
overview) the run's latest reviewer verdict, failing host checks and Intent →
Spec derivation coverage: stored settle evidence first, else the retained run
through the same `healRuntimeEvidence` projection (engine 2 probe, engine 1
pipeline dir). Bounded, read-only, never throws.

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/delivery` and any affected consumers.

Decision transitions also record first-write-wins lifecycle instants (migration
72): entering `on_review`, `pr_ready` and `merged` stamps `on_review_at`,
`published_at` and `merged_at` inside the same CAS UPDATE; the create-pr,
discard, acknowledge-no-changes and merge-local adapters pass `decidedAt` = the
operation-lease claim instant, and observation adapters pass explicit publish /
merge instants. A human decision is never inferred from a transition (startup
recovery can leave `on_review`). Grouped deliveries take the earliest repository
decision. `accounting/runtime/decision-times.ts` aggregates them.

Delivery change requests and same-spec addenda default to Implement, while
respecting an explicit loop selection. `mode: freestyle` and the retired ids
`factory:freestyle` / `factory:sdd-quick-openspec` / `factory:openspec` /
`factory:revision` are refused with `400 builtin_loop_retired` (relaunches of old
runs on them included); a stored rail mode `freestyle` folds to `implement`, using
the existing supersession/rollback contract. `revisionOfDeliveryId` remains the
wire field for identifying the generation; it no longer selects a Revision loop.
See [spec addenda](../../../docs/internals/spec-addenda.md).

Fresh launches use run-specific mounts and new sibling branches; failed attempts
remain recoverable through their original ledger and frozen runtime. Only a
recorded delivery/PR continuation reuses its exact branch. Undelivered failed
generations with open addenda are atomically replaced by fresh launches, without
claiming prior delivery. Every frozen addendum must be claimed before any agent
starts; partial claims are reopened if admission fails.

Mission Relaunch posts the original delivery/run `sourceId` to
`POST /rails/:railIndex/relaunch`. `runtime/rail-relaunch.ts` resolves that
project's saved configuration and original spec set, then shares normal launch
admission checks. Migration 71 freezes admitted options on deliveries and loop
runs before execution. Empty assignments are restored after preflight; reused
or removed rails, newer generations and delivered work are rejected. An
identified undelivered failure uses the existing atomic `retryOfDelivery`
supersession/rollback, retaining its original checkout. Historical attempts use
recorded loop/runtime/manifest fields; absent workflow identity never silently
selects Implement. A retry cannot fall back to shared cwd from an isolated
delivery. See [mission rail cards](../../../docs/internals/mission-rail-cards.md).

Manifest reconstruction omits `workspaceSelection` when no repository records
workspace narrowing, preserving registered defaults. Explicit saved selections
and nonempty partial maps remain intact and pass through normal scope validation;
invalid entries are never discarded to broaden the launch.

Warm dependency reuse preserves the registered source's position in its Git
checkout. A registration at `apps/catalog` prepares its dependencies beneath
`apps/catalog/node_modules` in the full worktree, with local writable caches;
discovery stays scoped to the registered source. Cleanup reconstructs exact live
source proofs at those worktree-relative paths after restart and also recognizes
authenticated historical links without moving them. Replaced packages, foreign
links and paths beneath symlinked destination ancestors confer no new cleanup
authority. Registration identity and Core's execution scope remain unchanged.
A new link is prepared only when the package directory's lockfile (nearest up
to the Git top level) and manifest dependency fields match between the base
checkout and the worktree; otherwise the directory is left for a cold install
and a `rail.overlay_degraded` warning names the differing input. The user's
checkout is never modified.

Settlement blocks new active OpenSpec change directories against the frozen base
and deliverable external absolute symlinks with an actionable `commit_failed`
detail, retaining the checkout. Archives and base changes remain allowed.
Authenticated overlay exclusions survive supported provider switches; cleanup
authority still requires live fingerprints. See the [safe PR guide](../../../docs/internals/safe-pr-review-flow.md).

## Definition-engine evidence

Before isolated delivery releases worktrees, it obtains full status from each
retained Core CLI with bounded concurrency. The pure evidence projection uses
committed scope/attempt identities, host verification receipts and implementation
review outputs. Existing file confidence remains authoritative. Parallel reviewer
verdicts are retained in `scopedReviews`; their aggregate confidence stays absent.
An unavailable inspection is a failed/partial harvest, never a zero or a pass.
Legacy journal harvesting remains limited to legacy executions. Delivery admission
still requires the separate terminal completion/verification gate.

### Definition execution recovery

`runtime/isolated-settlement-store.ts` freezes isolated allocation and overlay
policy before Core starts. Migration 67 stores one immutable snapshot per
project delivery/run, the settlement result, and an atomic provenance receipt.
`reattachIsolatedSettlement` uses the same Git settlement coordinator as a fresh
launch. It checks the retained Core completion, frozen verification policy,
worktree ledger, actual branch and repository mount before effects. Execution
and delivery operation claims fence competing retries. A restart must preserve
the original terminal outbox and accounting; it must not manufacture a new run
or infer acceptance from exit code alone.

A run the person stopped settles as `run_stopped` (decision
`implementation_failed`) on both paths, including a Stop after a server restart
(Core reports `cancelled`, the reattachment settles it). `isStoppedByPerson`
owns the rule: every run stopped and none succeeded, no existing PR, and never
for a `factory:pr-ci` generation. The kept worktree's branch records carry
`run_stopped` instead of `settlement_interrupted`. A multi-repository parent is
`run_stopped` only when every failed child is.

`specrails_runs(settle)` (`POST /agent-runtime/runs/:runId/settle`) on a completed
definition run goes through the same `reattachIsolatedSettlement`
(`settleCompletedDefinitionRun`, bound at the route composition root). It never
uses the legacy `.specrails` pipeline journal check, which engine v2 runs do not
have, and it never resumes the workflow or spends tokens.

### Linked definition forks

A fork runs in its source's worktree. Core copies the source's active OpenSpec
change to `<change>-fork-<digest>` and leaves the source's own directory in
place, so after the fork archives its copy the source change would block the
delivery hygiene gate ("new active changes"). Before committing, settlement
calls `retireSupersededForkChanges` (`runtime/fork-change-supersession.ts`) with
the run's fork chain: it removes only new (non-baseline), non-symlink active
changes whose exact Core fork successor exists active or archived. The name
derivation mirrors Core's `engine/fork.ts`; change both together.

`runtime/definition-fork.ts` is the fork admission coordinator exposed to HTTP.
Migration 68 records the request before Core publication, then adopts the child
and transfers ticket/worktree/delivery ownership in one project transaction.
Original run rows, events, accounting and frozen snapshots are preserved; the
active snapshot query excludes superseded allocations. Pending or adopted forks
fence source execution and late settlement. Frozen addendum claims transfer only
when the child applies its causally owned terminal effects. Core is responsible
for historical cuts and idempotent publication; Desktop never edits its SQLite.

Historical v2 runs without a complete allocation snapshot use
`ensureIsolatedSettlementSnapshot` only during explicit recovery. It requires
matching frozen context/manifest, delivery branch records (including initial
SHA and never-commit exclusions), worktree ledger and every repository leg.
All snapshots insert in one immediate transaction. Incomplete, conflicting,
closed, operated or borrowed-PR records stay blocked without guessed ownership.
The recovered checkout's Git common directory is checked before settlement.
Reconstruction grants no automatic worktree/overlay cleanup authority, captures
no new ignored-release baseline, and leaves missing provenance baselines null.
The original request, ticket destination and accounting remain unchanged.

## Reviewer risk brief

[review-brief.ts](runtime/review-brief.ts) is the pure normalizer for Core's
advisory reviewer brief (`reviewBrief: 1`). The settle harvest stores it per unit
in `settle_evidence` only when the active Core announces the capability; the
review packet (`whatToLookAt`, `riskSummary`), the PR body block and the card
`riskSummary` derive from that durable record. No decision reads it. See
[review packet](../../../docs/internals/review-packet.md).
## Generated delivery subjects

The pure `runtime/pr-naming.ts` contract shares Conventional Commit formatting
between PR titles and commit subjects: `type[!]: change (ref)` for feat/fix/chore/docs.
It preserves the complete suffix within 100 characters, sanitizes colons/controls
and Unicode separators, retains Unicode words and acronym casing, and falls back
for empty/emoji-only changes or corrupt references. Explicit breaking labels alone
add a bang; batch classification retains the homogeneous-type rule. Empty PR input
returns `chore: specrails delivery`. Branch names and collision rules are unchanged.
Tests: `runtime/pr-naming.test.ts` includes exact, negative and generated fixtures.

Completed isolated-run commits share the PR subject, followed by a blank line and
`Run: <runId>`; Jira-primary messages retain `Ticket: ticket-<local-id>` in the
body. Failed/partial commits use non-breaking chore and a `(partial)` body line.
Replay retains already-conventional frozen messages verbatim; legacy free-form
messages are normalized only at commit time to `chore: recover follow-up (<id>)`
with durable Run metadata. Frozen snapshots and existing Git history stay intact.

Explicit follow-up recovery commits are non-breaking
`chore: recover follow-up (<local-id>)`, with `Run:` in the body. Authentication, leases, excludes, stale-head
checks and retry compare-and-set behavior remain in their existing owners.

Historical snapshot reconstruction derives new non-breaking
`chore: recover follow-up` messages from durable ledger/branch ticket ids, falling back from the
group sentinel to its first ticket (or no suffix). Both full and partial messages
carry Run metadata; partial adds `(partial)`. Multi-leg reconstruction retains its
atomic transaction and grants no new cleanup/provenance authority.

`delivery/runtime/pr-naming` is a focused public subpath for pure subject generation.
Agent-runtime continuation settlement uses it for non-breaking recovery chore
subjects and Run body metadata, without importing the delivery coordinator or a
barrel. Verification failure still prevents commits; repeat settlement is idempotent
and preserves original failure history and usage.

Batch PR assembly and local integration assembly explicitly name their merge
commits `chore: merge delivery branch (<local-ref>)`. Local batch references use
the primary id and remaining count. The immutable source remains the last merge
argument; merge flags, collision checks, aborts and isolated cleanup are unchanged.

The retained legacy merge-back path uses the same chore subject with its local
id for clean and resolver-completed merges. Its existing fix-pass commit remains
`fix: integrate parallel rail branch`. New naming applies to future generated
messages only: no historical commit/PR rewrite or release configuration change.
Feature/fix/breaking metadata is usable by release-please across squash, merge and
rebase; chore housekeeping remains release-neutral. Core-agent PRs and GitHub's
own merge wrapper are outside Desktop's naming seam.

Recovery discovery reads full messages, accepts exact `Run:` body lines and still
recognizes legacy `(run …)` subjects. Ref/reflog and unreachable-object candidates
share the existing bounded uniqueness proof; a prefix-matching run id is rejected.

## Conflict-aware launches

Rails launched in parallel on one repository merge back one after the other.
Before a launch, [launch-overlap](runtime/launch-overlap.ts) (pure rules in
[domain/launch-overlap.ts](domain/launch-overlap.ts)) finds the other rails of
the project, running or waiting for their merge, that will likely touch the
same files: the files their specs name plus the files their agents actually
wrote (`agent-event` write tools inside their own worktrees). Lockfiles and
OpenSpec artifacts never count. The launch still starts; each run logs one
`⚠ Likely overlap with rail N …` line, the 202 response carries `overlaps`, and
`GET /rails/:railIndex/launch-overlaps` answers before a launch. Merge such
deliveries one after the other; the merge preview shows the sibling collision.


## Local delivery conflict recovery

A failed isolated local merge records `local_integration_failed`. The same
delivery can retry `merge-local` through the usual confirmation. If the
verified commit is already on the integration branch, the usual decision path
settles the delivery and applies the repository's push setting.

In review, a delivery for one repository with a confirmed conflict can run
**Resolve and verify**. Recovery claims the delivery, compares the exact
delivery and integration commits, and resolves in its retained isolated
worktree. It repeats the frozen workflow's final verification on the resolved
commit. The review only uses the new commit after verification passes and the
delivery and integration base still match. The attempt records progress,
unresolved paths, and its verification log. Integration is a separate decision.

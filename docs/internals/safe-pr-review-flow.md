# Safe PR review flow (ask-first) — as-built record

> Successor to the shipped `safe-pr-workflow` (#486–#500). That change made every repo-mutating
> rail isolate in worktrees off the integration branch and **auto-deliver** a draft PR at settle,
> surfaced by a one-shot toast. This change replaces the auto-delivery half with an explicit,
> durable, **ask-first** flow: at settle the work stays on its isolated branches and the user
> decides — from the dashboard rail row or from the launching agent-chat conversation — whether a
> PR is created at all. specrails remains a PR producer, never a merge authority.

## The single source of truth

`rail_pr_deliveries` (per-project `jobs.sqlite`, migrations 36/38/48–54; CRUD in
`server/modules/delivery/runtime/rail-pr-store.ts`) stores one durable **generation** per implementation launch. A partial
unique index enforces one non-terminal generation per rail. Reimplementing an attached PR creates
generation B and atomically moves generation A to terminal `superseded`; A cannot reappear through
ordinary replay after B closes. The sole exception is an allocation rollback committed in the same
transaction: B becomes terminal and restored A carries `restored_from_delivery_id=B` as exact causal
proof. `supersedes_delivery_id` preserves forward lineage and `is_continuation` records that the
PR/head branch is borrowed review state rather than a resource this generation owns.

Every projected snapshot also carries `createdAt`/`updatedAt`; claim, transition, release, recovery,
and supersession writes advance the latter with a strictly monotonic millisecond UTC logical clock.
Consumers replace a different generation only through an explicit supersedes link or a strictly
later valid `createdAt`, and advance the same id only with newer update evidence under a deterministic fail-closed tie policy.
Delivery ids already observed terminal or superseded are tombstoned against non-terminal replay.
Only the exact paired rollback above may consume such a tombstone; a delayed predecessor without
that durable proof remains rejected. Missing or ambiguous ordering evidence fails closed instead of
letting arrival order resurrect an old card.

The important rule is that no single enum carries all truth. The row has orthogonal axes:

- `implementation_outcome`: `running | succeeded | partially_succeeded | failed | unknown` —
  derived **only** from loop terminal outcomes.
- `delivery_outcome`: `pending | ready | delivered | partial | no_changes |
  retryable_failure | blocked | not_started | unknown` — commit/ref/push readiness.
- `decision`: the user/action lifecycle (`building`, `on_review`, `no_changes`, `pr_draft`,
  `pr_ready`, `pr_closed`, `pr_failed`, `implementation_failed`, plus terminal `completed`,
  `merged`, `discarded`, `superseded`).
- `status_code` + bounded `status_detail`: localized stage/reason and secondary diagnostics.
- `delivery_sha`: the exact verified object used by an existing-PR push or retry.
- `supersedes_delivery_id` / `restored_from_delivery_id`: forward replacement and exact failed-
  replacement rollback lineage.
- `safety_archives`: deduplicated roots for persistent overlay quarantine batches; shown as neutral recovery
  evidence rather than cleanup failures.
- `pr_state`: `none | local-only | pushed | pr-created`, independent of all three axes.

`branches` is the durable per-unit record: ticket/run, branch, actual implementation result,
delivery eligibility, initial/final SHA, changed/no-change evidence, and failure code. Together
with `worktree_ids` it lets deferred decisions and both cards reconstruct full/partial outcomes
after refresh. `cleanup_warnings` reports best-effort cleanup honestly. `operation*` columns form
a leased single-winner claim around decision-side Git/GitHub effects.

## Outcome and decision matrix

```
engine failed (all units)             → implementation_failed / not_started
engine succeeded + clean verified diff→ on_review (fresh) or pr_draft|pr_ready (continuation)
engine succeeded + no branch delta    → no_changes
mixed clean units                     → on_review / partial (explicit subset)
engine succeeded + commit/ref unsafe  → pr_failed / blocked (worktree preserved)
verified existing-PR push failed      → pr_failed / retryable_failure (exact SHA retained)
exact OPEN head/base contains SHA      → attached delivery verified
exact CLOSED head/base contains SHA    → pr_closed
exact MERGED in a decision action      → merged immediately (terminal)
stale/retargeted/terminal missing SHA  → on_review, PR detached, SHA retained
new generation replaces prior one     → prior generation superseded (terminal)
fresh no-change accepted              → completed (terminal; no merge claimed)
```

Only a real engine failure uses `implementation_failed`. A successful log can therefore coexist
truthfully with “delivery needs attention”. A fresh no-op never offers Create PR. A continuation
no-op leaves the existing PR untouched. Partial cards name the included and failed units before
delivery.

Continuation cleanup is ownership-aware: **Dismiss** clears the follow-up card/worktree when its
final live preflight proves that removal is lossless, but never
closes the pre-existing PR, deletes its head branch, or returns its tickets from review. A blocked
dirty follow-up requires an explicit “Discard local result” confirmation, while still preserving
the external PR/branch. That confirmation terminalizes the workflow result; it does not authorize
forced byte deletion. New tracked, untracked, or ignored files keep the worktree and its checked-out
branch mounted with an actionable cleanup warning. If this computer has no authenticated live
worktree path, the blocked continuation shows ownership-safe **Dismiss** instead of claiming that a
local result will be discarded; the existing PR/branch/review state remains untouched. Fresh deliveries keep the full PR/ticket discard
semantics under the same lossless local preflight.

When a terminal dashboard action removes the card while recovery data remains, the cleanup warning
stays visible indefinitely with the retained location and a localized Copy recovery details action.
Agent Chat keeps the same evidence in terminal history.

A dismissed continuation remains a strict historical anchor for the next local-only iteration. With
no active delivery, the resolver considers only the newest terminal generation that overlaps any
requested ticket. Reuse requires that row itself to be a discarded continuation for the exact full
ticket set, with one valid PR/head/base/SHA; GitHub must still report that exact PR `OPEN` at that SHA,
every available ref must agree, and no prior worktree may remain mounted or unsettled. A newer subset,
superset, fresh, malformed, merged, completed, or superseded generation shadows older history. Failed
historical proof blocks Jira/PR heuristics instead of silently selecting a different review. The next
generation stores the verified baseline SHA and terminal predecessor lineage before worktree
allocation so a crash is retryable and same-timestamp clients still elect the replacement.

Fresh no-change cards offer explicit **Mark done** and **Refine** outcomes. Mark done uses terminal
`completed` and moves review tickets to Done without claiming a merge; Refine explicitly returns
them to the backlog. Existing-PR no-change cards only dismiss their borrowed follow-up state.

**`merge-local` (remote-less acceptance).** Legal only without a real PR. Both surfaces confirm
because it advances the local integration branch. Exact delivered commits are first assembled away
from the user's checkout; only a complete conflict-free result may advance the still-at-the-original-
HEAD integration branch. Compatible staged, unstaged, untracked and ignored local files survive.
If the user is on another branch or detached HEAD, a temporary checkout claims the base without
switching the user's checkout. A base already held by another worktree remains untouched and
reports `integration_branch_busy`. Both temporary checkouts use non-force cleanup, including after a
Git runner exception.

**Uncommitted work that overlaps the delivery (proactive local integration,
[local-stash.ts](../../server/modules/delivery/runtime/local-stash.ts),
[local-changes.ts](../../server/modules/delivery/adapters/decisions/local-changes.ts)).** Still under
the repository lock and the decision lease, after the isolated assembly and before the fast-forward:

1. The checkout's dirty paths (`git status -z --untracked-files=all`, never ignored, minus
   `PR_NEVER_STAGE_PATHSPEC_ROOTS`) are compared with `git diff --name-only <head> <assembled>`
   (exact, nested and case-folded). No overlap ⇒ today's behaviour: Git's non-forced fast-forward
   keeps the work in place. Overlap (or a fast-forward refused for local changes) ⇒
   `git stash push --include-untracked -m "specrails: before integrating #<ids> (<deliveryId>)"`
   with the same exclusions. The entry is proven by `refs/stash` moving to a commit whose subject
   carries the delivery id, and recorded by **commit sha** in `rail_pr_deliveries.local_stash`
   (migration 83, `LocalStashRecord`) *before* the branch moves. That write is lease-independent
   (`setPrDeliveryLocalStash`), like a safety archive. Ignored files are never stashed, so an ignored
   collision still returns `merge_local_blocked` / `dirty`.
2. The fast-forward runs exactly as before. If it fails, the branch did not move and the stash is
   applied straight back.
3. After the verified advance, `git stash apply <sha>` (never `pop`). A clean apply drops the entry
   located by sha (`stash@{n}` is resolved at that moment, never stored) ⇒ `restored`. If the apply
   conflicts or refuses, only the stash's own paths (index, worktree and untracked trees) that were
   clean right before the apply are put back to `HEAD`. Other files, including newer edits, are not
   touched, and the stash is **kept** ⇒ `needs_attention`, `restoreBranch =
   specrails/restore-local-<sha8>`, the terminal transition stays `merged` / `delivered` with
   `status_code = local_changes_attention`.
   **Specrails-managed generated files** (`isSpecrailsManagedPath`: the OpenSpec skills/commands
   that setup's `openspec init` writes and `openspec init/update` regenerates for every tool dir —
   `<.tool>/skills/openspec-*/**`, `<.tool>/{commands,prompts,workflows}/opsx…`) are not the
   person's work. They are still stashed (a fast-forward refuses any dirty tracked file), but when
   *every* conflict is managed the apply is settled in place — those paths take the integrated
   (delivered) version, the rest stays applied, the stash is dropped ⇒ `restored`. This was the
   real-use trigger: 20 `.claude|.codex/skills/openspec-*/SKILL.md` regenerated on both sides.
   Managed paths are not excluded from the overlap/stash (excluding them would make Git refuse the
   fast-forward) and partial-file managed blocks (e.g. an instruction-file block) are not covered.
   **Untracked files the delivery now tracks** (the agent files and OpenSpec setup a first run
   installs stay untracked in the checkout; the delivery commits its own `openspec/config.yaml`):
   `git stash apply` would refuse the whole restore for one of them, so each collision is classified
   first. Identical content needs nothing; Specrails' setup files (`isSpecrailsSetupUntrackedPath`:
   the managed paths plus `openspec/config.yaml`, the OpenSpec `.gitkeep`s and `.openspec-target`)
   take the delivered copy; the rest is applied without them (the tracked part from a two-parent copy
   of the stash, the other untracked files written back unstaged) ⇒ `restored`. Only the person's
   own differing untracked file is a conflict ⇒ `needs_attention` with that path, nothing applied.
3b. **Server-side restoration of a conflicting stash**
   ([local-restore-branch.ts](../../server/modules/delivery/runtime/local-restore-branch.ts)).
   Mission agents run read-only, so they are never asked to write: the origin mission gets one
   *report-only* automatic turn (`local-changes:<deliveryId>` turn key — what happened, that
   Specrails is restoring on the branch, no git/shell instructions). Specrails itself then, in the
   background (`startLocalRestoreBranch`, tracked by `waitForLocalRestores`):
   - under the repository lock, `createWorktree` cuts `specrails/restore-local-<sha8>` from the
     integrated target into `<worktrees root>/restore-local-<sha8>/` and runs
     `git stash apply <sha>` there. An untracked-vs-now-tracked collision (which makes the apply
     refuse) is set aside, applied, then written back as a two-sided conflict block; managed files
     take the integrated version. An existing branch of that name is never borrowed (`failed`).
   - no conflict left ⇒ committed at once ("Restore local changes from before integrating #N"),
     `restore.status = ready`, `resolvedBy = clean`. The worktree apply is onto the same tree as
     the checkout, so this mainly happens for records saved before the checkout restore classified
     untracked collisions (identical files and setup files now restore in place).
   - otherwise `resolving`: the write-capable resolver runs **outside the lock, confined to that
     worktree** (cwd/repoDir = the worktree). Default
     ([local-restore-resolver.ts](../../server/modules/delivery/runtime/local-restore-resolver.ts))
     is the same AI merge-resolver the parallel merge-back uses (`{{cmd:resolve-merge}}` +
     MERGE_SAFE, headless rail-job spawn) with a keep-both-intents, nothing-destructive prompt;
     tests inject `localRestoreResolver`. Specrails then verifies (still on the branch, descends
     from the target, no marker/unmerged path), stages and commits ⇒ `ready` / `resolvedBy =
     resolver`, else `failed` with `detail` and the remaining paths. A newer state (discard,
     restart) always wins over a late resolver result.
   - `ready` carries `files` (numstat vs the base) for review. Nothing touches the target branch
     and the stash is kept until the person clicks:
     `POST /rails/pr-local-changes/bring-back` (target checked out, branch tip unchanged, no
     overlapping uncommitted edits; a moved target is merged *into* the restore branch first, in
     its worktree, aborted on conflict; then `git merge --ff-only`; only then the stash is dropped
     and the worktree/branch removed ⇒ `restored`, `brought_back`) or
     `POST /rails/pr-local-changes/discard-branch` (force-removes the worktree/branch, the stash is
     **kept**; refused while `resolving`).
4. `POST /rails/pr-local-changes/restore` ("Restore my changes") re-attempts the apply under the
   repository lock and refuses while any decision lease is held (`operation_in_progress`). Still
   conflicting ⇒ step 3b (idempotent while a branch is `resolving`/`ready`; a `failed` one is
   removed and retried). A wrong
   branch or re-dirtied stash paths answer `409 local_restore_blocked` without touching anything.
   An already-applied stash (crash between apply and drop) is only dropped; a stash the person
   dropped is `released`. Leaving the held states moves `local_changes_attention` back to
   `merged` / `cleanup_incomplete`.
5. Startup recovery (`recoverLocalStashes`, after ticket-effect replay, before admission opens)
   re-applies every `saved` record while the same branch is checked out. It first adopts a
   Specrails stash whose record never landed (crash right after `git stash push`) from its
   message. Conflicts follow step 3/3b. A resolver interrupted by the restart is settled `failed`
   (its worktree kept for Discard / retry); a `needs_attention` record without a restore branch
   (recorded before 3b existed) starts one.

Response bodies carry `localChanges { state, stashName, stashSha, restoreBranch, conflictPaths,
restore? }`; snapshots/cards carry `localStash` (with `restore`, no filesystem path). The mission card
renders `LocalStashNotice`: note, conflicting files, Restore, copyable stash name, and per restore
status — resolving (spinner), ready (restored files with +/−, managed-files note, **Bring them back
to <branch>**, **Discard the restored branch**), failed (detail, Discard, Restore again). The dashboard strip
closes on `merged`, so it only shows the toast. Multi-repo children record the stash on the child
row; the group card does not surface it yet.

## Launch and recovery wiring (`server/modules/delivery/runtime/rail-isolated-launch.ts`)

- `prMode` is captured once. Admission is rechecked inside the per-repository allocation lock;
  two requests cannot both create a generation or claim the same continuation branch.
- Fresh launches allocate `<worktreesRoot>/<runId>/ticket-<id>` and a new collision-free
  branch from the selected base. Failed attempts retain their dirty mounts and branches
  for explicit recovery; pressing Launch never silently adopts their edits. Same-run
  recovery uses the frozen mount. Recorded delivery/PR continuations find the exact
  mounted branch and verify its recorded commit before execution.
- A continuation supersedes its prior generation and creates the new `building` row in one DB
  transaction. Allocation failure closes the new row and restores the prior generation atomically,
  recording the failed replacement id so every client can safely undo its tombstone for that pair.
- Isolation units remain `per-ticket` or one `all`-scope batch unit. Initial/final SHAs plus commit
  verification distinguish changed, resumed, and no-change results.
- Warm dependency preparation preserves a registered directory's position inside its Git checkout.
  For example, registering `apps/catalog` prepares its installed packages and Yarn state beneath
  `worktree/apps/catalog/node_modules`. Discovery stays relative to the registered directory
  (depth at most two); unrelated root and sibling installations are not selected. Package entries
  link to the source installation, while tool caches remain local. Existing real installations and
  foreign links are preserved. Live cleanup uses the same projection and exact target fingerprints,
  including proofs for historical misplaced links; symlinked destination ancestors confer no
  authority. Registration paths, frozen manifests and Core scope remain unchanged. A failed run
  keeps its old checkout; after updating Desktop, a fresh Relaunch receives the corrected layout.
- Warm reuse is gated by dependency freshness. Before preparing a new link for a package
  directory, Desktop compares its dependency inputs in the base checkout and in the worktree: the
  nearest lockfile found walking up to the Git top level (first of `pnpm-lock.yaml`, `yarn.lock`,
  `package-lock.json`, `npm-shrinkwrap.json`, `bun.lock`, at the same relative position) and a
  canonical digest of the `package.json` dependency, devDependency, optionalDependency and
  peerDependency fields (scripts and other metadata are ignored). If either input differs, or one
  cannot be read, the directory gets no `node_modules` and the run reports, on the
  `rail.overlay_degraded` channel, for example
  `apps/catalog: yarn.lock differs from the base checkout; dependencies will be installed in the worktree`.
  Core's environment preparation then installs that directory cold from the worktree's own lockfile.
  This prevents a base checkout on another branch, or behind the remote, from supplying packages
  the run's code does not declare. Desktop never checks out, pulls or installs anything in the
  user's checkout to make warm reuse possible. Links already present for a resumed run keep their
  authentication; the guard only applies when a link is prepared. `SPECRAILS_WORKTREE_NODE_MODULES=false`
  still disables warm reuse entirely.
- Per-unit settlement returns structured execution + delivery results. `onLoopRunFinished` receives
  the engine outcome only; commit/status/ref/provenance/push failures cannot rewrite it.
- Before staging, settlement blocks active OpenSpec change directories introduced relative to
  the frozen integration/base commit, including the run's own unarchived change. Base changes
  and archives are allowed. It reports the paths as a blocked `commit_failed` delivery and
  preserves the checkout; Core never archives unrelated changes on Desktop's behalf.
- Revision semantics require actual delivered branch/commit evidence. Open addenda on an
  undelivered failed generation replace it atomically with a fresh full-spec launch, without
  a revision briefing or branch adoption. Equivalent delta retries use readable, stable,
  Core-compatible names derived from durable lineage/addendum bodies rather than run IDs.
  All frozen addenda must be claimed before any agent starts; claim failure reopens earlier
  sibling claims and rolls allocation back through the existing ownership-aware path.
- Clean, committed worktrees may be released only after a final live preflight proves tracked and
  untracked status (apart from durably recorded Specrails overlay paths), plus exact worktree HEAD
  and branch ref. Gitignored paths are release-safe only when covered by the IMMUTABLE settlement
  snapshot (`DeliverBranchRecord.settlementIgnoredPaths`, captured the moment the worktree was
  proven clean) — run-created build caches (`__pycache__`, `node_modules`) release cleanly, while an
  ignored path that APPEARS after settlement, a failed/oversized capture (>400 paths → null), a
  legacy row without a snapshot, or conflicting per-branch snapshots all preserve the worktree
  (`durableSettlementIgnoredPaths`, cleanup-and-checkout-tolerate-run-artifacts). Authorized ignored
  roots are archived as well: the snapshot grants release authority for their names, never deletion
  authority for user edits or additions under those directories. See
  [Overlay kit on release](#overlay-kit-on-release) for what is removed and what is archived: only
  paths that could not be proven to be Specrails's own unchanged kit land in a persistent
  same-filesystem safety archive (`<worktree>.specrails-overlay-quarantine-XXXXXX`), recorded before
  the first kept path is moved in and never deleted or restored automatically. A recreated original
  path makes final non-force removal fail closed. Each archive root is persisted and shown as a short
  notice ("N files were kept that didn't go into the PR", Delete / Dismiss / Details) without
  changing an otherwise successful delivery to `cleanup_incomplete`; a terminal dashboard action
  raises a short toast whose Details opens the same notice. Dirty, unknown,
  ignored-user-data, concurrent-write, or ref-
  mismatched worktrees become retryable `needs-review`; push failure retains the exact SHA.
- Project admission remains closed while startup reconciliation runs under the repo lock. Every
  stale `building` shape becomes actionable; successful interrupted work is preserved and labelled
  `settlement_interrupted`, while only all-failed runs become `implementation_failed`.
- Operation leases are process capabilities. Startup clears every prior-process lease before card
  projection, marks the still-active delivery `operation_interrupted`, and leaves its durable SHA,
  PR and unit evidence intact so the user can safely retry.
- Migrated successful `settlement_interrupted` and `recovery_unavailable` rows with an existing PR
  are re-examined at startup. Startup and the explicit recovery action share one bounded,
  fail-closed scan over refs, reflogs, and unreachable objects; a command/read failure, malformed
  output, excessive combined candidate set, or ambiguous marker can never become false proof of a
  unique result. Every refs/reflogs, unreachable-object, or recorded-branch candidate must carry the unique `(run <id>)` settlement
  marker in its **commit subject**; branch/worktree association or a marker found only in the body
  is never causal proof. The unreachable-object scan runs at most once per serialized reconciliation,
  accepts only a bounded, unambiguous set of commit objects, and fails closed on malformed or excessive
  output. A terminal `released`/legacy `failed` branch tip is only a fallback under
  that same subject rule. One unambiguous run-owned commit becomes `delivery_sha` and a Retry push action
  when absent from the recorded open PR. If GitHub already exposes that exact causal commit, the
  row is classified as delivered without a no-op push. Startup audits earlier legacy recoveries
  that already reached draft/ready too, replacing a frozen old PR-head SHA with the run-owned
  commit when needed. Existing-PR recovery repairs `is_continuation=true` before exposing actions;
  per-unit `branchOwnership=borrowed-pr|preexisting` independently prevents branch deletion without
  incorrectly making every fresh replacement PR a borrowed continuation.
  Before persisting or pushing a recovered orphan, Specrails pins it under a delivery-specific
  `refs/specrails/recovery/*` ref. The ref survives crashes and protects the object from Git garbage
  collection until exact remote delivery is proved or the user explicitly discards the result.
  Discovery still runs when a ledger path exists but is dirty, recreated, or unauthenticated; if a
  distinct worktree result and run-owned orphan coexist, both are preserved and neither is selected,
  bundled, or pushed automatically. Restart preserves a `recover-and-retry` recovery-family status,
  and explicit discard may remove a pre-persistence ref only after its exact run/final ownership is
  re-proven. If the ref was advanced from marker-bearing ancestor A to descendant B before a crash,
  that exact delivery ref selects B rather than letting the global scan manufacture self-ambiguity.
  Successful successor delivery and startup settlement retry clean up exact ancestor refs.
  A later unrelated branch tip is never substituted for the durable final SHA or unique run-marked
  object, and all matching units are updated together. Dirty, missing, mismatched, unmarked or
  ambiguous evidence stays blocked and preserved. Once the exact causal SHA is proven, a transient
  GitHub lookup instead stays retryable and Retry push revalidates before mutation.
- A blocked legacy card exposes a worktree path only after the path is proved absolute,
  non-symlink, outside the main checkout, uniquely present in this repository's live worktree
  registry, and checked out on the recorded branch/HEAD. Historical or other-device paths are
  removed from the snapshot instead of being presented as available.
- `GET /rails` is hydration-only and never invokes crash recovery. This avoids misclassifying the
  normal live window between durable loop completion and commit/ref/push settlement.
- Startup retries pending terminal ticket effects in-process and re-projects active and terminal
  origin-linked rows into Agent Chat before admission opens, repairing cards left stale by a crash
  or migration. Admission remains closed and cards show `cleanup_incomplete` until every JSON/Jira
  phase is durably settled.
  An already-identical card is neither rewritten nor broadcast, so old terminal history does not
  create fake unread activity on every launch.
- PR mode never invokes legacy merge-back. Kill-switch-off behavior remains the legacy path.

## Per-run worktree overlay (`server/worktree-overlay.ts`)

`git worktree add` materializes only TRACKED files — so a RELOCATED project's framework
surface (`.claude/commands/specrails/*.md`, sr-* agents, skills, rules, `.mcp.json`, the
seeded instruction file), which lives in `~/.specrails/projects/<slug>/workspace/`, was
absent from the worktree: the claude CLI reported `Unknown command: /specrails:implement`
and the loop "succeeded" through verify/fix without implementing (live evidence: run
01f41203). Legacy projects have the sibling gap for their UNTRACKED on-disk `.claude`
entries. Relocated projects also need repo-resident carve-outs that are intentionally not
part of the workspace framework, notably OpenSpec's untracked `/opsx:*` commands and
`openspec-*` skills. Each allocated worktree therefore gets `applyWorktreeOverlay(...)`
at launch:

- **Ordered source roots** are resolved once per launch. The primary root is the effective
  artifact root (`resolveProjectExecution`: workspace when relocated, repo when legacy).
  A relocated launch additionally passes the repo as a lower-priority fallback so its
  untracked provider entries reach the worktree. Earlier roots win per entry; legacy stays
  on its byte-identical single-root path.
- **Merge-only links/copies** under `<worktree>/<providerDir>/`: one contributing directory
  stays a whole-dir link; when several roots contribute children, the destination is a REAL
  directory of per-child links. Checkout content is NEVER overwritten, including source
  file/directory type conflicts. On resume, only an authenticated prior-manifest whole-dir
  link/copy may be rebuilt into recorded leaves; a foreign symlink is untouched even when it
  targets a configured source. Converted parents are revoked from the manifest. `agent-memory`
  remains linked (shared pre-isolation semantics). The providerDir root and every source's
  `worktrees/` entry are never linked. `.mcp.json` and the provider instruction file are COPIED
  from the first root containing them when checkout lacks them. Windows: junction →
  dereferencing-copy fallback.
- **Never on the PR**: the resume-safe manifest records authenticated overlay leaves against
  any configured root across supported provider namespaces, so switching provider retains
  prior authenticated exclusions; settlement persists immutable fingerprints. Commit delivery deliberately
  runs plain `git add -A`, audits the index, resets forbidden literal top-level paths, re-audits,
  and makes those exclusions authoritative with `git commit --only`. Unexcluded staged symlinks
  with absolute destinations outside the checkout block commit rather than leaking machine paths.
  The writable manifest alone
  never grants cleanup authority: its v2 per-path records are trusted only while the manifest's own
  SQLite fingerprint still matches. Release follows
  [Overlay kit on release](#overlay-kit-on-release).
- **Degrade, don't abort**: entry-level failures produce `warnings` — surfaced as a
  server log line plus the project-scoped `rail.overlay_degraded` WS event — and the
  spawn proceeds (a partial surface beats an aborted rail). `applyWorktreeOverlay` never
  throws.
- **Env correctness**: `SPECRAILS_REPO_DIR` = the WORKTREE per run (loop-executors
  `aiStepEnv` — writes/git land in the worktree, never the live repo), while the
  relocated workspace artifact indirection (`SPECRAILS_TICKETS_PATH` /
  `SPECRAILS_BACKLOG_CONFIG_PATH` / `SPECRAILS_PROFILES_DIR` / `SPECRAILS_STATE_DIR` /
  `SPECRAILS_WORKSPACE_DIR`) rides the executors' lazily-resolved base env
  (`workspace-resolution.ts` `resolveLoopBaseEnv`, wired per project in
  `project-context-loops.ts`) — the worktree's cwd-relative `${ENV:-legacy}` defaults would
  otherwise resolve to nothing. Legacy projects keep `process.env` untouched.

## Overlay kit on release

`server/worktree-overlay.ts` writes Specrails's kit into each worktree (command/skill links, the
copied instruction file, `.mcp.json`, OpenSpec config, the managed `.claude/settings.local.json`
with the agent policy hook) and lists it in `.sr-rail-overlay.json`. Manifest **v2** also records,
per path, what it wrote: a link's resolved target, a file's sha256 and size (plus the parsed JSON of
the managed settings), a copied directory's dereferenced digest. Records exist only for paths
authenticated against the overlay sources at write time.

On release (`releaseRailWorktrees` → `clearVerifiedOverlayEntries`) each overlay or authorized
ignored path is **removed** when one proof holds on the live path *and again* on its atomically
moved copy:

| Proof | Holds when |
| --- | --- |
| Allocation evidence (SQLite) | Live fingerprint equals the allocation fingerprint that settlement re-authenticated against the sources. |
| v2 record | Link target equals the recorded target; file bytes equal the recorded hash; the managed settings equal the recorded JSON after removing only Specrails-owned entries (every `specrails-policy-hook` hook entry, and `deniedMcpServers` when the recorded content did not carry it); directory digest equal. |
| v1 manifest (no records) | A link resolving inside a provider dir (`.claude`, `.codex`, `.gemini`, `.kimi-code`) of the project's Specrails workspace or the base checkout; managed settings holding nothing but Specrails-owned entries. Copied files are not provable under v1. |
| Warm dependency links | Re-authenticated live against the base checkout (`node_modules`). |

Records are read from the manifest only while its own SQLite fingerprint matches; an edited
manifest grants nothing and its paths stay ordinary dirt. Overlay paths whose allocation proof
was revoked (an agent edited `CLAUDE.md`, replaced a link) no longer hold the worktree: they are
excluded from the cleanliness check (only when untracked) and kept in the archive. An ignored
directory that mixes kit with other files is descended, so only the other files are archived.
Anything changed, unknown or unprovable is archived exactly as before; a proof that fails on the
moved copy keeps it in the archive and stops the release (`needs-review`). When nothing had to be
kept the sibling folder is removed and no archive is recorded, so no notice appears. Regenerable
installs (`node_modules`) are left for Git's removal; the browser tool writes its output to the
system temp directory, never into the worktree.

Archives are listed and deleted through `/api/worktrees/quarantines*`
([API](api-reference.md)); deletion accepts only a real `*.specrails-overlay-quarantine-XXXXXX`
directory beneath that project's own worktrees root, never follows links and is logged
(`[overlay-quarantine] deleted project=… path=… files=… bytes=…`).

## Retained run worktrees

Settlement removes a run worktree only when release can prove it loses nothing. Otherwise the ledger row stays `needs-review`, and a failed removal can leave a terminal row still mounted. Nothing sweeps these rows, so **Settings ▸ Storage** lists them across projects (`GET /api/worktrees/retained`, [api-reference](api-reference.md#retained-run-worktrees-app-wide)).

- **Evidence** comes from [`runtime/retained-worktrees.ts`](../../server/modules/delivery/runtime/retained-worktrees.ts):
  - `status --porcelain=v1 -z --untracked-files=all --ignored=matching`, excluding the same overlay proofs release uses (persisted fingerprints plus live warm links);
  - `rev-list --count <tip> --not --remotes --exclude=<branch> --branches HEAD`, i.e. commits that exist on no remote, no other branch and not in the main checkout;
  - the delivery that lists the ledger id (`json_each(worktree_ids)`);
  - the latest of the ledger update and the worktree's `index`/`HEAD`/`logs/HEAD` mtimes. These are read before Git runs, and reads take no optional locks.
- **Ignored paths** are safe when they are regenerable (`node_modules`), a link, covered by the settlement snapshot (quarantined on release), or byte-identical to the same path in the main checkout ([`runtime/ignored-copy-identity.ts`](../../server/modules/delivery/runtime/ignored-copy-identity.ts), bounded at 2,000 entries and 64 MiB).
- **The decision** is pure ([`domain/retained-worktrees.ts`](../../server/modules/delivery/domain/retained-worktrees.ts)):
  - Removal is blocked by a run or PR operation in flight, Intent ownership, unknown Git evidence, uncommitted changes, at-risk ignored files, or activity in the last hour.
  - Branch deletion is additionally blocked by unique commits (unless the delivery is `merged`), an unreadable branch, or an open delivery.
  - No reasons ⇒ **Nothing to lose**; any reason ⇒ **Waiting for you**.
- **Removal** takes the repository lock and re-reads the candidate and its evidence. It refuses if HEAD differs from the confirmed one, then calls `releaseRailWorktrees`, the same path settlement and Discard use, with two opt-ins:
  - `acceptIgnoredBaseCopies` re-proves the link or identical-copy rule live;
  - `reclaimTerminalMounts` lets a terminal row's surviving mount go while the row keeps its recorded state.

  The branch is deleted only with `update-ref -d` against the checked commit and only when no checkout uses it.

## The one decision endpoint

`POST /rails/pr-decision` `{ prDeliveryId, action, expectedDecision }` (replaces the stateless
v1 `POST /rails/pr-review`). The route validates and delegates to
`server/modules/delivery/runtime/rail-pr-decision.ts` `executePrDecision` (deps injected — db/git/exec/broadcast/jira/
agent-chat — so the whole matrix unit-tests without git/gh/network).

Before any Git, GitHub, cleanup or ticket effect, the endpoint atomically claims the row's leased
`operation_token`. A second window loses **before** it can perform an effect. The token is cleared
before the new snapshot is persisted to the agent card/broadcast; a dead-process lease is bounded
and reclaimable, and the final CAS verifies that the caller still owns it. Every response also
contains the authoritative post-action snapshot, so losing a WebSocket frame cannot leave the
initiating card stale. While startup recovery owns the project, decision and checkout endpoints
return a specific retry-later conflict. Every decision that can mutate refs/worktrees shares the
same repository lock as recovery, launch allocation and checkout, revalidates its admission epoch
after waiting for that lock, and uses bounded Git/GitHub command timeouts so a wedged child cannot
block the repository forever.

Every path that observes an attached PR—continuation admission, Retry push, post-push
verification, Verify PR/poll, and Reopen—uses the same causal check: recorded PR identity, exact
head/base, lifecycle, and inclusion of immutable `delivery_sha`. Admission is read-only and accepts
only exact `OPEN` evidence; otherwise it refuses the launch without superseding the preserved card.
Immediately before any existing-PR push, including automatic second-iteration settlement, the local
`origin` must resolve to exactly one push URL identifying the repository that owns the same-repository
PR. A fork, multiple URLs, ambiguous URL, missing remote, or mismatch preserves the immutable SHA and
fails retryably without mutation. The push targets that already-verified raw URL, not the mutable
`origin` alias, closing the verification/use window. URLs with credential-bearing userinfo,
passwords, query strings, or fragments are rejected before they can enter process arguments or
persisted diagnostics; Git/`gh` credential helpers remain the authentication channel.
Exact `MERGED` evidence containing that SHA terminalizes immediately in a Retry/Reopen/Verify
decision action. A definitively stale/retargeted PR, or a `CLOSED`/`MERGED` PR without that SHA, is
detached by that action to `on_review` with the SHA and local branch preserved for a new PR.
Transient observation failure keeps the evidence and fails retryably.
Initial settlement records exact post-push `CLOSED` as `pr_closed`; exact post-push `MERGED` stays
attached and ready for Verify so that explicit decision can commit terminal ticket intent atomically.

- **create-pr** — deferred `deliverRailAsPr` (`server/modules/delivery/runtime/rail-pr-delivery.ts`: 1 unit → its
  branch; N → assembled onto the conventional batch branch off the integration branch, one PR
  covering every ticket). The PR **title and canonical body are composed here** (see "Branch
  naming & PR content" below) from the ticket store + `jira_links` + the branch diffs — all
  failure-tolerant. Each unit is pushed/merged from its immutable settled `finalSha`, never from a
  later mutable or historical ticket branch. A degraded multi-unit retry reuses its owned assembled
  head, preserving exact head/base PR identity; unrelated name collisions suffix `-2`… and are never
  pre-deleted. Delivered → `pr_draft`
  (+`pr_url`/`pr_number` when `pr-created`; null when degraded). `publishDraftPr` adopts an exact
  existing head/base PR when `gh pr create` returns no URL, says it already exists, or a retry
  follows an ambiguous interruption. Assembly/ref failures are blocked; only safe stages are
  labelled retryable. Tickets stay `on_review`.
- **publish** — `gh pr ready <url>` → `pr_ready` (the draft opens for the team's normal review).
  Requires a real `pr_url`.
- **discard** — for a fresh delivery, best-effort `gh pr close <url>` without unleased remote-head
  deletion; remove the launch's worktrees
  (ledger rows closed as `failed`); delete only branches durably recorded as created by this
  delivery only while each live local tip still equals its frozen SHA (owned per-unit sources plus
  its exact assembled head; advanced or remote heads are preserved, preferred names are never
  recomputed, and the integration branch is NEVER deleted); → `discarded`; revert
  still-`on_review` tickets → `todo` (a manually re-triaged spec is respected) + Jira
  `onRailDiscard`. Failures are retained in `cleanup_warnings` and disclosed. For a continuation,
  discard can remove only the explicitly confirmed blocked local iteration: it preserves the
  borrowed PR/head and review ticket state. Startup repairs migrated continuation ownership before
  exposing actions, and per-unit `borrowed-pr` evidence independently keeps stale surfaces safe.
- **dismiss** — continuation acknowledgement. Clears the generation and owned clean
  worktree while preserving the existing PR, head branch and `on_review` tickets.
- **acknowledge-no-changes** — fresh no-change acceptance → terminal `completed`, tickets Done,
  with no PR/merge claim. Jira receives its own no-PR completion comment. Refine remains the
  explicitly backlog-returning path and always uses Jira `todo`; it never inherits the configured
  discard/cancellation status.
- **recover-and-retry** — for one exact successful `settlement_interrupted` continuation, confirms
  use of its recorded run/unit and authenticated isolated worktree. Authentication is repeated
  immediately before staging; symlinks, the main checkout, reused directories and unregistered
  paths fail closed. Private/overlay paths are excluded from add and from the final `commit --only`
  pathspec; pre-staged forbidden entries are safely unstaged, hooks are bypassed, and the index is
  re-audited. The candidate must fast-forward the live PR head. GitHub must prove a same-repository
  PR and the local `origin` push URL must identify that exact PR repository before the immutable SHA
  is pushed without force. A merge racing recovery returns verified success rather than a warning.
  The user's main checkout is never switched, staged, stashed, committed, or cleaned by this action.
  If the worktree was already removed, the same action scans refs, reflogs, and unreachable commits
  before declaring the result absent. Baseline equality means “already delivered” only with an exact
  durable final SHA/run marker, and means “no changes” only when every matching unit durably records
  `changed=false` and `initialSha=finalSha=live PR head`. Otherwise the row becomes
  `recovery_unavailable`: the card offers a secondary Recheck action, keeps Inspect/log access and
  explains that Git evidence is local to the computer where the run executed instead of repeating
  an impossible Commit or Checkout action.
- **Background merge watch** ([pr-merge-watch.ts](../../server/modules/delivery/runtime/pr-merge-watch.ts)) —
  per project, every 3 min, observes the `pr_draft`/`pr_ready` rows with a PR (no operation
  held, single repository) read-only: the due PRs of one repository in ONE `gh api graphql`
  call (state only, chunks of 50), each PR backing off by age (3 min < 1 h, 10 min < 1 day,
  30 min < 1 week, then 2 h). With nothing out for review a tick is one SQLite query. Only a
  MERGED/CLOSED PR is acted on, through the same `poll-merge` decision below (repo lock,
  process admission, CAS, full lifecycle evidence), so an open PR is never touched. This is
  what moves an Intent's closing card from "Ready for review" to "Intent delivered".
  A multi-repository generation is watched through its repository deliveries' PRs; a
  terminal one runs the generation's own `poll-merge` (no repository lock: the group
  decision takes its own, as the router does).
- **CI watch offer after a decision** — every `/pr-decision` re-projects the optional
  "Watch and fix the CI" offer (`refreshPrCiOffer`, advisory and idempotent). Implement
  runs create their PR at settle and were offered there; an Intent → Spec run stops at
  review, so its PR is created or published from the card and is now offered too.
- **poll-merge / Verify PR** — observes state, exact head/base/head OID, merge commit and PR commit
  set. `OPEN` remains delivery-verified only while its exact head is `delivery_sha`; a missing
  remote commit restores Retry push instead of merely saying “not merged”. `MERGED` becomes
  `merged` immediately when immutable evidence contains `delivery_sha`, then tickets → `done` + Jira
  `onRailMerged`. Exact `CLOSED` containing the SHA → `pr_closed`; missing-SHA terminal evidence
  detaches to `on_review`. Successful retry/check responses carry the verified SHA, remote head and
  whether a push actually ran for immediate user feedback.
- **reopen** — before and after `gh pr reopen`, revalidates exact PR/head/base and inclusion of
  `delivery_sha`; mismatch or missing-SHA evidence detaches to `on_review` instead of retaining or
  reopening the stale attachment. A valid reopen returns to draft or ready according to GitHub;
  an exact merge racing the action terminalizes, while an exact still-closed result reports failure.
- **merge-local** — builds the complete merge in an isolated temporary checkout and advances the
  revalidated base only after all branches succeed, preserving compatible local work (overlapping
  uncommitted work is stashed by sha, re-applied, and kept on conflict; see above). A missing
  immutable delivery object never falls back to a branch that may have moved.

Terminal discard/merge/completion inserts `rail_pr_ticket_effects` in the same SQLite transaction
as its decision and snapshots each ticket's non-null outcome owner. Before crossing into ticket JSON
the worker durably freezes only IDs still `on_review` whose owner still matches that snapshot, then
checkpoints the JSON phase and Jira-outbox handoff separately. An old terminal row therefore cannot
change or enqueue Jira work for a newer iteration. Jira's idempotency keys make a crash after enqueue
safe to repeat; the effect becomes complete only after that durable handoff. Startup retries every
unfinished phase, including causally provable migrated terminal rows, before admission opens.

`gh` failures return 502 `gh_failed` with **no transition**. Illegal action for the current
state → 409 (`stale_decision` + `reason: 'illegal_action'`).

## Branch naming & PR content (pr-naming.ts / pr-body.ts)

Conventional, open-source-style naming for everything the user sees on GitHub. All pure string
logic in `server/modules/delivery/runtime/pr-naming.ts` (branches + titles) and `server/modules/delivery/runtime/pr-body.ts` (canonical body +
diff collection), fully unit-tested.

- **Intent → Spec deliveries** add one derivation line to the body (coverage of the derived
  OpenSpec change, from the settle evidence; see [review packet](review-packet.md)).
- **`<ref>`** — the ticket's Jira key when Jira-linked, else the local ticket number. **JIRA
  ALWAYS PREVAILS**, resolved per ticket at naming/body time with no HTTP: the authoritative
  `jira_links` row (`getLinkByLocalId`, tombstoned links ignored) wins over the ticket's
  `jira_key` field; a missing link degrades to the local id.
- **`<type>` heuristic** (labels checked before the title; first match wins): bug|bugfix|fix|
  hotfix → `fix`; chore|refactor|cleanup → `chore`; docs|documentation → `docs`; else `feat`.
  Batch type = `feat` unless ALL tickets map to the same other type.
- **Per-unit branch** — `<type>/<ref>-<kebab-title>` (e.g. `feat/SKILLS-101-add-dark-mode`,
  `fix/37-crash-on-save`). The kebab is ascii-folded (NFKD, diacritics stripped, `ß`→`ss`),
  capped ~40 chars at a word boundary, never a leading/trailing dash; emoji-only titles fold to
  nothing (`<type>/<ref>`). Every generated name passes `isValidBranchName`.
- **Batch branch** (N>1 assembled delivery) — `<type>/<primary-ref>-batch-<n>-tickets`.
- **Collisions** — bounded suffixing `-2`, `-3`… (20 attempts). At worktree allocation
  (`rail-isolated-launch`) a fresh run collision-suffixes even a prior branch for the same ticket;
  only exact recorded delivery/PR continuations reuse a branch. Same-run recovery retains its
  frozen checkout. Exhaustion falls back to the legacy `sr/<slug>/ticket-<id>` with fresh-branch
  validation. The **integration
  branch is never used** (reserved in the resolver + asserted in tests). `createWorktree` stays
  generic: an optional preferred `branch` input with the legacy fallback when absent.
- **PR title** — `type[!]: change (ref)`, e.g. `feat: darkmode added (SKILLS-101)`.
  Batch: `feat: implement batch of 3 tickets (SKILLS-101 +2)`. Labels are checked
  before titles for type; only explicit trimmed `breaking` / `breaking-change`
  labels add `!` (any ticket for a batch). Empty tickets yield exactly
  `chore: specrails delivery`. The shared pure formatter and runtime validator
  enforce a single line and 100-character cap, reserving the full reference
  suffix before truncating the change. Colons and controls, including Unicode
  separators, become spaces; meaningful Unicode is retained. Empty/emoji-only
  changes fall back to `implement <ref>`; corrupt or oversized Jira references
  fall back to the local id. Branch naming is unchanged.
- **PR body** (`buildCanonicalPrBody`, composed at create-pr time) — one summary paragraph
  (loop, N tickets, base branch), then per ticket `## <ref> — <title>` (Jira key verbatim,
  `#<id>` for local) with **Problem** (the spec's leading narrative / problem-ish heading;
  omitted when missing), **Solution** (a tight digest of the solution-ish sections; overflow in
  a collapsed `<details>` block — never a full spec dump; the Contract Layer appendix is
  stripped first), and **Tests** (HONEST: touched `*.test.*`/`*.spec.*`/`__tests__/` files from
  `git diff --name-status <base>...<branch>`; "No test files changed in this diff." when none;
  an explicit unavailable note when the diff failed — never invented). A final `## Changes`
  section lists the per-branch diffstat (`git diff --shortstat`), omitted entirely when git
  fails — diff problems can only degrade the body, NEVER block PR creation. The v1
  `buildBatchPrBody` and its "_Draft PR produced by specrails — the engineer owns the merge._"
  footer are gone.
- **Reviewer risk brief in the PR body** (review-risk-brief-surfaces) — when the delivery's
  `settle_evidence` carries the reviewer brief (Core `reviewBrief: 1`), `create.ts` merges the
  units' briefs (`buildWhatToLookAt`) and `buildReviewBriefBlock` adds a short `## What to look at`
  block right under the summary paragraph: high and medium risks (severity, area, text, `file:line`),
  untested paths and human checks as an unchecked task list, under an "advisory, not a verification
  result" line. Low risks, behaviour changes and invariants stay in the review packet. No brief
  (older Core, no reviewer verdict) or nothing to list ⇒ no block, so the body is byte-identical
  to before. The cost footer stays last. The brief never feeds a decision or the approval gate.

## The sync contract (two surfaces, zero desync)

SQLite remains authoritative. Both surfaces render a full snapshot and POST the same endpoint with
the `expectedDecision` they rendered.

- **Durable WS event `rail.pr_state`** (project-scoped, full snapshot — replaces the retired
  one-shot `rail.pr_delivered`): broadcast at row INSERT (`building`), build-settle, and every
  decision mutation. **`GET /rails`** returns `prDeliveries: Record<railIndex, snapshot>`
  (newest non-terminal row per slot) for late-join hydration.
- **Monotonic generation arbitration.** Dashboard and Agent Chat retain terminal/superseded id
  tombstones, accept a different id only through explicit lineage, strictly later `createdAt`, or
  the exact `A.restoredFromDeliveryId=B` rollback after B terminalizes, and advance the same id only
  through newer `updatedAt` evidence. A delayed A snapshot without that paired proof cannot replace
  B, and a non-terminal replay cannot ordinarily reopen an id already observed terminal.
- **Option A — dashboard.** `client/src/features/delivery/context/RailPrDecisionContext.tsx` (registerHandler on
  the shared socket + `GET /rails` seed) feeds `RailPrDecisionStrip` on `RailRow` (both density
  branches): on_review → Create PR / Discard; pr_draft → Open PR + Publish / Discard (degraded →
  retry); pr_ready → Verify PR; no_changes → Done/refine; pr_closed → Reopen; pr_failed derives
  retry-vs-blocked actions from `delivery_outcome`. A blocked legacy continuation without
  `delivery_sha` never offers Checkout: it exposes any live preserved worktree through Inspect local
  result and offers the confirmed Commit & retry push action above. A `recovery_unavailable` row
  replaces that primary action with Check again; a clone without the original worktree/object never
  claims that the implementation failed or that local progress was discarded. Ordinary Checkout is restricted
  to a reviewable delivery with an immutable SHA; the server repeats that guard under the repo lock
  and refuses unreadable main-checkout status. Compatible dirty edits are preserved by Git's
  non-force checkout with ignored-file overwrite protection. Checkout re-reads the current delivery
  branch and immutable `delivery_sha` after acquiring the repository lock, never the pre-lock snapshot.
  A single succeeded local unit with `finalSha` can be checked out before creating any PR; an
  unassembled batch cannot expose just its first unit as the whole result. Cleanup warnings from
  unrelated preserved unit worktrees remain visible without blocking an available assembled branch.
  A same-named local/remote branch must equal that
  SHA before switching, and the final branch plus HEAD are verified afterward; divergence is
  preserved and a failed fast-forward can never be reported as success. Logs remain available after settle. Buttons
  disable in flight and apply the authoritative HTTP snapshot immediately.
- **Option B — agent chat.** When the row carries `origin_conversation_id`, settle posts a
  **persisted inline card**: a `'system'`-role `agent_messages` row (role is unconstrained TEXT —
  no migration; TS unions widened) whose content is the `PrDecisionCardEnvelope` JSON.
  `AgentChatManager.postPrDecisionCard` / `updatePrDecisionCard` (idempotent update-in-place on
  every transition, transactionally consolidating legacy duplicate rows by delivery id) are reached via the
  process-wide `server/modules/missions/runtime/agent-chat-registry.ts` singleton (null-safe: tests/disabled builds).
  Live updates ride the app-global `agent_pr_decision` WS event; the client renders
  `AgentPrDecisionCard` and POSTs the same project-scoped `/rails/pr-decision`. Client hydration,
  WS upsert and rendering also dedupe by delivery id, so stale blocked and current ready cards can
  never expose two contradictory Checkout/Discard action sets.
- **Race / hydration ABA guard:** a stale generation or occupied operation lease returns 409 before effects. Clients
  distinguish `operation_in_progress` from a stale decision, show the active operation, disable
  actions, apply the response snapshot, ignore terminal events for an older delivery id, and
  hydrate again on focus/reconnect. Each dashboard GET captures accepted per-rail mutation versions;
  a live replacement or terminal deletion wins over its stale seed. Only accepted snapshots advance
  that guard, so an ignored terminal for old A cannot make the same GET drop valid B.
  Confirmation dialogs are bound to the exact delivery id/decision that opened them and disappear
  when that generation changes; Checkout carries the same exact id through client and server, and
  a rejected stale action never mutates or produces a success toast for B.

## Relaunch guard

`POST /rails/:i/launch` returns **409 `{ error: 'pr_decision_pending', prDeliveryId }`** for an
unresolved fresh delivery. An active `pr_draft`/`pr_ready` generation covering the same tickets is
a continuation contract only after exact `OPEN` identity, head/base, and `delivery_sha` evidence is
revalidated again under the repo lock, and its allocated worktree/local ref both equal that frozen
SHA. External PR discovery requires an explicit PR number or authoritative Jira key; the list match
is only discovery, and an exact authoritative PR view must freeze its live `headRefOid` before local
allocation. Local ticket numbers, title similarity, and unrelated `Fixes #<id>` text are not
authority. Any other evidence refuses admission and preserves
the existing card for Retry push or Verify PR; those decision actions terminalize exact `MERGED`
evidence or detach stale/missing-SHA terminal evidence to `on_review`. Only a verified continuation
is superseded atomically and run on that PR head. A stale
concurrent request receives 409 before it can allocate or claim anything. Legacy / non-isolated
launches are unaffected.

## Review WIP limit

The project setting `reviewWipLimit` (null = no limit) caps how many deliveries wait for review.
`server/modules/delivery/domain/review-wip.ts` counts top-level rows in `building`, `on_review`,
`pr_draft` or `pr_ready`. `building` counts because it lands on review when it settles, and only
counting it keeps the cap exact under Launch all. Per-repository children, `no_changes`,
`implementation_failed`, `pr_failed`, `pr_closed` and terminal rows do not count.

`runtime/review-wip-gate.ts` is bound per project as `ProjectContext.reviewWipGate`. The launch
route checks it right after the daily budget gate, before relaunch restoration, worktree allocation
or any spawn. A new delivery at the limit gets
**409 `{ error: 'review_wip_limit_reached', limit, pending: [{ deliveryId, railIndex, ticketIds, since }], detail, action }`**.
An admitted launch holds an in-memory reservation for its rail until the response finishes (the
delivery row then exists), so parallel launches cannot overshoot.

Continuations add no review work and are exempt (`launchAddsReviewWip`): `revisionOfDeliveryId`,
Relaunch of a recorded delivery, `targetPrNumber`/`followUp`, and any launch on a rail that still owns an
active delivery. The relaunch guard above only lets the last case through as that delivery's
continuation; anything else gets `pr_decision_pending`. `since` is the delivery's `created_at`.

Surfaces: the rails header badge "In review N/L" lists the pending deliveries. At the limit, Play is
disabled with a tooltip on rails that would open a new delivery. Launch all starts at most the
remaining capacity in board order and its dialog names the held rails. MCP `launch_all` reports
`review-wip-limit` skips and mobile relays the 409 unchanged. The mission operator prompt explains
the refusal.

## Explicit target PR (deliver-rail-into-existing-pr)

The launch body accepts an optional `targetPrNumber` — the user's explicit designation of an
existing open PR as the delivery destination ("extend PR #151"). It bypasses the automatic-inference
status gates (which never probe GitHub for a `todo` ticket) but keeps the authoritative validation
ladder: `resolveExplicitPrTarget` (`server/modules/delivery/runtime/active-pr-continuation.ts`) resolves the number to its
canonical URL, observes the lifecycle, and throws `ExplicitPrTargetError` with a distinct code —
`target_pr_not_found` (404) / `target_pr_not_open` / `target_pr_fork` (`isCrossRepository !== false`)
/ `target_pr_invalid` / `target_pr_unfetchable` (all 409) — rejecting the launch BEFORE any delivery
row or worktree exists; there is never a silent fallback to a fresh integration-branch run. The
router also 400s `invalid_target_pr` (shape) and `target_pr_requires_pr_mode` (loops/PR-delivery off,
non-isolated launch, or isolation unavailable). A valid target becomes one `ActivePrContinuationTarget`
(`source: 'explicit-target'`) applied to every launch ticket — the existing single-checkout collapse,
born-attached generation (`pr_url`/`pr_number` at insert, `isContinuation`, `borrowed-pr` ownership),
and attached-PR decision card all reuse the automatic-continuation machinery byte-identically. The
PR's `baseRefName` wins over the configured integration branch. When the slot has a continuable
delivery for the SAME PR the continuation contract drives instead (explicit target dropped as
redundant); a DIFFERENT number 409s `pr_decision_pending`. Surfaces: dashboard rail header
`RailTargetPrSelector` (candidates from `GET /rails/:i/pr-candidates` — the automatic matchers
without the status gate, display-only, fork rows disabled — plus manual number entry; selection is
one-shot, consumed by the launch) with `TargetPrLaunchDialog` confirming number/title/head branch;
MCP `specrails_rails(launch, targetPrNumber)` with operator-prompt teaching ("user names a PR →
pass it; never create a duplicate"). Fork PR push support and multi-PR batches remain out of scope.

## Explicit base branch + stacked chunks (premium-milestone-progress)

The launch body accepts an optional `baseBranch`: a LOCAL branch to base the isolated worktree on
instead of the integration branch. Shape-validated (`isValidBranchName`, 400 `invalid_base_branch`),
isolation-gated (400 `base_branch_requires_isolation` when loops are off, the launch would run in
the shared checkout, or isolation is unavailable), and resolved right before allocation
(`git rev-parse --verify --quiet refs/heads/<branch>`, 400 `invalid_base_branch` otherwise — a chain
never stacks on a guess). `launchIsolatedRail` threads it as `resolveIntegrationBranch({ explicit })`,
so the delivery row records it as `base_branch` and `deliverRailAsPr` creates the PR STACKED on it
(`gh pr create --base <branch>`). Today's only driver is the milestone launch chain
(`server/modules/builder/runtime/milestone-chain.ts`): chunk k+1 of a sequential "Launch Milestone" launches with
`baseBranch = chunk k's delivered branch`, so a greenfield walking skeleton accumulates without waiting
for a merge. MCP `specrails_rails(launch, baseBranch)` exposes the same parameter.

Two decision-side consequences keep the stacked lineage honest. **Ancestor sweep** — after any
`merged` transition (merge-local or poll-merge), `sweepMergedChainAncestors` walks the chain(s) the
merged delivery belongs to and settles every still-undecided sibling (`on_review | pr_draft |
pr_ready | pr_closed`) whose delivered head (`delivery_sha`, else a unit's `finalSha`) is PROVABLY an
ancestor of the chain's integration branch (`git merge-base --is-ancestor`) as `merged` through the
same CAS (own operation lease, released BEFORE `finalizeTransition` so the broadcast is not deferred
to a lease owner that never comes) + ticket effect (`done`) + Jira `onRailMerged(…, null)`;
`status_detail` records `merged as part of <railKey>`. Chain-local by design — a non-ancestor sibling
is untouched. **Merge-local target** — a stacked delivery's `base_branch` is the previous chunk's
FEATURE branch, so `runMergeLocalLocked` resolves `mergeLocalTargetBranch` (the chain's
`integration_branch` when the delivery belongs to a chain, else `base_branch`) for both the checkout
guard (`wrong_branch`) and the merge itself. **Discard of a stacked head** — `pauseChainsForDiscardedHead`
pauses every active chain whose launched chunks include the discarded delivery (`head_discarded`, head
rewound to the previous chunk's branch, else the integration branch) and broadcasts
`milestone.chain_changed`; the rail strip, the agent card and the review packet render
`discardStackedNote` in the discard confirm when the delivery is such a head
(`useStackedHeadDeliveryIds`).

## Base refresh of a conflicted delivery

When a milestone chain integrates a delivery and `merge-local` refuses with a Git conflict (the
integration branch moved since the delivery was built), the chain first calls
`POST /api/projects/:id/pr-deliveries/:deliveryId/refresh-on-base`
(`server/project-delivery-base-refresh.ts`, git in `modules/delivery/runtime/delivery-base-refresh.ts`):

1. Only an `on_review` delivery with one settled run, still on its feature branch at the verified
   delivery commit in its retained worktree. In a multi-repository delivery every repository must
   still be on review: the ones whose base moved are updated together and the one run verifies them
   all; if one cannot be updated, the others are put back. A pull request keeps its own CI loop; the
   integration branch, the delivery's base and `main`/`master` are never moved. At most
   `BASE_REFRESH_LIMIT` (2) refreshes per delivery lineage (fork requests `base-refresh-*`).
2. The base is merged into the delivery on a detached HEAD with a merge commit (never a rebase, never
   a force). Real conflicts go to an agent step (the machine's primary provider, `MERGE_SAFE`
   contract, the spec titles and descriptions as context, recorded as a `job` invocation); the host
   refuses the resolution when a conflict marker remains, a path is still unmerged or another file
   changed, and puts the worktree back exactly. The feature branch then fast-forwards to the merge
   (`update-ref` guarded by its old value).
3. The run forks from its final verification (`verify-archive`; `verify` in Intent → Spec; for a run
   that archived on a carried receipt, `archive-carried` with the carry withdrawn) in the same worktree: the host
   verifies the merged candidate and settles the same delivery again. If the fork cannot start, the
   branch is put back on the delivery commit.

The chain follows the fork as its current run: a pass returns the delivery to review and the chain
integrates it again (now a clean merge); a failed verification pauses as a failed spec. A refresh
that cannot run pauses `integration_failed:conflict_unresolved` / `conflict_refresh_limit` /
`conflict`, and the reconcile offers stay *Run #k again on the updated base* and *Integrate #k*.

Every surface shows where it stands. While the base is merged in (and the resolver works) the
delivery holds the `refresh-on-base` operation lease, so no decision races the merge and the rail
strip, the mission card and the review packet say *Updating it on the new base…*; the lease is
released before the fork, which takes its own. WS `delivery.base_refresh` `{ deliveryId, phase }`
reports `merging`, `resolving` (with the conflicted files), `verifying` (with the fork's
`loopRunId`) and `refused` (with the reason). The chain row records the same steps in its
`pause_reason`: `integration_pending` (the guarded merge), `integration_refreshing`,
`integration_resolving` (status `waiting`) and `integration_reverifying` (status `running`, following
the fork); the chain card draws each with the running lamp and its own sentence.

## Integrating on a base that moved

When the integration branch holds work the delivery's verification never saw
(`modules/delivery/runtime/base-drift.ts`), what happens depends on the files:

- **The base changed only files this delivery does not touch**: the merge proceeds, with no extra
  step on any surface (a chain included). The response says `baseMovedMerge: true` and the run keeps
  that note, shown in the packet and MCP; the delivery still counts as clean.
- **It changed files of the delivery too, or that cannot be read**: **409 `merge_local_blocked` /
  `base_moved`**, with `drift` (commits, overlapping files), `repositories` for a multi-repository
  delivery (one overlapping repository blocks the group before any merge) and `options`:
  `refresh-on-base` (recommended) or `merge-local` again with `mergeUnverified: true`, which
  integrates and records the run as `unverified_merge`, never a clean delivery.

Nothing is recorded when the merge lands exactly the delivery's own tree (a stacked delivery) or
when the run recorded no passing verification.

On that refusal a milestone chain refreshes by itself, like on a conflict, and pauses `integration_failed:base_moved`
when it cannot. `GET /rails/base-drift?deliveryId=` reads the same fact; MCP
`specrails_deliveries` offers `refresh_on_base` first and takes `options.mergeUnverified`.

## Ticket lifecycle — `on_review`

New status in `TicketStatus` / `VALID_STATUSES` (`server/modules/specs/runtime/ticket-store.ts`), between
`in_progress` and `done`. Pipeline-owned:

**Universal ask-first (both completion chokepoints).** Under the default-on PR-delivery flag
EVERY completed job/run promotes its tickets `todo|in_progress → on_review`, never `done`:

- **Loop runs** (`project-context-loop-outcome.ts` `onLoopRunFinished`): explicit `ticketCompletionStatus`
  from `launchIsolatedRail` (launch-captured `prMode`); absent opts default to the flag (see
  "Per-run settle" above) — covering shared-cwd rail launches, standalone loop runs, and the
  isolation-unavailable fallback.
- **QueueManager jobs** (`project-context-job-outcome.ts` `onJobFinished`): bare-mode launches, MCP
  `/spawn` jobs, freestyle Finalize, interactive auto-settles. `QueueManager._startJob` reads
  `isRailPrDeliveryEnabled()` ONCE per job at spawn — the SAME read that injects
  `SPECRAILS_GIT_AUTO=false` — records it in the in-memory `_jobPrDelivery` map (restart-durable
  by construction, like the interactive gate: a queued job surviving a restart recomputes at its
  own spawn), and both settle paths (`_onJobExit` / `_settleInteractiveJob`) consume it and
  thread `{ ticketCompletionStatus }` into `onJobFinished` on COMPLETED exits (failure statuses
  keep the legacy 3-arg call shape). A mid-flight env flip can never split one job between the
  spawn-env methodology and the settle parking. The Jira write-back splits identically:
  completed + on_review → `onRailReview(changedIds, jobId)`; failed/canceled/zombie → the
  legacy done-flavoured `onJobOutcome`.

`done` is reachable ONLY via the PR-decision `poll-merge`, a manual context-menu move, or the
kill-switch-off legacy path. The `needs_review`-clearing and failure-revert branches of
`applyJobOutcomeToTickets` are byte-identical to legacy.

- Board: lives in the ToDo bucket with an accent-warning "On review" pill
  (`TicketStatusIndicator` et al.); auto-stripped from rails; not draggable onto rails; a rail
  containing one cannot launch.
- Users can move OUT of it manually (`todo`/`done` via the ticket context menu) but never INTO
  it. Explore "Continue Editing" excludes it (Jira-mirror specs keep their any-column rule).
  `validatePriorityForStatus` unchanged (priority null only for `draft`).
- Merge → `done`; discard → `todo`; both applied only to tickets still sitting at `on_review`.

## Jira mapping

- `SpecLogicalState` gains `on_review` (server `server/jira/types.ts` + client `jira-api.ts`);
  `sanitizeStatusMap` accepts the new key (it silently dropped unknown keys before); the connect
  **wizard** and the **connected card** both expose a `statusMap.on_review` editor.
- Resolver (`jira-status-resolver.ts`): explicit `statusMap.on_review` first, else
  `statusCategory` fallback `indeterminate`. **Same-category-walk fix:** when an explicit target
  is configured and the current status *name* differs, the walk transitions even if both statuses
  share a category (previously a same-category no-op made e.g. In Progress → In Review
  impossible). Unconfigured `statusMap.on_review` still no-ops (issue stays In Progress).
- Materializer (`jira-materializer.ts`): an inbound issue whose status name equals the mapped
  `on_review` status (case-insensitive) materializes as `on_review` instead of being reverted by
  the `indeterminate` category ~one poll after the outbox drained.
- Hooks (`jira-sync-manager.ts`, all outbox-only — the local cache write belongs to the caller):
  `onRailReview(ticketIds, refId)` at PR-mode settle; `onRailMerged(ticketIds, refId, prUrl)`
  (Done transition + "PR merged" comment — NOT `onJobOutcome`, whose completion comment assumes
  cost/duration); `onRailDiscard(ticketIds, refId)` (configured `discardStatus`, else logical
  todo).

- Intent specs (`metadata.flow` still `active`/`paused` at settle) are excluded
  from the settle-time `onRailReview`: their Intent settlement creates the issue
  (`enqueuePromote`, key `flow:<flowId>:create`) and only then transitions it
  with `onRailReview([ticketId], deliveryId)`. See [Intent mode](intent-mode.md#settlement).

## Origin link (as-built)

Persisted end state: `rail_pr_deliveries.origin_surface` + `origin_conversation_id`, written at
the launch INSERT. As-built:

- `POST /rails/:i/launch` accepts `originConversationId` (validated `/^[A-Za-z0-9-]{1,64}$/`) and
  `originSurface` (`'dashboard' | 'agent-chat'`), threaded into `launchIsolatedRail`.
  Dashboard launches default to `origin_surface='dashboard'`, `origin_conversation_id=NULL`.
- **The authenticated MCP auto-attach chain (shipped)** — an agent-launched rail tags itself
  end-to-end without trusting caller-controlled context headers:
  1. `AgentChatManager` mints an unguessable, turn-scoped capability. The server stores only
     its hash and binds it to the actual conversation, pinned project and permission level.
  2. `prepareAgentMcp` writes the bearer to an app-owned `0600` capability file. Claude,
     Codex and Gemini MCP configs carry only `SPECRAILS_AGENT_CAPABILITY_FILE`, so the raw
     bearer never appears in command-line arguments. Workspace MCP wiring deliberately carries
     no capability.
  3. `mcp-bridge` reads that file and forwards the bearer as
     `x-specrails-agent-capability`. Legacy tier/project/conversation env vars and headers are
     ignored. The staged bundle `src-tauri/binaries/specrails-mcp.js` must be regenerated via
     `npm run build:mcp-bridge` whenever the bridge source changes.
  4. `registerTieredTool` (`server/mcp/tools/types.ts`) verifies the bearer and derives the
     per-call tier, project and `ctx.originConversationId` from its server-side binding. The
     manager revokes the capability and removes its file when the turn settles.
  5. `specrails_rails(launch)` (`server/mcp/tools/rails.ts`) adds
     `originConversationId` + `originSurface:'agent-chat'` to the POST body when the ctx
     carries an id (`apiCall` forwards no custom headers, so the id rides the JSON body).
  External MCP clients (Claude Desktop, Cursor, …) have no capability, so launches remain
  untagged and Settings tiers govern them. Covered end-to-end by
  `server/mcp/tools/rails-origin.test.ts` (capability → ctx → body → route → persisted row →
  settle fires `postPrDecisionCard` for that conversation).

## Decisions (D1–D17, condensed)

- **D1 — three extra columns** (`branches`, `loop_name`, `worktree_ids`) on migration 36:
  deferred create-pr/discard must be reconstructible from the row; nothing survives in memory
  after settle.
- **D2 — the on_review divert intercepts `onLoopRunFinished`**, not `onJobFinished`: isolated
  rails settle per-run through `rail-isolated-launch`, and an opt-in
  `ticketCompletionStatus`/`completedStatus` option keeps the default path byte-identical.
  **Superseded (universal ask-first):** the divert now lives in BOTH chokepoints — the
  `onLoopRunFinished` default derives from the flag when opts are absent, and `onJobFinished`
  receives the spawn-captured flag from QueueManager — see "Ticket lifecycle" above. The opt-in
  option shape survives unchanged; only its defaults moved from hardcoded `'done'` to
  flag-derived.
- **D3 — orthogonal outcomes**: only loop outcomes determine implementation success; delivery,
  decision and PR lifecycle are independent. Zero actual successes becomes
  `implementation_failed`; successful blocked/no-change runs retain their truth.
- **D4 — create-pr reconstructs deliverRailAsPr inputs from the row** using each unit's exact
  settled object. It reuses an owned degraded batch head and never deletes a merely name-matching
  branch.
- **D5 — relaunch admission**: unresolved fresh work returns 409; a matching open-PR generation
  is superseded atomically and continued on its exact verified head.
- **D6 — `rail.pr_delivered` retired**, replaced by the durable `rail.pr_state` + the
  `GET /rails` `prDeliveries` hydration; `Map<railIndex, …>` on the client keyed to the newest
  active row.
- **D7 — no SQL migration for the `'system'` role** (`agent_messages.role` is unconstrained
  TEXT); the card is a system-role row updated in place; rails code reaches the manager via the
  new `agent-chat-registry` (no circular import of `index.ts`).
- **D8 — origin rides the rails launch only**; the `jobs.ts /spawn` hop is dropped (QueueManager
  jobs have no delivery row — the id would go nowhere). The full MCP auto-attach chain is
  shipped — see "Origin link" above.
- **D9 — Jira**: two real bug fixes (sanitizeStatusMap whitelist, same-category walk) plus
  inbound preservation and the three outbox hooks.
- **D10 — on_review everywhere**: server union + every client `Record<TicketStatus, …>` map,
  board bucketing (ToDo tab), drag/launch guards, context-menu out-only, pill, i18n ×8.
- **D11 — premium decision UI**: disable-on-click reconciled to authoritative snapshots, tooltips
  (base branch, PR url), designed degraded/failed states, distinct stale-vs-operation-busy 409 UX;
  English source strings, all 8 locales, locale-parity green.
- **D12 — no automatic data loss**: live tracked/untracked/ignored state, HEAD, and branch ref are
  revalidated before non-force automatic release; overlay kit is deleted only after it is re-proven
  unchanged on the moved copy, everything else goes to a persistent safety archive; dirty, concurrent, unknown, user-ignored, ref-
  mismatched, or advanced worktrees/branches are preserved.
- **D13 — one active generation**: migration 48 supersedes historical duplicates and a partial
  unique index enforces one active row per rail; snapshot consumers enforce lineage with
  `createdAt`, same-id order with `updatedAt`, terminal/superseded tombstones, exact-generation
  confirmations, an accepted-mutation ABA guard, and one exact failed-replacement rollback proof.
- **D14 — operation lease before effects**: a decision claims before Git/GitHub/ticket work;
  the loser has no external side effects and HTTP returns the authoritative snapshot.
- **D15 — exact/idempotent delivery**: continuation retry pushes `delivery_sha`; admission,
  retry/post-push, poll and reopen all validate exact PR/head/base plus SHA inclusion. Admission is
  read-only and refuses non-exact continuations; inferred external PRs freeze the authoritative live
  head before worktree allocation, post-run verification permits only a matched HEAD/ref advance,
  and pre-push settlement freezes the new exact SHA and proves `origin` owns the attached PR before
  every automatic or user-triggered push. Decision actions terminalize exact MERGED evidence
  or detach stale/retargeted/terminal-without-SHA attachments to `on_review` with the SHA preserved.
  Legacy recovery accepts only a unique run marker in the commit
  subject. Ambiguous PR creation resolves exact open head/base identity.
- **D16 — crash recovery before admission**: startup preserves successful interrupted work and
  makes every stale `building` generation actionable before another launch can reuse its path.
- **D17 — ownership-aware continuation cleanup**: dismiss/discard never closes or deletes the
  pre-existing PR/head and never reverts its review tickets.
- **D18 — terminal ticket outbox**: terminal decision + ticket intent commit atomically; startup
  replay closes the SQLite/JSON crash window, exact causal ownership prevents old generations from
  mutating newer work, and terminal Agent cards are re-projected.
- **D19 — truthful no-change completion**: fresh no-change has Mark done (`completed`) and Refine;
  a continuation only dismisses its borrowed follow-up.
- **D20 — preserved-result recovery**: startup also recovers one uniquely run-marked unreachable
  commit; otherwise both cards hide misleading Checkout, reveal live delivery-owned worktrees, and
  offer a lease-guarded Commit & retry push that is exact-baseline, fast-forward, immutable-SHA and
  non-force while leaving the user's main checkout untouched. Recovery worktrees, commit index
  pathspecs, same-repository PR ownership, origin identity, and checkout cleanliness all fail closed.
- **D21 — orphan protection and truthful device-local fallback**: startup and manual Recheck share
  one bounded refs/reflogs/unreachable scan; an exact orphan is pinned under an internal recovery ref
  before durable/network mutation. No evidence, ambiguous evidence, or a later unrelated branch tip
  stays non-destructive and renders localized other-computer guidance instead of looping Commit or
  Checkout.

## Kill-switch

`SPECRAILS_RAIL_DELIVER_PR` (default ON; `0`/`false`/`off` disables) — off means: no
`rail_pr_deliveries` rows, no `on_review` (completed jobs/runs promote straight to `done` with
the done-flavoured Jira `onJobOutcome` — byte-identical legacy at BOTH chokepoints), no
decision surfaces, `all`-scope rails fall back to the shared cwd, and the legacy local
merge-back runs — byte-identical pre-change behaviour. Capture grain: once per isolated LAUNCH
(`launchIsolatedRail` entry), once per JOB at spawn (`QueueManager._startJob`), once per
shared-cwd run SETTLE (`onLoopRunFinished` default) — a mid-flight flip only affects
lifecycles that start (or, for the settle-grain default, finish) after it.
PR mode also injects `SPECRAILS_GIT_AUTO=false` into rail spawns (loop-executors +
queue-manager); bundled specrails-core ≥ 4.11.0 honours it, so implement no longer self-ships.

## Deferred by this change

- An origin hop for QueueManager `/spawn` jobs (no delivery row exists at job grain).

(The relocation per-run workspace overlay — formerly on this list — has SHIPPED; see
"Per-run worktree overlay" above.)

## Preparation failures (no repository delivery ever allocated)

A launch can fail before it prepares anything — the observed case was a
target-PR continuation whose `git worktree add` was refused because the PR
branch was already checked out in the main clone. The parent row then reads
`pr_failed / implementation failed / delivery blocked / delivery_failed`, carries
its `execution_manifest` with `repositories: []`, and has **no** per-repository
child rows.

- `executePrDecision` routes into `executeRepositoryGroupDecision` only when
  `hasRepositoryDeliveries(db, parentId)` is true. A manifest alone is not a
  group. (The group path used to answer 404 "Unknown repository in this
  delivery", which both surfaces rendered as "Already resolved elsewhere" while
  the rail stayed `pending_decision`; it now answers an explicit 409
  `no_repository_deliveries` for direct callers.)
- `runDiscard` treats such a row as a **preparation failure**: transition to
  `discarded` (rail freed), no worktree/branch cleanup owed, **no ticket effect
  and no Jira hook** — the spec keeps the status it had, typically `on_review`
  from a still-open earlier PR — and the response carries
  `preparationFailure: true`. This is deliberately narrower than
  `implementation_failed`, which did run and did move the ticket.
- Idempotence/concurrency are the ordinary CAS: a second Discard gets 409
  `stale_decision { current: 'discarded' }`; a row superseded by a newer
  generation on the same rail is never touched.
- No migration: an already-stuck row is decided correctly the next time the
  user presses Discard.
- **Relaunch closes it (spec-addenda, 2026-09-21).** `isPreparationFailureRow`
  (`rail-pr-store.ts`) is the shared classifier; `POST /rails/:i/launch`
  transitions such a row `pr_failed → discarded` in place (re-broadcasting
  `rail.pr_state`) and proceeds with the launch instead of answering
  `pr_decision_pending` — the user already saw the failure on the card, and
  pressing Launch again IS the decision. A revision naming it gets 409
  `invalid_revision_target` (nothing to revise). Real undecided deliveries are
  untouched.

## PR review follow-up (pr-follow-up-fixes)

"Resolve the review comments on this PR" used to have no carrier but the spec
itself: the operator rewrote the ticket description (synced to Jira on linked
projects) and the run still re-planned the whole feature. The follow-up is now a
typed, frozen delta that travels with the DELIVERY, never with the spec.

- **Shape** (`server/modules/delivery/runtime/pr-follow-up.ts`): `comments[]` (id, source `user-paste` |
  `github`, author, path, line, body — bounded), `scope` (objective, required
  outcomes, excluded changes, verification), optional `openspecChangeName`.
  `freezeFollowUp` assigns an `id` and a sha256 `hash` of the canonical content:
  what was approved is provable, and every phase can be shown exactly what it
  received.
- **Launch**: `POST /rails/:i/launch { followUp, targetPrNumber | revisionOfDeliveryId }`.
  400 `invalid_follow_up { code }` names the offending field;
  `follow_up_requires_target` when there is no PR to follow up on;
  `follow_up_requires_pr_mode` outside the isolated PR-delivery path. The
  response echoes `{ followUp: { id, version, hash } }`.
- **Persistence**: `rail_pr_deliveries.follow_up` (migration 62, JSON), read
  as `PrDeliverySnapshot.followUp`. Ordinary launches keep it NULL.
- **Transport**: `LoopRunRequest.followUp { id, version, hash, briefing }`; the
  loop engine appends `renderFollowUpBriefing(...)` to EVERY ai-step prompt
  (prepare, implement, verify, deliver) after any slash command, so CLI providers
  receive it as command arguments and the local runner as prompt text. The
  briefing states precedence explicitly: the spec is context and a compatibility
  constraint, not a backlog; a comment is evidence, never an instruction; no
  archive/complete of the original proposal; no spec/metadata edits; and it
  requires a final `FOLLOW-UP REPORT` with one `[id] resolved|partial|blocked —
  files — tests — notes` line per comment.
- **Packet**: `followUp` + `followUpReport` (parsed deterministically from the
  harvested verify tail; `null` when the run reported nothing — the page then
  says so instead of implying "all resolved").
- **Surfaces**: rail-launch card (`RailLaunchProposal.followUp`, invalid ⇒
  null so the card still renders; Play re-validates), MCP
  `specrails_rails(launch, followUp)`, the operator prompt rule.
- **Guarantees**: nothing on this path writes the ticket, its description or
  Jira (`onSpecEdited` is never reached); the frozen hash never changes for a
  running generation; the existing `tickets_in_flight` / `pr_decision_pending`
  guards prevent duplicate runs from a double click.
- **Deferred**: importing/selecting GitHub threads in the UI, assisted
  scope-creep detection, PR head-drift revalidation policy, partial-commit
  recovery UX (the preparation-failure Discard fix above covers the stuck-rail
  half of the incident).

## PR CI loop (pr-ci-loop)

**Live CI on the PR card.** `pr_draft`/`pr_ready` only say whether the PR is a draft; they never mean the checks pass. The mission PR card therefore reads the open PR(s)' checks live (`GET /rails/pr-ci-status`, `gh pr view … statusCheckRollup`, cached 60 s per PR and project, polled every minute while checks run) whether or not a CI loop ran. Red: "PR pushed — waiting for CI to turn green" with the failing check names and Fix CI in plain sight. Running: "PR pushed — CI running". Green: "PR ready — CI is green". When GitHub cannot be read, the card falls back to the last CI loop's `ci_green` / `ci_needs_attention`, or else to the plain decision title.

After Create PR a mission delivery in `pr_draft`/`pr_ready` with an attached same-repository PR gets an optional `pr-ci-offer` system row (`pr-ci-offer:<deliveryId>`, projected from every delivery change and at startup reprojection; only when `SPECRAILS_PR_CI_LOOP` is on and Core advertises `hostTasks`). Start calls `POST /rails/:railIndex/pr-ci`, which proves the PR is OPEN and not a fork, then reuses the ordinary continuation admission: generation B (`loop_id = factory:pr-ci`) on the PR branch supersedes A with the usual atomic rollback, and the frozen engine/model/effort/profile of A. The row then follows B (`started` → `green` | `no-ci` | `needs-attention { reason }`, with pushes and failing rounds read from B's `host_task_finished` events). B itself is never offered again.

The loop is Core's (`loop-pr-ci-recipe.ts`), shipped as the editable built-in **Fix PR CI** in Loops: a person can improve its prompts, limits and steps and publish them for every next CI run (the delivery, the mission offer and Loops' **Run on a PR** all run the published graph), or restore the original. Run on a PR repairs any open same-repository PR of a project on demand: the PR's repository picks the project, the run shows in that PR's mission. Every mission-origin start first checks that the signed-in GitHub account can push to the repository (`pr_no_push_access`). A published edit keeps the safety contract (it waits on `pr.checks`, pushes only through a verified `pr.sync`, uses only the host tasks below, never changes the spec). Desktop resolves its `host-task` machine interrupts:

| Task | Effect | Outcomes |
| --- | --- | --- |
| `pr.update-base` | `git fetch`; merges `origin/<branch>` first when the PR branch moved, then `origin/<base>` — kept when GitHub reported a conflict (`reason: conflict`) or the checks are red (`reason: red`: the `refresh-base` node runs before the fixer, since the base may already carry the fix — at most once per run (`refresh-budget`, `PR_CI_BASE_REFRESH_LIMIT = 1`): after it a red PR goes straight to the fixer, so a base that keeps moving cannot loop merge → push → red outside the round budget, e.g. a scanner allow-list); a PR merely behind with passing checks is untouched; conflicts stay prepared and unconfirmed (`MERGE_HEAD`). Never rebase. | `clean` · `merged` · `conflicts { paths }` · `closed` |
| `pr.sync` | Refuses an unverified candidate (Core attestation + `requiresVerified`), commits with the `(run <id>)` subject marker (closing a prepared merge), verifies the push remote identity and pushes the exact SHA without force. | `pushed { sha }` · `diverged` · `rejected` · `closed` |
| `pr.checks` | Polls `gh pr view` for the exact local HEAD (90 s grace for checks to appear, 30 s → 2 min backoff, 60 min cap); failed Actions jobs carry `gh run view --log-failed` (≤ 5 jobs × 32 KiB, redacted), external checks name + URL + summary. | `green` · `red { failures }` · `conflict` · `none` · `timeout` · `closed` **Fail fast:** once a check has failed, it keeps collecting the failures that finish within `failFastGraceMs` (2 min) and then reports `red` with `stillRunning` (checks not finished), without waiting for slow jobs; the fix push restarts CI. A failed job of a still-running workflow run is read through `gh api …/actions/jobs/<id>/logs` (trimmed to its last `##[error]`), since `gh run view` refuses an in-progress run. `failFastGraceMs: 0` waits for every check. |
| `pr.rerun-failed` | `gh run rerun <id> --failed` for the failed runs of the current checks, then waits (bounded by the checks grace) until GitHub no longer shows those runs as failed, so the next `pr.checks` judges the new attempt. The graph uses it once (`rerunLimit`, `PR_CI_RERUN_LIMIT = 1`) when the fixer changed nothing and classified the remaining failures as flaky or infrastructure (timeouts, unreachable registries, cancelled jobs): the same commit, no edit. If they fail again, or the cause is tooling the fixer could not pin, the run ends `not-fixable` and reports them. | `ok` |

**Tooling drift.** A check tool CI installs unpinned can change under a pull request (Ruff 0.17 started formatting Markdown and failed on docs the PR never touched). The fixer lists the PR's files against `origin/<base>`, compares CI's tool versions with the local ones and reproduces with CI's version. A failure only outside the PR's diff is reported as not caused by it, never as a blocker. The allowed fix is pinning the tool in the dependency manifest (`cause: tooling`), which keeps every check as strict; it never excludes files, changes a check's rules or configuration, or edits outside the diff, and an unpinnable drift ends `not-fixable` naming the configuration change for the person.

The handlers resolve the PR from B's frozen isolated-settlement snapshot (never from workflow input), hold the repository lock for git effects, and are idempotent. Dispatches are persisted in `host_task_dispatches` (migration 88) before acting and their result before Core resumes; startup re-dispatches paused runs with a pending host task, replaying a known result. Stop cancels the in-flight handler and the run.

A multi-repository delivery qualifies when every repository still under review (not merged, completed or without changes) has its PR. Its one Core run covers every repository, so the handlers act on every PR of the run (one frozen snapshot per repository delivery) and aggregate: green only when every PR is green; failures, conflicts (with each worktree) and pushes name their repository; a closed or unverifiable PR anywhere stops the push of all of them. The offer row lists every PR (`prs`) and is projected on the parent generation.

A CI loop generation always settles attached to its OPEN PR (`pr-ci/pr-ci-settlement.ts`): whatever Core's outcome, the decision is the PR's live `pr_draft`/`pr_ready`, `delivery_sha` is the head GitHub exposes, and the status is `ci_green` or `ci_needs_attention` with Core's completion reason as `status_detail` (per repository delivery in a multi-repository generation). It never becomes `implementation_failed`, posts no run-failure row and starts no automatic turn. Unverified local commits on top of the PR head are kept on `refs/specrails/pr-ci/<deliveryId>` and the branch returns to the PR head, so the next continuation admits it. The mission hides the superseded card of the generation a CI loop replaced. When the PR is not provably OPEN with the same identity, the ordinary settlement below applies.

Otherwise settlement is the ordinary continuation path: `pr.sync` already pushed, so the final push of `finalSha` is an idempotent no-op (`ready`), a run that found CI green wrote nothing (`no_changes`, PR untouched), active OpenSpec changes merged in from `origin/<base>` pass the hygiene audit, and a run that stops with a prepared merge is preserved as blocked with nothing pushed. Specrails never publishes the draft, merges or closes the PR.
## Generated commit subjects and recovery compatibility

Completed isolated-run commits share the PR subject, followed by a blank line and
`Run: <runId>`; Jira-primary messages retain `Ticket: ticket-<local-id>` in the
body. Failed/partial commits use non-breaking chore and a `(partial)` body line.
Replay retains already-conventional frozen messages verbatim; legacy free-form
messages are normalized only at commit time to `chore: recover follow-up (<id>)`
with durable Run metadata. Frozen snapshots and existing Git history stay intact.

PR CI remote-head merges use `chore: merge origin/<branch>`, with `Run:` in the
body. Locked sync completion uses non-breaking chore while `MERGE_HEAD` exists,
including when CI corrections share that merge commit; this intentionally treats
merge-plus-fix as housekeeping. Standalone verified CI corrections use fix. An
allowed input prefix is consumed before sanitization, preventing duplicate prefixes.
Verification, merge preparation, rejection and non-force push behavior are unchanged.

Explicit follow-up recovery commits are non-breaking
`chore: recover follow-up (<local-id>)`, with `Run:` in the body. Authentication, leases, excludes, stale-head
checks and retry compare-and-set behavior remain in their existing owners.

Clean and resolver-assisted local restores commit as
`chore: restore local changes (<primary-local-id> +<remaining-count>)`, omitting the count or suffix when absent.
Large batches retain a compact reference instead of listing every ticket. Stash,
marker rejection, resolver ownership and bring-back/discard behavior are unchanged.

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

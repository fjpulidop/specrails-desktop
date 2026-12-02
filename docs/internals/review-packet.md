# Review packet (as-built)

The plain-language review surface a non-technical person decides on. Fulfils the
open `safe-pr-workflow` requirement *"the builder reviews a plain-language
what-changed + proof bundle … SHALL NOT expose raw git vocabulary"*, which
shipped as a deferral in that change and is discharged here.

Change: `openspec/changes/nontech-review-experience` (Wave 1 evidence, Wave 2
packet, Wave 3 revisions + narration).

## Why it exists

At `on_review` the app used to ask "Create PR / Integrate locally / Discard" —
git vocabulary, offered to someone who cannot read a diff. Nothing told them
what was done, whether it was checked, or what it cost. The packet answers those
three questions from data the app already has, and reduces the decision to three
verbs.

## The honesty contract

This is the load-bearing design constraint, not a nicety. Three rules:

1. **Every claim carries its source.** `server/modules/delivery/runtime/review-packet.ts` splits proof
   into three tiers and the tier travels with the item so the UI must label it:

   | Tier | Source | UI framing |
   |---|---|---|
   | `app-verified` | Specrails measured it (diff stats, changed test files, commits recorded) | facts |
   | `ai-reported` | the agent said so (`VERIFICATION: PASS` sentinel, verify output) | "the AI reports … Specrails did not run these checks itself" |
   | `reviewer-score` | `sr-reviewer`'s own `confidence-score.json` | "the AI grading its own work — not an independent review" |

2. **No numeric verification claim without a structured source.** There is no
   structured test-count anywhere in the pipeline today (`loop_step_end.exitCode`
   is `null` by contract for ai-steps; the PR body's Tests section is test FILE
   paths). So the packet never prints "68 tests passed". Verify prose is carried
   verbatim inside a labelled `rawExcerpt` block instead, and
   `packetHasUnsourcedNumericClaim` guards the invariant in tests.

3. **Absence renders as absence.** No reviewer score → "No reviewer score", not
   silence that reads as approval. No test files touched → an explicit "No test
   files were changed." Harvest failure → an `evidence unavailable` badge.

## Data flow

```
launch ──► rail_pr_deliveries INSERT
             └─ spec_snapshot  (migration 56): title/description/labels FROZEN
                                so "what you asked" cannot drift when the spec
                                is edited mid-run

settle ──► harvestDeliveryEvidence()   ← BEFORE any releaseRailWorktrees call
             ├─ VERIFICATION sentinel  (regex precedent: rail-merge-orchestrator)
             ├─ verify output tail     (≤4 KB)
             └─ confidence-score.json  (read from the still-mounted worktree)
             └─ settle_evidence (migration 56)

GET /rails/pr-deliveries/:id/packet
      ├─ composeReviewPacket()   pure, zero model calls, reproducible
      └─ resolveAcceptCapability()  git remote + `gh auth token`
```

`agentActions` ("What the agent did") counts the delivery runs' rows in the
[agent actions audit](agent-actions-audit.md) by kind and lists the runs that
have rows, each with a JSONL/CSV export. It is `null` when nothing was recorded.
Unlike the frozen fields above it reads the live log, so retention can shrink it.

Apart from `agentActions`, nothing in the read path re-reads a mutable store, spawns a model, or writes.
Composing the same delivery twice returns an identical document.

## Variants

Chosen from durable outcomes only (`selectVariant`), because the failure and
nothing-changed cases are exactly where a non-technical user is most abandoned:

- `success` — work is ready.
- `no-changes` — the first-class `no_changes` settle outcome. Never rendered by
  a template that implies changes; offers acknowledge + revise, never discard.
- `partial` — "N of M ready", per-ticket sections from durable per-unit outcomes.
- `failed` — what was attempted and why it stopped, with one primary next action.

## Decision verbs

`client/src/features/delivery/lib/packet-verbs.ts` maps the FULL delivery state space (12
decisions × 9 actions × orthogonal outcome/status axes ≈ 14 presentation states)
onto Accept / Request changes / Discard — and marks every state where that
reduction would lie as `fineControlOnly`. Those states (the recovery family, a
closed PR, a degraded draft) render the existing `RailPrDecisionStrip` controls
instead of a friendly relabel of git work. The module header carries the full
table; `resolvePacketVerbs` is total, defaulting to `fineControlOnly` rather
than guessing.

**Accept declares what it physically does.** `server/modules/execution/runtime/accept-ladder.ts`
pre-resolves the ladder from shipped probes (`git remote`, offline
`gh auth token`) and fails CLOSED to `merge-local`:

- remote + authenticated gh → Accept = create the PR (reviewable, reversible).
- otherwise → Accept = write into the user's own checkout, and the page ALWAYS
  interposes a plain-language consequence confirm first ("no separate review
  copy … cannot be undone").

Decisions execute through the existing `useRailPrDecisions().act()` +
`rail.pr_state` broadcast + authoritative POST-response snapshot. The packet
holds no optimistic state; a raced answer surfaces the neutral
"someone already answered this".

## Surfaces

- Routed page `/review/:prDeliveryId` (`client/src/features/delivery/pages/ReviewPacketPage.tsx`) —
  chosen over a portal so the documented z-order ladder is irrelevant.
- Entry points: a `Review` button on the rail strip's `on_review` row and on the
  agent-chat PR card. Both keep their precise git actions.
- Layout is an inverted pyramid: verdict + confidence + cost + verbs above the
  fold; the sections are progressive disclosure below.

  The "What you asked" / "What was done" slots are spec markdown and render
  through `PacketMarkdown` (react-markdown + GFM, raw HTML skipped, images
  dropped, inline code as quiet chips, `unfoldInlineNumberedList` for specs
  written as one "1. … 2. …" paragraph). "What was done" leads with the
  durable outcome pill and the measured churn; the spec's proposed solution
  (`solutionOverflow ?? solution`) sits below in a collapsed "Planned approach
  (from the spec)" disclosure, labelled as the request, never as a report. The server
  digests each headed section as `**Label**` + a blank line + the content, so
  a numbered journey survives as a list in the packet AND in the PR body.
- **Repository groups measure the branches, not the runs.** A group delivery
  (an Intent's repositories, or any multi-repository launch) has a frozen base
  per repository. Its proof counts files, lines and test files with git against
  that base for every repository (`measureDeliveryChanges`, test files prefixed
  with the repository's name). An Intent's runs record churn only for what they
  touched themselves. When git cannot read a repository, the proof falls back
  to that churn.
- **Install failures are a watch-out.** `environmentInstallFailures` reads the
  run's "Environment: … failed in …" verification lines (a private registry's
  401, a missing toolchain). Up to two lead the watch-outs, because checks that
  need those dependencies did not run.
- "Discuss this delivery" deliberately routes into the existing agent chat
  rather than adding a second Q&A brain (see the change's design D5).

## Revisions (Wave 3)

"Ask for changes" is a sentence, not a new commission.

**The launch door.** `prDeliveryRevisionAllowed` (`rail-delivery-revision.ts`) is the ONE
exemption to the pending-decision 409, and it is deliberately strict: the launch
must name the rail's ACTIVE generation, that generation must be non-terminal, and
the rail must still cover its exact ticket set. Anything else keeps the existing
409; a wrong id gets a distinct `invalid_revision_target` so the caller learns
what to fix. `launch_all` deliberately does NOT get the exemption — a batch
fan-out must never silently revise.

**Revisions are generations, not a new state.** A revision creates a NEW delivery
row that supersedes the one it revises (migration 57 adds `revision_note` +
`revision_of`). No new `decision` value exists, because an unknown decision makes
older clients drop the whole PR card — and supersession already means "a newer
attempt replaced the previous one". Version lineage, crash-restore and
one-active-generation-per-rail all come free from the shipped machinery.

**The loop.** There is no dedicated Revision loop. `factory:revision` survives
only as a legacy persisted id that the launch refuses (`builtin_loop_retired`). A revision launch without an explicit workflow (no `loopId` and no
`mode` in the body) runs Implement; an explicit `loopId`/`mode` takes
precedence. The revision intent travels as `{{const:REVISION_REQUEST}}`, which
`rail-isolated-launch.ts` fills from the revision seed and the loop executors
append to each AI step's prompt, so the run applies the requested change on top
of the delivered branch instead of re-running Implement from scratch.

**Fresh session by contract** (`server/modules/execution/runtime/revision-seed.ts`). The run is seeded from
durable state — the instruction, the frozen spec, the branch that carries the
work, and what the previous run actually REPORTED (failure first). `--resume` of
the prior session is not attempted: sessions are cwd-scoped to a released
worktree, `jobs.session_id` holds the final step's session rather than the
developer's, and every shipped recovery path in this codebase already prefers
fresh + durable. The branch carries the work; the seed carries the intent.

**Drift nudges, not limits.** `computeDriftNudges` fires on real measurements —
cumulative revision cost above half the original build, churn landing mostly
outside the original file set, or a revision-count backstop — and the banner
shows its own numbers. It never blocks another revision. A bare count was
rejected: it treats a 40-cent typo fix and a nine-dollar thrash identically.

## Known limitations

- **Batch attribution.** `file_story_contributions` keys files to a run's
  primary ticket, so when one run covers several tickets the per-section churn is
  `null` and the delivery-level total is shown instead. Splitting it would invent
  precision.
- **No revision duration estimate.** Nothing is promised until real
  revision-run history exists (the honest-ranges rule applies to our own
  marketing numbers too).
- **No structured test counts** until the parallel specrails-core ask lands
  (counts emitted into `confidence-score.json`). When it does, the composer's
  tier-1 branch picks them up and the claim becomes app-verified.

## Narrated progress (Wave 3b)

The third altitude on the job log surfaces, between the glance-level phase chips
and the raw log. `client/src/features/loops/components/loop-log/narration-model.ts`
`buildNarration` turns the persisted event stream into MILESTONES:

- Each milestone is a stable i18n key plus factual values — nothing in the model
  writes prose, so nothing in it can invent. Zero model calls.
- The only outcomes stated are STRUCTURAL: a step's ok/failed status, a shell
  exit code, the Loop Decider's routed verdict. Agent prose is never promoted —
  "68 tests passed" in the stream produces no milestone and no number.
- Repeated identical activity collapses into a count, so a loop that reads the
  same file nine times reads as nine attempts rather than nine lines.
- A step with no end event is only "interrupted" once the run has SETTLED; while
  it is live it is simply still working.
- Silence is honest: an unrecognised frame produces no milestone rather than a
  reassuring filler line.

**Provider degradation is predictable** because the model reuses
`deriveFrameActivity` — the same derivation the job status panel and rail metrics
use. Claude yields tool-level detail; codex/gemini/kimi yield fewer activity
milestones while every structural milestone stays identical.

**Waiting is honest.** The band comes from the Wave 1 percentile endpoint and is
rendered only when the server returned one (≥5 samples); below that, nothing is
shown rather than a guess. Elapsed time is real clock data. No estimate is ever
synthesised client-side.

**The toggle** follows the Code explorer's Story|Log precedent and DEFAULTS to
narrated, on both the routed Job Detail page and the mission-mode modal. The
preference is one app-level key (`client/src/features/jobs/lib/job-log-mode.ts`) rather than
per-project: it describes the reader, not a project, and splitting it made the
two surfaces disagree about what the same person had chosen. With
`VITE_FEATURE_NARRATED_PROGRESS=false` both surfaces render byte-identically to
their pre-change behaviour, with no toggle at all.

## Merge preview

The Overview shows a **Merge preview** card right after "What to look at":
conflicts with the base as it stands now, the sibling
deliveries this one collides with, how far the base moved since the branch was
cut, or that the change already landed. It reads `GET /rails/merge-preview`
(one shared request per project, also used by the delivery strips) and is
absent until the first preview arrives. Computation, caching and refresh are
described in the [delivery README](../../server/modules/delivery/README.md#merge-preview).

## Changes tab (in-app diff review)

The packet has two tabs, **Overview** (everything above) and **Changes**
(`?tab=changes`). The Changes tab answers "what did it change, and what did the
reviewer flag where?" without leaving the app. It is read-only and agent-directed:
there are no person-to-person threads; human review stays on GitHub.

**Server** (`server/modules/delivery/runtime/delivery-changes.ts`, routes in
`rails-review-http.ts`, endpoints in the [API reference](api-reference.md)):

- Source: the delivery head (settled `delivery_sha`, else the assembled branch;
  per-unit `finalSha`/branch when there is none) against its **merge-base** with
  `base_branch`, so a base that moved on does not leak in. A multi-repository
  delivery resolves the repository's frozen source path like the packet.
- Git is the hardened, cwd-scoped reader (`gitExecEnv`, `--literal-pathspecs`,
  `--no-ext-diff --no-textconv`), only `diff` / `merge-base` / `rev-parse`. A ref
  from the database that starts with `-` is refused; the file endpoint only
  accepts a path the diff itself lists.
- The list is `--raw -z` (status, blob ids) joined with `--numstat -z` (counts;
  `-`/`-` = binary). `hash` = old+new blob ids, so it changes exactly when the
  file's diff does. One file is parsed lazily; past 4000 lines it returns a
  capped diff with `truncated` and the client offers "Load full file diff".
- Annotations (`collectAnnotations`) are read from durable rows only: the
  reviewer's `acceptance.findings`, anchored by **Core contract 5.9**
  `acceptance.findingLocations` (`{ finding, path, line?, endLine? }`, validated
  and re-indexed by `readFindingLocations` in `delivery-evidence.ts`, stored in
  the runtime evidence as `findingLocations`); review-brief risks whose `ref` is a
  bare `path[:line[-end]]` and `untested` files; and the comments of a PR
  follow-up that carry a path/line. Anything without a location keeps
  `location: null`.

**Client** (`client/src/features/delivery/components/review-packet/ChangesTab.tsx`,
model in `lib/changes-model.ts`):

- File tree (ARIA `tree`, virtualised) with status letter, `+`/`−` and a viewed
  tick; the diff (unified or split, persisted per viewer) is a virtualised row
  list, one file at a time. Numbers in the gutter are buttons; Shift extends.
- Annotations render under their line. One that names a file but a line outside
  the displayed hunks pins to the file header; one that names no file of the
  change (or no place at all, e.g. every finding from an older run) is listed
  above the tree. Nothing is dropped.
- "Ask agent for a change" files a **spec addendum** (`review-feedback`, the
  existing carrier: `POST /tickets/:id/addenda`) containing `path:lines`, the
  selected snippet and the note, then toasts with a link to the spec. It does
  not launch a run; the next run on the spec is briefed with it
  ([spec addenda](spec-addenda.md)). "Ask for changes" on the Overview starts one.
- "Open in editor" builds `vscode://file/<abs>:<line>`, `cursor://file/…` or
  `idea://open?file=…&line=…` (`client/src/lib/open-in-editor.ts`) and hands it to
  the shell opener; the editor is a per-machine preference in Settings ▸ Code
  (default VS Code). The Tauri `shell:allow-open` scope allows those three
  schemes. The file path is the retained worktree when it still exists
  (`rootKind: 'worktree'`), else the project checkout, where the review branch
  may not be checked out.
- "Viewed" marks live in `localStorage` per viewer, project, delivery and file,
  keyed to the file's `hash`; a changed diff reads as unviewed again ("Changed
  since you viewed it").
- Keys (not while typing): `j`/`k` files, `n`/`p` annotations, `v` viewed; all in
  the cheatsheet. Annotation cards are focusable.

Limits: the diff is the committed state; uncommitted edits are not shown. Past
2000 files the list is truncated (flagged). Split layout clips very long lines
instead of scrolling horizontally.

## Flags

- `SPECRAILS_REVIEW_PACKET=false` → the packet route 404s.
- `VITE_FEATURE_REVIEW_PACKET=false` → the route and both entry points vanish.
- `SPECRAILS_DELIVERY_REVISIONS=false` → the revision exemption disappears and
  every launch against an undecided delivery 409s exactly as before.
- `VITE_FEATURE_NARRATED_PROGRESS=false` → the job log surfaces lose the mode
  toggle and render exactly as before.

Any flag off leaves the existing decision strip byte-identical.


## 2026-09-19 — "What was done" tells facts, not the plan

Observed: the section rendered the spec's *Proposed Solution* digest as raw markdown (`**Proposed Solution** — …`, backticks) under the heading "What was done" — i.e. the PLAN presented as a REPORT. Fix (client only, `ReviewPacketPage.tsx`): each ticket row now leads with the durable per-unit outcome pill (`outcome.*`, derived from `implementationOutcome`/`deliveryOutcome`/`changed`, never from prose), the measured churn line now also states test files touched (`churn.testFiles`/`noTestFiles`), and the spec digest moved into a collapsed `<details>` labelled **Planned approach (from the spec)** with an explicit caveat that it is not a report of what the AI did. Both narratives (`problem`, `solution`) render through `ReactMarkdown` (`PacketMarkdown`) so headings, bold and inline code never leak raw. i18n `packet:planned.*`, `outcome.*`, `churn.testFiles*` ×8. Server composition unchanged.

## 2026-09-19 — Programmatic-runtime evidence (host-run verification + reviewer verdict)

Observed: a delivery built by the programmatic agent runtime (core-host) rendered **"The AI did not report any verification"** and **"No reviewer score"** although the host had run `npm test` (exit 0, output persisted) and the reviewer returned a structured verdict (score 92). The harvest only knew the legacy loop channels — the `VERIFICATION:` prose sentinel and `openspec/changes/**/confidence-score.json` — neither of which that runtime produces. Fix (`server/modules/delivery/runtime/delivery-evidence.ts` `readRuntimeEvidence`, wired from `rail-isolated-launch.ts` via the new `EvidenceHarvestUnit.runtimeDir` = `<workspace>/.specrails/pipeline/<runId>`): read `state.json` `verification.commands[]` (+ each `verification/evidence/<id>.json` for exit code, duration, bounded output and `origin`), `acceptance.checks[]` / `acceptance.findings[]`, and the reviewer step output in `agent-workflow/<runId>/checkpoint.json` (`approved`, `score`, `aspects`, `issues`, `summary`). Every field is bounded; a malformed file degrades to nothing.

Tier placement (`review-packet.ts` `buildProof`): commands whose `origin` includes `host` are **app-verified** (`proof.hostCommandPassed|Failed` with exit code + seconds + output tail) — the runtime executed them and recorded the exit code, which is a measurement, not a claim; non-host acceptance checks, the reviewer summary and findings are **ai-reported** (`proof.acceptanceCheckPassed|Failed`, `proof.reviewerSummary`, `proof.reviewerFinding`); the structured verdict fills `confidence` (score/aspects/issues→flags) ONLY when no file-based score exists, so the **reviewer-score** tier and the human-review band work unchanged. `proof.noVerificationReported` is emitted only when no channel reported anything. Older deliveries heal lazily: `GET …/packet` runs `healRuntimeEvidence` over units lacking `runtime` and persists the result (`updatePrDeliverySettleEvidence`), so a packet stops claiming silence once the pipeline dir exists. Still never a numeric test-count claim: the "70 passed" line rides inside the labelled raw output, not as a number the app asserts.

## 2026-10-22 — "What to look at": the reviewer's risk brief first (review-risk-brief-surfaces)

Core contract 5.3 adds an advisory reviewer brief (`reviewBrief: 1` from `runtime api`):
behaviour changes, invariants touched, untested paths, up to five severity-ordered risks
(`file:line` refs), human checks and (Phase 3) spec divergences. The approval gate never reads it.

- **Gate.** `coreAnnouncesReviewBrief()` (`delivery-evidence.ts`) probes the active Core. Without the
  capability `harvestDeliveryEvidence` never reads a brief and the persisted evidence is
  byte-identical to before; nothing below renders.
- **Harvest** (`readUnitReviewBrief`, at settle, before worktree release): first
  `<pipeline>/<runId>/review-brief.json` (`{schemaVersion:1, change, approved, score, recordedAt,
  brief|null, diagnostic?}`, engine 1); then the engine 2 committed scopes (`implementation` →
  `review.brief`/`review.briefDiagnostic`, a reviewer `implementation-step`, or the selected reviewer
  role turn) — definition runs do not put it in `runtime-result`; then `confidence-score.json` →
  `brief` (approved verdicts). The record is stored on the unit as `reviewBrief` inside the existing
  `settle_evidence` JSON column, so no migration was needed. Normalization (`review-brief.ts`) is
  tolerant: entries that break the contract are dropped and counted (`droppedEntries`), risks are
  re-sorted high → low and capped at five; an unreadable or unknown-version file becomes a record
  with a `diagnostic` instead of a throw. `healRuntimeEvidence(..., { reviewBrief: true })` fills the
  brief for older or recovered rows when the packet is opened.
- **Packet.** `whatToLookAt` merges units (each entry keeps its `ticketId`) in a fixed order —
  risks (high first), behaviour changes, invariants touched, untested paths, human checks,
  divergences — plus Core's or Desktop's diagnostics. It is `null` when no unit carries anything to
  show, and the page renders the section (`WhatToLookAt.tsx`) right after the verdict, before the
  measured facts. `riskSummary` (`highCount`/`mediumCount`/`lowCount`/`top`/`diagnostic`) is the
  cheap analytics hook. File refs render as monospace text, not links: the packet links no files
  elsewhere and the Code explorer shows the base checkout, not the delivery branch.
- **Cards.** `toPrDeliverySnapshot` derives `riskSummary` from `settle_evidence` (only when a brief
  exists) and carries it on `rail.pr_state` and the mission card envelope; `TopRiskLine` shows the
  severity chip and the top risk on the mission card and the dashboard strip.
- **Honesty.** The brief is AI-reported advice, labelled as such; it adds no numeric verification
  claim and no decision depends on it.

## 2026-10-22 — Derivation (Intent → Spec)

A delivery of the `factory:flow-spec` loop ([Intent mode](intent-mode.md)) carries
`packet.derivation`, rendered as the **Derivation** card before "What to watch
out for". Source: the `derive-change` scope of Core's `runtime status`
(`output.derivation`; when only `output.derivationPath` is present the harvest
reads that `derivation.json`, ≤ 512 KB), projected by
`projectDefinitionRuntimeEvidence` into `settle_evidence.units[].runtime.derivation`
(`parseDerivation`: counts clamped, unexplained list capped at 200 with the
remainder in `unexplainedOmitted`). The latest derive attempt wins, so a
repaired derivation supersedes the rejected one.

- Coverage (`explained/files`) and the unexplained file list are Core's own
  measurement from git: app-verified.
- The deriver's `confidence` is AI-reported and labelled as such.
- `{ status: 'unavailable' }` for an Intent session → Spec delivery whose report could
  not be read; `null` for every other loop.
- `packet.flowSettlement` (`specRewrite`, `jiraCreate`, `jiraReview`) comes from
  the Intent module's `flow_effects` rows; a `failed` spec rewrite shows a note
  that the spec kept its Intent draft.

The draft PR body adds one line (`buildDerivationLine`):
`> Derived from an Intent session: OpenSpec change \`x\`, N/M changed files explained by its design (K unexplained — see the review packet).`

## 2026-10-22 — Requirements demonstrated, baseline and "Needs human eyes"

Three advisory sections, each gated on a Core capability and absent (`null`)
otherwise, so older packets read exactly as before. They render after "What to
look at"; none ever gates a decision. Source and rules in
[existing-project anchoring](existing-project-anchoring.md).

- **Needs human eyes** (`packet.needsHumanEyes`, Core `rulesInventory: 1`): the
  project's `humanOnly` rules from `.specrails/rules.json`, frozen into
  `settle_evidence.humanRules` when the delivery settles.
- **Requirements demonstrated X/Y** (`packet.requirementsDemonstrated`, Core
  `specTrace: 1`): `settle_evidence.units[].specTrace` (Core's
  `spec-trace.json`) merged across units. Lists undemonstrated requirements
  first (the ones this change touches are flagged), then demonstrated ones with
  their first tagged test, then tags that match no requirement. App-verified:
  Core crossed test tags with the verification receipt; a trace without a
  receipt says so.
- **Spec created where the work passed** (`packet.baseline`, Core
  `baselineOnTouch: 1`): one entry per unit whose run planned a baseline
  (`baseline.json`): status (`planned`, `passed`, `failed`, `violated`), the
  module described, the as-built requirements per capability with how many are
  demonstrated, Core's reason when it blocked, and the baseline's own cost.
  The cost line in the header adds "baseline $X of it" when every baseline
  reported a cost.


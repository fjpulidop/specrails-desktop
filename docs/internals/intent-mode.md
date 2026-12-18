# Intent mode

Intent mode starts work from an **intent** — the problem, the outcome sought
(with an optional hypothesis), how we will know, who and what it affects, the
constraints and the open questions, never the solution — and offers two equal
paths from it: **Explore** (an Intent session: the user builds working code
with an agent in an isolated worktree, then a rail adopts the worktree and
derives the spec — the Intent → Spec loop) and **Delegate** (the agent writes
the spec from the intent and a rail implements it). The mode was called Flow
until the `intent-mode` change; persisted and wire identifiers keep the `flow`
name ([frozen identifiers](../../server/modules/intent/README.md#frozen-identifiers)).

This guide covers the intent artifact and its doors, the server and the
client of Intent sessions: the lifecycle, the `factory:flow-spec` loop, the
delivery settlement (spec rewrite, Jira create and review transition) and the
client (Intent strip, cards, composer, board label). User guide:
[Intent](../guide/en/missions/6-intent-mode.md). OpenSpec: change
[`intent-mode`](../../openspec/changes/intent-mode/), canonical spec
[`intent-sessions`](../../openspec/specs/intent-sessions/spec.md) (archived
change `2026-11-01-flow-mode`).

## The intent artifact

| Concern | Owner |
| --- | --- |
| Model, validation and bounds, `intent.md` render and tolerant parse, the agent block, `intent-draft` payloads, answer merge | [`specs/domain/intent.ts`](../../server/modules/specs/domain/intent.ts) (pure; byte-identical client copy [`features/specs/lib/spec-intent.ts`](../../client/src/features/specs/lib/spec-intent.ts), parity test) |
| Storage | ticket field `intent` (additive at schema 1.5, local like `nonGoals`, never written to Jira); `POST /tickets`, `PATCH /tickets/:id` and `POST /tickets/from-draft` validate it (`null` clears on PATCH) |
| Spec detail and board | [`IntentSection`](../../client/src/features/specs/components/IntentSection.tsx) above the description (compact "+ Add intent" when empty; in edit mode "Save intent" is the primary, Escape cancels, ⌘/Ctrl+Enter saves; answered questions show their answer under "Answer" and the heading becomes "Questions · N answered" when none is open); open-questions badge on `SpecCard` and the post-it card; the ⌘K spec search indexes it (`field: 'intent'`) |
| Agents | `descriptionWithIntent` leads every loop prompt and Core run (`getTicketSpec`), with the reviewer instruction; the Intent session seed and the derive summary lead with it |
| Git | [`intent-materialization.ts`](../../server/modules/delivery/runtime/intent-materialization.ts) writes `intent.md` into the ONE OpenSpec change a one-spec run created (active or archived) right before Desktop's delivery commit; best effort (skips no change / no OpenSpec, warns on several changes or a Git failure) |

The doors (Intent is the default door for new specs):

- **Mission agent.** The operator interviews like an analyst and emits a
  fenced `intent-draft` block (problem, outcome, hypothesis, successSignals,
  affects, constraints, openQuestions, `readings{restated, alternative,
  discriminator}`, `ready`) before any `spec-draft`. Missions render it as
  [`AgentIntentDraftCard`](../../client/src/features/missions/components/AgentIntentDraftCard.tsx):
  the two readings are one-click replies and, while the draft is not agreed,
  every open question is a button that pre-fills the composer (a pill counts
  the open ones); an agreed draft shows the **Agreed** pill and "Reading
  confirmed" instead of the readings, clamps long content behind "Show the
  full intent", and offers **Delegate** (a reply asking for the spec) and,
  through the missions seam `IntentExplore`, **Explore**
  ([`IntentExploreAction`](../../client/src/features/intent/components/IntentExploreAction.tsx):
  the entry confirmation in place, then `POST /flow { intent }`); the two
  paths stay on the card across the person's own follow-up messages. The
  mission home starter chip reads "Start from a problem". The
  `commit_draft` gate ([`agent-spec-framing.ts`](../../server/modules/missions/runtime/agent-spec-framing.ts))
  accepts an answered `intent-draft` (or a legacy answered `problem-frame`) and
  attaches the newest answered intent to the spec unless the call carries
  `intent`. `#noframe` / `#frame` still waive and restore the step. Fence
  promotion recognises the shape for local models.
- **Add Spec.** The modal opens in **Intent** mode (tab marked "Default";
  three chips insert the scaffold lines `Problem: `, `Who it affects: `,
  `We will know it worked when: `; submit reads "Write the intent and a
  spec"; a failed generation keeps the text in the editor; Raw says the
  intent can be added later from the spec): `generate-spec` with
  `intent: true` runs one generation whose response opens with a `## Intent`
  JSON block (`INTENT_DERIVE_RULES`), parsed out of the description and stored
  on the new spec; an unusable block yields the spec without an intent and the
  tracker toasts `specGen.intentMissing`.
- **Existing specs.** `flow-offer` remains only for an EXISTING spec (Explore
  vs a rail); a new idea never gets it.

## Where each responsibility lives

| Concern | Owner |
| --- | --- |
| Lifecycle, sagas, reconciliation, routes | [Intent module](../../server/modules/intent/README.md) (hexagonal, like project settings) |
| Worktree machinery | delivery: `prepareIsolatedWorktree` (reservation), `launchIsolatedRail` with `requiredFlowWorktree` (adoption) |
| Intent turn (cwd, persona, permissions, interrupt) | missions, through the injected `IntentTurnContext` port |
| Interrupting a running turn | Core sessions (`session.send { delivery: 'interrupt' }`) |
| Placeholder spec | specs ticket store (`source: 'flow'`, schema 1.5); carries the intent when the session starts from one |
| Accounting | `agent_invocations.surface = 'flow'` |

Core is the engine and Desktop the product: Desktop never branches by
provider for Intent. Intent turns run only on Core agent sessions; there is no
legacy transport.

## Capability gating

`GET /api/projects/:id/flow/availability` is the client's switch. Intent is
available only when Core sessions are usable and the selected Core runtime
advertises `flowSessions` (interrupt delivery, Core PR #435) and
`deriveChange` (the derive-change node). Starting also requires a session
host whose `initialize.capabilities.flowSessions` is 1 and a Core session
driver for the mission's provider. Otherwise the routes answer
`409 feature_unavailable` with the missing capabilities and nothing changes
for missions. The anti-corruption layer (`agent-sessions/domain/protocol.ts`)
reads the new `deliveries`/`capabilities` contract fields additively;
`checkSessionContract` stays compatible with older Cores.

## Lifecycle

```
          start          pause            hand-off          delivered
(none) ─────────► active ◄─────► paused ───────────► handed_off ─────────► delivered
                    │  resume      ▲                  │
                    │ discard      │ returned         │ launch failed
                    ▼              │ (Back to Intent)   ▼
                discarded          └──────────────  paused
```

`needs-review` is set only by startup reconciliation, when the Intent's
worktree disappeared (or a compensation could not remove it). It cannot be
discarded (nothing there is provably Intent's to delete); **Close this Intent**
(`close`, `POST /flow/:flowId/close`) ends it in the terminal `closed` state
(migration 81; Flows closed before it read `discarded`) WITHOUT releasing
anything: the branch and any surviving worktree stay, the spec's Intent label
becomes `closed` (hidden) and the history says "Left Intent · closed, branch
kept". The state machine (`flow/domain.ts`) is pure; it returns
effects that the use cases execute through ports.

### Start (saga)

1. Insert the `flow_sessions` row (`active`, step `start:ticket`). The partial
   unique index allows one active/paused Intent per conversation.
2. Create the placeholder spec through the non-promoting path:
   `status: in_progress`, `source: 'flow'`, title and description from the
   idea, `metadata.flow = { conversationId, flowId, worktreeId, startedAt,
   state: 'active', chosenMode: 'flow' }`. `POST /flow { intent }` (the
   intent card's Explore) validates the intent in the HTTP adapter, stores it on
   the placeholder (`ticket.intent`) and seeds the first turn with
   `buildIntentSeedBriefing` (the agent block, ≤ 24 KB).
3. Reserve the worktree with `prepareIsolatedWorktree` (branch from the
   ticket; mount `~/.specrails/projects/<slug>/worktrees/<flowId>/ticket-<id>`).
   `flow_sessions` owns it; `rail_worktrees` does not see it.
4. Record the Core session id `flow:<flowId>`. The Core session opens lazily
   on the first Intent turn, with the worktree as cwd.
5. A seeded Intent (an intent or an existing spec) begins by itself: right
   after the `entered` boundary, `startOpeningTurn` (conversation port →
   `startAutomaticTurn`, turn key `flow-opening:<flowId>`, text
   `FLOW_OPENING_TURN_TEXT`) runs one automatic turn so the agent states its
   first step and starts; a free idea without a seed waits for the person.
   The client shows it as "Automatic turn · Entered Intent".

A failure compensates in reverse order (release the worktree, delete the
spec) and marks the Intent `discarded`; when compensation itself fails the row
stays `needs-review`.

### Start from an existing spec

`POST /flow { conversationId, ticketId }` starts an Intent session on a spec the person
already has (Intent and Implement are offered with equal weight for any spec):

- **Doors.** The board's spec context menu and the spec detail header
  (**Explore with the agent**, next to drag-to-rail / **Move to rail**,
  [`StartInIntent`](../../client/src/features/intent/components/StartInIntent.tsx),
  provided by App.tsx through the specs seam `SpecExtensionsContext`: specs
  never import Intent). Both open the entry confirmation first:
  `StartInFlowButton` hosts `IntentEntryCard` in a stacked dialog above the
  spec detail (spec title, intent summary, provider, the repository picker
  only for multi-repository projects, Cancel / "Start exploring"); the menu
  item hands the request to the spec detail with `requestStartInFlowEntry`,
  which opens that dialog on mount. Nothing starts until the person
  confirms; on start the mission comes to the front and a toast ("Exploring
  spec #N on <branch>") offers "Open the Intent mission", which a spec
  already in Intent shows instead of the door. Then
  the mission's `flow-offer` card when the block carries `ticketId` (the agent
  emits it when the person asks to implement an existing spec without naming a
  rail; the card shows "Spec #N · title" and spec-specific hints; Implement
  replies "Let's implement spec #N on a rail." so the agent continues with the
  rail-launch card: **Explore** vs **Delegate** under "How do you want to
  continue?") and the rail-launch card of ONE spec (missions'
  `RailLaunchAlternative` slot: `IntentRailLaunchAlternative` renders
  `IntentEntryCard` in place; starting the Intent dismisses the card). From
  the board the Intent opens in the spec's `origin_conversation_id` mission when
  it can take it (else `flow_already_open` / `conversation_not_pinned` /
  `conversation_not_found` ⇒ a new mission pinned to the project, titled after
  the spec) and the mission panel opens on it. In a project with several Git
  repositories (`flowRepositoryChoice` shows a choice and lists two or more Git
  members) the entry card chooses the repository for the person (the spec's,
  else the project default, see below) and shows it on one line, "Runs in X ·
  Change"; Change opens
  [`IntentRepositoryPicker`](../../client/src/features/intent/components/IntentRepositoryPicker.tsx)
  (Git members of `GET /repositories`, arrow-key radio group), and the pick
  travels as `repositoryId`; Cancel starts nothing.
  Otherwise (one repository, a spec naming exactly one Git member, the list
  failing to load) the card shows no picker and the server triages as below.
  The rail-launch card passes its spec's `ticketTitle` / `ticketRepositoryIds`
  through `RailLaunchAlternative` to the same card.
  [`IntentRepositoryPrompt`](../../client/src/features/intent/components/IntentRepositoryPrompt.tsx)
  (the separate dialog `IntentMissionsBridge` still mounts) is no longer used
  by any door. The Intent branch is `ticketBranchName` (`pr-naming.ts`):
  `kebabTitle` keeps a 48-character budget (`KEBAB_TITLE_MAX_LEN`) and cuts at
  a word boundary, never mid-word (`feat/1-alta-sin-clave-de-api-proyecto`).
- **Eligibility** (before any write; `IntentTickets.inspectExisting`, re-checked
  atomically by `adoptExisting`): the spec exists, is not done/cancelled, is
  not held by another Intent and is on no rail (`spec_on_rail`, or
  `spec_running` when that rail has a live delivery). The client mirrors it
  (`startInFlowBlock`) and disables the action with the reason as tooltip;
  it also needs Intent availability.
- **Saga.** `start` carries `ticketId`: `specOrigin = 'existing'`
  (`flow_sessions.spec_origin`, migration 82) and the first effect is
  `adoptTicket` instead of `createPlaceholderTicket`. The spec keeps its
  `source` and gets `metadata.flow = { …, origin: 'existing', previousStatus }`
  and status `in_progress` (the same "In Intent" label). A spec that targets
  exactly one repository runs there.
- **First turn.** `ticket-created` carries `buildSpecSeedBriefing` (the
  spec's intent first when it has one, then title,
  body with acceptance criteria and Contract Layer, non-goals, open addenda;
  ≤ 24 KB) in the pending briefing, delivered once on the user turn like a
  Back to Intent briefing.
- **Discard / failed start / restart compensation** emit `restoreTicket`
  instead of `deletePlaceholderTicket`: the label goes and `previousStatus`
  comes back (unless the spec moved on). An existing spec is never deleted;
  `deletePlaceholder` also refuses any spec with `origin: 'existing'`.
- **Settlement.** `rewrite-spec` first keeps the spec's current content as
  ONE comment "Original spec before Intent" (`preserveOriginal`, idempotent via
  `metadata.flow.originalCommentId`), then rewrites the spec ENTIRELY from what
  was built (current format + awaited Contract Layer), quoting the original as
  context only. After a successful rewrite the spec's live addenda (open — the
  ones the first turn showed, or added since — or in flight on the hand-off
  run) become `applied` like a completed rail run's (`applyAddenda` →
  `applyFlowSpecAddenda`; an open one records the Intent's delivery id as
  `run_id`). A failed rewrite leaves them untouched; a replay is a no-op. `jira-create` of a spec already linked to an issue enqueues an
  idempotent outbox `update` of THAT issue (`flow:<flowId>:update`,
  `JiraSyncManager.enqueueSpecUpdate`: summary, description, labels,
  priority; note `updated`), never a create; `jira-review` then moves it to the
  status mapped for `on_review`. An unlinked spec keeps create-at-settlement.

### Workspaces and multi-repository projects

A project can be a workspace (a plain folder primary holding several Git
repositories) or list several Git repositories. Intent then runs in ONE Git
member, chosen before any effect (`resolveFlowRepository`, pure domain):

| Request | Result |
| --- | --- |
| Single-repository project | Never triaged; the Intent runs at the project root exactly as before. |
| Explicit `repositoryId` | Must be a listed, available `kind: 'git'` member, else `400 flow_repository_not_git` / `flow_repository_unknown`. Choosing the primary keeps the pre-workspace behaviour. |
| No `repositoryId` | `defaultFlowRepositoryId`: the primary when it is Git, else the repository of the project's last Intent (`IntentRepository.lastRepositoryId`), else the first Git member; none ⇒ `flow_repository_not_git`. Nothing is asked, as Implement never asks (it runs a spec where `repositoryIds` say, else in the primary). |

The mission agent triages it: the `flow-offer` block and a settled
`intent-draft` block carry `repositoryId` (when `project.repositories` lists
more than one Git repository or the primary is a folder; never a folder, never
invented), so Explore from an intent card and an offer start where the agent
placed the work. `IntentEntryCard` never asks: it shows the target on one line
("Runs in X · Change"), chosen from the spec, the agent, else the project
default (`GET …/flow/repository-default`; the first Git member if that answer is
missing), and Change opens the picker of the Git members. "Explore with the agent" from the board, the spec detail
and the rail-launch card shows the same picker inside the same entry card (see
[Start from an existing spec](#start-from-an-existing-spec)).

A non-primary choice is persisted on `flow_sessions.repository_id`
(migration 80; NULL ⇒ primary) and on the placeholder spec
(`repositoryIds: [id]`). Reserve, freeze, diff and release use that member's
checkout, its own integration branch and the per-repository mount root
`~/.specrails/projects/<slug>/worktrees/<repositoryId>/<flowId>/…`
(`isolatedRepositoryTarget`, shared with `prepareIsolatedWorktree`); the
overlay comes from the project's framework surface, as for a multi-repository
rail child. A dev server started inside such an Intent session (MCP `background_start`, or
`POST /background-processes` without `repositoryId`) runs in the Intent worktree,
tagged with the Intent and its repository.

#### One Intent across several repositories

A solution that spans several repositories of the project is built in ONE
Intent. The settled `intent-draft` carries `repositoryIds` (every repository
the solution needs). Explore (the card, MCP `card_decide explore`,
`intent_start` with `options.repositories`, or `POST …/flow` with
`repositoryIds`) starts the Intent in the primary when it is among them (else
in the first), and reserves one worktree per other repository on the SAME
branch name (`companions`, migration 104). The placeholder spec's
`repositoryIds` names them all.

- **On demand:** the agent adds a repository with `specrails_missions`
  `intent_add_repository` (`options.repository`; the in-app agent omits `ref`,
  meaning its own Intent, and is admitted at any level inside its active Intent;
  `POST …/flow/:id/repositories`). The new worktree takes the Intent's branch,
  and the spec's `repositoryIds` follows.
- **Agent context:** the session's cwd stays the Intent's own worktree.
  - The user-turn note lists every worktree (`worktrees=name:"path", …`), the
    shared branch and the launch order.
  - The persona's "Several repositories" section asks for one plan across the
    repositories, one OpenSpec change per repository and tests in each.
  - The policy hook treats every worktree as part of the run
    (`shareRunDirectories` writes `~/.specrails/run-dirs/<projectDir>.json`,
    read as `PolicyFacts.runDirs`).
- **Launch order:** which repositories' pull requests must merge before others
  (A → B: B depends on A; A & B → C). The agent records it with
  `intent_launch_order` (`dependsOn`: repositoryId → the repositories merged
  before it, as `options.dependsOn`; same `ref` rule; `PUT …/flow/:id/launch-order`).
  - It is validated: known repositories only, no cycle (`normalizeLaunchOrder`).
  - It is shown as waves (`A → B & C`), and stored on the Intent
    (`launch_order`, migration 104).
- **Hand-off:** every worktree is frozen on its branch. Each repository's
  OpenSpec change is allowed by the freeze (`keepsIntentChanges`). When that
  repository's run succeeds, settlement archives the change with the bundled
  OpenSpec CLI (`companion-openspec-archive.ts`) before the commit; a change
  that cannot be archived stays active in its PR and is logged.
  - The launch is ONE repository group of exactly those repositories
    (`RequiredFlowWorktree.companions`; the Intent's own repository is named by
    id, even the primary).
  - Each repository's child delivery adopts its own worktree
    (`flowWorktreeForRepository`). Only the Intent's own repository's adoption
    moves the Intent to `handed_off`.
  - The group's execution manifest carries `launchOrder` and
    `openSpecPerRepository`.
- **Pull requests:** each one carries "Part of a multi-repository change". That
  block lists the sibling repositories with their PR links and "Merge after: …"
  (`buildRelatedBlock`).
- **Merge order is enforced:** a group decision that merges locally or
  publishes (`merge-local`, `publish`) refuses a repository whose dependencies
  have not merged (`409 launch_order_blocked`, naming what it waits for).
  - Shipping the whole group runs the repositories in dependency order.
  - `force: true` (the app's "Ship it anyway", MCP `options.force` after the
    person agreed) ships out of order.
  - A merge made directly on GitHub cannot be blocked; the PR body states the
    order.
- **Closing card:** the delivered card lists one PR per repository, with the
  ones it ships after.

### Turns

While the Intent is `active`, `IntentTurnContext.forConversation` returns
`{ cwd, coreSessionId, systemPrompt, policy }` and the mission turn becomes a
Intent turn:

- its own Core session `flow:<flowId>` (cwd is fixed at open, so the
  mission's session stays intact and resumes after the Intent);
- `permissions: 'bypass'`, `tools: { mode: 'default' }` (see
  [Permissions](#permissions)), the same Specrails MCP the mission presents;
- sub-agents follow the mission's project policy: "Allow sub-agents" off (the
  default) keeps them disabled; on, the session runs them natively or, with
  "Run sub-agents with" another provider, Core-delegated
  (`resolveSubagentRuntime`). Native sub-agents run inside the provider
  process (the worktree cwd); Core opens delegated children with the parent
  session's cwd and permissions (`DelegationCoordinator.delegate`), so they
  also write only in the worktree. The sub-agent tools of `specrails_mission`
  act on the Intent session while an Intent session turn ran last. When enabled, the static
  `FLOW_SUBAGENTS_ADDENDUM` (plus the delegation guidance when delegated) is
  appended to the persona: split truly independent work, then integrate and
  verify it. The Intent session has its own projection and bills `flow` (see
  [agent sessions](agent-sessions.md));
- the static Intent persona ([agent-flow-prompt.ts](../../server/modules/missions/runtime/agent-flow-prompt.ts))
  as the session `systemPrompt`, never a file in the worktree, followed by the
  project's effective [agent instructions](../../server/modules/agent-instructions/README.md)
  (its own, else the app-wide ones) when there are any. The repository's own
  CLAUDE.md / AGENTS.md stay the project conventions; when two instructions
  contradict each other the agent names both and asks which to follow; per-turn facts
  (worktree path, branch) ride the user turn. Its **Choices** rule ends every
  reply that offers a choice with the mission's fenced `options` block (2-6
  short, actionable labels; never otherwise), rendered as chips;
- the conversation history is sent once, on the first turn of the Intent
  session; Core's journal keeps the rest;
- mid-turn input is delivered as `delivery: 'steer'`: it reaches the running
  turn at its next tool boundary and nothing is cut. Only an input the person
  explicitly sends with Interrupt (`deliveryMode: 'interrupt'`, accepted only in
  an active Intent and admitted as a steer marked `interrupt`) travels as
  `delivery: 'interrupt'`. Desktop never calls `session.interrupt` first. The
  runner follows the correction's turn and records ONE invocation with the usage
  of both turns. An autonomous mission's Intent session gets a longer
  `backgroundMaxMs` (mission autonomy, default 8 h);
- an Intent turn its provider CLI ended because it could not reach its API
  (Core 5.25 `turn.completed.failure`, or the CLI's words for older Cores) does
  not stop the Intent: the mission waits for the network, holds queued input and
  continues in the same Intent session when the provider answers (an autonomous
  mission by itself, others retry once; `mission-network-wait.ts`, see the
  [missions module](../../server/modules/missions/README.md));
- the provider session reference never overwrites the mission's
  `session_id`; usage is recorded with `surface: 'flow'`.

When the Intent is paused or ended the port returns null and turns are normal
read-only mission turns again.

### Lean orchestration

Evidence from a long Intent session (thousands of requests at ~210k tokens of
context each, dozens of auto-compactions, the orchestrator running worker loops
and reading hundreds of screenshots, every sub-agent inheriting the strongest
model in one shared worktree, busy-wait commands, unrelated MCP servers loaded)
shaped the persona and four platform capabilities. Everything is stack-neutral
and zero-config: nothing changes for the person by default.

**Persona** ([agent-flow-prompt.ts](../../server/modules/missions/runtime/agent-flow-prompt.ts)):
13,178 → 9,524 characters (9,790 → 9,980 with parallel plan steps, the helper
marker and the App-language rule: every visible message, short progress notes
too, in the App language the turn names) (with the sub-agent addendum 13,854 → 10,767; a
test pins the budget and the bytes). The agent plans, delegates and judges
(no long test/capture loops of its own, no redoing a verifier's work); never
busy-waits (background runs and completion notices); runs heavy runtime
commands one at a time (a run slot, when Specrails provides one, is optional);
uses ONE downscaled contact sheet for visual checks, only when the project
renders visual output; asks through decision cards (`options`) and starts the
independent work first; keeps `.specrails/intent-handoff.md` current at every
plan-step boundary (plan state, decisions, files touched, open questions) so a
renewed session resumes cleanly; delegates once its context passes about half
of the window. Mobile and Tapflow guidance moved to the on-demand v2 guide
topic `mobile-apps` (`specrails_system(help, topic)`). The sub-agent addendum
delegates by role and isolates parallel writers: disjoint files, or Claude's
`isolation: "worktree"` with the diff integrated by `git apply` (an isolated
copy starts from the last commit, without the Intent's uncommitted work).

**Turn note.** `intentTurnNote` (`flow-turn-context.ts`) carries only the
Intent's own facts and a short plan reminder (696 → 472 characters on a typical
Intent prefix; the `App language` note of both surfaces adds that replies follow
the language of the person's message, the App language only when unclear), so
the header repeats the same bytes on every turn. The telemetry line,
`buildTurnTelemetryLine` (agent-sessions public API), is separate: the
mission's billed cost (one indexed sum over its `agent_invocations` rows,
`missionBilled`), the Intent session's own context share (with "over half:
delegate") and live sub-agents, rounded (cost to the cent below $1, a tenth
below $10, else whole dollars; context down to a multiple of 5%). A new turn has
no elapsed time yet, so `turnStartedAt` is left out. The missions turn builder
(`agent-chat-manager.ts`) puts it last in Desktop's part of the user turn, right
before the person's message; the project snapshot rides only when the session
does not hold it already ([prompt caching](prompt-caching.md)).

### Helper roles

[Agent roles](../../server/modules/agent-roles/README.md) materialise
Desktop-owned helper agents into the Intent worktree(s) right before each turn
(`IntentTurnContext` binding `prepareTurn`, composed in `server/index.ts`):
`custom-sr-builder` (implements a brief), `custom-sr-verifier` (checks without
editing: tests, one contact sheet for visual output; verdict and evidence
paths), `custom-sr-runner` (runs given commands, short summary per command).
The files are overlay-owned (`writeGeneratedOverlayFiles`), so they never
reach the delivery or the Intent diff; the handoff note is seeded the same way
(written once, kept by the agent).

The mission picker keeps governing the main agent. Each helper resolves:
mission switch "Use the mission model for everything" > the mission's per-role
override > the project setting `agentRoles` (Project settings ▸ Sub-agents ▸
Helpers and MCP servers, collapsed) > the app routing `roleRouting` (App
settings ▸ Advanced; `inherit` by default = today's behaviour; `tiered` = the
verifier and the runner on cheaper tiers of the SAME provider, never above the
mission's model or effort; another provider only through "Run sub-agents
with"). The mission shows a Helpers chip next to the model picker only when a
helper differs from the mission selection. MCP v2: `specrails_settings`
section `agent_roles` (app and project), `specrails_missions(update,
options.roles)` and `get` (`helpers` when they differ; `fields: ["roles"]`
always). `tiered` stays off by default until benchmarks confirm quality.

Providers, through `ProviderAdapter.sessionRoles`: Claude reads
`.claude/agents/<name>.md` (frontmatter `model`, `effort`, `disallowedTools`;
Claude Code 2.1.337). Codex has native multi-agent sub-agents and standalone
custom agents in `.codex/agents/<name>.toml` (`name`, `description`,
`developer_instructions`, `model`, `model_reasoning_effort`; the role-file
loader is present in codex-cli 0.171.0; Core already sets the default
sub-agent model and effort). Not yet verified live under Core's app-server:
Codex may load project agent files only for a trusted project, and Core's
`features.multi_agent=false` removes sub-agents when "Allow sub-agents" is
off. Gemini and Kimi declare no session roles: their sessions get the handoff
note and brief a general sub-agent. A `CLAUDE_CODE_SUBAGENT_MODEL` set by
"Run sub-agents with" (native) overrides the role files' model, as the person
asked.

**Busy-wait steering** ([agent policy](../../server/modules/agent-policy/README.md)):
each Intent worktree is marked interactive (`markInteractiveRunDirectory`), so
the PreToolUse hook turns back a foreground Bash call that busy-waits
(`while`/`until` loops that sleep, process polling with sleep, `for` loops
sleeping 5 s or more, single sleeps of 60 s or more) with agent-facing advice
to run it in the background; `run_in_background: true` passes. No marker, no
mission row, no audit entry: the person never sees it. Headless rails are
never marked (a foreground wait is their only way to wait). Codex sessions do
not get the hook yet (Claude only).

**MCP servers per project**: the project setting `agentMcpServers`
(`{ mode: 'app' }` by default, or `{ mode: 'only', names }`) narrows the
person's own user-level servers and connectors a mission or Intent session
loads (`connectorTurnPlan(..., { only })`, `MissionConnectors.planFor(...,
{ projectId })`); Specrails' own server, External MCP servers and plugins are
never removed. MCP v2: `specrails_settings` section `agent_mcp` (lists the
detected names). Wiring: the turn's connector plan carries the mission's
`pinned_project_id` in both Core prepare paths (`mission-core-sessions.ts`
`applyConnectors`, mission and Intent) and the legacy switches
(`agent-chat-manager.ts` `applyConnectorSwitches` → `planForCached`). Claude account connectors
(`claude.ai …`) are denied through the mission cwd's deny file; Intent
worktrees do not carry that file yet.

### The pre-hand-off

Intent → Spec finds what is wrong with the work one correction round at a time,
with an agent that was not there when it was written. The pre-hand-off runs the
hand-off's own first verification before it, on the work as it is, so the agent
that wrote the code fixes what fails while it still has the context.

- **What runs.** One delegated step with role `preflight`
  ([delegation](../../server/modules/delegation/README.md)): a snapshot of the
  Intent worktree and a run of the unlisted loop `factory:pre-hand-off`
  (`loop-spec-sync-recipe.ts`). Its `check` node is the hand-off's first
  `verify`, same commands (`configured`), same setup. No model, no review, no
  delivery. Every end is a success of the run; the end reached is the verdict
  (`ready`, `checks-failed`, `checks-blocked`).
- **When.** Never per turn. The session's agent runs it once, when everything
  the user asked for is done and before it says so; it is told not to run one
  for an intermediate step, since the passes in between are Specrails' own
  checkpoints (below) and the two must not pay for the same stretch of work
  (`FLOW_PRE_HAND_OFF_ADDENDUM`: `specrails_mission(step_delegate,
  options.role: "preflight")`, `specrails_wait`, then `step_get`, whose `notes`
  say which commands fail and why). The person runs it from the Scribe pill or
  the hand-off card. One at a time per Intent (`already_running`).
- **The review (off by default).** A setting of the scribe itself:
  `agentRoles: { scribe: { review: true } }` (Project settings ▸ Sub-agents ▸
  Helpers, under the Scribe; MCP `specrails_settings` section `agent_roles`; a
  mission with `specrails_missions(update, options.roles)`). With it on, a
  pre-hand-off somebody asked for (never a checkpoint) ends
  with a review by Core's `reviewer` role, once the change was derived, the
  host traces a tagged test to every requirement and the checks pass
  (`review-gate`, `PRE_REVIEW_GATE_EXPR`): it reads the code and its tests for
  what the hand-off's own review would reject, a tagged test that does not
  demonstrate its requirement above all. What it finds is a note
  (`preHandOffReviewOf`, `status.review`, the pill's Review section, the agent's
  notes), never the verdict of the checks. The hand-off's review stays
  independent and runs as always. It is complete by construction: it returns
  one line for EVERY added or modified requirement (`PRE_REVIEW_SCHEMA`,
  `requirements`), demonstrated or not by its tagged test, instead of a free
  list of what stood out, which gave each new reviewer a different handful. The
  bar itself (a tagged test fails when the behaviour is removed) is stated to
  the agent before it writes the tests (`FLOW_SCRIBE_ADDENDUM`). It must converge: one complete review and
  one re-review per Intent (`PRE_REVIEW_LIMIT`); the second is given the first
  one's issues and only verifies them, and later pre-hand-offs run none. A
  fresh complete review each time found a different list every time in a real
  session (6, then 3 others, then 3 others) and the agent kept re-running. It is
  off by default because of what was measured: it made the tests better (8 weak
  ones rewritten in one session) and cost about two dollars, and the hand-off
  after it still needed two rounds for defects in the code no test covered. The
  agent's instructions for it (`FLOW_PRE_HAND_OFF_REVIEW_ADDENDUM`) ride only
  when it is on.
- **Checkpoints.** A long session is not left unchecked until the agent calls
  it finished. When a turn of an active Intent ends, Specrails starts a
  pre-hand-off by itself (`checkpoint` in `createSpecSync`, step name
  `Checkpoint`) if none is open, the last one started more than
  `CHECKPOINT_MIN_INTERVAL_MS` (10 minutes) ago, and the Intent's diff moved by
  `CHECKPOINT_MIN_LINES` (200) changed lines or `CHECKPOINT_MIN_FILES` (6)
  changed files since the last one started. The agent is not told and waits for
  nothing: the notes go to the Scribe pill. A pre-hand-off somebody asks for
  supersedes a checkpoint still running, so the agent never reads the verdict
  of an older state of its work.
- **Setting.** `preHandOffCheck` in the app's delegation settings (on by
  default; MCP `specrails_settings` section `delegation`): off, the agent is
  not told to run it and no checkpoint starts; the person still can.
- **The Hand off control** waits while a pre-hand-off somebody asked for is
  running (`requestedCheckRunning`): the agent is about to read what it finds
  and fix it, and a hand-off would cancel it and deliver work its author is
  still checking. The control says why and offers "Hand off anyway". A
  checkpoint never holds it. This is the app's own courtesy: the hand-off
  itself (HTTP, MCP `intent_hand_off`) still gives up whatever is running.
- **The hand-off card** always says where the checks stand, "not run on this
  work yet" included, with a way to run them first. Handing off without one is
  allowed: the hand-off then finds what fails itself.
- **What it does not see.** Only the project's configured checks, unless the
  scribe is on: a check the deriver proposes for this change (an end-to-end
  suite the project never configured) exists only once the change is derived.
  A project that wants a suite checked before every hand-off configures it.

### The living spec (the scribe)

On from the start of every Intent. A project turns it off with
`agentRoles: { scribe: { enabled: false } }` (Project settings ▸ Sub-agents ▸
Helpers; MCP `specrails_settings` section `agent_roles`), a mission with
`specrails_missions(update, options.roles)`. It needs no sub-agents and no
provider feature: Specrails runs it. On a Core without `deriveAdopt` it does
nothing and the pre-hand-off runs the configured checks alone.

With it on, the pre-hand-off first brings the Intent's OpenSpec change up to
date (Core's own `derive-change` with `adopt`, one repair round, a static
`requirement-trace`), and then runs the configured checks **and the ones that
derivation proposed**, exactly the plan the hand-off will run. The change is
integrated back into the Intent worktree at a safe point. The hand-off then
adopts it instead of deriving it from the whole diff.

- **Exact, not guessed.** Each derivation leaves Core's content record of the
  change (the digest of every changed file). The next one, and the hand-off,
  read only what moved; when nothing moved and the artifacts pass Core's
  checks, no model is asked. The record lives beside the runs of the project's
  state root; for a project whose state lives in its own checkout it is carried
  between the Intent worktree and each step's (`carryDerivationRecords`).
- **Health.** What the change still misses (`specHealthOf`): requirements with
  no tagged test, test tags that name no requirement, decisions the design does
  not record, changed files it does not explain.
- **Cost.** One derivation per pre-hand-off (measured at about $0.40–0.55 and
  65–100 s on small changes, whatever the increment). A sync per turn was built
  and measured first and cost more than it saved; nothing runs per turn now.
- **In the hand-off.** A change the run adopts as it stood already has its ids, so
  the session could tag its tests against them: the first round then asks the
  host's trace before the tag step, and skips that step when every requirement
  has a tagged test (`tag-adopted`, `FLOW_TAGS_MAY_STAND_EXPR`). The same holds
  when the change was only brought up to date and no changed file moved since
  (the agent stated a decision after its last pre-hand-off): the ids the tests
  cite are still there, and the trace sends the round to the tag step if that
  update added a requirement with no test.
- **A sync alone.** `specrails_missions(update, options.syncSpec: true)` and
  `step_delegate` role `scribe` still run `factory:spec-sync` (derive and trace,
  no checks) on request.

The agent never writes the change (`FLOW_SCRIBE_ADDENDUM`): it writes and tags
the tests the notes say are missing, and runs the pre-hand-off again.

### The Scribe pill

Everything Specrails notes about an Intent before its hand-off lives outside
the conversation, in the pill on the Intent strip (`IntentSpecPill`):

- the last pre-hand-off: each command, whether it passed, how long it took and
  the lines that say why it failed; whether the files are still the ones it
  checked (`current`);
- the spec: its state and each thing it misses, by id;
- the history of pre-hand-offs and syncs with their duration and cost;
- **Run the pre-hand-off** and **Pass the notes to the agent**.

For a multi-repository Intent the panel is grouped by repository
(`specByRepository`): each has its own block with its commands, a line when no
check covers it, and its unexplained files. The status names the Intent's
repositories (`repositories`), each command carries the repository it ran in and
`checks.uncovered` lists the ones no check covers. One repository: no headings.

Nothing of it enters the agent's context by itself: no turn note carries it.
The agent reads it in the answer to its own pre-hand-off, or when the person
passes it on (one message in the conversation, `tellAgent`). The hand-off card
shows the same in two lines (`IntentSpecLine`).

Surfaces: `GET /api/projects/:id/flow/:flowId/spec` (`?fresh=1` compares the
tree with the one last checked), `POST …/pre-hand-off`, `POST …/spec-sync`,
`POST …/spec/tell-agent` (`project-spec-sync-http.ts`); the `flow.spec`
WebSocket message; MCP `specrails_missions(intent_get)` → `livingSpec`, and
`update` with `options.preHandOff`, `options.syncSpec` or `options.tellAgent`.
Both kinds of run are delegated steps, so `step_get`, `step_stop` and
`specrails_wait` work on them. Rules: `createSpecSync` in
`project-context-delegation.ts`; results are read from the run when its
worktree is released and kept in the project database (`queue_state`).

**Several repositories.** A multi-repository Intent is covered whole: each of
its other repositories is snapshotted with the Intent's own, gets its own step
worktree on the same branch name, and the run is launched across all of them
with the execution manifest its hand-off uses (`stepExecutionManifest`), each
measured against the Intent's base there. Each repository's result is committed
on its own branch and integrated into its own working tree
(`integrateAcrossRepositories`). A repository with no check the run can execute
ends the pre-hand-off `blocked`, as it would the hand-off. Only the steps
Specrails runs itself span repositories; an orchestrator's own delegated step
still works in the Intent's own working tree alone.

A hand-off gives up a pre-hand-off or a sync still running (`stopSpecSync`); it
never waits for one. Refusals (`reason`): `intent_not_active`,
`not_an_intent`, `core_unsupported`, `already_running`, and for a checkpoint
only `checkpoints_off`, `too_soon`, `not_enough_change`.

### Session renewal

Long Intent sessions re-read their whole context on every request, so cost
grows with the tokens carried, not only with the window. Desktop renews the
Intent's agent session at a plan-step boundary once its context is past a
threshold, and the work continues from a handoff in a fresh session of the
SAME Intent (flowId, worktree and branch unchanged). Desktop decides when and
what the handoff carries (it owns the plan, the cards and the steps); Core
measures the context and owns the session lifecycle. Zero-config: on for
Intent, off for plain missions.

| Step | Where |
| --- | --- |
| Measure | `turn.closed` carries Core's `context`; the projection records it per (conversation, Core session) in `agent_session_cursors.context_json` (desktop migration 50), and an Intent user turn records it too (`persistSession`). Each generation starts unmeasured. |
| Boundary | `publishMissionPlan` emits `onStepCompleted` when a step moves to completed (the agent's task list or `specrails_mission plan`). |
| Decide | `decideRenewal` (agent-sessions, pure): `none`, `pending` or `renew`. Requested at a boundary past `atPercent` of the window OR `atTokens`; a forced request ignores both. |
| Safe point | `SessionRenewalCoordinator` (`missions/runtime/session-renewal.ts`) holds a pending renewal and re-checks it when a turn settles, when the session reports idle, on every supervisor pass and when a delegated step settles (`recheck(id, 'step-settled')`). It runs only with no live turn, no turn the agent runs on its own, no queued input and no live sub-agents. Meanwhile the `specrails_mission plan` reply tells the agent to update `.specrails/intent-handoff.md` and end its turn. |
| Renew | `renewSessionWithSummary(id, { target: 'intent', seed, reason })` reserves the conversation, notes the newest message (`coversThrough`), builds the `session-handoff` row (plan v2 with each step's id, effective status (`[x]` done, `[>]` in progress, `[~]` its helpers finished, verify it, `[!]` blocked, `[ ]` pending) and helpers; the next step and the other steps in progress, to verify or blocked; the files changed against the base from `IntentTurnContext.handoff`, and the agent's handoff note; a written session summary when the note was never written) and renews the session. **Core 5.24** (`sessionFreshProvider` in `initialize`): it posts the row (`providerSession: 'fresh'`, dedupe `session-handoff:<session>@<coversThrough>`) and sends `session.update { providerSession: 'fresh' }` to the SAME Core session (`MissionCoreSessions.freshProviderSession`); Core applies it at its own safe point (see Race). **Older Cores**: it checks the agent's own turn, live sub-agents and Core's `session.snapshot` once more (`SESSION_LIVE` keeps it pending), posts the row (dedupe `session-handoff:<old session>`) and moves the Intent to a new Core session through `_renewFlowTurn` (`IntentService.renewSession`). |
| Continue | `buildSessionSeedBlock(..., { handoff: true })` treats the row as the summary marker: the session's next Desktop turn receives the handoff, then the messages after `coversThrough` (also those projected while the handoff was written), and nothing before it. One automatic turn ("Continued in a fresh session"; key `session-renewal:<new session>`, or `session-renewal:<row id>` in place) picks up the next step. |

Settings: `sessionRenewal { mode: off|step-boundary, atPercent: 60, atTokens:
200000, resumeWith: handoff|history }`, app value (App settings ▸ Advanced,
`PUT /api/settings`) with a per-project override (Project settings ▸
Sub-agents, collapsed; `config.session_renewal`). Visible: the WS event
`agent_session_renewal` (`pending` with `waitsOn`, `renewing`, `renewed` with
`mode: fresh-provider|new-session`, `cancelled`, `failed`), one quiet
"Continued in a fresh session" line in the history (expands to the handoff,
never unread), `GET/POST /api/agent/conversations/:id/session/renewal` (GET
also answers `resume`, see [Pause, resume, discard](#pause-resume-discard)).
MCP v2: `intent_get` shows `session` (context, generation, pending renewal and
what it waits on, `resumeWith`, `last.inPlace`), `specrails_missions(session_renew)`
forces one (now when safe, else at the next safe point),
`specrails_settings(section: "sessions")`. "Start fresh with a summary" in
Intent renews the Intent's session the same way (no automatic turn) instead of
refusing.

Generation: one per Core session of the Intent plus one per renewal in place
(counted from the `providerSession: 'fresh'` rows). A renewal in place clears
the session's context measurement (when Core answers `applied`, or when the
projection sees `session.updated` applied for `providerSession`), so the next
step boundary never reads the old provider session's context.

Seed of a renewal in place. `sessionFreshProvider: 1` includes `freshSeed`:
the same update carries the seed block (the handoff and the messages after
`coversThrough`; the projection is settled from Core's journal first, so a turn
that just ended is in it). Core prefixes it to the first input of the fresh
provider session whatever starts it (a host input, or a turn Core starts with
delegated sub-agent results), journals `notice.seed { inputId, chars }`
(recorded on the renewal as `last.seed`, diagnostics only) and keeps it across a
host restart, so Desktop's own turns carry no seed. Core holds every send while
the request is pending and delivers them in order to the fresh session. When it
applies, Core journals `session.updated` applied (Desktop clears that session's
measured context; Desktop keeps no provider ref for Intent sessions, Core clears
its own), retires the process with `fresh_session` (no automatic continuation)
and the next turn reports a new `session.provider-ref` with usage from zero.

The renewal waits for Core's terminal outcome. `applied` at once: renewed. `deferred`:
the coordinator keeps it as renewing (no other renewal, `force` answers
`renewal-applying`) until the terminal `session.updated` (`freshOutcome`):
`applied` or `superseded` announce it renewed, `dropped` (the session closed
first) failed (`FRESH_SESSION_DROPPED`). `last.outcome` records it.

Race: a sub-agent result can make Core start a turn between Desktop's safe-point
check and the renewal. With Core 5.24 nothing is cut or lost: the handoff row is
posted first, Core answers `deferred` and lets that turn finish in the old
provider session, then applies the fresh one. Desktop queues the automatic turn
while the agent's own turn runs. What the old session said after the seed was
written (up to the newest message when Core applied the request) rides the next
Desktop turn once (`buildSeedCatchUpBlock`, `_freshCatchUp`); a request that
never applies (`superseded`, `dropped`) falls back to Desktop seeding its next
turn. With an older Core the close path keeps
its last-moment check: a turn starting in that instant is cut by the close and
its input settles through the projection. Desktop gates strictly on the
capability (an older Core rejects the field); a failed update removes the row
and changes nothing (`RENEWAL_FAILED`).

### Delegated steps

The Intent agent can hand a step of its plan that runs apart (its own files, a
self-contained brief) to Specrails instead of a native sub-agent:
`specrails_mission` action `step_delegate` (`step`, `brief`, `options`: `role`,
`files`, `verify`, `budgetUsd`, `needs`, `integrate`) answers
`step:<project>/<id>`, and the agent waits on it with `specrails_wait` (it
settles once integrated, in conflicts, failed, stopped or held on its budget).
Owner: [delegation module](../../server/modules/delegation/README.md). It is
provider-agnostic (Claude and Codex through the provider contract; for Codex the
first way to edit in parallel), zero-config (`specrails_settings` section
`delegation`: `maxConcurrentSteps` 3 per Intent, `defaultBudgetUsd` none = the
project run cap, `autoIntegrate` on) and needs no Core change: each step is a
`factory:delegated-step` loop run.

- **Isolation.** The step works in its own worktree on `sr/<slug>/step-<id>`,
  cut from a snapshot of the Intent worktree (uncommitted and untracked work
  included, the overlay left out) taken with a temporary index: the Intent's
  HEAD, branch and index never move. The machine and project run limits apply
  on top of `maxConcurrentSteps`; the time a run waited for a slot is reported.
- **Run.** The builder helper implements the brief, then the project's
  configured checks (`verify: "configured"`) or a read-only verifier (the
  brief's commands, else the nearest tests) check it, with one fix round. The
  helpers run on the engines [helper roles](#helper-roles) resolve for the
  mission; the step budget is the run's soft cap.
- **Integration.** Into the Intent worktree with a three-way merge
  (`git merge-tree`, else `git apply --check`), applied with `git apply` to the
  working tree only, at a safe point: no live sub-agent and the agent idle or
  waiting in `specrails_wait`. A conflict is never forced: the step stops in
  `conflicts` with the files, and `step_integrate` with `theirs` or `markers`, or
  `step_retry` on the current work, resolves it. Integration is idempotent
  (`already_merged`).
- **Lifecycle.** Pause and discard run the `stopDelegatedSteps` effect (best
  effort, after `stopProcesses`); a hand-off is refused with
  `409 flow_steps_running` while a step is open. After a restart, a step being
  prepared fails with nothing spent, an ended run settles, a running one is
  tracked again through loop recovery, and an interrupted integration runs
  again.
- **Session renewal.** Steps are not the session's live work: a renewal never
  waits for them, they continue in the fresh session, and its handoff lists
  the open ones with their refs. A step that settles re-checks a pending
  renewal (`recheck(id, 'step-settled')`). The integration safe point reads the
  current session only.
- **Visibility.** The step's result carries the summary, the verification
  outcome, files and diffstat, the cost per helper role, the slot wait and the
  integration outcome. The person sees it quietly on its plan step in the Plan
  pill (linked by its `step`: a marker, a number, an id or the text; the plan
  step moves to in progress, review or blocked with it) and its run in Activity; `specrails_runs` lists and steers the run
  (`delegatedStep`). The persona has one line: prefer delegated steps for edits
  that can run apart, especially on Codex, and keep the sub-agent tool for
  quick lookups.

### Permissions

An Intent session runs with the same permission level as a rail's write roles:
`FLOW_SESSION_BOUNDARY` is `permissions: 'bypass'`, which Core's drivers map
to Claude `--dangerously-skip-permissions` and Codex
`--sandbox danger-full-access`. Rails pick the same level for every provider
(Core's CLI executor); no adapter declares a narrower write-role mapping.

The previous `workspace-write` boundary mapped Claude to
`--permission-mode acceptEdits`: every shell command then waited for an
interactive approval that a headless Core session cannot get, so the agent
could not run the typecheck, the tests, an install or the app. That was the
"you can't run or preview the app while in Intent" report.

Containment is the same as a rail's, not an operating-system sandbox:

- the session cwd is the Intent worktree (fixed when the Core session opens;
  delegated sub-agents inherit it);
- the static persona forbids editing, creating or deleting anything outside
  the worktree, switching branches, rewriting history and pushing;
- the worktree has its own branch, and Intent commits and delivers only that
  worktree (hand-off freeze), so the main checkout is not involved;
- long-lived processes go through Specrails background processes (below),
  which are confined to the worktree and stopped with the Intent.

A command the agent runs can technically reach outside the worktree, as in
a rail. Normal (non-Intent) mission turns keep their read-only boundary
([read-only missions](mission-read-only-policy.md)).

### Running the app

The persona tells the agent to verify its work with its own shell
(typecheck, tests) and to run every long-lived process (dev server, watcher)
through `specrails_system(background, op:"start", options:{command, confirmed:true})`, never from its shell. It offers it
first with the option chips **Start the app** / **Start and expose on the
local network** / **Not now**. LAN exposure follows the operator rule: the
framework's own host flag and a warning that anyone on that network can reach
the app. Once the app is listening it gives the `appUrls` (local, then
network) as links.

Background `start` resolves the conversation's ACTIVE Intent through the
project's Intent use cases (`ProjectContext.flow.getByConversation`, bound at
composition; the authenticated capability supplies the conversation). Inside
an active Intent:

- the process runs in the Intent worktree (`cwd` may only name a folder inside
  it; `repositoryId` is ignored) and carries `flowId`;
- the project's busy guard (a running job or loop) does not apply: the
  worktree is isolated from the checkout those runs use;
- the call is admitted below the Autonomous level when the user confirmed it
  (`confirmed: true` after picking a start chip). Entering Intent already
  granted write and execution in that worktree, so asking for Autonomous
  would only push the agent back to a raw shell. `op:"kill"` is admitted
  the same way for a process tagged with that Intent. The exception is the
  `background` action's `tierException` (`server/mcp/v2/tools/system.ts`, which
  reuses the v1 `flowBackgroundException` of `server/mcp/tools/background.ts`),
  consulted only for in-app agent turns; external MCP clients cannot start a
  background process and keep the Settings ▸ MCP tiers.
  Outside an active Intent, or without confirmation, the ladder applies as before.

**The plan.** The persona's "Your plan and handoff" section has the agent keep its
plan of work visible and current while work runs in parallel: several steps may be
`in_progress` at once, a step is `completed` only once verified, `blocked` is
allowed, and every helper's description (a sub-agent, or a delegated step's
`step`) starts with its step marker (`[step 3]`, any language, or `[<id>]`).
Specrails overlays live facts on the agent's statuses (a linked helper running →
in progress, its helpers done → `review`, a stuck delegated step → `blocked`; the
agent's `completed` wins), publishes them as `source: specrails` and reminds a
working agent whose plan went stale (10 min without a change, a helper on a
pending step, a step left in review 5 min): one note at the next tool boundary,
at most every 15 min, tunable per mission (Advanced; MCP `options.autonomy`
`planNudge`, `planStaleMinutes`). Model, links and the reminder:
[missions README](../../server/modules/missions/README.md#the-mission-plan-v2-parallel-work-kept-accurate).
The agent's own task list is mirrored live from
the turn's tool calls (`planFromTodoCall`): Claude's `TaskCreate`/`TaskUpdate`
(one task per call, folded per mission; the create result names the task id the
updates use; a create after a finished list starts a new plan), its older
`TodoWrite`, and Codex's `update_plan` on each of its paths: Core sessions and
the Desktop app-server session (`codex-live-session.ts`) report
`turn/plan/updated` as an `update_plan` tool call; `codex exec --json` reports
its `todo_list` item (started / updated / completed, done or not, the first
unfinished step in progress). Other providers call `specrails_mission` action `plan`
(its own mission only; optional `id`, statuses `pending`, `in_progress`,
`completed`, `blocked`). Codex's `update_plan` allows one step in progress; the
overlay shows its parallel helpers anyway. A call seen on both the Core projector and the legacy
event stream is applied once (keyed by tool-use id). Each turn's user message
carries the still-open effective plan (`missionPlanNote`: numbered steps, live
helpers, review and blocked), so the agent resumes it as the person sees it. Outside Intent (no native task list: mission agents work
through Specrails MCP tools) each turn asks for `specrails_mission(plan)` before
the first step and again as each step starts and ends; the action's reply names
the next step and says when one call closed several steps at once. The plan is a silent `mission-plan` system row
(server/modules/missions/runtime/mission-plan.ts) shown in the composer's Plan
pill (`MissionPlanPill`: several steps in progress, review and blocked, a quiet chip per
helper) and readable with `specrails_missions(get)` (the open plan; `fields:["plan"]`
every step) and `intent_get`, both with `source`, the helpers per step and `stale`
(OpenSpec changes `add-mission-plan`, `mirror-agent-task-lists-in-mission-plan`).

**A mobile app on a device.** When the user asks to run the iOS or Android
app, the persona's "Running a mobile app on a device" section sends the agent
to `specrails_integrations` action `mobile_test` with
`options.target: "mission"`: the server builds the Intent worktree with the built-in Test in Mobile Device loop
and opens it on a Tapflow device inside Specrails (never `xcodebuild`,
`gradlew` or an emulator from the agent's shell). The mission comes from the
agent's capability; the action's `tierException` admits it at any level inside
the agent's own active Intent; `mobile_tests`, `mobile_reload`, `mobile_device`,
`mobile_flow_save`, `mobile_flow_delete` and `mobile_flows_run` are admitted the
same way. The agent waits with `specrails_wait(until)` on the returned run ref
and reads `specrails_integrations(mobile_status)`. The run shows in the mission's Processes (an
observed entry with the build and Tapflow's log) and its device in the
mission's Resources (server/modules/tapflow/README.md).

**App flows.** The persona's "App flows (Tapflow)" section tells the agent that
flows are Tapflow YAML in `.tapflow/flows/<name>.yaml` of the Intent worktree
(they travel with the delivery): it lists them (`specrails_integrations(mobile_flows)`)
before writing, saves by name with a description (`mobile_flow_save`, validated by
Tapflow's parser; the same name overwrites), deletes obsolete ones
(`mobile_flow_delete`) and runs them only when asked (`mobile_flows_run`, on the latest
launched build). The composer's Flows pill lists them when there are any
(OpenSpec change `add-mobile-flows`).

The `stopProcesses` effect runs first on pause, discard and hand-off
(`IntentProcesses.stop` → `stopBackgroundProcessesForFlow`, which requests stop
and waits up to 4 s for exit) because the worktree is about to be frozen,
removed or handed to a rail. It is best effort: a failure is logged and never
blocks the user's decision. Processes never survive a restart (their history
is marked `interrupted`), so startup reconciliation needs no extra step.

### Pause, resume, discard

Pause stops the Intent's apps, closes the Core session (stopping a running
Intent turn) and labels the spec `paused`. A closed Core session never takes
another turn, so resume (also after Back to Intent and after a restart) opens a
NEW session `flow:<flowId>:<generation>` lazily, of the SAME Intent (flowId,
worktree and branch unchanged). Its first turn carries (with any pending return
briefing):

- **the handoff** (`resumeWith: handoff`, the default). Right after the pause
  closes the session, still inside the Intent's serialization (a resume cannot
  start before it), `IntentConversation.postResumeHandoff` (`when: 'pause'`)
  asks `SessionRenewalCoordinator.postResumeHandoff` for a `session-handoff`
  row with reason `pause`, built without an AI call: the plan with statuses and
  the next step, the files changed (git status + diffstat against the base,
  every repository), the agent's `.specrails/intent-handoff.md`, the open
  questions (the spec intent's unanswered ones, `intentOpenQuestions`, and a
  decision the person has not answered yet) and the last exchange (the
  person's message, the end of the agent's reply). `resumeSession` asks again
  with `when: 'resume'` before opening the new session: nothing is posted when
  the newest handoff still covers the conversation (no person or agent message
  after it), otherwise one is built now (after a restart or Back to Intent no
  pause posted one; mission turns while it was paused make it stale). The
  seed is that handoff (marked as data) plus the messages after it, instead of
  the conversation history. Measured on a realistic fixture (30 exchanges with
  code, plan rows and boundaries; `session-resume-handoff.test.ts`): history
  seed 16,387 characters (~4.1k tokens, the 12 newest messages capped at 17k),
  handoff seed 3,072 (~0.8k tokens), 81% less, and it carries the plan, files
  and decisions the 12 newest messages often miss.
- **the conversation history**, as before, when there is no handoff: the agent
  never wrote its note (a renewal would write a summary; a pause makes no AI
  call), anything failed (best effort, it never blocks the pause or the
  resume), or `resumeWith: history`. The setting also makes the seed ignore
  pause and resume handoffs as markers; renewal handoffs still seed.

The line in the history reads "Handoff saved for when the Intent resumes".
`GET /conversations/:id/session/renewal` answers `resume { with, handoff }`;
MCP v2 `intent_get` of a paused Intent shows `resume` (`with`, and the current
`handoff`: when, why, size). A turn also renews the session when the conversation switched provider
(a Core session is bound to the driver it was opened with) and, if Core still
answers "session … is closed", reopens and retries once instead of failing
(`IntentService.renewSession`, `MissionCoreSessions.flowSessionUsable`).
Projection and accounting follow each session id. Discard stops the apps, closes the
session, removes the Intent-owned worktree and branch and deletes the
placeholder spec. Discard after a hand-off is illegal.

### Hand-off

`POST /flow/:flowId/hand-off { railIndex, loopId?… }`:

1. Stop the Intent's apps and close the session; step `handoff:freeze`.
2. Commit the worktree (overlay and warm `node_modules` excluded) and record
   the frozen HEAD; step `handoff:launch`. The commit lands on the Intent's
   branch (`ensureIntentBranch`): a HEAD an agent command left detached at or
   ahead of the branch tip is reattached by fast-forwarding the branch (refs
   only, no file changes); a detached HEAD that does not contain the branch,
   another branch, or a branch another worktree holds is refused
   (`flow_freeze_failed`) instead of committing where the launch cannot adopt it.
   The Intent agent is also told never to move HEAD (`checkout`, `switch`,
   `reset`, `stash`, `commit`, `merge`, `rebase`).
3. Assign the spec to the free rail and call the rails launch route over
   loopback with `flowId` (the single launch authority keeps every guard).
4. The launch passes `requiredFlowWorktree` to `launchIsolatedRail`, which
   reuses the exact mount (`reuseBranchWorktree: true`, `fresh: false`) and
   verifies path, branch and `HEAD == headSha` (else
   `IntentWorktreeMismatchError`, 409). Ownership becomes `adopted` (released
   like `created` once the rail owns it, never removed by an allocation
   rollback). The `rail_worktrees` row and `flow_sessions.state = handed_off`
   commit in one transaction; a rollback after adoption returns ownership.
5. Any failure before that commit reverts the Intent to `paused`.

Before step 1, a hand-off with nothing built (no file differs from the base in
any repository) is refused with `409 flow_nothing_to_hand_off`: Intent → Spec
describes a diff, and Core's `derive-change` would stop on an empty change set.
The Intent persona says the same (a spec agreed only in chat is not enough;
build the change first), so the agent never promises a hand-off the code
refuses.

An Intent session in a non-primary repository launches with `repositoryIds: [id]`
(`RequiredFlowWorktree.repositoryId`). The rails route accepts it only when the
scope is exactly that repository; `launchIsolatedRail` diverts to the
multi-repository launcher, which accepts the Intent contract only for that single
selected repository (`IntentWorktreeMismatchError` otherwise) and seeds the
manifest base with the Intent reservation commit. The repository leg adopts the
worktree and reports the **parent** (group) delivery to the Intent, because only
the parent's `rail.pr_state` is broadcast and settles the Intent. A
one-repository Intent → Spec group copies its child's `review_changes_requested`
status and settle evidence onto the parent, so the card offers Back to Intent /
Relaunch and `stoppedDelivery` reads the findings; Back to Intent closes parent
and child in the same transaction. The settlement reads the derived change
from the Intent repository.

See [Intent → Spec loop](#intent--spec-loop) and [Settlement](#settlement) for
what happens after the hand-off, and [Back to Intent](#back-to-intent-and-relaunch)
for a run that stopped with requested changes.

### Mode boundaries

The service posts one `flow-boundary` system row through the optional
`IntentConversation.postBoundary` port when the conversation enters Intent (start
completed: `entered/started`; Back to Intent: `entered/returned`) or leaves it
(hand-off adopted: `left/handed_off`; discard of an open Intent:
`left/discarded`; close of a needs-review Intent: `left/closed`), with the branch. Idempotent repeats (the same hand-off
again) post nothing; a failed start or hand-off posts nothing; a throwing port
never fails the transition. The client renders the lines and marks the agent
turns in between as Intent turns.

### Restart

At project startup, after rail worktree reconciliation and before admission
opens: `active` Flows become `paused` (sessions never survive a restart);
`start:ticket`/`start:worktree` are compensated; `start:session` and
`handoff:*` complete as `paused`; a missing worktree becomes `needs-review`
(nothing is deleted). Handed-off and terminal Flows are untouched.

**When the machine lacks something.** A check that fails because this machine
lacks a tool, a runtime, a browser or a dependency (Core marks it:
`environmentFailure`), or that could not run at all, is repaired by the
pre-hand-off itself, once (`environment-repair`, role `machine-repair`), and run
again. Nobody has to be watching: one the person starts from the pill, or a
checkpoint, mends the machine like one the agent runs. The role installs with the
tool's own install command or the project's package manager, for the current
user (never sudo, never a command known only from a check's output), changes no
file of the worktree, and what it installed is said in the pill and in the note
to the agent (`checks.installed`). A failure of the code asks for no repair.

**On the phone.** The Companion shows the same pill above its message box. The
mission's own read (`specrails_missions(get)`, `options.view: "mobile"`) carries it
as `intent.spec` (`phoneSpec`, `server/mcp/v2/tools/mission-phone-spec.ts`): the
last pre-hand-off's verdict and commands, what the spec still misses, how many
things are open, and `held` (a pre-hand-off the agent asked for is running). While
`held` is true the phone shows "Checking before the hand-off…" next to "Hand off
anyway", as Desktop holds its own button. A `flow.spec` change reaches the phone as
a `mission.updated` hint, so the pill follows without polling.

## Intent → Spec loop

`factory:flow-spec` ([recipe](../../server/modules/loops/runtime/loop-flow-spec-recipe.ts))
is a built-in `mode: 'loop'` factory that exists only when Core advertises
`engineV2`, `workflowDefinitions` and `deriveChange: 1`. It is listed by
`GET /api/loops/factory` with `launchable: false`, is not an editable built-in
(not in `EDITABLE_BUILTIN_LOOP_IDS`, never seeded into the loop library) and
runs only from an Intent session hand-off: the rails route answers `400 flow_id_required`
without `flowId` and `409 engine_unsupported` when the selected Core lacks
`deriveChange` (the run itself re-checks in `assertDefinitionSupport`).

The graph mirrors Core's reference definition (`flow-spec.json`); a parity
test compares node kinds, routing and the closed params:

```
init → derive (derive-change) ─pass→ check (verify) ─pass→ review → review-policy ─true→ archive → verify → done
         │fail                       │fail                            │false
         └→ repair-guard (1 repair)  └──→ check-findings   review-findings ←┘
                                                 │           └→ scope-gate ─unrequested change→ scope-decision
                                                 └──→ correction-budget ─exhausted→ changes-requested
                                                          │ (2 rounds)
                                          begin-correction → fix (developer, fixer stance, WRITE)
                                                          → fix-progress ─no change→ changes-requested
                                                          └→ derive (the change is updated in place)
```

- With Core's `hostBlockers` capability, `check` and the archive `verify` pass
  `hostBlockers: true` and end at `host-blocked` / `host-blocked-archive` when
  a check cannot run: a repository with no check at all, a failing setup
  command or a missing toolchain. The run's reason names the action to take
  instead of a bare validation error.
- **Older Cores.** Core rejects a definition that carries a param it does not
  know, and then every hand-off fails before its first step. Whatever is newer
  than the first Core with `deriveChange` is therefore added only behind a
  capability: the tag step's `artifacts: 'test-evidence'` needs
  `hostTaskInline` (Core 6.12.3); without it the step still tags and adds
  tests but leaves `tasks.md` and `design.md` to the deriver. The
  [recipe version-skew check](../../server/modules/loops/README.md#recipe-version-skew)
  validates the recipe against recorded older Cores in every test run and
  against the shipped Core in CI.
- Both archive nodes pass `allowArchived: true`. On `archive-unverified` an
  archive that already happened (the step is retried or resumed after the move)
  is its own success. On the verified `archive` node the parameter is sent but
  does not yet give that guarantee: Core's archive piece checks
  `requiresVerified` and the verified candidate before it looks at
  `allowArchived`, so a retry after the move can still end `failed: unverified`.
  A phase-1 Core answers "already archived" first only while it can prove that
  nothing outside the artifact tree changed since its own archive; otherwise
  (another run, a fork, an edit during the pause) it judges the candidate it
  finds and returns `failed` with `reason: unverified` or `candidate_changed`.
  The phase-1 recipe (`archiveRetry`, with `endStopCode`) does not end there:
  `archive-retry` sends that candidate back to `check` and through the review
  again, at most `FLOW_ARCHIVE_RETRIES` = 2 times, and archives on that fresh
  evidence. Any other archive failure (an OpenSpec rejection repeats
  identically) still ends the run.
- **Leaving verification to CI.** The Hand off and Relaunch option
  `verifyInCi` (HTTP body, `IntentLaunchOptions`, MCP `options.verifyInCi`) is
  frozen in the delivery's launch config, so a Relaunch keeps it unless the
  person changes it. The launch sets the per-run constant `VERIFY_IN_CI=1`.
  - A blocked `check` then goes to `review` (`check-blocked`).
  - An approved review goes through `archive-gate` to `archive-unverified`
    and the success end `done-unverified`. The definition sets
    `delivery.requiresVerified: false`; `done` keeps `requiresVerified: true`.
  - A check that runs still gates the run as before.
  - The packet leads with `watch.verificationLeftToCi`, and the PR body opens
    with "Not verified locally" (`deliveredWithoutLocalVerification`).
- Strict `openspec validate` and the archive preflight run inside the
  `derive-change` piece; its `fail` outcome is the one-visit repair loop, so
  there is no separate `openspec-validate` node. Each correction round resets
  that repair budget.
- A rejected review or a failing `check` is not a dead end. Their findings
  (`{{outputs.review.structured}}`, or the failing host verification) become
  `$vars.latestFindings` and a bounded correction round runs: `fix` is a
  `role-turn` of the built-in `developer` role with `stance: 'fixer'` (Core's
  fixer instructions, the configured fixer engine when there is one, WRITE
  access in the worktree). It fixes the named defects, adds the tests the
  review asks for (tagged `[spec:<capability>/<slug>]` for the ADDED/MODIFIED
  requirement they prove) and never expands scope or edits `openspec/`.
  `derive` then runs again with `feedback: {{run.latestFindings}}`: the
  deriver updates the existing change in place so the artifacts describe the
  code (including behaviour the review said the spec omitted). A round that
  changes nothing (`fix-progress`) or an exhausted budget
  (`FLOW_CORRECTION_ROUNDS = 2`) ends at `changes-requested`, a `failure` end
  whose reason carries the latest findings.
- Roles: `deriver` (always added for a `derive-change` node), `developer`
  (the fixer) and `reviewer`. The reviewer receives
  `{{outputs.derive.derivation}}` and treats every unexplained file as an
  issue; the policy gate is `approved == true` with an empty `unrequested`
  list.
- **Accepted scope.** What the person asked for or decided during the Intent
  is requested scope, even where it departs from the intent's constraints (a
  later request supersedes an earlier constraint it contradicts). The reviewer
  never asks to revert it and the fixer never reverts behaviour. A change no
  request or decision supports goes to the reviewer's `unrequested` list (and
  an issue prefixed `Unrequested change:`); `scope-gate` then ends the run at
  `scope-decision` without a correction round, and Back to Intent asks the
  person (an `options` block: keep it as a requirement, or revert it). Core's
  reviewer derivation section and deriver instructions carry the same rule.
- Config: `change: 'new'`, `journal: 'ledger-only'`, `reviewerStepId: 'review'`.

### Loops phase 1 routing

The graph above is what every Core before loops phase 1 receives (Core
6.13.0 included). A Core that advertises the phase-1 capabilities receives
more, each part behind its own flag (`flowSpecFeatures` in the recipe), so a
Core that lacks any one still gets a valid definition:

| Feature | Core capabilities | What changes |
| --- | --- | --- |
| Typed ends, separate budgets | `endStopCode` | The failure ends carry a `stopCode`. Check repairs and review rounds have one budget each. |
| Questions to the person | + `questionOptions`, `verificationSummary` | Scope decision, spent review budget, environment failure and a stuck check ask instead of ending. |
| Environment branch | `endStopCode` + `environmentRepairSignal` | A check that fails on the environment never reaches the fixer. |
| Flaky confirmation | `verificationFlakyConfirm` | `flakyConfirm: 'auto'` on every verification node. |
| Requirement trace | `requirementTrace` (the node kind is listed in `CORE_NODE_KINDS`) | `trace`, `trace-receipt`, and the tag step only when needed on later rounds. |
| Receipt carry | `receiptCarry` | `carryReceipt` on `archive` and the `archive-carried` route. |
| Read retry | `nodeRetryCodes` | `review` retries a dropped provider turn. |

```
derive ─pass→ tag-gate ─first round→ tag → trace ──────────────────────────────────→ check ─pass→ trace-receipt → review
                 └─later round→ trace-gate ─clean/attention→ tag-skipped → check-unchanged ─no↗            ↑
                                    └─gaps/incomplete/failed→ tag (→ trace)            └─yes───────────────┘
```

`check-unchanged` is a condition in front of `check` on the route where the tag step did not run (only
with the trace; after the tag step the checks always run, since that step edits test files). It is true when the latest
`check` passed and both the fixer and the deriver report the candidate that check ran on: a correction
round that only changed the artifacts (the fixer touched no code, the deriver rewrote the specs). The
candidate hash leaves the change's own directory out, and Core holds that passing receipt for exactly
this candidate, so the round goes to the review without running the suite again. Any change to code or
tests, a failed check, or a missing hash runs the checks as before; the first round always does.

```

check ─fail→ check-environment ─environment→ proposal-gate ─proposals→ check-configured ─pass→ proposal-question
                  │                              │                              └─blocked (no configured plan)→ environment-question
                  │                              └─none→ environment-question (retry once / it is a defect / stop)
                  └─code→ check-findings → check-progress ─same failure→ check-stuck-room ─repair left→ check-stuck-question (again / stop)
                                               │                                 └─none left→ check-repair-budget (ends at changes-requested)
                                               └→ check-repair-budget (2) → check-total-budget → fix → derive

review ─rejected→ scope-gate ─unrequested→ scope-revert-room ─round left→ scope-question (keep → derive / revert → fix / stop)
                      │                            └─cap reached→ scope-question-final (keep → derive / stop)
                      └→ review-budget (2) → review-total-budget → fix → derive
                              └─spent→ budget-grant-left ─grant unused and room under the cap→ budget-question (one more round, once / stop)
                                                  └─otherwise→ changes-requested

archive (carryReceipt) → archive-carried ─carried→ done
                              └─otherwise→ verify → done
```

- **Ends.** `changes-requested` (`budget_stop`), `scope-decision`
  (`scope_decision`), `check-stalled` and `archive-verification-failed`
  (`verification_failed`),
  `environment-blocked` and the `host-blocked*` ends (`host_blocker`). A typed
  end is a Core `end` piece (`type: 'core'`, `kind: 'end'`), because the
  compiler passes only the classic fields of an `end` node. `failed` stays the
  untyped end of an execution error, which Core classifies itself.
- **Budgets.** `checkRepairs < checkRepairLimit` (2) and
  `reviewRounds < reviewRoundLimit` (2) are separate, so a failing check no
  longer spends a review round. `correctionRounds < totalRoundLimit` (5) is the
  hard cap on fixer rounds, whatever the two budgets and the person's one
  granted round add up to. Each is one plain `counter < limit` condition, which
  is the shape `recipeBudgets` (lineage budget) reads. A fork keeps the
  counters (`$vars`); a continuation does not reset them. Three budgets end at
  the same `changes-requested`, so which one ran out is read from the path the
  run took (the last budget check before the end, `spentBudgetAt` with
  `walkedSteps`): a person's Continue grants one round of THAT budget at that
  check, and gives the total cap the same single round of room when it is what
  would stop the round.
- **No progress.** `check-progress` stops the check repairs when Core counted
  the same failure twice on the unchanged candidate (`noProgressCount >= 2`,
  which includes a test of the change that failed and then passed), or when the
  failure summary equals the one the previous check repair started from. A
  review round clears that summary, because it starts from a passing check.
- **Environment.** Core repairs the environment and verifies again inside the
  `verify` piece before it sets `environmentFailure`. What still fails is the
  person's: `environment-question` offers "I repaired it: run the checks again"
  (once), "It is a defect: correct it" (a check repair, the only way such a
  failure reaches the fixer) and "Back to Intent". Without questions the run
  ends at `environment-blocked`.
- **A round is offered only when it can run.** Every question that offers a
  correction round checks first that the budgets have room for it, with a
  routing condition that is not itself a budget check (`FLOW_CHECK_ROUND_ROOM_EXPR`
  for a check repair, `FLOW_GRANT_ROOM_EXPR` for the extra review round), so
  the lineage reader keeps naming each budget by its own node. With no check
  repair left, the environment and proposal questions are asked without "It is
  a defect: correct it" (`environment-question-final`: retry or back to Intent;
  `proposal-question-final`: drop or back to Intent), the stuck-check question
  is not asked at all (the budget's own check ends the run, so a Continue
  grants exactly that round), and at the total cap the extra review round is
  not offered. An option the budgets would refuse ended the run at
  `changes-requested` with nothing done, after the person chose to go on.
- **A proposed check that cannot launch.** When the deriver proposed checks and
  the failure is the environment's, `check-configured` runs the configured
  checks alone. If they pass, the failure belongs to a proposal and
  `proposal-question` offers to drop it, with its output. This is never
  automatic and never offered for a failing assertion. Once dropped, the
  reviewer is told (`$vars.droppedChecks`) and the archived candidate is
  verified by `verify-configured`. A drop covers the failure the person saw
  (`$vars.droppedCheckFailure`, Core's summary of it), not every later one: the
  deriver proposes again in each round, and another command, or the same one
  failing differently, is asked about again. A run that stepped through
  `use-configured` carries the evidence flag `dropped_check`, so its delivery is
  never counted as a clean one and never stated as full evidence. If the
  configured checks fail too, their assertions go to the fixer and their
  environment to `environment-question`. If the configured checks alone are no
  plan at all (`check-configured` answers `blocked`: the project configures
  none, so the proposal was the only check), the run asks
  `environment-question` as well, instead of ending on a missing configuration
  it did not need until then.
- **Scope decision.** `scope-question` offers keep, revert and stop. Keep
  derives again with the decision in the feedback and reviews again; no fixer
  round is counted. Revert is one correction round of its own that removes
  exactly those changes: it counts against the total cap and spends no review
  round, so the person's decision is carried out even when the review rounds
  are gone. When the cap leaves no round (`scope-revert-room`), the question is
  asked without the revert option (`scope-question-final`: keep, or back to
  Intent), never offering what the run cannot do. The decision stays in
  `$vars.scopeDecisions`, which every later findings text and the reviewer
  prompt carry. The run asks at most `FLOW_SCOPE_QUESTIONS` (3) times.
- **Spent review budget.** Reaching the review means the checks passed, so
  `budget-question` offers one more round (once) or Back to Intent. Checks that
  are still red when their own budget is spent end at `changes-requested`
  without a question.
- **Delivering with open findings.** Off unless the graph is built with
  `openFindingsDelivery: true`. Then the choice is offered only when
  `FLOW_DELIVER_GUARD_EXPR` holds: the checks are valid for the candidate the
  reviewer judged, the reviewer's `requirementIssues` list is present and
  empty, and the receipt-mode trace of that candidate is `clean`. The run still
  archives and verifies, and ends at `done-with-findings`, which the run
  evidence labels `accepted_with_open_findings`. The MCP tools confirm that
  choice with the person before sending it.
- **Tag step.** The first round always tags. On a later round `trace-gate`
  decides: with a tagged test for every requirement the step is skipped and the
  reviewer is told; with a gap, or a trace that could not be computed, it runs
  as before. No trace outcome fails the run or sends work back.
- **Receipt carry.** `compare` is the default and certifies nothing: the checks
  run again after the archive and the completion records `carry_compare_*`.
  Only `trusted`, and only when Core answers `carried: true`, goes straight to
  `done`. Every fresh launch sets the project's mode on the graph
  (`launchGraphWithReceiptCarry` in the run manager, over `withReceiptCarryMode`,
  the same helper as for Implement); the policy reaches `trusted` only with the
  person's opt-in.
- **After the archive.** With `verificationFlakyConfirm`, a red `verify` on the
  archived candidate is run once more (`verify-again`, `verify-mark`), unless
  Core already settled it inside the visit (its own confirmation run reproduced
  the failure, or the failing test is the change's: `archiveReverifyExpr`). A pass
  then is one Core records as a flaky pass (`flaky`, `evidenceFlags`), never
  for a test the change added, modified or tagged. Red twice ends at
  `archive-verification-failed` (`verification_failed`). Nothing is corrected
  after an approved review. Without that capability a red `verify` ends at
  `failed` at once, as before.
- **Retry.** Core re-runs only read nodes through `retry`, so `review` has it
  (`FLOW_READ_RETRY`, the same list as Implement's `READ_ROLE_RETRY`: two
  attempts, never for a provider outage, which Core's executor waits out
  itself) and `derive`, `tag` and `fix` do not. A write turn that died before
  any work is re-launched by Core's executor: the runtime bridge sends
  `resilience.launchRetry` (with `structuredReemit` and `toolIdleWindow`) to a
  Core that announces it (`applyResilienceSwitches`).
- **Answering.** Every question has fixed option ids (`FLOW_QUESTIONS`) and
  `stop` as the only choice that ends the run. An answer that names no option
  (free text included) takes the same route as `stop`. They are ordinary run
  questions: `specrails_runs(answer, ref, optionId)` or the inbox.

Before the run, Desktop prepares the derivation inputs:

- **Change id.** Named after the spec title, never after addenda or the run:
  kebab-case, diacritics folded, at most 64 characters cut at a word
  (`flowChangeId`). A name another change holds (present at the Intent base, or
  archived) gets `-2`, `-3`…; an active change that is absent at the base is
  this Intent's own earlier derivation and is reused, so a relaunch re-derives
  it in place. No addenda "delta" briefing applies to Intent.
- **Base.** `requiredFlowWorktree.baseSha` (the Intent reservation commit)
  travels as `LoopRunRequest.flowDerivation.baseSha` and becomes
  `repositories[].baseSha` in the frozen Core context, so Core measures the
  change from the reservation, not from the frozen hand-off commit (which
  would be an empty change set).
- **Summary.** The hand-off authority builds a bounded summary of the Intent
  conversation (`buildFlowSummary`): the idea, every message the person typed
  since the Intent started (automatic briefings excluded), the first line of
  the agent's final reply to each (`↳ Agent: …`) and the persona's
  `Decision:` lines; ≤ 32 KB of UTF-8, the oldest messages (with their reply)
  dropped first, then the oldest decisions; front matter
  `transcriptTurns: <n>` counts the messages kept. Message times are SQLite
  `datetime('now')` stamps and the Intent start is ISO 8601: the window compares
  them as instants (`inFlowWindow`, the start floored to its second). Comparing
  the strings once put every message of the Intent's own day before its start
  and produced an empty summary. The executor writes the summary once,
  `0600`, to `.specrails/pipeline/<runId>/flow-summary.md`, which the node
  reads as `summaryPath`. A summary failure never blocks the hand-off: Core
  then derives from the diff alone. When the spec has an intent, its agent
  block opens the summary (after the front matter, ≤ 8 KB) and is never
  trimmed; the transcript gives way first. An `## Accepted scope` paragraph
  states the precedence, and each message and decision carries its time.
  A resumed run (a fork from Relaunch lives in a new pipeline directory)
  rewrites the file from the frozen request when it is missing.
- **Accepted scope.** The hand-off also freezes `buildAcceptedScope`: the
  intent's constraints, then every request (quoted) and `Decision:` line with
  its time, oldest first, and what derive, review and fix do with them
  (≤ 12 KB; the oldest requests give way first). It travels as
  `flowDerivation.acceptedScope` and, like the addenda briefing, is appended
  to the spec description and to every step prompt.

## Back to Intent and Relaunch

When the run ends at `changes-requested` (or the latest review rejected, or
the latest checks fail), settlement reads the settle evidence
(`flowReviewOutcome`, delivery) and records `status_code =
review_changes_requested` with the reviewer's first issue as `statusDetail`
instead of the generic "Programmatic workflow stopped" failure. The
snapshot, the `rail.pr_state` message and the mission card envelope carry
`flowReview` (`reason` review|check, summary, ≤ 20 issues, score, failing
host checks). The mission card shows "The reviewer requested changes" with
those issues and two actions (the Intent extension's `RunCardActions` slot);
the rail strip shows a "Changes requested" pill and never offers Discard
(the Intent worktree must survive). The run-failure briefing offers the same
two actions.

- **Back to Intent** — `POST /flow/by-delivery/:deliveryId/return`. Delivery
  owns ONE transaction (`returnFlowWorktree`): it deletes the adopted
  `rail_worktrees` row, closes the delivery as `discarded` /
  `returned_to_flow` (the rail is free again) and, inside it, the Intent saves
  `handed_off → paused` (`returned`: `deliveryId` kept for idempotency,
  `railIndex` cleared). Any failure rolls both back. The worktree, its branch
  and the run's changes (the derived change included) are never touched. The
  spec goes back to in progress, "In Intent" (`reopenTicket`), the agent
  session reopens (a session that cannot open leaves the Intent paused; the
  Intent strip resumes it) and `flow_sessions.return_briefing` (migration 78)
  holds the review: the next Intent turn carries it on the USER turn (never
  the system prompt) and the Intent clears it once that turn completes
  (`briefingDelivered`); a new hand-off drops an undelivered one. The return
  is also announced (`IntentConversation` port, idempotent by delivery): a
  visible system card "What the reviewer asked for" (`flow-return-briefing`
  row: issues, score, failing checks, spec coverage with unexplained files)
  and, when the session opened, ONE automatic Intent turn (durable queue id
  `flow-return:<deliveryId>`, rendered as an automatic briefing) through the
  normal Intent turn path — accounted, interruptible — in which the agent says
  in two lines what it will fix and starts, offering an `options` block first
  when a finding leaves a genuine decision. A paused return only shows the
  card; the briefing waits for the person's next turn.
- **Relaunch** — `POST /flow/by-delivery/:deliveryId/relaunch`: the same
  return, then the ordinary hand-off (freeze, launch) on the same rail with
  the stopped launch's engine choices. The new run re-derives the existing
  change in place.

### A run that failed outright: automatic return

An Intent session → Spec run can also fail for a technical reason — no review verdict:
the derivation, a check, the archive or the tooling broke (for example an
OpenSpec version mismatch). The delivery settles `implementation_failed`
without `review_changes_requested`. Then the work goes back to its Intent on its
own (user decision "Volver an Intent session solo"):

- **Detection** — the `rail.pr_state` observer (`observeDelivery`) asks the
  publication port for `deliveryState(deliveryId).crashed`: an Intent session → Spec
  delivery, `implementation_failed`, no `flowReview`, not
  `review_changes_requested`/`returned_to_flow`, no operation in flight. Only
  an Intent session still `handed_off` to THAT delivery reacts, so a returned,
  relaunched, delivered or discarded Intent never does and repeated broadcasts
  are no-ops. Startup replay (`replaySettlement`) returns an Intent session whose run
  failed while the app was down.
- **Return** — exactly Back to Intent (`returnToFlow`: delivery's one
  transaction, idempotent by delivery, the session reopens). Before the
  delivery closes, the Intent reads the failure (`IntentRunFailure`): the
  delivery codes (`stoppedDelivery.failure`: status code, first unit failure
  code, status detail) and the runtime's own record (`rails.runFailure`: the
  step it stopped at and the first line of its error, from the run's runtime
  summary). The return briefing names the step, quotes the error, lists the
  codes and sets the conduct: say what failed in two lines; fix it in the
  worktree, or — when the cause is outside (a tool version, the environment,
  credentials) — tell the person exactly what to change instead of working
  around it.
- **Announcement** — the `flow-return-briefing` row carries `failure` (no
  review fields) and the automatic Intent turn uses the failure text
  (`FLOW_FAILURE_RETURN_TURN_TEXT`, same durable key `flow-return:<deliveryId>`).
  The mission's own run-failure trace row and briefing turn are skipped for
  such runs (`notifyMissionRunFailure({ cardOnly: true })`): the Intent owns the
  explanation. The card update re-reads the delivery after its runtime
  summary, so it never regresses a returned card to the failure.
- **Failure of the return** — a refusal (worktree gone, delivery busy) only
  logs; the card still offers Back to Intent and Relaunch by hand.
- **Card** — the mission card renders the Intent extension's
  `RunFailureOutcome` (`IntentRunFailure`): one localized headline per failing
  step group (derive, verify, review, fix, archive, settle, unknown), the
  runtime's error as the cause, "Your work is intact. Back in Intent, the agent
  has the error.", Back to Intent (first) and Relaunch — or "Returned to Intent"
  once returned — and the codes and English detail only under a collapsed
  **Technical details** (with the repository of a multi-repository run). The
  generic failure block, note, status label and failed unit chip are hidden.
  A returned card keeps the `runtime` failure snapshot it stopped with
  (`updatePrDecisionCard` carries it over for `returned_to_flow`).

## Settlement

When the Intent's delivery reaches review, the Intent settles. Triggers:

- a `rail.pr_state` broadcast for the Intent's `deliveryId` whose decision is
  `on_review`, `pr_draft`, `pr_ready`, `completed` or `merged` with a
  succeeded implementation (`observeDelivery`);
- without a PR delivery row (PR delivery disabled), the completed run itself
  (`onRailRunCompleted`, keyed by the run id);
- at startup, `replaySettlement` settles handed-off Flows whose delivery
  reached review while the app was down and resumes pending effects; a 30 s
  scheduler retries due effects.

`onFlowDelivered` records `delivered`, labels the spec `delivered` and
enqueues three durable effects in `flow_effects` (migration 75, project
database) with keys `flow:<flowId>:rewrite-spec`, `:jira-create`,
`:jira-review`. They run in `seq` order with attempts and exponential backoff
(15 s doubling, capped at 5 min); a pending effect that is not due blocks the
ones after it, and a failure never reverts the delivery.

| Effect | Does | Gives up |
| --- | --- | --- |
| `rewrite-spec` | (Intent from an existing spec: first keeps the original as an "Original spec before Intent" comment.) Reads the derived change from the delivered commit (`proposal.md`, `design.md` of the archived change, diffstat), sets `metadata.flow.state = 'delivered'`, `metadata.openspecChangeName` and status `on_review`, then rewrites the spec in place with `generateSpecFromText({ ticketId })` (current format, surface `flow`) and an awaited Contract Layer — a spec with an intent passes `intent: { mode: 'keep' }`: the intent stays fixed and the model may only answer its open questions in a `## Intent Answers` block, merged by index with the question text checked (`mergeIntentAnswers`); once rewritten, the spec's open/in-flight addenda become `applied` | 3 attempts → `failed`: the spec keeps its Intent draft and the packet says so |
| `jira-create` | Projects with an active Jira connection only: `enqueuePromote(ticketId, 'flow:<flowId>:create')` (durable outbox create with marker recovery); an Intent session from an existing spec already linked to an issue enqueues `enqueueSpecUpdate(ticketId, 'flow:<flowId>:update')` instead (note `updated`) | 8 attempts; `skipped` when not connected |
| `jira-review` | Once the issue link exists: `onRailReview([ticketId], deliveryId)` → the status mapped for `on_review` | 60 polls while the outbox creates the issue; `skipped` when no issue was created |

Why a dedicated table instead of the Jira outbox or `rail_pr_ticket_effects`:
the spec rewrite is not a Jira operation, the three effects are ordered across
two systems (specs, then Jira) and keyed by the Intent rather than the delivery
decision. The Jira writes still go through the Jira outbox, so retry, marker
recovery and dead-lettering stay where they are.

Nothing reaches Jira during Intent or on discard: `isFlowHeldTicket` blocks every
create while the Intent is `active`/`paused`, and the run settlement in
`project-registry` excludes Intent-held specs from its own `onRailReview`, so an
Intent spec is never transitioned before its issue exists nor transitioned twice.

The moment the Intent is `delivered`, the conversation gets its closing success
card (`flow-delivered` row, one per Intent, updated in place as the spec rewrite
and the Jira create settle; see [Client](#client)).

## Jira

`isFlowHeldTicket` (metadata.flow state `active` or `paused`) blocks every
Jira create: promote returns an error and a durable `create` outbox op is
retried until the Intent settles (dead-lettered after the normal attempt
limit). Unlinked tickets never receive outbound writes otherwise.

## Events and cost

`flow.state { projectId, conversationId, flowId, flow, timestamp }` is
broadcast on every committed change (and when a settlement effect finishes).
`GET /flow/:flowId/cost` sums only provider-billed Intent turns in the Intent's
lifetime (user turns, continuation turns after sub-agents and delegated
sub-agents' own spend, all recorded with surface `flow`) and reports
`unpricedTurns` separately; project spending exposes
`flowCostUsd` and `flowTurns` inside the agent-mission summary. The spec
rewrite is recorded with surface `flow`.

## Review packet

An Intent session → Spec delivery adds a **Derivation** section before "What to watch
out for": coverage (`explained/files`, Core's measurement from git), the
unexplained files, requirements added/modified and the deriver's confidence
(AI-reported). It comes from the derive-change scope in `runtime status`
(`output.derivation`, or `derivation.json` at `output.derivationPath`),
harvested into the settle evidence. A missing report renders as unavailable,
never silently. The draft PR body gets one derivation line. See
[review packet](review-packet.md).

## Client

Feature [`client/src/features/intent`](../../client/src/features/intent/README.md).
Missions never import it: the composition root mounts `IntentMissionsBridge`
around the mission chat and fills the missions extension seam
([MissionExtensionsContext](../../client/src/features/missions/context/MissionExtensionsContext.tsx)):
a `flow-offer` fence card, a conversation mode (while an Intent session is open: the
composer's **Intent** chip and placeholder, "In Intent" next to the
mission title, `hideGitStrip` — the run strip shows and copies the worktree
branch; only an active Intent adds `data-flow="active"` and interrupting sends),
its runs in the mission's run strip (`useLiveRuns`) with the words for the
steps of Intent → Spec (`describeRun`), the mission list's "In Intent" mark
(`useConversationMarks`), its state announcements (`ConversationDock`, mounted by the run strip and speaking through the strip's ONE polite live region via `announce`), the
run card's Back to Intent / Relaunch and the `RunFailureOutcome` of a failed
Intent → Spec run.

| Piece | Behaviour |
| --- | --- |
| Offer | The operator classifies pre-launch work as Freestyle / SDD Quick / Implement / Intent. The user turn carries `Intent: offerable` only when `IntentTurnContext.offerable` says so (Intent available, conversation pinned, no open Intent), so the static prompts stay byte-stable. The `flow-offer` block ({idea, reason, repositoryId?}) renders `IntentOfferCard` under "How do you want to continue?": **Explore** and **Delegate** with equal weight, always in that order, and the reason as neutral context ("Why the agent asked"). Intent and Implement never compete: the prompt forbids recommending or ranking either; a legacy `recommended` still parses (and still drives fence promotion) but the card ignores it. Fence promotion re-tags {idea, reason} (or a legacy {idea, recommended}) from generic JSON on both sides. While a reply streams the choices are disabled with a visible hint. |
| Entry | `IntentEntryCard` explains the isolated worktree and starts `POST /flow`. In a workspace or a project with several Git repositories it shows the target repository (radio list of Git members, the agent's triage marked "Suggested by the agent") and sends `repositoryId`; `flow_repository_*` refusals read in plain words. Unavailable ⇒ disabled with the missing capabilities in plain words. A `409 repository_has_no_commits` shows a localized message and **Create initial commit** (`POST /git/initial-commit`, an empty commit); on success Start is retried. |
| Decision record | `agent_messages.intent` kinds `flow-offer` (`accepted`/`dismissed`, `chosenMode`, `config.flowId`; a legacy `recommendedMode` is still accepted and stored, never sent by the client) and `flow-hand-off`; unique per (kind, proposalIndex). Intent kinds are accepted even with mission rail cards off. |
| Mode signals | Recognition over recall, never color alone, no screen tint. Intent has its OWN color token, `--color-accent-intent` (globals.css, every theme, ≥4.5:1 on cards and backgrounds; `FLOW_ACCENT` in `lib/intent-accent.ts`), passed through the seam as `MissionModeBadge.accent` — running stays `accent-info`, browsing the composer history uses a dashed neutral border. The composer is the main signal (a **Intent** chip with its icon next to the tier chip — no accent line along the composer: the chip names the mode — the placeholder "Tell the agent what to change in this Intent…"; the switch fades in/out in 200 ms, instant under reduced motion), "In Intent" (the board's wording) next to the mission title, and the same icon + "In Intent" on the mission list row (`GET /flow/open` per project, kept current by `flow.state`). The same app-wide watch feeds the mission list's attention dot for Intent runs (`useRunAttention` → `useFlowRunAttention`), so it is live and clears whether or not the mission is open; the strip no longer reports Intent runs itself. One rule (`lib/intent-run-tone.ts`) gives the strip tone and the dot: active is running, paused is paused, needs-review is `info`, so no open Intent state waits for the person on its own; an Intent session → Spec run that fails or waits for review is a delivery and feeds the dot through its envelope. The history marks the boundaries with one line each — "Entered Intent · <branch>" and "Left Intent · handed off to a rail / discarded" — from server `flow-boundary` rows (`IntentConversation.postBoundary`, posted on start, hand-off, return and discard; the return is told by the Back to Intent line, so its boundary only marks turns); the agent turns between an entered and the next left boundary carry a discreet "Intent" mark next to their time (icon, color and words from the seam's `useTurnMark`; missions never hard-codes the Intent icon). While the Intent runs, the strip mark is the Intent icon in the Intent color (`MissionLiveRun.mode`). |
| Active | The Intent is ONE entry of the mission's run strip (`useFlowLiveRuns`, key `flow:<id>` so the strip morphs in place). Its row stays short: the status mark and "Exploring · 7 files" (`flowStripHeadline`: `flow.bar.state.active` + the files count, inside the expand toggle), then `IntentStripControls` — Pause (Resume when paused; the long labels "Pause Intent" / "Resume Intent" stay in the tooltip) and **Hand off**, which is always offered and becomes the filled primary only once the branch has changed files (`publishFlowDiff` / `useFlowDiffTotals` share the measured diff with the controls; with no files the Intent → Spec run derives the spec from the conversation); a disabled control carries its reason (tooltip + `aria-describedby`: saving, another action, no spec yet). The chevron opens `IntentPanel`, the same expand pattern as any run: the copyable Intent branch, the files ± (a button that opens the changes dialog), the provider-billed cost so far or `—` (a `*` plus a visible note with the number of unpriced turns), Preview while the Intent's app runs and **Discard** set apart at the end. The diff and cost are measured ONCE per Intent (`useFlowLiveStats` in `useFlowLiveRuns`, shared by row and panel), refreshed on state changes and when a turn settles, and polled every 8 s only while the agent works and the page is visible; the returned runs are memoized. The discard confirmation lists what is lost (changed files with +/−, branch, placeholder spec). The Intent's state changes are announced through the strip's one polite live region; the strip's state word gives the mark a text equivalent and the dot pulses only while the agent works. Keyboard: Pause/Resume claims **P** and Hand off **H** (`IntentBarControl.shortcut` → `data-strip-key`, shown as "Pause Intent (P)" and `aria-keyshortcuts`); they act ONLY while the mission's run strip has focus (reach it with ⌥R), never globally, so nothing fires from the composer or another mission. The strip-level keys (⌥R, ⌥[ / ⌥], Esc) are missions' (`run-strip-keys.ts`, see [mission rail cards](mission-rail-cards.md)). Busy sends steer (`deliveryMode: 'steer'`: the running turn reads them at its next tool boundary); the small secondary Interrupt button sends `deliveryMode: 'interrupt'`, and a 409 `interrupt_requires_flow` is resent normally. Option chips on the newest settled reply stay clickable while the agent is busy; a pick then steers (idle picks send normally), and the same pick twice within 10 s is sent once. |
| Preview | In the Intent's panel, while an app the agent started for this Intent (a background process tagged `flowId`, from the mission's `BackgroundProcessesContext`) announces `appUrls`, `IntentAppPreview` shows **Preview** with a live dot: it opens the local address in the system browser, like the mission's app chips (Desktop has no embedded preview for mission apps). Its menu has the network address (or says the app only listens on this computer) and **Stop app**. Hidden when nothing runs and on a paused Intent. |
| Paused / needs-review | Paused: the same row with the paused mark and Resume as the primary; the panel adds "Paused. Your changes and the spec are kept…". Needs review (the Intent's copy of the project is missing) is INFORMATIONAL (`info` tone: an info mark, no decision bell, no primary, not urgent); its panel keeps the copyable branch, the cost so far and the changes (only when a surviving worktree still holds some), explains the state and offers only the non-destructive **Close this Intent**: `IntentCloseDialog` names what is KEPT (the branch, the spec without its label) and confirms with "Close Intent, keep branch". |
| Hand off | Color decision (deliberate): **Hand off** ("Pasar a un rail") and **Launch** keep the shared `accent-primary` primary recipe (`RUN_STRIP_PRIMARY`), NOT the Intent color. They are the controls that LEAVE Intent for a rail, so they speak the app's launch color; the Intent color marks being in Intent (mark, chip, badges, Back to Intent). Client-only: the strip morphs into "Ready to turn into a PR" (a calm `info` tone: no bell, no attention dot) and its panel opens on its own with `IntentHandOffCard` — the rail launch card in hand-off mode reduced to ONE confirmation line ("Rail 2 will turn your 7 changed files into a reviewed PR. If it fails, your work is safe.", the rail's words follow the chosen rail, "A new rail" when none is free) with **Launch** and **Not yet**. The rail, engine, model and effort (a free empty rail and the conversation's selection, prefilled) sit collapsed under **Change how**, with the files ± and cost so far (the cost so far also ends the main line; a partial cost's `*` is said in words for screen readers and explained by a short visible note under the line); only when the conversation's provider cannot run the loop here, the engine fallback note shows right under the line (it changes what launches); the loop is fixed to `factory:flow-spec` (no selector). The region is named "Turn this Intent into a reviewed PR". **Launch** (the card's Play) calls `POST /flow/:id/hand-off`; it is declared as an outward primary; while the request runs and until the run's own entry shows, the strip is a launching skeleton (`IntentContext.launching`, then the hand-off receipt; the entry `yieldsTo` its delivery), so there is no gap. After 45 s (`HAND_OFF_SHOW_TIMEOUT_MS`) without the run the skeleton stops: "Still handing off to Rail N…" with **Refresh**, which only re-reads (the run cards and the Intent, `IntentContext.refreshFlow`): the entry stays until the delivery shows or the Intent state moves on. Refusals render inline in the panel; "Not yet" returns to the Intent, and so does Esc (`onPanelClose('escape')` of `MissionLiveRun`). A click in the conversation, the toggle or another run only folds the panel (`collapse`): the strip keeps "Ready to turn into a PR" with **Launch** as its primary (`wantsPrimary`, outward: it opens the card focused on Launch). The choices under **Change how** (rail, engine, model, effort) are kept per Intent id in `IntentContext.handOffDrafts` (`RailLaunchHandOff.draft` / `onDraftChange`) and restored when the hand-off reopens; a successful launch clears them. The offer's "Intent handed off to Rail N" record has **View run**, which opens the run in the strip through the shared focus bus. |
| Intent → Spec run | The run strip names its steps in the person's words ("Writing the spec from your changes", "Verifying your changes", "Reviewing the change", …) and a failure by its step (`flow.failure.step.*`); Back to Intent is the primary of a failed run. The building card drops the generic PR hint. Once settled, the history keeps one outcome line ("Delivered: PR #812", "… went back to Intent") that expands the card; "Back to Intent" with what the reviewer asked for is one expandable line too. |
| Closing summary | The success card. `onFlowDelivered` posts the `flow-delivered` row the moment the Intent becomes `delivered` (its settlement lines pending) and `runSettlement` posts it again each time it ends, so the card appears at once and fills in; `IntentConversation.postDeliveredSummary` receives the session, the provider-billed cost (`IntentUsage.costSoFar`, never estimated), the measured change (`WorktreeReservation.diffTotals`: `git diff --numstat base..head` in the project checkout, since the worktree may be gone; null when it cannot be measured) and the duration since the Intent started. The adapter adds the spec title and id, the Intent branch, the integration (the delivery row: a pull request, open or merged, or "integrated locally" when the decision is `merged` with no PR; the sha is the delivered commit, `delivery_sha`, never a local merge commit, which is not recorded), the archived OpenSpec change, the Jira key when linked and the intent's answered open questions, and calls `AgentChatManager.upsertSystemRow` (dedupe `flow-delivered:<flowId>`): the first call persists the row, later calls update the SAME message in place and re-broadcast `agent_system_row` with the same `messageId` (a row that only differs by its `at` stamp is left alone); the client replaces the row where it stands. Missions renders it as `AgentFlowDeliveredCard`: a success header (`accent-success`, the spec title, one warm line), a stats row (files ± / cost with the strip's `*` unpriced-turns note / duration / branch), the story as lamp lines (integration link, "Spec #id rewritten from what you built" opening the spec, the archived change, the Jira issue, the answered questions; pending lines are muted and pulse) and next-step chips: Open the spec, View the pull request. The "Left Intent" boundary line stays. **Delivered vs ready for review:** the Intent settles when its delivery reaches review, but the card only says "Intent delivered … reviewed and integrated" once the pull request is merged (or integrated locally); before that it reads "Ready for review" and the integration line says whether the PR is a draft or open for review. Every later `rail.pr_state` of the same delivery (`observeDelivery` on a `delivered` Intent) re-posts the card in place — the PR link appears when the PR is created, its state follows publish and merge — without re-running the settlement; the duration is measured to the delivery (`session.updatedAt`), not to the re-post. The settled history line reads "In review: PR #N" until the merge ("Delivered: PR #N"). **Cost:** `IntentUsage.costSoFar` also returns the per-provider split (`providers`: billed cost, our estimate for unpriced turns, and `billing`). `billing` comes from the machine's subscription-usage snapshot (`providerBilling`): a signed-in Claude Pro/Max/Ultra or ChatGPT plan is `plan` (no marginal cost per turn — the reported or estimated amount is only its API-price equivalent, shown apart as "Claude: included in your Max plan · worth $2.32 at API prices", `~` when estimated); an API login, `ANTHROPIC_API_KEY` in the environment or Enterprise spend is `api`; anything not yet observed is `unknown` and keeps the plain billed sum with its `*` unpriced note. A re-post never downgrades a known billing to `unknown`, and a card still holding an `unknown` provider is re-posted once 60 s later (`IntentUsage.billingRetryMs`). In a multi-repository project the PR is read from the Intent's repository delivery (child row). |
| Board | `metadata.flow.state` `active`/`paused` ⇒ "In Intent" label linking to the conversation, on every board tier (post-it and row), like the compass badge with the open-question count; the spec cannot be dragged to a rail and the post-it card hides "Move to rail"; inside a rail (handed off) or `delivered` ⇒ no label. |
| Analytics | `flow` surface label; agent missions show the Intent share (`flowCostUsd`, `flowTurns`). |

`flow.state` events are applied only for projects a mounted view watches; a
reconnect refetches the watched Flows.

**Copy layer.** Intent surfaces never show raw English server text outside a
collapsed **Technical details**: failures map by step and code
(`flow-failure.ts`: `flowFailureStep`, `flowErrorMessage`), Intent API refusals
read by `flow.errors.<code>` (the server detail is at most a secondary line,
e.g. a toast description), and the mission chat maps Core's known turn
failures — "No provider activity before the inactivity limit" and "A tool
call produced no provider activity before the tool inactivity limit" — to
`agent:turnErrors.*` (`describeAgentError`). The hand-off button reads "Hand
off" (es "Pasar a un rail", de "Übergeben", fr "Remettre", it "Affida", ja "引き渡す",
pt "Passar a um rail", zh "交给 Rail"); the hand-off region is named "Turn this Intent into a
reviewed PR" and the strip headline before launch reads "Ready to turn into a
PR". Glossary for user copy: never "worktree" in headlines or primary copy
(say "Intent branch" / es "rama de Intent", or "the Intent's copy" of the project);
"rail" only as the board's noun ("Rail 2"), never as a verb; "spec change"
instead of "OpenSpec change"; the loop reads "Intent hand-off" in user copy
(`common:loopChip.flowSpec`, `flow.handOff.loop`), while "Intent → Spec" and the
exact OpenSpec names stay in **Technical details** and internal docs. Every
locale uses ONE verb family for the hand-off across button, progress, state
and failure, kept apart from the PR-delivered state: es "Pasar a un rail" /
"Pasando a un rail…" / "Pasado a un rail" / "El paso a un rail se detuvo"
(delivered "Entregado"); fr "Remettre"/"remis" (delivered "Livré"); it
"Affida"/"affidamento" (delivered "Consegnato"); pt "Passar a um rail"/
"passagem" (delivered "entregue"/"Concluído"); zh "交给 Rail"/"移交" (delivered
"已交付"/"已完成"); de "Übergeben"/"Übergabe" (delivered "Ausgeliefert"); ja
"引き渡す" (delivered "完了"). Copy never names the "Intent bar" (it no longer
exists): say the Intent strip, or the Hand off action.
New strings avoid em-dash constructions ("Paused. Waiting for you").

## Known limitations

- A conversation re-pinned to another project while an Intent session is open stops
  resolving the Intent (turns become normal mission turns).
- Intent's containment is the cwd, the persona and the worktree's own branch,
  as for rails; it is not an operating-system sandbox.
- The Preview control follows the mission whose processes the app tracks:
  in a split view it shows the Intent apps of the active conversation.
- Without PR delivery, the derived change is read from the run's branch,
  which the legacy merge-back may already have removed; the rewrite then
  fails and the spec keeps its draft.
- End-to-end coverage uses unit and integration tests with fakes; the paired
  Core harness does not exercise `derive-change` until Core ships it.
- The diff dialog lists files and line counts; the server does not return
  patch bodies yet.
- "Hand off" is session-local: after a reload an open Intent shows its strip
  row again (nothing was sent to the server).

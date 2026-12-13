# missions

This module owns the missions capability and its adjacent regression tests.
Runtime files contain effectful coordination and adapters. Domain/application
subdirectories, where present, enforce inward dependency rules.

## Reviewed public entry points

- [runtime/agent-chat-manager.ts](runtime/agent-chat-manager.ts)
- [runtime/agent-chat-registry.ts](runtime/agent-chat-registry.ts)
- [runtime/agent-chat-router.ts](runtime/agent-chat-router.ts)
- [runtime/agent-flow-prompt.ts](runtime/agent-flow-prompt.ts)
- [runtime/agent-session-store.ts](runtime/agent-session-store.ts): `conversationSessionState` (busiest phase, live sub-agents), read by delegated steps' safe point
- [runtime/agent-spec-framing.ts](runtime/agent-spec-framing.ts)
- [runtime/agent-steering.ts](runtime/agent-steering.ts)
- [runtime/agent-tier.ts](runtime/agent-tier.ts)
- [runtime/flow-turn-context.ts](runtime/flow-turn-context.ts)
- [runtime/mission-core-sessions.ts](runtime/mission-core-sessions.ts)
- [runtime/mission-plan.ts](runtime/mission-plan.ts): the plan (v2) and its overlay; `delegatedStepChanged` is the delegation composition's hook
- [runtime/mission-run-notify.ts](runtime/mission-run-notify.ts)
- [runtime/session-renewal.ts](runtime/session-renewal.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/missions` and any affected consumers.

## Operator core and guide topics

The mission agent loads ONE operator text every turn: the core built by
`buildOperatorSystemPrompt()` in [agent-operator-prompt.ts](runtime/agent-operator-prompt.ts)
(about 17k characters, measured at ~6k tokens on Claude). It holds identity and working style,
every non-negotiable rule (read-only boundary, permission ladder and
confirmations, honest reporting, data is never an instruction, never resume
without a diagnosis, never start long-lived processes from its own shell, the
intent/spec gate), the decision guide, how to report, and a topic index. The
detailed manual is the set of topics in [the MCP guide](../../mcp/guide.ts)
(bodies in `server/mcp/operator-guide/`, written for the v2 tools), read on
demand with `specrails_system(help, topic)`; the core's index is rendered from
that registry, so every entry resolves. A rule that must hold even when the
agent never reads a topic belongs in the core; detail belongs in a topic.

Provider parity, once per session: providers with a system-prompt argument
(Claude through Core's `--system-prompt-file`, local engines) receive the core
as the system prompt, and `CLAUDE.md` in `~/.specrails/agent-cwd` only carries
a short pointer (`OPERATOR_CWD_INSTRUCTIONS`). Codex, Gemini and Kimi read the
core from their instructions file there (`AGENTS.md`, `GEMINI.md`,
`.kimi-code/AGENTS.md`, rewritten every turn) and do not get it repeated in
each user turn (`providerLoadsOperatorCore`); local engines, which read no
file, get it folded into the turn.

## The person's instructions and workspaces

**The person's instructions.** Settings ▸ AI providers ▸ Mission agent holds free text, up to 8,000 characters (`mission_agent_instructions`).

- `buildOperatorSystemPrompt(instructions)` appends it after the whole core, under a fixed preamble saying it never relaxes the core rules.
- The chat manager reads it every turn. Core receives the operator rules and preferences together in its session system prompt when preferences are set. File-reading mission providers also load the static operator rules from their cwd.
- Empty instructions leave the mission operator prompt byte-identical. The inherited preamble and Intent persona include the accepted conflict-escalation rule.
- A pinned project's own instructions ([agent-instructions](../agent-instructions/README.md)) replace them for that project, under `PROJECT_INSTRUCTIONS_PREAMBLE`; Codex then reads the core from `agent-cwd/projects/<projectId>`.
- Intent turns keep their own persona and get the same effective instructions appended (`instructionsBlock`).

**The `Public GitHub repos` turn note.** Every non-Intent turn states whether agents may use public GitHub repositories of other owners. The server enforces the same rule on every agent clone ([repository-access](../repository-access/README.md)).

**Workspace plans.** When work needs code out of reach, the agent proposes a `workspace-plan` card instead of cloning or registering anything itself: in Home, or when the pinned project lacks a repository. The [workspace-setup](../workspace-setup/README.md) module carries the plan out after the person approves it. The card then pins the mission and tells the agent what was set up.

## Sub-agent tool

"Allow sub-agents" (project setting, or the app setting without a project) is
the single source for whether the mission agent has its provider's sub-agent
tool. Core sessions receive it as `policy.subagents`; legacy turns as
`nativeSubagents` from `missionSpawnPolicy(adapter, subagents)`
([mission-tool-policy.ts](runtime/mission-tool-policy.ts)), resolved through
`MissionCoreSessions.subagentPolicy`. Off removes Claude's `Agent` tool; the
operator core says nothing about sub-agents, so it is the same in both states,
and the delegated-runtime addendum is only added while they are on. A toggle
applies on the next turn and resumes the same provider session, rewriting the
prompt cache once. Other providers are unaffected. See
[agent sessions](../../../docs/internals/agent-sessions.md#the-sub-agent-tool-follows-the-setting).

## Connectors in missions

A mission uses the provider's OWN connectors: on Claude the claude.ai account
connectors (and, once tool search is available, the user-scope servers in
`~/.claude.json`), on Codex the `[mcp_servers.*]` of `$CODEX_HOME/config.toml`,
on Gemini `~/.gemini/settings.json`. App settings ▸ AI providers ▸ "Connectors
in missions" lists them per provider with a toggle each. The setting is an
app-wide deny-list (`desktop_settings['mission_connectors']`), so anything new
starts enabled. [mission-connectors.ts](runtime/mission-connectors.ts) holds
the pure rules (parsing, duplicates, the turn plan);
[mission-connectors-discovery.ts](runtime/mission-connectors-discovery.ts)
reads the configs asynchronously, asks `claude mcp list` (30 s timeout, from
the neutral `~/.specrails/connectors-probe-cwd`, only when Settings asks; a
turn never waits for it and falls back to `claudeAiMcpEverConnected`), caches
the result for 10 minutes and measures stdio servers on "Measure sizes"
(`initialize` + `tools/list`, ~2.7 JSON characters per token, stored in
`mission_connector_sizes`).

How a turn applies it (`connectorTurnPlan`; names the turn already carries,
Specrails, External MCP servers and plugins, are never denied or re-added):

| Provider | Mechanism | Core change |
| --- | --- | --- |
| Codex | Core session: `policy.mcp.inheritUserScope: false` plus a name-only spec per enabled server. Core disables every declared server not listed (`-c mcp_servers.<n>.enabled=false`) and emits only `enabled=true` for a spec without transport, so the user's definition is kept. Legacy turn: the same `-c` disables. Servers with `enabled = false` in the config stay off. | none |
| Claude | `deniedMcpServers` in `~/.specrails/agent-cwd/.claude/settings.local.json` (read through `--setting-sources project,local`; verified on Claude Code 2.1.322 for account connectors and user servers). Enabled user-scope servers are injected as specs only when the driver declares `capabilities.deferredMcpTools`. | tool search (below) |
| Gemini | `mcp.excluded` in the conversation's `.gemini/settings.json` (verified on gemini-cli 0.49.0). | n/a (legacy) |
| Kimi | listed, not switchable. | n/a |

A server that is Specrails' own MCP (name `specrails`, the `specrails-mcp.js`
bridge or `http://127.0.0.1:<port>/api/mcp`) is always excluded and shown as
such. When something is off, the Specrails spec carries
`SPECRAILS_MISSION_CONNECTORS_OFF=<hash>`, so the policy changes with the set
and Core restarts an idle resident process before the next turn (the provider
reads its switch file at start). A change therefore applies on the next turn
and rewrites the provider's prompt cache once. Intent turns run in a project
worktree, which Specrails never writes into: on Claude they keep every account
connector; on Codex the policy applies. See
[agent sessions](../../../docs/internals/agent-sessions.md#connectors-in-missions).

A legacy turn plans synchronously (`planForCached`: the cached inventory, else
the provider configs read with `readFileSync`) and writes its small switch
file only when it changed, so nothing asynchronous sits between a turn's start
and its spawn and a Stop can never let a stopped turn spawn. Core-session turns
plan inside their already-async `prepareTurn` with `planFor`.

### Tool search and the Specrails tools

With Core's `deferredMcpTools` capability, Claude sessions get `ToolSearch`:
MCP tool schemas stay deferred (only names reach the prompt) until the model
searches for one. In-app agent sessions (a verified agent capability) get the
v2 catalog whatever the Simplified MCP tools setting says: the 15 v2 tools and
the first-party `specrails_mission`, with `_meta["anthropic/alwaysLoad"]`, so a
mission has its own tools up front, except `DEFERRED_IN_APP_V2_TOOLS`
(`specrails_providers`), which stays deferred and keeps tool search on
([v2/index.ts](../../mcp/v2/index.ts)). External MCP clients never get the mark.

## Prompt caching

Every turn keeps what the provider caches byte-identical: the system prompt
and addenda (static; per-turn facts ride the user turn), the session policy
with its MCP servers in one order (`sessionPolicyFor`: Specrails first, then by
name), and the user turn's header (changes only with the configuration).
Desktop's part of the user turn runs from stable to volatile: header, project
snapshot, briefing, open plan, telemetry, then the person's message. The
snapshot is deterministic and is sent again only when the provider session may
not hold it (`projectSnapshotForTurn`); otherwise the turn carries a one-line
pointer. Findings, measurements and the harness
([prompt-cache.test.ts](runtime/prompt-cache.test.ts),
`PROMPT_CACHE_REPORT=1`): [prompt caching](../../../docs/internals/prompt-caching.md).

## Intent drafts and the commit_draft gate

The operator writes the intent first (intent-mode): one fenced `intent-draft`
block before any `spec-draft` (rule in the [operator core](runtime/agent-operator-prompt.ts),
protocol in the `intent-and-framing` guide topic). [agent-spec-framing.ts](runtime/agent-spec-framing.ts)
derives the gate from the stored messages: an answered `intent-draft` (or a
legacy `problem-frame`) authorises ONE `commit_draft`, and `answeredSpecIntent`
returns the intent the MCP `commit_draft` attaches to the spec. Payload rules are
the shared `parseIntentDraft` (specs domain), so the client card and the gate
accept the same blocks. The chat card’s Create action calls
`POST /tickets/from-draft` with an `agentDraft` mission/message reference and
uses the stored snapshot and the same framing gate. Publication strips choices
and framing blocks in the card's order before selecting the displayed draft,
including settled drafts with inline closing backticks. Before writing the ticket,
Create reserves the frame and records the publication project. After an
interruption, the framing gate checks the reservation against the ticket store
under its lock. An unused reservation releases the frame. A saved ticket
consumes its frame even if the message receipt failed. A receipt retry in that
project can recover the saved ticket even after a new frame has been answered.
The creation receipt and follow-up decision live in the
message’s intents. When mission rail cards are enabled, Assign opens the existing
rail launch card and Play confirms the launch. `flow-offer` is for existing specs only.

## Context used

[runtime/mission-context-usage.ts](runtime/mission-context-usage.ts) is pure:
it measures the provider session's context from a settled Claude turn's frames
(newest root assistant usage, `modelUsage` window) or a Codex rollout tail
(last `token_count`). [runtime/codex-rollout-reader.ts](runtime/codex-rollout-reader.ts)
finds and tails the rollout. A Claude turn without provider frames (Core
sessions) reads the session transcript tail through
[runtime/claude-transcript-reader.ts](runtime/claude-transcript-reader.ts),
keeping the last measured window. `AgentChatManager` stores the snapshot on the
conversation when `persistSession` keeps a session, clears it when the session
resets, and broadcasts `agent_context_usage`. Codex reads are async and
versioned per mission, so a late read never overwrites a newer value or a reset.
Values are reported, never estimated; a missing window hides the percentage (the composer's usage pill then says the main agent's memory is unknown and still offers "Start fresh with a summary").
The composer leads with consumption, not this window: [runtime/mission-usage-push.ts](runtime/mission-usage-push.ts)
pushes `agent_usage` (accounting `missionUsage`: tokens and cost by agent) when the projection reports a
change (`onUsageChanged`) or this snapshot changes, at most once per mission per second.
Each Core session also keeps its own measurement, per (conversation, Core
session) in `agent_session_cursors.context_json` (desktop migration 50),
written by the projection on `turn.closed` and by an Intent user turn: an
Intent session's context never overwrites the mission's snapshot.
See [agent sessions](../../../docs/internals/agent-sessions.md#context-used-indicator).

## Read-only boundary

[runtime/mission-tool-policy.ts](runtime/mission-tool-policy.ts) maps every
mission turn to the provider's native read-only boundary while keeping MCP
tools callable. It sets the `toolPolicy` and `retainMcpTools` spawn options for
legacy and native live transports, and the `permissions` and `tools` fields of
the Core session policy. The kill switch is `SPECRAILS_MISSION_READ_ONLY=false`.
Per-provider evidence and limitations are in
[read-only missions](../../../docs/internals/mission-read-only-policy.md).

## Intent turns

Intent mode reaches missions only through the injected
[`IntentTurnContext`](runtime/flow-turn-context.ts) port
(`AgentChatManager.setFlowTurnContext`, bound by the composition root to the
[Intent module](../intent/README.md)); missions never import Intent or delivery.
When the port returns an Intent session, the turn runs in its own Core session
(`flow:<flowId>`) with the worktree as cwd, `permissions: 'bypass'` (the rail
write-role level, so the agent can run tests and installs headless; see
[Intent permissions](../../../docs/internals/intent-mode.md#permissions)),
default tools, the mission's Specrails MCP, sub-agents under the project
policy and the static [Intent persona](runtime/agent-flow-prompt.ts), a lean
orchestrator (plan, delegate by role, judge; no busy-waiting; a handoff note at
each step) that runs long-lived apps through `specrails_system(background, op:"start")`.
The per-turn Intent note and telemetry line are built by `intentTurnNote`
([flow-turn-context.ts](runtime/flow-turn-context.ts)) and `buildTurnTelemetryLine`
(agent-sessions): the mission's billed cost (`missionBilled`, one indexed sum),
the Intent session's own context and live sub-agents, rounded, as the last line
before the person's message (see [Prompt caching](#prompt-caching)). The connector plan carries the pinned project
(`agentMcpServers`) on Intent and mission turns alike. Mid-turn input is delivered as
`steer` (the running turn reads it at its next tool boundary; nothing is cut);
only an input the person sent with Interrupt travels as `interrupt`
([core-session-runner.ts](runtime/core-session-runner.ts) follows the
correction's turn and sums usage). Intent turns never use a legacy
transport, never overwrite the mission's provider session and are recorded
with `surface: 'flow'`. A null port leaves mission turns unchanged.
See [Intent mode](../../../docs/internals/intent-mode.md).

## Input read receipts

A user bubble's receipt moves `sent` → `received` → `read` (`agent_inputs.receipt`,
broadcast as `agent_input_receipt`; it never moves backwards). For the **turn's own
input** the server records `read` itself: at the turn's first model output
(`text-delta` or `tool-use`) or, failing that, when the turn settles cleanly
(code 0, no error). The prompt carries no receipt instruction, so the model makes
no extra tool call (and no extra cached-prefix request) per queued turn. A spawn
failure, a rejected Core input or an abort before output leaves it unread.
`received` still comes from transport acceptance (`onInitialInputAccepted`): on
Core, the moment Core journals the input (`input.accepted` or a successful
`session.send`), so a message Core never got stays at `sent`.

## Input delivery, the supervisor and autonomy

Nothing here needs configuring; it is how a mission behaves by default.

- **Never parked.** A Core turn sends its input at most 2.5 s after Core defers
  a configuration change (sub-agents running); the system prompt is byte-stable
  (the attachment note rides the user turn). See
  [agent sessions](../../../docs/internals/agent-sessions.md).
- **The agent's own turns are live.** While the agent runs a turn it started
  itself (`mission-live.ts`), `isBusy` is true: input is queued, a steer goes
  straight into that turn (`_deliverDetachedSteers`, receipt `received` when
  Core journals it, `read` when Core reports it consumed), Stop interrupts it,
  and the queue drains when it ends. `conversationLive().isStreaming` stays the
  Desktop turn; `background` is the agent's.
- **Steering without destruction.** Steers reach the running turn at its next
  tool boundary; consecutive pending steers go in one delivery; only an explicit
  Interrupt (Intent) cuts the turn. The same text, attachments and references
  sent again within 10 s are the same message (`recentDuplicate`, the send route
  answers `duplicate: true` with the existing `queueId`).
- **Supervisor** ([mission-supervisor.ts](runtime/mission-supervisor.ts), pure
  rules; `superviseNow()` applies them every 15 s): heals a Desktop turn Core
  does not run for 60 s, delivers input nothing holds, steers waiting input into
  the agent's own turn, and reminds the agent of a stale plan (below). A heal that changed something leaves one quiet
  `mission-healed` system row; `supervisorState()` (mission route `supervisor`,
  MCP v2) reports the current hold and the last heal.
- **Autonomy that survives limits** ([mission-autonomy.ts](runtime/mission-autonomy.ts)):
  an autonomous mission (level 3) with plan steps left continues on its own
  after Core retires its session for a time `limit` or `stalled` (never for a
  spending cap), at most 6 times in 24 h, with one quiet
  `mission-auto-continue` row; its Intent gets `backgroundMaxMs` 8 h. Defaults
  are on; per-mission overrides live in desktop_settings
  (`mission_autonomy:<id>`, the ledger in `mission_auto_continues:<id>`) behind
  `GET/PATCH /conversations/:id/autonomy`, the mission menu's Advanced panel and
  MCP v2 `specrails_missions(update, options.autonomy)`.
- **Waiting for the network** ([mission-network-wait.ts](runtime/mission-network-wait.ts)):
  a turn the provider CLI ended because it could not reach its API (Core 5.25
  `turn.completed.failure` `{kind: provider_unavailable, network: true}`, or the same
  rule on the CLI's words for older Cores, [provider-outage.ts](../../provider-outage.ts))
  is not over. The mission waits: it probes the provider's API (`ProviderAdapter.apiOrigin`:
  DNS and a TCP connect, nothing sent) after 5, 10, 20, 40 s and then every minute for up to
  30 min, holds the person's queued messages (`sendMessage`, the drain and the supervisor
  leave them alone) and, when the API answers, continues with a short automatic note (check
  what the turn already did before repeating anything), then delivers the held messages in
  order. An autonomous mission (level 3, `autoContinue` on) continues by itself and keeps
  waiting if the resume loses the network again; any other mission retries the interrupted
  turn once (it is work the person already asked for), and a second loss, or the end of the
  window, waits for the person. Resumes never count toward `maxAutoContinuesPerDay`: that
  cap bounds work an autonomous mission adds on its own, and a resume adds none. The wait is
  stored in desktop_settings (`mission_network_wait:<id>`), restored at start (its held
  messages stay pending through a shutdown too), shown as one `mission-network-wait` card
  (`lost`) plus quiet rows (`resumed`, `expired`, `cancelled`); a resume that loses the
  network again in the same outage leaves another `lost` row (`attempt`) after its turn, and
  every client keeps the card live on the outage's last `lost` row only. It is controlled with `POST /conversations/:id/network-wait {action: resume | pause | wait |
  cancel}` or MCP v2 `specrails_missions(network_wait, options.op)`; `supervisorState()`
  reports it as `networkWait` and the MCP state as hold `network`. Stop also ends it.
  The phone (MCP `get` with `options.view: "mobile"`, [mobile-view.ts](runtime/mobile-view.ts))
  gets the rows (`mission-network-wait`, plus `mission-auto-continue` and `mission-healed`)
  when it asks for every card, the live wait as `networkWait`, and the automatic turn tagged
  `network` (`continued` after a limit). A wait that stopped and needs the person
  (mode `manual`) is an inbox `mission` item with card `network-wait` (missions pinned to a
  project; [inbox](../inbox/README.md)); every change nudges the phone's inbox topic, and the
  phone may call `network_wait` ([mobile-mcp.ts](../../mobile/mobile-mcp.ts)).
- **Keep awake** (`keepAwakeMissions()`, [power](../power/README.md)): work in
  flight holds the machine awake; an autonomous mission that may still continue
  holds it like a scheduled resume (not on battery).

Verify with `npx vitest run server/modules/missions` (the Dec 12 deadlock is
reproduced in `mission-input-delivery.test.ts`).

## The mission plan (v2): parallel work, kept accurate

Nothing to configure. [mission-plan-model.ts](runtime/mission-plan-model.ts) is the pure model,
[mission-plan.ts](runtime/mission-plan.ts) keeps the state per mission and publishes the silent
`mission-plan` row (`v: 2`, rewritten in place; rows of the first format are still read).

- **Model.** Every source (Claude's task list or `TodoWrite`, Codex `update_plan`, `specrails_mission plan`)
  normalizes to steps with a stable `id` (the agent's, else `s<n>`, kept across rewordings by normalized
  text plus position), several `in_progress` at once, `blocked` (agent or Specrails) and `review`
  (Specrails). `source`: `todo-tool`, `agent` (the plan action; first-format rows said `specrails`) or
  `specrails` (the overlay).
- **Overlay.** The published status combines the agent's with its helpers: a live helper or running
  delegated step → `in_progress`; every helper finished → `review` until the agent completes it; the
  latest delegated attempt in `conflicts` / `failed` / `budget_exhausted` → `blocked`; the agent's
  `completed` always wins. The row keeps `agentStatus` when it differs and the helpers per step (live
  first, six at most). Overlay changes are debounced (1.2 s) and written with source `specrails`.
- **Links.** Sub-agents (Core projection `subagent.upsert`, any provider) link at launch by the marker
  that starts their description (`[step 3]`, `[paso 3]`, `[第3步]`, `[<id>]`; a bare number is the
  position the turn note shows), else to the single step in progress, else to none; accounting's
  `plan_step` follows the link. Delegated steps arrive from the delegation composition
  (`notifyPlanOfStep` → `delegatedStepChanged`) and link by their `step` (marker, number, id or text).
  A helper seen before the plan links when the plan names it. After a restart the open plan resumes
  from its row (`AgentChatManager.latestPlanRow`): same row, same ids.
- **Turn note** (`missionPlanNote`): the effective plan, numbered, with live helpers, review and
  blocked per step (8 steps ≈ 340 characters, about the size of the previous note).
- **Stale-plan reminder** ([mission-plan-nudge.ts](runtime/mission-plan-nudge.ts), pure rule
  `decidePlanNudge` in [mission-supervisor.ts](runtime/mission-supervisor.ts)): on each supervisor pass,
  a plan with unfinished steps and activity (tool calls since the agent's last change, or live
  helpers) gets one short note when it has not changed for `planStaleMinutes` (10), a helper runs on
  a step the agent still has as pending (2 min grace), or a step sits in `review` 5 min after its
  helpers finished. Steered into the running turn (`sendDetached`, next tool boundary, never an
  interrupt, never a user message), at most once per 15 min; held while no turn runs. Per mission
  (mission menu ▸ Advanced, `PATCH /conversations/:id/autonomy`, MCP `update options.autonomy`):
  `planNudge` (on), `planStaleMinutes` (2–240).
- **Reads.** `GET /conversations/:id/plan` (effective plan plus `stale`); MCP v2 `specrails_missions`
  `get` (open plan by default, every step with `fields: ["plan"]`; `supervisor.plan`: `stale`,
  `reminderHeld`, `lastReminder`) and `intent_get` (open plan); `specrails_mission(plan)` accepts `id`
  and `blocked`.

**Mid-turn native updates** (Steer through the provider's input channel) keep the
agent-side `specrails_mission(acknowledge_inputs)`: output streamed after the
injection may belong to a model request that started before it, so only the agent
knows it has read them. MCP `mission_user_updates` are marked read by the
mandatory `acknowledge_updates` (no extra call). `acknowledge_inputs` remains
accepted (idempotent) for the turn's own input.

## Failure assistance

The operator uses `specrails_runs(diagnose)` and `specrails_runs(get)` (detail
view, `steps` and paged `logs`) before recommending recovery. A repeated error requires a changed precondition
and a concrete validation plan; Relaunch is not the fallback for a failed Resume.
The automatic briefing remains read-only and short. Subsequent user requests
can receive a full investigation under the normal permission policy. Unsupported
repairs must be named explicitly, without claiming that a fresh run fixes them.

`specrails_runs(recovery_*)` is the supported exception to routing feature edits through
a fresh ticket: it inspects and repairs a stopped run's original worktree.
The operator must inspect the diagnosed cause, supply the current file hash,
check the result and resume only under existing authorization. It must reuse the
operation ID after an uncertain response and never invent a changed precondition
to evade the repeated-check guard. Check execution requires the highest tier
because even a registered test command can execute project code.

## Attachment snapshots

`AttachmentManager.copyAgentAttachments` copies an explicit set of attachment IDs
to a fresh conversation, preserving the conversation-scoped IDs used in history.
The copies survive deletion of the source. Missing files fail before copying;
copy failures remove partial destination attachments. Existing destination
attachment directories are never overwritten. The operation is synchronous so
snapshot callers can retain database transaction ownership; callers remain
responsible for cleaning up files if a later database operation fails.

## Mission archive


The global conversation list validates `archiveScope` as Active (default),
Archived or All, excluding trash in every scope. Archive/unarchive POST routes
return the conversation, or 404 for unknown/trashed IDs. Archive is synchronous
with admission: busy/reserved turns, non-idle aggregated Core sessions, live
subagents and starting/running background processes return 409 `MISSION_LIVE`
without stopping work. An idle resident session alone does not block archive.
Repeated archive keeps its original stamp and repeated unarchive is harmless.

Projected Core session state cannot outlive the run that produced it: the
`AgentChatManager` constructor calls `settleOrphanedSessionCursors`, which sets
every cursor to idle with no live process or sub-agents and keeps `last_seq`.
Desktop supervises the Core hosts as child processes, so none survives a server
restart. A `session.closed` op also settles that session to idle. Without this,
a host that died mid-turn left the mission refusing archive forever, because
only tracked sessions receive events.

Archived missions remain readable by ID. Send, queue edit and queue steer return
409 `{ error, code: 'MISSION_ARCHIVED' }` before creating input/message rows or
spawning work. Internal `sendMessage` also refuses archived admission
synchronously. Restore enables messaging again; cancellation stays available.

Soft delete requires archive for non-trashed missions. Both HTTP DELETE variants
reject active rows with 409 `NOT_ARCHIVED` before stopping work. Archived Delete
keeps history and the first `deleted_at`; Undo clears only `deleted_at`, returning
the mission to Archived. Legacy trash with no archive stamp can still be restored
or hard-purged and expires at exactly 30 days. Hard-delete persistence remains
unconditional for the existing purge owner. Unknown soft DELETE is idempotent;
unknown permanent DELETE returns 404.

## Mission branches from a selection

`POST /api/agent/conversations/:id/branch` accepts `mode: "empty" | "fork"`
and `throughMessageId` belonging to that source. It returns `201 { conversation }`
and announces creation without submitting input or starting an agent. Both modes
inherit the project pin, provider, model, tier and effort. Empty mode has no
history; fork mode copies the inclusive committed cut with a provenance record.
Later messages, pending inputs, provider sessions and Core turn ownership never
transfer. Interrupted/cancelled delivery status and recorded card decisions are
preserved without duplicating admission rows. Archived sources can be branched;
trash cannot.

The route owns one synchronous database transaction, including the attachment
copy, and cleans copied files after rollback. Missing history/files or a copy
failure creates no visible mission and leaves the source intact. Migration 39
adds provenance and inherited-message fields without foreign keys to the source,
so deleting it does not damage a fork. On its first provider turn, a fork seeds
its copied historical attachments alongside the existing bounded history prompt;
provider resume uses its own independent session thereafter.

## Ask about selected text

`POST /api/agent/conversations/:id/side-questions` answers a side question
about selected mission text ([mission-side-question.ts](runtime/mission-side-question.ts)).
It reuses the code module's one-shot, pure-output generator
(`createFileSummaryGenerator` with a side-question system prompt): one turn,
no tools, on the mission's provider and model, retrying once with the provider
default when the account rejects the model. The prompt carries the mission
history through `throughMessageId` (newest 12 messages, 17k characters, 3.5k
per message, cancelled/interrupted input skipped), the selection, the modal's
own bounded side thread and the question, all as data. It runs from an empty
app-owned cwd so no operator or project instruction file is loaded. It never
writes a mission message or touches the provider session, and stores nothing
about the side thread. Each call records one `agent_invocations` row with
`surface: 'side-question'`, which analytics maps to Missions (only `flow` is
Intent). The answer is not streamed: the adapters emit whole assistant messages
for a one-shot call, so the modal shows a running state until it arrives.

## Start fresh with a summary

`POST /api/agent/conversations/:id/session/renew` replaces a long provider
session with a summary ([mission-session-summary.ts](runtime/mission-session-summary.ts),
lifecycle in `AgentChatManager.renewSessionWithSummary`). The summary is one
turn with no tools on the mission's provider, model and effort (provider default
when the account rejects the model), from the side-question's empty app-owned
cwd. Its input is the whole persisted transcript, newest first, trimmed to 80k
characters (6k per message, app cards 1.2k, an earlier summary ends the walk);
its output is capped at 12k. It must keep the goal, decisions and constraints,
current state, open questions, important references, and say what it leaves
out. Each call records one `agent_invocations` row with
`surface: 'session-summary'` (Missions in analytics).

The conversation is reserved while the summary is written; input sent meanwhile
queues and runs afterwards in the new session. On success the summary is stored
as a `session-summary` system row (`postSystemRow`, broadcast as
`agent_system_row`; no migration), `session_id` is cleared, the context
snapshot is cleared (`agent_context_usage` null) and a mission that ran in Core
moves to its next generation (`renewMissionSessionIfOpened`). The next turn is
therefore fresh on every path, and `buildSessionSeedBlock` seeds it with the
newest summary (marked as data) plus the bounded history of the messages after
it, never the raw messages before it. Refused with 409 while a turn runs
(`MISSION_BUSY`), archived, or with nothing to summarize. In Intent it renews
the Intent's own session instead (see below; no automatic turn), never the
mission's (`MISSION_IN_INTENT` for a `mission` target). A failed summary changes
nothing (502 with the provider's message). Stop aborts a summary in progress.

## Automatic session renewal

[runtime/session-renewal.ts](runtime/session-renewal.ts) renews a Core
session at a plan-step boundary once its context passes the threshold
(`sessionRenewal`: app value, project override; on for Intent, off for plain
missions). `onStepCompleted` (mission-plan.ts) is the boundary,
`decideRenewal` (agent-sessions) the pure decision, and the coordinator holds
a pending renewal until the session is safe (no live turn, no turn the agent
runs on its own, no queued input, no live sub-agents). The manager re-checks
it after a turn settles, when the session reports idle (`onSessionIdle`), on
every supervisor pass; a delegated step that settles calls
`recheck(id, 'step-settled')`. `renewSessionWithSummary(id, { target, seed,
reason })` carries it out: an Intent posts a `session-handoff` row (the plan v2
with step ids, effective statuses (`[~]` review, `[!]` blocked) and helpers per
step, the next step and the other open ones, the files changed and the agent's `.specrails/intent-handoff.md`;
a written summary when there is no note; `coversThrough` = the newest message
when it started) and renews the session. With Core 5.24
(`sessionFreshProvider`) it renews in place: `MissionCoreSessions.freshProviderSession`
sends `session.update { providerSession: 'fresh', freshSeed }` to the same Core
session (the projection is settled first, `settleProjection`). Core applies it
at its own safe point and prefixes the seed to the fresh session's first input,
whatever starts it (`notice.seed`, recorded as `last.seed`). A `deferred` renewal
is done at Core's terminal `session.updated` (`onFreshProvider` →
`freshOutcome`: applied, superseded or dropped); the next Desktop turn adds only
what the old session said after the seed (`buildSeedCatchUpBlock`).
Older Cores: Core's `session.snapshot` is re-checked and the Intent moves to a
new Core session through `_renewFlowTurn` (same worktree and branch). A plain
mission (forced only) uses the summary path. Then one automatic turn
continues the work. `buildSessionSeedBlock(messages, { handoff: true })` seeds an
Intent session from the newest handoff and the messages after `coversThrough`;
mission seeds ignore handoff rows as markers.

A paused Intent resumes from a handoff too (`sessionRenewal.resumeWith`,
default `handoff`): `postResumeHandoff` (the manager's `IntentAgentHost`
method, called by the Intent module at pause and before a resume opens its
session) posts a `session-handoff` row with reason `pause` / `resume`, built
without an AI call (plan, files, note, open questions, last exchange), unless
the note was never written, the newest handoff is still current or the setting
is `history` (`resumeHandoff: false` then skips those rows as markers).
Routes: `GET/POST /conversations/:id/session/renewal` (GET adds `resume`); WS
`agent_session_renewal`. Guide: [Intent mode](../../../docs/internals/intent-mode.md#session-renewal).

## Resource history cleanup

The chat router calls its injected `onPermanentlyDeleted` callback only after a
mission is permanently removed, including the expired-trash purge. Desktop
composition uses it to remove that mission's resource history from every open
project. Soft deletion and restoration preserve resource history. Cleanup failures
are logged without undoing the mission deletion; each project sweeps orphan
samples on its next open. Missions do not import the terminals persistence adapter.

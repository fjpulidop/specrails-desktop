# accounting

This module owns the accounting capability and its adjacent regression tests.
Runtime files contain effectful coordination and adapters. Domain/application
subdirectories, where present, enforce inward dependency rules.

## Reviewed public entry points

- [runtime/ai-invocations.ts](runtime/ai-invocations.ts)
- [runtime/codex-otel-bridge.ts](runtime/codex-otel-bridge.ts)
- [runtime/cost-backfill.ts](runtime/cost-backfill.ts)
- [runtime/decision-times.ts](runtime/decision-times.ts)
- [runtime/desktop-analytics.ts](runtime/desktop-analytics.ts)
- [runtime/metrics.ts](runtime/metrics.ts)
- [runtime/mission-cost.ts](runtime/mission-cost.ts)
- [runtime/mission-usage.ts](runtime/mission-usage.ts)
- [runtime/pricing.ts](runtime/pricing.ts)
- [runtime/result-event.ts](runtime/result-event.ts)
- [runtime/session-cost.ts](runtime/session-cost.ts)
- [runtime/spend-categories.ts](runtime/spend-categories.ts)
- [runtime/spending.ts](runtime/spending.ts)
- [runtime/telemetry-compactor.ts](runtime/telemetry-compactor.ts)
- [runtime/telemetry-export.ts](runtime/telemetry-export.ts)
- [runtime/telemetry-receiver.ts](runtime/telemetry-receiver.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes; domain/application rules remain
independent of manifest generation. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/accounting` and any affected consumers.

## Decision times

[decision-times.ts](runtime/decision-times.ts) aggregates the first-write-wins
delivery lifecycle instants (migration 72: `on_review_at`, `decided_at`,
`published_at`, `merged_at`) into median/p90 time to decision and time to merge,
per project and per loop (`GET /api/projects/:id/analytics/decision-times`,
MCP `specrails_analytics(decision_times)`). Missing instants are counted as
`unknown` (or `pending` while still awaited) and never become zero durations.
Repository children of grouped deliveries count once through their parent.

## Loop economics

[loop-economics.ts](runtime/loop-economics.ts) compares loops over a period
(`GET /api/projects/:id/analytics/loop-economics`, MCP
`specrails_analytics(loop_economics)`): delivered (reached review or beyond),
merged, discarded, cost per delivery (attributed like
`sumInvocationCostForRuns`, authoritative and estimated portions separate,
unpriced deliveries excluded from the average), decision times (reusing
`aggregateDecisionTimes`), reviewer/fixer rounds from `loop_step` events and
escaped defects from tickets' `metadata.regressionOf` (passed in by the router,
so this module does not import the ticket store). Requirements demonstrated and
triage accuracy are nullable placeholders. The pure helpers
(`isDelivered`, `summarizeInvocationCost`, `countLoopRounds`,
`aggregateLoopEconomics`) are the shared join rules the offline
`scripts/metrics-baseline.mjs` export can import.

## What-if pricing

[what-if.ts](runtime/what-if.ts) backs `GET /api/projects/:id/budget/what-if`: it re-prices the *recorded* token usage
of one `provider:model` bucket on another model with the local rate card ([pricing.ts](runtime/pricing.ts)). Both sides
are estimates (the current model is re-priced the same way, so the delta compares like with like); the recorded cost
is reported apart and never enters the delta. A model the rate card cannot price is reported as `noPricing` with null
estimates, never guessed; a long-context tier is applied per invocation, not to the sum. Usage is recorded per model,
not per profile role, so the source is a model bucket. The spend-vs-caps read model and the month-end projection live
in the [execution module](../execution/README.md#spend-caps).

## One spend picture per project

[spending.ts](runtime/spending.ts) `getSpending` / `getInvocations` read the
project `ai_invocations` ledger and, when the composition root passes the
desktop DB, the app-level `agent_invocations` rows pinned to the project as the
read-only virtual surfaces `mission` (Agent Chat / Mission turns) and `intent`
(Intent-mode turns, ledger surface `flow`). Both ledgers are disjoint, so the
merge never double counts; the ticket filter excludes agent rows. An unreadable
agent ledger degrades to the project ledger alone. `recordInvocation` keeps
rejecting the virtual surfaces.

[spend-categories.ts](runtime/spend-categories.ts) is the pure surface →
category mapping (implementation, missions, specs, code, support) behind
`byCategory` and the `category` filter. The client mirrors it in
`client/src/features/analytics/types/spending.ts`; keep both in sync (each side
has a test that every surface maps to exactly one category).

## App-wide analytics

[desktop-analytics.ts](runtime/desktop-analytics.ts) (`GET /api/analytics`, the
All-projects analytics page, and the status-bar today figures) counts the app
ledger (`agent_invocations`) exactly like the project ledgers: cost, estimated
part, priced/unpriced counts, the per-day timeline and the five-category
`byCategory` split (same mapping as the project page; ledger surface `flow` is
`intent`, anything else `mission`). A turn pinned to a loaded project lands on
that project's row (`agentTurns`); Home missions, Blueprint / Builder chats
(`project_id` NULL) and turns pinned to a project that is not loaded form one
explicit `kind: 'app'` row (`APP_LEDGER_ROW_ID`, shown as "Home & Blueprint").
The window clause applies to agent turns too. Job counts and success rate stay
job-only.

## Core v1 programmatic runs

A Core v1 invocation reports one inclusive total (`agent-runtime` / `per-role`).
`insertLoopInvocation` (loops) splits it with
[attributeProgrammaticUsage](../agent-runtime/runtime/agent-runtime-accounting.ts):
the step's Core events give each settled attempt's usage and the provider/model
of its calls (`runtime-efficiency-event` kind `role-context`, which now keeps
the call's own usage). One row per phase × provider × model is written (id
`core-v1:<invocation>:<n>[:t<ticket>]`, `surface_ref_id` `<node>:<phase>`). The
shares must reconcile with the invocation total per metric — a positive
remainder (e.g. an in-flight attempt) stays an `agent-runtime` row, anything
that exceeds the total or is unknown against a known total keeps the single
aggregate row. A cost Core did not report stays unknown (not rate-carded here),
so totals never change. Core's deterministic completion check
(`deterministic-verification`) calls no provider and writes no row. Migration 95
re-attributes history only where it is provable (one v1 invocation in the run,
one provider per attempt, figures that reconcile) and drops the old $0
verification rows; everything else stays as recorded.

## Who spent a Core turn's cost (sub-agents, plan steps)

A provider-native sub-agent (Claude's Task agents) runs inside its parent's
provider process: Core reports each turn's cost as the delta of the session's
cumulative figure since the previous priced turn, while the turn's tokens are
the main thread's own. Background sub-agents therefore landed on whichever turn
settled next (a 0-second continuation turn reporting $23 for 74k cache-read
tokens) — the ground-truth sub-agent gap of the [cost audit](../../../COST-ACCOUNTING-AUDIT.md),
now made visible instead of folded into one turn.

[domain/cost-attribution.ts](domain/cost-attribution.ts) (pure) splits a
reported turn cost: the turn keeps what its own tokens can cost on the rate card
— priced with the dearer 1-hour cache-write tier (`estimateCostUsd(...,
{ cacheWrites: 'longest-ttl' })`, Claude Code writes 1-hour caches), so a
sub-agent is never charged for the main thread — and the residual is carved out
to the sub-agents that reported usage in the turn's accrual window, by the
tokens they reported. Integer micro-dollars from the shared
[`distributeIntByWeight`](../../util/distribute-int.ts): own + shares always sum
exactly to the reported figure. A turn with no reported cost leaves its window
open for the next priced turn; an estimated turn cost, an unpriceable model or
no residual keep everything on the turn. Shares are estimates (`estimated`);
the turn total stays provider-reported. A delegated sub-agent (`billing:
'separate'`) keeps its own billed rows and is never part of a carve-out.

[runtime/session-cost.ts](runtime/session-cost.ts) (`SessionCostProjection`)
is the accounting side of one Core session's projection, op by op: request
counting per open turn, `turn.closed` → the turn's cost and its shares,
`subagent.metered` (once per journal seq), the plan step at a sub-agent's
launch (the step in progress from the session's own plan calls —
`specrails_missions(plan)` or the todo tools), `subagent.billed`. The missions
projector feeds it live inside its transaction (a failure rolls back only its
savepoint, never the projection); the journal rebuild below feeds it the same
operations. It writes through a `CostLedger` port
([runtime/mission-cost.ts](runtime/mission-cost.ts)): `sqliteCostLedger` live,
a memory ledger with the same SQL semantics during a rebuild, so both derive
the same rows (`recordTurnCostIn` is idempotent per turn: a replay re-derives
the same rows). Desktop migration 47 keeps the split beside the ledger:
`agent_turn_costs`, `agent_subagent_costs` and the meters on `agent_subagents`.
`agent_invocations` is never rewritten (HIGH-3 ledger); ledger rows of user
turns carry random ids, so the read model links a turn to the row reporting the
same cost nearest in time.

`costBreakdown` / `missionCost` (index-backed reads) back
`GET /api/agent/conversations/:id/cost`, the Intent cost route (`IntentUsage.details`)
and MCP v2 `specrails_missions(cost)` / `intent_cost`: own vs sub-agents, by
sub-agent, by plan step (the step in progress when each sub-agent was launched),
per turn (Core timing), and the efficiency metrics:

| Metric | Definition |
| --- | --- |
| `avgContextTokensPerCall` | (input + cache read + cache write) / main-thread requests, over turns observed from their start (requests = tool rounds + the answer) |
| `compactions` | Core's `context.compacted`; without it, a context that shrank by >40% between consecutive turns of a session (`detected`, estimated) |
| `costPerCompletedStepUsd` | billed cost of the scope / completed steps of its plans |
| `replyLatency` | user message → first reply of a user turn (median, p90); background replies are not answers |
| `estimated`, `rebuiltTurns` | `apiCalls` / `avgContextTokensPerCall` count turns rebuilt from the journal (their request rounds were reconstructed after the fact) |

`breakdown.attribution` says how much of the billed cost the split covers:
`complete` when the attributed Core turns plus the delegated sub-agents' own
billing reconcile with the provider-billed `agent-chat` / `flow` ledger rows of
the scope (net, a micro-dollar of rounding per row, at least $0.001),
`rebuilding` while they do not and a rebuild of the mission is queued or
running, `partial` otherwise, with `unattributedUsd`, `uncheckedSessions`
(sessions never checked against their journal: a rebuild may add to the split)
and `unledgeredUsd` (Core-reported turn cost the ledger never recorded).

The client shows them only on demand: the Intent panel's cost row ("Details")
and a finished sub-agent's expanded row.

## Consumption by agent

[runtime/mission-usage.ts](runtime/mission-usage.ts) (`missionUsage`) answers
"who processed how many tokens, and what did it cost" for a mission (every Core
session) or one Intent (`scope.flowId`), in one token meaning for every
provider ([domain/agent-usage.ts](domain/agent-usage.ts), pure): `inputTokens`
is fresh input only (Codex counts cached input inside it, so the cached part
is taken out by the rate card's `inputIncludesCacheReads`, else every provider
but Claude); `null` is "not reported", never zero, and no token is estimated.

| Agent | Tokens | Cost |
| --- | --- | --- |
| `main` (the mission's own sessions) / `intent:<id>` (each Intent's sessions) | `agent_turn_costs` main-thread sums | `own_micros` |
| `subagent` (native) | `agent_subagents.consumed_json` (Core 5.26 `subagent.usage.consumed`); a Codex thread before 5.26: its `usage_json` totals | carved shares (estimated) |
| `delegated` | its own provider's `usage_json`, normalized | its billed rows |
| `unitemized` | per session whose turns all carry `all_tokens_*` (Core 5.26 `usage.allAgents`, Claude): the total minus main minus the itemized sub-agents, by kind, never negative | — |
| `others` | the finished sub-agents past `limit`, folded | their sum |

Claude streams each sub-agent request's prompt usage but only a partial output
count, so its sub-agents are `prompt-only` and their output lands in
`unitemized`, with the CLI's auxiliary calls and an unstreamed last answer: the
totals equal Claude's own all-agents figure. A session with a turn recorded
before 5.26 has no remainder (`coverage.notes: legacy-turns`). The main agent's
`context` is the window the composer showed (the current Core session's
`context_json`, else the conversation's snapshot); a running sub-agent's is its
own (a missing window falls back to a main agent on the same model).
`billing` asks subscription-usage how each provider that did work is paid
(`setUsageBillingLookup`, registered at startup): `headline` is `cost` when one
bills per token (an API key), else `tokens` (processed = fresh input + cache
writes + output; cache reads repeat the same context on every request).

Desktop migration 52 adds `agent_turn_costs.all_tokens_*` (written by
`recordTurnCostIn`, so live projection and the journal rebuild derive the same
rows) and `agent_subagents.consumed_json` / `context_json` (the projection's
sub-agent view). Served by `GET /api/agent/conversations/:id/usage`
(`detail=1`: every sub-agent; `limit`), the Intent cost's `usage`, the
`agent_usage` push (missions' `mission-usage-push.ts`: on a projection change,
at most one per mission per second, the last state always sent) and MCP v2
`specrails_missions(usage)` for a mission or an Intent ref.

## Rebuilding attribution from the Core journals

Attribution exists only for turns the live projection attributed. Turns an
older Desktop projected have rows in the ledger and sub-agents, but no split.
[runtime/cost-backfill.ts](runtime/cost-backfill.ts) rebuilds them from Core's
session journals (`<home>/.specrails/sessions/<scope>/sessions.sqlite`, opened
read-only; the scope is the cursor's, validated like Core's scope keys):

- **Same rules.** Per session, the accounting events up to the projection
  cursor (`session.opened`, `session.closed`, `turn.*` except output,
  `subagent.started`, `subagent.usage`; the others change none of the inputs)
  go through `reduceEnvelope` and the same `SessionCostProjection`, over a
  memory ledger preloaded with the session's sub-agents (their launch order) and
  the turns already recorded (kept, like any replay). Missions supply the plan
  rules and the turn ledger ids (`missionCostRebuildHooks`): a rebuilt session
  folds its own plan calls apart from the live plan, continues step ids like a
  published plan and links each launched sub-agent with plan v2's rule
  (`launchLink`: the step its marker names, else the single step in progress),
  else the first step in progress, as live projection does. Before the
  session's first plan call there is no step (live projection asks the
  mission's current plan).
  Background turns carry their deterministic ledger id; a user turn only when
  that row exists.
- **Commit.** Turns closed before the rebuild began are written with their
  shares and a flag (`agent_turn_cost_rebuilds`), insert-or-ignore, in
  batches; plan steps only where unset. Then, in one synchronous transaction
  after checking the cursor (replaying what live projection applied meanwhile),
  the turns that closed during the rebuild are replaced (live projection derived
  them from meters missing the older usage), the meters are set to what a replay
  from the first event leaves and the session's marker becomes `done`.
- **Progress marker.** `agent_cost_backfill` (one row per checked session:
  `done` with `checked_seq`, `no-journal`, `failed` with the error) and the
  flags (`agent_turn_cost_rebuilds`) are desktop migration 51. A restart
  resumes with the sessions not checked yet; an
  interrupted rebuild (flags without a `done` marker) is finished. A projection
  reset during a rebuild sends the session to the back of the queue.
- **Slices.** Units are bounded (journal seq spans that halve after a slow unit
  and double after a fast one, at most 128 events; writes of at most 100 rows);
  a slice runs units for 6 ms, then yields. Background slices are 40 ms apart and
  start 10 s after the startup warm-up (`startCostBackfill`, `server/index.ts`);
  requested work runs back to back, ahead of the background. `stats` reports
  wall and CPU time per slice (p50/p95/max) and per phase.
- **Triggers.** Startup: every projected session not checked yet (or failed),
  most recently updated missions first. On demand:
  `POST /api/agent/conversations/:id/cost/rebuild` (`waitMs` ≤ 30 s) and MCP v2
  `specrails_missions(cost | intent_cost, options.rebuild:true)` (tier `write`:
  local, no provider call, no confirmation), which answer with the progress.

Measured on a copy of a real mission (7 sessions, ~49k journal events, 70
turns rebuilt, 1,236 sub-agent rows) on a loaded machine: 0.58 s of work in 85
slices; wall time per slice p50 6.5 ms, p95 8.6 ms, max 17 ms; CPU time p95
7 ms, max 9 ms. The split reconciles per turn (own + shares = reported) and
with the ledger (one turn the ledger never recorded shows as `unledgeredUsd`).


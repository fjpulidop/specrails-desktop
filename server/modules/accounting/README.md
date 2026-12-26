# accounting

What AI work cost and who spent it: the project ledger (`ai_invocations`), its read
against the app ledger of mission turns (`agent_invocations`), pricing, the split of
a Core turn's cost between the agent and its sub-agents, and consumption by agent.
Runtime files hold effectful coordination; `domain/` is pure.

## Reviewed public entry points

- [domain/spend-sum.ts](domain/spend-sum.ts)
- [runtime/ai-invocations.ts](runtime/ai-invocations.ts)
- [runtime/cost-backfill.ts](runtime/cost-backfill.ts)
- [runtime/desktop-analytics.ts](runtime/desktop-analytics.ts)
- [runtime/mission-cost.ts](runtime/mission-cost.ts)
- [runtime/mission-usage.ts](runtime/mission-usage.ts)
- [runtime/pricing.ts](runtime/pricing.ts)
- [runtime/result-event.ts](runtime/result-event.ts)
- [runtime/session-cost.ts](runtime/session-cost.ts)
- [runtime/spend-categories.ts](runtime/spend-categories.ts)
- [runtime/spend-periods.ts](runtime/spend-periods.ts)
- [runtime/spending.ts](runtime/spending.ts)
- [runtime/spend-sums.ts](runtime/spend-sums.ts)
- [runtime/spent-elsewhere.ts](runtime/spent-elsewhere.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/accounting` and any affected consumers.

## Estimated costs

A run whose provider says what it cost (Claude) is recorded with that figure. For the others the rate card
([pricing.ts](runtime/pricing.ts)) prices the tokens they report, and the row says it is an estimate
(`total_cost_usd_estimated`). A model without a price and a run without tokens have no cost (`NULL`), which is not 0.

Some models cost more when the prompt is long: OpenAI's past 272,000 tokens, Gemini Pro past 200,000, Haiku 5.5 past
100,000. That goes by the prompt of **each request**, and a turn makes many. A recorded Codex build of 60 requests added
up to 4.1 million input tokens and no request passed 90,000. So the sums of a run are never compared with the threshold:
`prompt_range` carries how long its first and its largest request were.

| Run | How long its requests were |
| --- | --- |
| A turn of a Core session | Core says how full the context was when the turn closed; it grew to that from what the session held before (`promptRangeOf`, missions) |
| A review | The same, in a session of its own: it grew from nothing (`context` of a [`SpecModelCall`](../specs/runtime/spec-records.ts)) |
| A live Codex session without Core | Each request is in `thread/tokenUsage/updated`: `last` is the request, `total` the whole thread so far |
| Claude, cut before it said its cost | Each message has its own usage |
| `codex exec`, Gemini with tools, a sub-agent of another provider | Not known: only sums reach the ledger. The run is priced at the standard rates |

The figure is exact while the prompts stay on one side of the threshold. The turn that crosses it pays the long price for
the part of its growth past it, which is an approximation: on recorded turns, scaled so that they cross, it was 6% under
to 2% over on average for a session that already held something, and 10% to 19% under for the first turn of one.

`ai_invocations` and `agent_invocations` keep the figure each run was recorded with, also when a rate or a rule changes
later: limits, totals and the sums told to other computers have already used it.

## What-if pricing

[what-if.ts](runtime/what-if.ts) backs `GET /api/projects/:id/budget/what-if`: it re-prices the *recorded* token usage
of one `provider:model` bucket on another model with the local rate card ([pricing.ts](runtime/pricing.ts)). Both sides
are estimates (the current model is re-priced the same way, so the delta compares like with like); the recorded cost
is reported apart and never enters the delta. A model the rate card cannot price is reported as `noPricing` with null
estimates, never guessed. A long-context price goes by how full an agent turn left its context (`agent_turn_costs`);
a run that was not measured is priced at the standard rates on both sides. The spend-vs-caps read model
and the month-end projection live in the [execution module](../execution/README.md#spend-caps).

## One spend picture per project

[spending.ts](runtime/spending.ts) `getSpending` / `getInvocations` read the
project `ai_invocations` ledger and, when the composition root passes the
desktop DB, the app-level `agent_invocations` rows pinned to the project as the
read-only virtual surfaces `mission` (mission turns, ledger surface `agent-chat`)
and `intent` (the turns of a Spec's build session, ledger surface `flow`). Both
ledgers are disjoint, so the merge never double counts; the ticket filter excludes
agent rows. An unreadable agent ledger degrades to the project ledger alone.
`recordInvocation` keeps rejecting the virtual surfaces.

[spend-categories.ts](runtime/spend-categories.ts) is the pure surface →
category mapping (implementation, missions, specs, code, support) behind
`byCategory` and the `category` filter. An unknown surface lands in `support`, so
nothing is dropped. The client mirrors it in
`client/src/features/analytics/types/spending.ts`; keep both in sync (each side
has a test that every surface maps to exactly one category).

## What the other computers spent

Both ledgers say what **this** computer spent. In a project that is in a cloud profile, the person's other computers
spend too, and each one says its own sums (see [cloud-profiles](../cloud-profiles/README.md#spending)).

- [spend-sums.ts](runtime/spend-sums.ts) adds up the ledgers of a project by local day, category, engine and model
  ([domain/spend-sum.ts](domain/spend-sum.ts)), with the definitions of `getSpending`: finished runs, the estimated part
  inside the cost, runs without a price counted apart. Sums are made in whole nano-dollars and told with at most six
  decimals, so the same runs always read the same. `ledgersTouched` and `spendingMark` say, without adding anything up,
  whether there is something new; a cost corrected later changes the mark of its month.
- [spent-elsewhere.ts](runtime/spent-elsewhere.ts) is the port: accounting does not know where the sums come from
  (`bindSpentElsewhere`, at startup). `getSpending`, `getDesktopAnalytics` and `GET /budget` add `elsewhere` /
  `elsewhereToday` beside their own fields, **which stay of this computer**; whoever shows a total adds both and says how much
  is of each computer. Without anything spent elsewhere the answers are what they were. A project where the others only spent
  in the period before has `elsewhere` too, with nothing but `prev`: the comparison is of all the computers.
- Only whole days are told, so a rolling period leaves out the part of its first day and no day is in two periods. A day begins
  when it began on this computer's calendar, also before a change of the clock (`wholeDays`). A filter that
  the sums cannot answer (surface, status, a minimum cost, a Spec) gives `elsewhereLeftOut` instead of a wrong figure.
- The days are the ones of the computer that spent. One further east may already be in tomorrow: whatever reaches today (today,
  7 days, all) has that day too, told as today. A period that ended before does not.
- `elsewhere` also has what this computer spent and its ledgers no longer have (`here: true`, `hereBefore` in `elsewhereToday`):
  set up again, or the project added again. That is why it is not lost, and why every computer shows the same total. It is never
  called of the other computers.
- Removing a project leaves the turns of its missions in the app's ledger, and leaving a profile leaves the whole project. The
  app-wide answers count both, so they ask with `inApp` and are not told that part again. A project's own answers have none of it.
- Spend limits count only this computer (`onlyThisComputer` in `/budget` and `/budget/caps`): each one stops itself.

## App-wide analytics

[desktop-analytics.ts](runtime/desktop-analytics.ts) (`GET /api/analytics`, the
All-projects analytics page, and the status-bar today figures) counts the app
ledger (`agent_invocations`) exactly like the project ledgers: cost, estimated
part, priced/unpriced counts, the per-day timeline and the five-category
`byCategory` split (same mapping as the project page). A turn pinned to a loaded
project lands on that project's row (`agentTurns`); Home missions (`project_id`
NULL) and turns pinned to a project that is not loaded form one explicit
`kind: 'app'` row (`APP_LEDGER_ROW_ID`). The window clause applies to agent turns too.

## Who spent a Core turn's cost (sub-agents, plan steps)

A provider-native sub-agent (Claude's Task agents) runs inside its parent's
provider process: Core reports each turn's cost as the delta of the session's
cumulative figure since the previous priced turn, while the turn's tokens are
the main thread's own. Background sub-agents therefore land on whichever turn
settles next; the split below makes that visible (see the
[cost audit](../../../COST-ACCOUNTING-AUDIT.md)).

[domain/cost-attribution.ts](domain/cost-attribution.ts) (pure) splits a
reported turn cost: the turn keeps the most its own tokens can cost on the rate card
(`estimateCostUsd(..., { ceiling: true })`: the 1-hour cache-write price, which is
the one Claude Code pays, and the long-context price when the sums pass its
threshold), so a sub-agent is never charged for the main thread, and the residual is carved out
to the sub-agents that reported usage in the turn's accrual window, by the
tokens they reported. Integer micro-dollars from the shared
[`distributeIntByWeight`](../../util/distribute-int.ts): own + shares always sum
exactly to the reported figure. A turn with no reported cost leaves its window
open for the next priced turn; an estimated turn cost, an unpriceable model or
no residual keep everything on the turn. Shares are estimates (`estimated`);
the turn total stays provider-reported. A sub-agent billed on its own
(`billing: 'separate'`) keeps its own billed rows and is never part of a carve-out.

[runtime/session-cost.ts](runtime/session-cost.ts) (`SessionCostProjection`)
is the accounting side of one Core session's projection, op by op: request
counting per open turn, `turn.closed` → the turn's cost and its shares,
`subagent.metered` (once per journal seq), the plan step at a sub-agent's
launch (the step in progress from the session's own plan: `specrails_mission plan`
or the provider's todo tools), `subagent.billed`. The missions projector feeds it
live inside its transaction (a failure rolls back only its savepoint, never the
projection); the journal rebuild below feeds it the same operations. It writes
through a `CostLedger` port ([runtime/mission-cost.ts](runtime/mission-cost.ts)):
`sqliteCostLedger` live, a memory ledger with the same SQL semantics during a
rebuild, so both derive the same rows (`recordTurnCostIn` is idempotent per turn).
Desktop migration 47 keeps the split beside the ledger: `agent_turn_costs`,
`agent_subagent_costs` and the meters on `agent_subagents`. `agent_invocations` is
never rewritten. Every Core turn has one row there, of its own id, written as Core
closes it; the user turns of older versions have random ids, and the read model
links each one to the row reporting the same cost nearest in time.

`costBreakdown` / `missionCost` (index-backed reads) back
`GET /api/agent/conversations/:id/cost` and MCP v2 `specrails_missions(cost)`: own
vs sub-agents, by sub-agent, by plan step (the step in progress when each sub-agent
was launched), per turn (Core timing), and the efficiency metrics:

| Metric | Definition |
| --- | --- |
| `avgContextTokensPerCall` | (input + cache read + cache write) / main-thread requests, over turns observed from their start (requests = tool rounds + the answer) |
| `compactions` | Core's `context.compacted`; without it, a context that shrank by >40% between consecutive turns of a session (`detected`, estimated) |
| `costPerCompletedStepUsd` | billed cost of the scope / completed steps of its plans |
| `replyLatency` | user message → first reply of a user turn (median, p90); background replies are not answers |
| `estimated`, `rebuiltTurns` | `apiCalls` / `avgContextTokensPerCall` count turns rebuilt from the journal (their request rounds were reconstructed after the fact) |

`breakdown.attribution` says how much of the billed cost the split covers:
`complete` when the attributed Core turns plus the separately billed sub-agents'
own billing reconcile with the provider-billed `agent-chat` / `flow` ledger rows of
the scope (net, a micro-dollar of rounding per row, at least $0.001),
`rebuilding` while they do not and a rebuild of the mission is pending or in
progress, `partial` otherwise, with `unattributedUsd`, `uncheckedSessions`
(sessions never checked against their journal: a rebuild may add to the split)
and `unledgeredUsd` (Core-reported turn cost the ledger never recorded).

The client shows them only on demand: the composer's cost panel
(`CostBreakdownDetails`) and a finished sub-agent's expanded row.

## Consumption by agent

[runtime/mission-usage.ts](runtime/mission-usage.ts) (`missionUsage`) answers
"who processed how many tokens, and what did it cost" for a mission (every Core
session), in one token meaning for every provider
([domain/agent-usage.ts](domain/agent-usage.ts), pure): `inputTokens` is fresh
input only (Codex counts cached input inside it, so the cached part is taken out
by the rate card's `inputIncludesCacheReads`, else every provider but Claude);
`null` is "not reported", never zero, and no token is estimated.

| Agent | Tokens | Cost |
| --- | --- | --- |
| `main` (the mission's own sessions) / `intent:<flowId>` (the sessions of each flow, such as a Spec's build) | `agent_turn_costs` main-thread sums | `own_micros` |
| `subagent` (native) | `agent_subagents.consumed_json` (Core 5.26 `subagent.usage.consumed`); a Codex thread before 5.26: its `usage_json` totals | carved shares (estimated) |
| `delegated` (billed on its own) | its own provider's `usage_json`, normalized | its billed rows |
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
rows) and `agent_subagents.consumed_json` / `context_json`. Served by
`GET /api/agent/conversations/:id/usage` (`detail=1`: every sub-agent; `limit`),
the `agent_usage` push (`missions/runtime/mission-usage-push.ts`: on a projection
change, at most one per mission per second, the last state always sent) and MCP v2
`specrails_missions(usage)`.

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
  published plan and links each launched sub-agent with the plan's rule
  (`launchLink`: the step its marker names, else the single step in progress),
  else the first step in progress, as live projection does. Before the
  session's first plan call there is no step.
  Background turns carry their deterministic ledger id; a user turn only when
  that row exists.
- **Commit.** Turns closed before the rebuild began are written with their
  shares and a flag (`agent_turn_cost_rebuilds`), insert-or-ignore, in
  batches; plan steps only where unset. Then, in one synchronous transaction
  after checking the cursor (replaying what live projection applied meanwhile),
  the turns that closed during the rebuild are replaced, the meters are set to
  what a replay from the first event leaves and the session's marker becomes `done`.
- **Progress marker.** `agent_cost_backfill` (one row per checked session:
  `done` with `checked_seq`, `no-journal`, `failed` with the error) and the
  flags (`agent_turn_cost_rebuilds`) are desktop migration 51. A restart
  resumes with the sessions not checked yet; an interrupted rebuild (flags
  without a `done` marker) is finished. A projection reset during a rebuild
  sends the session to the back of the line.
- **Slices.** Units are bounded (journal seq spans that halve after a slow unit
  and double after a fast one, at most 128 events; writes of at most 100 rows);
  a slice works for 6 ms, then yields. Background slices are 40 ms apart and
  start 10 s after the startup warm-up (`startCostBackfill`, `server/index.ts`);
  requested work goes back to back, ahead of the background. `stats` reports
  wall and CPU time per slice (p50/p95/max) and per phase.
- **Triggers.** Startup: every projected session not checked yet (or failed),
  most recently updated missions first. On demand:
  `POST /api/agent/conversations/:id/cost/rebuild` (`waitMs` ≤ 30 s) and MCP v2
  `specrails_missions(cost, options.rebuild:true)` (a local write: no provider
  call, no confirmation), which answer with the progress.

Measured on a copy of a real mission (7 sessions, ~49k journal events, 70
turns rebuilt, 1,236 sub-agent rows) on a loaded machine: 0.58 s of work in 85
slices; wall time per slice p50 6.5 ms, p95 8.6 ms, max 17 ms; CPU time p95
7 ms, max 9 ms. The split reconciles per turn (own + shares = reported) and
with the ledger (one turn the ledger never recorded shows as `unledgeredUsd`).

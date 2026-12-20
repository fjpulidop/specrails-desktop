# Execution core

Limits on spend (daily, weekly and monthly caps), the environment an agent
process is given, and the shared spawn of one AI-CLI invocation. The
[public API](index.ts) re-exports the pieces other capabilities read.

[Agent environment policy](domain/agent-env.ts) is pure: `buildAgentEnv` returns
the source unchanged in `inherit` mode and, in `minimal` mode, a fresh object with
the shared allowlist, Windows essentials (case-insensitive on Windows),
`SPECRAILS_*`, the provider names and the passthrough values. Project wiring is
in `server/project-env.ts`; provider names come from each adapter's `envAllowlist`.

[spawn-lifecycle](runtime/spawn-lifecycle.ts) (`runAiCliInvocation`) is the shared
core of one AI-CLI invocation: spawn the provider binary, parse its stream, capture
the session id and settle once on close, timeout or spawn error. Mission turns use
it (`missions/runtime/agent-chat-manager.ts`); what to do after close stays with the
caller.

Processes a CLI leaves behind in a Spec's checkout are reaped when the checkout is
released; see [terminals › Leftover processes](../terminals/README.md#leftover-processes-in-spec-checkouts).

## Daily budget admission

[daily-budget](domain/daily-budget.ts) defines the shared `daily_budget_exceeded` 409 body:
scope, amounts, `resetsAt`, detail and action. [daily-budget-gate](runtime/daily-budget-gate.ts)
binds one project's connection and the app-wide snapshot. It fails open when the budget
can't be read. The composition root (`server/project-context-budget.ts`) exposes it as
`ProjectContext.dailyBudgetRejection`: it refuses starting a Spec built alone and launching
a chain, and while a limit is used up the rail supervisor holds every rail of the project.
`createDailyBudgetHeadroom` exposes the tightest budget (project or app-wide) read-only as
`ProjectContext.dailyBudgetHeadroom`, so the UI can warn *before* the gate would refuse.

## Spend caps

[spend-caps](domain/spend-caps.ts) (pure) holds the local periods (day, week from Monday, month),
the cap vocabulary and the month-end projection (integer cents; average of the last 14 completed
local days × days left + month to date; null without a completed day). `readCapStatuses` in
[daily-budget-gate](runtime/daily-budget-gate.ts) is the single read of every configured cap
(project day/week/month, then app-wide); the admission gate, the headroom, the inbox and the
Budget panel ([budget-overview](runtime/budget-overview.ts)) all derive from it. The daily
rejection body has no `period`; week/month add it. Storage keys are in
[budget-storage](adapters/budget-storage.ts).

Mission turns live in the app ledger (desktop.sqlite `agent_invocations`), other recorded
costs in the project's `ai_invocations`. The composition root passes the desktop DB as
`appLedgerDb`: a project's caps (gate, Budget panel, projection) add the turns pinned to the
project, and the app-wide caps add every turn, pinned or not (`appWideSpendSince`). The
app-wide daily budget uses the same basis as the other caps (all recorded costs since the
LOCAL day start). An unreadable ledger adds nothing (fail-open). A conversation already at
work is not stopped by a cap, but its spend counts, so the next start is refused until the
cap resets or is raised.

## Reviewed public entry points

- [index.ts](index.ts)
- [runtime/budget-overview.ts](runtime/budget-overview.ts)
- [runtime/daily-budget-gate.ts](runtime/daily-budget-gate.ts)
- [runtime/spawn-lifecycle.ts](runtime/spawn-lifecycle.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes.

Run `npx vitest run server/modules/execution` and any affected consumers.

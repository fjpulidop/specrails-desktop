# Tracking cost

What Specrails records about AI spend, how it is grouped, and how spending limits stop work.

## What gets recorded

Mission turns (defining and building a Spec, live or on a rail) and their sub-agents are recorded in the app-level `agent_invocations` ledger. Other AI calls a project makes (for example file summaries in the code explorer) write one `ai_invocations` row tagged with a **surface** (`Surface` in `server/modules/accounting/runtime/ai-invocations.ts`). A turn is never counted in both ledgers.

Every surface belongs to one of five categories (`server/modules/accounting/runtime/spend-categories.ts`), so the breakdown always adds up to the total: **Implementation**, **Missions**, **Specs**, **Code** and **Support**. Surfaces of features that no longer exist stay in their category, so older history still adds up. An unknown surface lands in Support.

A mission pinned to a project counts in that project's Analytics and limits; Home missions count only app-wide.

Averages leave out failed and aborted rows; those still count in the run count and the failure rate.

## Billed and estimated cost

- **Claude** reports its own cost: the figure is billed and exact.
- **Codex** does not report cost, so Specrails estimates it from a local price list (`server/modules/accounting/runtime/pricing.ts`) and the recorded tokens. Estimated figures show a `~`.
- A model missing from the price list gets no cost at all, never a made-up one: the row shows a blank cost.
- On a subscription plan there is no per-use dollar cost, so Analytics shows turns and plan limits instead.

## Analytics

Open **Analytics** from the project sidebar for one project, or from the left sidebar or ⌘K for all projects. It shows the total for the period, where the money went by category, a daily timeline, spend limits, providers and models, top specs, the raw invocations table and exports (summary and raw, CSV and JSON). Period and filters are kept in the URL. The same figures are available over MCP (`specrails_analytics`).

## Spending limits

**Analytics → Spend limits** sets daily, weekly and monthly limits in USD, per project and app-wide. Days, weeks (from Monday) and months (from the 1st) are counted in local time, and every limit includes mission spend. The panel shows what is spent against each limit, a month-end projection (an estimate from the last 14 days) and a **What if** that re-prices recent usage on another model.

When a limit is used up:

- **A rail does not start.** Launching a Spec or a chain on a rail answers `409` with the limit, what was spent and when it resets. Building live is still allowed: you are there.
- **A running rail waits.** Between turns, the supervisor holds every rail of the project (`Paused: spending limit`) until the limit resets or you raise it. A turn already running finishes.
- The inbox lists the reached limit, with **Raise limit**.

Each Spec also has its own limit in its rules: the most time the agent may work and the most it may spend on that Spec. At 80% the supervisor tells the agent to get to a delivery; at 100% it stops the rail. Time spent waiting for a provider's usage limit or the network does not count.

The per-run limit field is still stored and shown, but nothing enforces it: per-Spec limits replace it.

## See also

- [Creating specs](creating-specs.md): the rules of a rail.
- [Using Codex](codex.md): estimated cost.
- [Subscription usage](subscription-usage.md): plan allowance across all your use.

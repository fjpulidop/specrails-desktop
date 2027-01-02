# MCP v2 (`server/mcp/v2`)

The MCP surface: one catalog of 11 resource-style tools, envelope v2,
decision-ready state, bound confirmations, localized text and response budgets.
External clients and the paired phone get the catalog; an in-app (first-party)
mission turn also gets its own `specrails_mission` and the in-app instructions.

Contracts, file ownership per work package, helper APIs, test patterns and
budgets: [docs/internals/mcp-v2.md](../../../docs/internals/mcp-v2.md).

| Path | Role |
|---|---|
| `index.ts` | `registerV2Surface`, `v2Catalog` and the instructions exports |
| `core/registry.ts` | `defineTool`, the per-call pipeline (admission, tiers, fields, language, confirmation, envelope, size guard) |
| `core/envelope.ts` | envelope v2, `result()`, `V2ToolError`, minified rendering |
| `core/views.ts`, `core/cursor.ts`, `core/size-guard.ts` | common fields, views, cursors, response caps |
| `core/refs.ts` | global refs and fuzzy project resolution |
| `core/status-map.ts`, `core/decision-state.ts`, `core/decision-sources.ts` | status vocabulary, `DecisionState`, offers from domain rules |
| `core/confirm.ts` | confirmTokens (HMAC, single use, stale detection) and the spend threshold |
| `core/choices.ts` | decision points as choices: the client's form (elicitation), the agent's menu fallback, free text |
| `core/lang.ts`, `i18n/**` | language resolution and message catalogs |
| `core/text.ts` | shared value helpers (`present`, `asRecord`, `rowsOf`, `clip`, `clipDeep`) |
| `core/untrusted.ts` | untrusted-content pointers, `neutralize`, `reveal`, `clipUntrusted` |
| `core/loopback.ts` | loopback routes: `apiRow` (raw route errors), `api` (typed `V2ToolError`, a spent limit as `budget_exceeded`), `maybe` |
| `core/cloud.ts`, `core/ownership-refusals.ts` | cloud profiles in every answer: the profile of a project and what another computer builds (nothing asked while the feature is off); the refusals of a change that meets one; how the words of another computer go inside a sentence (`inLine`, `strangerName`) |
| `core/bus.ts` | bounded bus waits (`listen`, `waitMsOf`) |
| `core/forecast.ts` | cost forecasts of a mission turn: `turnCostBand`/`turnCostFromLedger` |
| `core/board.ts`, `core/spec-events.ts` | a project's Specs, rails and chains at a glance; Spec and chain moves into the event journal |
| `core/schedule.ts`, `core/schedule-events.ts` | what starts by itself at an hour: its lists in the words of the window, the hour in every other answer, and its nights in the event journal |
| `core/spec-rail.ts` | how a Spec built alone stands, for the answers that show one: why its rail is at rest, and until when |
| `tools/*.ts` | one file per tool; `spec-records.ts` is `specrails_specs(record)`, with agreeing to an Intent in `spec-agree.ts`; `cloud-profiles.ts` is `specrails_projects(profiles)`; `mission.ts`, `mission-spec.ts` and `mission-intent.ts` are `specrails_mission` |
| `instructions.ts` | server instructions (≤ 600 tokens; `prompts.test.ts` checks every protocol rule is stated) |
| `prompts.ts` | MCP prompts: start-my-day, review-waiting, why-stopped, build-alone, launch-chain, spend (choice-driven) |
| `guide.ts` | v2 guide topics for `specrails_system(help, topic)` and `specrails://guide/{topic}` (an in-app agent gets the operator guide, `../guide.ts`) |
| `docs-reference.ts` | generates `docs/agents/mcp.md` from the catalog (`UPDATE_MCP_DOCS=1` on `docs-reference.test.ts`) |
| `../connect/` | one-command connect for Claude Code and Codex (`/api/mcp-admin/connect`, `specrails-desktop mcp connect`), the entry's stable Node (`node-path.ts`) and the read-only `mcp doctor` (`doctor.ts`, `/api/mcp-admin/doctor`) |
| `__fixtures__/harness.ts` | shared test harness (`registerTools` wires `dispatch` between tools) |

Tests: `npx vitest run server/mcp/v2` (the budget test needs the `js-tiktoken`
dev dependency).

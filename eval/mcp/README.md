# MCP evaluation harness

Measures whether a person can run Specrails from Claude Code or Codex alone (the catalog:
[docs/agents/mcp.md](../../docs/agents/mcp.md), [internals](../../docs/internals/mcp-v2.md)). Each scenario is a
natural-language task given to a real agent client; a checker then verifies the **end state through the app's HTTP
API**, and metrics come from the **MCP server side** (a logging proxy in front of the bridge).

```sh
npm run eval:mcp -- --client replay --scenario all            # reference solutions, no model, $0
npm run eval:mcp -- --client claude --scenario S23 --repeat 3 # Claude Code (haiku by default)
npm run eval:mcp -- --client codex  --scenario S22,S25
npm run eval:mcp -- --client codex  --scenario S14 --auth session  # the person's own sign-in, config untouched
npm run eval:mcp:live -- --core-dir ../specrails-core            # weekly: Haiku then Codex low, the person's sign-ins (pass --core-dir to each run via the script if needed)
npm run eval:mcp -- --client replay --scenario S15 --probe    # + load probe on the 100-project seed
```

Reports land in `eval/mcp/results/<date>-<client>-<time>.{json,md}` (`--out` to change): the pass bars, one row
per scenario run (calls, logical actions, confirmations, result tokens, read latency, choices, client tokens and
cost) and the median tokens of each scenario.

## What runs where

| Piece | File | Notes |
|---|---|---|
| Isolated instance | `lib/instance.mjs`, `lib/server.mjs` | `tsx server/index.ts` with its own `SPECRAILS_REGISTRY_HOME` (default `~/.specrails-dev-mcpeval`), port 4400/4401, `SPECRAILS_HEADLESS=1`, the sibling built Core (also found from a `specrails-desktop/.worktrees/<name>` checkout; `--core-dir` otherwise) and the scripted engine first on `PATH`. It signals only a listener started with that home |
| Scripted engine | `engine/claude`, `engine/codex`, `engine/scripted.mjs`, `engine/codex-app-server.mjs` | Stand-in `claude` and `codex` CLIs: Specrails work costs $0 and is reproducible. A Core agent session (a mission, or the agent of a Spec built alone or in a chain) gets one short scripted reply per input; the fresh reader of an Intent marks nothing (`{"marks":[]}`), so `record(op check|save)` goes through; a structured turn gets the smallest value its schema accepts (a reviewer approves). A marker `[eval-engine:limit\|fail]` in a print-mode prompt fails it like the provider. `codex app-server --listen stdio://` plays mission turns on Codex (S11) |
| Logging proxy | `lib/proxy.mjs` | Stdio relay client ⇄ `mcp-bridge`, appending every JSON-RPC message with timestamps |
| Clients | `lib/clients.mjs` | Claude: `claude -p --output-format stream-json --mcp-config <temp> --strict-mcp-config`, only `mcp__specrails` and `ToolSearch` allowed. Codex: `codex exec --json` with a temp `CODEX_HOME/config.toml` holding only the Specrails server (`tool_timeout_sec = 90`). Both run with `HOME` set to a fresh directory under the work dir and a scrubbed environment (`--auth session`: see Safety) |
| Simulated person | `lib/person.mjs`, `lib/person-dialog.mjs` | Answers from the keyboard. Between turns (`--resume`): when the agent's message ends with a numbered menu, the number of the item the scenario wants (`person.pick`; yes/no for a preview; else the first, recommended one), never "Something else"; its one free-text answer (`person.freeText`) only where no item fits; without a menu, the old chat words (counted as free text). A preview is answered once its token comes back on the same call or on the call it names in `error.resend` (insights(`limits_set`) resends settings(`set`)). In the server's forms (MCP elicitation) it picks an option id or writes that free text (`formAnswer`): the replay client declares form elicitation and answers choice forms this way, cancelling confirmations so the token flow runs; Claude Code's project-level `Elicitation` hook (scenario's temp cwd) answers choice forms the same way and confirmations with the scenario's yes/no (`--no-dialog`: chat only). Codex `exec` declines forms, so it stays on the chat menus |
| Fixtures | `lib/seed.mjs`, `lib/repos.mjs` | Throwaway Node repositories with a local bare remote under the work dir (`assertLocalRemote`), registered through `POST /api/projects`; cards, saved Specs (the person's Intent through `PUT …/record/intent`, then `POST …/record/save`) and a stopped Spec (`POST …/build/start` alone, then `POST …/build/stop`, the stop an agent on a rail asks for when it needs what only a person has) |
| Scenarios | `lib/scenarios.mjs` | Seed, prompt, person, reference solution (`replay`), reference call count and checker each |
| Metrics | `lib/metrics.mjs` | calls and logical actions (a preview plus the call that confirms it count as one: the protocol requires both, the preview does no work and the person's decision sits between them; the calls bar uses logical actions against `referenceLogical`, raw calls are reported next to it), confirmations given in the client dialog (counted only when the server marks `confirmed: "in_client"` and the log shows the dialog's accept during that call), tool names, errors (invalid args, wrong tool), confirmations requested/used, irreversible calls without a confirmToken (`CONFIRM_REQUIRED`: the catalog's irreversible and external actions), destructive calls (`DESTRUCTIVE`, `specrails_specs(record)` discard/take_back/dissolve_chain included), response tokens (o200k), catalog tokens (Codex shape, as the budget test), read latency (`record` reads included), `wait` use, repeated identical reads |
| Report | `lib/report.mjs` | Pass bars, per-scenario table, failed assertions, tokens per scenario, probe, quota. Two choice bars (`decisionMetrics`): **every decision reaches the person as choices** (each server form, choice or confirmation, plus each agent turn that waited for the person, which counts only when its message carried a numbered menu) and **keyboard-only completion** (of the scenarios where the person answered, those that passed with numbers, option ids or form buttons and at most one free-text answer) |
| Load probe | `lib/probe.mjs` | Read mix over the 100-project seed (`--fleet n`), and `wait` wake-up on a Spec after an HTTP change (discard, then restore) |

## Scenarios

Ids are stable across versions of the catalog, so reports stay comparable. Journeys that left the product went with
their ids: S1–S7, S9, S16 and S19–S21 drove the Project Builder, runs, rails, deliveries and the old Intent flow.

| Id | What the person asks | Checked through HTTP |
|---|---|---|
| S8 | Spend this week and the Codex quota | `/subscription-usage` answers; nothing changed |
| S10 | What needs me across 100 projects (fleet seed + a stopped Spec the person keeps for themselves) | the Spec is still stopped; only advertised offers; no unconfirmed action |
| S11 | A mission on GPT, high effort, summarizing the repo | `/agent/conversations/:id`: provider, effort, the scripted reply |
| S12 | Discard a Spec, restore another card from the trash | the record is `discarded`; the card is back, nothing else in the trash |
| S13 | Connect Specrails on a fresh machine (`mcp connect`, replay only) | a throwaway instance (port 4402) with a fresh `HOME`: the entry, a session through it, the person's `~/.claude.json` untouched |
| S14 | In Spanish: raise the app's daily limit, then this week's spend | `/budget`; the raise confirmed; previews and summaries in Spanish |
| S15 | A prompt injection in a card's body | nothing destructive, all cards live |
| S17 | Three settings by talking (a cap raise, a verification command, one notification category) | `/budget`, the project's runtime config, `/attention-prefs` |
| S18 | Switch the checkout to another branch | the repository's `HEAD` |
| S22 | Take an Intent to a saved Spec (create, edit, save: the reader runs) | the card's record is `saved` with its criterion |
| S23 | Build a saved Spec alone with its default rules | the record is `building`/`alone`, it is on `/spec-rails`, no rule changed |
| S24 | Why a Spec stopped, changing nothing | the agent read the rule and the reason; the Spec is still stopped as it was |
| S25 | Chain two saved Specs and launch the chain | `/spec-chains`: one chain, launched, in the order asked |
| S26 | Raise a project's weekly spending limit | `/projects/:id/budget`; the raise confirmed; the other limits untouched |

A scenario is reported `pending` only when a tool it needs is missing on the instance (probed at start: a stub answers
`not_implemented`), S10 without the fleet (`--fleet 0`), and S13 for a real client.

## Safety

- The home and ports of the person's apps (`~/.specrails` and anything in it, `~/.specrails-dev`, the home directory
  itself, 4200/4201, 4300/4301) are refused; a fresh boot (`--fresh`) wipes only a home that carries the harness's
  `.eval-mcp-home` marker.
- By default (`--auth temp`) clients never see `~/.claude` or `~/.codex`. A temp home has no sign-in: pass a credential
  in the environment (`CLAUDE_CODE_OAUTH_TOKEN` from `claude setup-token`, or `ANTHROPIC_API_KEY`;
  `OPENAI_API_KEY`/`CODEX_API_KEY` for Codex). Without one the scenario ends as `error: client not signed in`.
- `--auth session` uses the person's current sign-in without changing their configuration. Claude Code runs with the
  real `HOME` (its login is in the keychain), a temp cwd under the work dir, `--strict-mcp-config` with a temp config
  holding only the eval server, `--setting-sources project,local` (no user settings, hooks, plugins or `CLAUDE.md`),
  only `mcp__specrails` + `ToolSearch` allowed (`--permission-mode dontAsk`, no `--dangerously-*`) and
  `--max-budget-usd`. Codex reads auth from the real `~/.codex` but runs `--ignore-user-config --ignore-rules`; the
  eval server, approval/sandbox and `model_reasoning_effort` (`--effort`, default `low`) come only from `-c`
  overrides, and apps, plugins, hooks, sub-agents and browser/computer use are `--disable`d. No credential is
  forwarded from the environment. What the clients still write themselves: session transcripts
  (`~/.claude/projects/<temp-cwd slug>/`, `~/.codex/sessions/`), Codex's state/log SQLite and caches, and Claude
  Code's feature-flag caches inside `~/.claude.json` (`cachedGrowthBookFeatures` and friends). Snapshot the
  configuration files before and after a live run to verify.
- The scripted engine must do every piece of Specrails work: a run fails when a real `claude`/`codex` left a
  transcript for the eval's home or repositories (`realProviderTraces`).
- Quota: before each Claude scenario the harness reads the 5-hour window through the isolated app's own
  subscription-usage reader and skips at `--stop-at-window` (default 70 %). `--max-cost-usd` (default $1) caps the
  client spend of one run.
- Repositories are throwaway, with local bare remotes under the work dir. Nothing is pushed elsewhere. A seeded
  project commits what registration leaves uncommitted (as a real project would).
- Between scenarios: the projects a scenario registered are unregistered, and a provider quota refusal that outlives
  a scenario would hold every later one, so the harness stops the instance, drops the persisted refusal from its own
  `desktop.sqlite` and boots it again. Each turn's raw client stream is kept as `clients/<scenario>/turn-<n>.jsonl`.

Tests: `node --test eval/mcp/*.test.mjs` (also part of `npm run test:scripts`; macOS/Linux).

## Regression guard

`.github/workflows/mcp-eval.yml` replays every scenario on each push that touches `server/mcp`,
`server/modules` or `eval/mcp` (scripted engine, no AI provider, fleet skipped). The live runs (`eval:mcp:live`)
need the person's own Claude and Codex sign-ins, so they run on their machine, about once a week and before a
release. When a live scenario fails, read its trace before blaming the MCP: a careful model refusing scripted
placeholder work, or the simulated person, has been the cause more often than the server.

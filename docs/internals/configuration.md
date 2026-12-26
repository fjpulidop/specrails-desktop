# Configuration

App settings, project settings, Spec rules, spending limits, environment
variables and the `~/.specrails/` data directory. The server binds to
`127.0.0.1` only; everything here is local.

Providers: a project can use Claude Code (`claude`, default model `sonnet`),
Codex (`codex`, `gpt-6.2-sol`), Gemini CLI (`gemini`, `gemini-3.5-flash`), Kimi
Code (`kimi`, `k3`) and local OpenAI-compatible engines. Defaults come from
each adapter in `server/providers/`. Each CLI signs in on its own; Desktop
stores no provider credentials.

## Authentication

- The server creates a token on first run and keeps it in
  `~/.specrails/desktop.token` (mode `0600`). There is no setting to turn it off.
- Every `/api/*` route needs it (`Authorization: Bearer` or `X-Desktop-Token`),
  except `/api/health`, `/api/token` and `/api/docs`. A WebSocket sends it as
  the `desktop-token.<token>` subprotocol.
- Only the app's own pages may ask, over HTTP and WebSocket
  ([local-origins.ts](../../server/local-origins.ts)): `localhost` and
  `127.0.0.1` on the port of the server, the windows of the desktop shell
  (`tauri://localhost`, `tauri.localhost`) and the development client on
  `SPECRAILS_DEV_CLIENT_PORT` (`4201` when the server runs from its sources, none
  in the built app). Any other page gets `403`, also one of this computer on
  another port. Whoever sends no `Origin` (the CLI, an MCP client) is not a page.
- No page can show the server inside a frame.
- MCP clients use a separate scoped token, `~/.specrails/mcp.token`.

To rotate the app token: stop the app, delete `desktop.token`, start again.

## App settings

Stored in `~/.specrails/desktop.sqlite`, table `desktop_settings`.

| Setting | Key | Default |
|---|---|---|
| Theme | `ui_theme` | `system` (also `graphite`, `graphite-light`, `specrails`, `dracula`, `aurora-light`, `obsidian-dark`, `code-rain`, `galaxy`) |
| Language | `ui_language` | unset: follow the OS (`en`, `es`, `fr`, `de`, `pt`, `it`, `zh`, `ja`) |
| App-wide spending limits | `desktop_daily_budget_usd`, `desktop_weekly_budget_usd`, `desktop_monthly_budget_usd` | unset: no limit |
| Rails at once | `harness_rail_capacity` | `2` |
| File summaries: language and monthly limit | `summary_language`, `summary_monthly_budget_usd` | `en`, `5.00` |
| Mission agent instructions | `mission_agent_instructions` | unset (a project's own instructions replace them) |
| Agents may clone public repositories of other owners | `agent_public_github_repos` | `false` |
| Where agent clones go | `agent_clone_root` | `<home>/repos` |
| Sub-agents in missions without a project | `agent_allow_subagents` | on (only `'false'` turns it off) |
| Who runs sub-agents (no project) | `agent_subagent_runtime` | `null`: the mission's own provider |
| MCP "ask before spending" threshold | `mcp_confirm_above_usd` | `0.5` |
| Terminal defaults | `terminal.*` | built-in |

Also app-wide, each with its own screen: webhooks (`webhooks` table), the
Companion gateway, MCP access and tiers, connectors in missions, notifications.

The server port is not a live setting: it comes from `--port` (default `4200`).

## Project settings

Stored per project in `jobs.sqlite`, table `queue_state`, keys `config.*`
(`server/modules/project-settings/`).

| Setting | Key | Default |
|---|---|---|
| Integration branch (checkouts start from it, pull requests target it) | `config.integration_branch` | empty: the repository default |
| Environment variable names passed to agents | `config.worktree_env_passthrough` | `[]` |
| Copy gitignored `.env*` files into Spec checkouts | `config.worktree_env_files` | off |
| Agent environment | `config.agent_env_mode` | `inherit` (or `minimal`) |
| Sub-agents allowed | `config.allow_subagents` | on |
| Who runs sub-agents | `config.subagent_runtime` | `null` |
| User MCP servers in missions | `config.agent_mcp_servers` | `{ mode: 'app' }` |
| Session renewal override | `config.session_renewal` | `null`: the app value |
| Agent actions audit retention (days, 1–3650) | `config.agent_audit_retention_days` | `30` |
| Execution slot classes | `config.execution_slots` | `[]` (used only when Core supports slots) |
| Spending limits | `config.daily_budget_usd`, `config.weekly_budget_usd`, `config.monthly_budget_usd` | unset |

Outside the database, in `~/.specrails/projects/<slug>/`:

- `agent-instructions.md`: the project's instructions for its agents.
- `spec-rules.json`: the project's default Spec rules (below).
- `spec-reviewer.json`: `{ driver, model, effort? }` of the reviewer. Without
  it, the review runs with the provider and model of the mission that builds.

The rules inventory (`.specrails/rules.json`) is written by Core; see
[existing-project anchoring](existing-project-anchoring.md).

## Spec rules

Every Spec starts with the project's rules; the person can change any of them
for one Spec. They matter most on a rail, where the supervisor enforces them
(`server/modules/specs/domain/spec-record.ts`, `DEFAULT_SPEC_RULES`).

| Rule | Default | Meaning |
|---|---|---|
| `machine` | `{ strict: true, allow: [] }` | No sudo, system configuration or credentials, except what `allow` lists |
| `keepTheBar` | `true` | Never pass by deleting or disabling tests or lowering a threshold |
| `budget` | `{ minutes: 240, spendUsd: null }` | Working time and spend for the Spec; `null` is no limit |
| `personOnly` | `{ provided: [] }` | What only a person has, and what was handed over in advance |
| `noProgress` | `{ warnAt: 3, stopAt: 6 }` | The same failure again: warn, then stop |
| `specrailsFailure` | `{ retries: 1 }` | Retries after a failure of Specrails itself |

## Spending limits

Limits are plain settings, per project and app-wide, for the day, the week
(from Monday 00:00) and the month (from the 1st), in the machine's local time.
They count the recorded cost of every AI call of the project plus the mission
turns pinned to it; app-wide limits count everything.

When a limit is reached, rails are held (the supervisor does not continue
them) and the inbox shows a `limit` item. A Spec's own `budget` rule is
separate: a rail is warned when most of it is used and stopped when it runs
out. Routes: `/api/budget`, `/api/projects/:id/budget` and their `/caps`.

## Jira status mapping

In the project's Jira connection, map **To Do**, **In Progress**, **On
Review**, **Done** and **Cancelled** to your Jira statuses. Automatic uses
Jira's status categories. The API takes status names or IDs, never transition
IDs. A linked issue follows its Spec:

| Spec moves to | Jira |
|---|---|
| saved | To Do |
| building | In Progress |
| delivered | On Review (with the pull request link) |
| closed | Done, with a comment |
| discarded | Cancelled (the configured discard status), else To Do |

Writes go through a per-issue outbox. A failed write can be retried after
fixing the mapping; a transition replaced by a newer one is kept as
`superseded` and never reverts newer work. Jira still decides which
transitions the account may apply.

## CLI

See [the CLI reference](../cli.md). `--port <n>` targets another port;
`--project <name|path>` targets a project (by default, the project registered
at exactly the current directory).

## Environment variables

### Project execution environment

Project settings store the **names** of variables to pass to agents (for
example `NODE_AUTH_TOKEN`), never their values. Values already in Desktop's
environment win. On macOS and Linux, a missing name is read from the login
shell (`$SHELL -l -i -c`, between sentinels; text the profile prints is
ignored). Windows uses the inherited environment only.

- The probe runs in the background when a project opens or its names change,
  and before a result expires. Its time limit is 10 s
  (`SPECRAILS_LOGIN_SHELL_TIMEOUT_MS`, at most 120000). A name never checked
  gets a synchronous fallback of at most 1.5 s at spawn time.
- Recovered values live 10 minutes in the project's memory, never on disk.
  Failed lookups are retried after 30 s.
- Status per name, without values: `inherited`, `recovered`, `not-defined`,
  `probe-timeout`, `probe-failed`, `pending`
  (`GET /api/projects/:id/env-passthrough/status`, `POST …/recheck`, MCP
  `specrails_env`).

**Agent PATH.** Core runs installs and verification with the login shell's
PATH first, so checks use the person's own Node. Agents get the same order
(`withProjectLoginPath` in `server/path-resolver.ts`): login-shell entries
first, then the inherited ones. Otherwise an agent's `npm install` would build
native addons for Desktop's bundled Node. `SPECRAILS_PROJECT_LOGIN_PATH=0`
keeps the inherited PATH.

**Agent environment mode** (`agentEnvMode`):

- `inherit` (default): agents get Desktop's environment plus the passthrough
  names.
- `minimal`: agents get only a shared allowlist (`PATH`, `HOME`, `USER`,
  `SHELL`, locale, temp dirs, `TERM`, `TZ`, `XDG_*`, proxy and certificate
  variables, Windows essentials), Specrails' own `SPECRAILS_*` variables, the
  auth and config names their provider declares (`envAllowlist` in each
  adapter: `ANTHROPIC_*`/`CLAUDE_*` for Claude, `CODEX_*`/`OPENAI_*` for Codex,
  `GEMINI_*`/`GOOGLE_*` for Gemini, `KIMI_*`/`MOONSHOT_*` for Kimi, `apiKeyEnv`
  for a local engine) and the passthrough names. Everything else (`AWS_*`,
  `GITHUB_TOKEN`, database URLs) is withheld; add a name to the passthrough
  list when a tool needs it. Core session hosts get every registered
  provider's names.

One builder applies the mode to every project agent
(`resolveProjectAgentEnv` in `server/project-env.ts`, policy in
`server/modules/execution/domain/agent-env.ts`). It applies to processes
started after the change. `GET /api/projects/:id/agent-env/status` lists what
passes, without values. Over MCP the mode can be read, never changed.

### Ports of Spec checkouts

Every checkout under `~/.specrails/projects/<slug>/worktrees/` leases a block
of 10 ports, so Specs built at once do not fight over one port. Processes
started in it receive:

| Variable | Value |
|---|---|
| `PORT` | First port of the block, only when `PORT` is not already set |
| `SPECRAILS_RUN_PORT` | First port of the block |
| `SPECRAILS_RUN_PORT_RANGE_START` / `_END` | The whole block |

Leases are kept in `~/.specrails/run-ports.json` (mode `0600`). The area is
set with `SPECRAILS_RUN_PORT_BASE` (default `30100`),
`SPECRAILS_RUN_PORT_BLOCK_SIZE` (`10`) and `SPECRAILS_RUN_PORT_BLOCKS` (`200`).
See [terminals › Run worktree ports](../../server/modules/terminals/README.md#run-worktree-ports).

### Browser tool

Processes in a checkout also get `SPECRAILS_BROWSE`, the launcher of
Desktop's headless browser tool (written to `~/.specrails/browser-tool/`).
Agents use it to look at the UI they build. It uses the app's bundled Chromium
when present, else Playwright's in `~/.specrails/browsers`.
`SPECRAILS_PLAYWRIGHT_DIR` names the Playwright package to load; without one,
no `SPECRAILS_BROWSE` is set. See
[browser](../../server/modules/browser/README.md).

### Switches

All are on unless set as shown.

| Variable | Effect |
|---|---|
| `SPECRAILS_CLOUD_PROFILES=true` | Turns on cloud profiles, and what the in-app guide says of them (off by default; `false` keeps them off whatever `SPECRAILS_CLOUD_URL` says) |
| `SPECRAILS_CLOUD_URL` | Another Specrails Cloud server, for development. Setting it also turns cloud profiles on |
| `SPECRAILS_CODEX_BETA=0` | Turns off the Codex provider (legacy name `SPECRAILS_HUB_CODEX_BETA`) |
| `SPECRAILS_GEMINI_BETA=0` | Turns off the Gemini provider |
| `SPECRAILS_LOCAL_ENGINES=false` | No local OpenAI-compatible engines |
| `SPECRAILS_MISSION_READ_ONLY=false` | Missions get write-capable provider settings again; see [read-only missions](mission-read-only-policy.md) |
| `SPECRAILS_CORE_SESSIONS` | `auto` (default), `on` or `off`: whether missions run in Core agent sessions; see [agent sessions](agent-sessions.md) |
| `SPECRAILS_AGENT_POLICY_HOOK=false` | No in-turn Claude policy hook; see [agent policy and continuity](agent-policy-and-continuity.md) |
| `SPECRAILS_AGENT_CHAT=false` | No missions |
| `SPECRAILS_EXTERNAL_MCP=false` | Missions load no external MCP servers |
| `SPECRAILS_JIRA_SECTION=false` | No Jira (routes answer `404`, no sync) |
| `SPECRAILS_PLUGINS_SECTION=false` | No plugins |
| `SPECRAILS_CODE_EXPLORER=false` | No code explorer |
| `SPECRAILS_BROWSER_CAPTURE=false` | No embedded browser capture |
| `SPECRAILS_TERMINAL_PANEL=false` | No terminal panel |
| `SPECRAILS_WORKTREE_PREPARATION=false` | Checkouts are created with a plain `git worktree add` |
| `SPECRAILS_WORKTREE_NODE_MODULES=false` | Checkouts do not link the repository's `node_modules` (each package is a link; a single file next to them is a copy where Windows lets link none) |
| `SPECRAILS_LEGACY_MIGRATION=false` | Data an older version kept inside a repository (`.specrails/`) is not moved to the project's workspace |
| `SPECRAILS_ALLOW_LOCAL_WEBHOOKS=1` | Development only: webhooks may target loopback |

### Sub-agents

**Allow sub-agents** is on by default. The project setting covers its
missions; the app setting covers missions without a project. Desktop sends the
value to Core as `policy.subagents`, and Core enforces it. **Run sub-agents
with** is `null` (the mission's own provider) or `{ provider, model, effort }`.
Both are read-only over MCP, so an agent cannot grant itself sub-agents. See
[agent sessions](agent-sessions.md).

### Host log folder

The desktop shell sets `SPECRAILS_HOST_LOG_DIR` for the server it starts. The
server reads crash markers and host logs there and writes only
`crashes/acknowledged.json`. See
[server recovery and problem reports](server-recovery-and-diagnostics.md).

### Development build next to the installed app

`npm run dev:desktop` (`scripts/dev-desktop.mjs`) runs the Tauri development
build as a separate app:

| | Installed app | `npm run dev:desktop` |
|---|---|---|
| App identifier | `sh.specrails.hub` | `sh.specrails.hub.dev` (**Specrails Staging**) |
| Server port | `4200` | `4300` (`SPECRAILS_DEV_SERVER_PORT`) |
| Vite client | — | `4301` (`SPECRAILS_DEV_CLIENT_PORT`) |
| Data home (holds `.specrails/`) | `~` | `~`, shared; `~/.specrails-dev` with `--isolated` (`SPECRAILS_REGISTRY_HOME` overrides both) |
| Host logs | `~/Library/Logs/Specrails/` | `~/Library/Logs/Specrails Staging/` |

Only one server may use a data home at a time: the launcher refuses to start
while the installed app answers on `4200`, and the server takes
`.specrails/server.lock` (`server/data-home-lock.ts`) before opening any
database. A lock left by a crash does not block startup.

`--core [dir]` runs a local specrails-core checkout
(`SPECRAILS_CORE_RUNTIME_PATH=<dir>/dist/agent-runtime/index.js`; default the
sibling `../specrails-core`). Build Core there first. The launcher also sets
`SPECRAILS_PLAYWRIGHT_DIR` to this checkout's Playwright.

Every per-user `.specrails` path goes through `server/util/specrails-home.ts`.
Tool homes such as `~/.claude` and `~/.codex` stay shared.

## `~/.specrails/`

```
~/.specrails/
  desktop.sqlite          # Project registry, app settings, missions
  desktop.token           # API token (0600)
  mcp.token               # Scoped MCP token
  manager.pid             # PID of the server started by the CLI
  desktop.log             # Server output when started by the CLI
  server.lock             # One server per data home
  run-ports.json          # Port blocks leased to checkouts (0600)
  sessions/<scope>/       # Core agent session journals (owned by Core)
  execution-slots/        # Core's slot store
  browser-tool/           # The headless browser tool launcher
  projects/<slug>/
    jobs.sqlite           # Project database: AI calls, settings, Jira, audit
    specs/<id>/           # spec.json, spec.md, supervisor.json, verifications
    spec-rules.json       # Default Spec rules (when changed)
    spec-reviewer.json    # Reviewer choice (optional)
    agent-instructions.md # Project instructions for agents (optional)
    worktrees/            # Checkouts of Specs being built
    workspace/            # Project workspace (the card store, local-tickets.json)
    attachments/          # Card attachments
    terminals/            # Shell-integration files per terminal
    codex-home/           # CODEX_HOME of Codex projects
```

The slug is the project folder's name in lowercase, with every run of other
characters turned into one hyphen (`My App v2!` → `my-app-v2`).

**Backup:** copy `~/.specrails/`. Your code lives in your repositories.

**Reset:** stop the app, then `rm -rf ~/.specrails/desktop.sqlite ~/.specrails/projects/`.
`rm -rf ~/.specrails` wipes everything, the token included. Your repositories
are untouched.

# Configuration

Reference for configuring specrails-desktop: app-wide settings, per-project settings, the authentication token, environment variables, CLI flags, and the `~/.specrails/` data directory.

Everything here is verified against `main`. The app server binds to `127.0.0.1` only and rejects any non-localhost origin, so all of this is local-first by design.

> **Providers at a glance.** A project can run **Claude, Codex, Gemini, Kimi,
> or any compatible combination**. All four are enabled by default and chosen
> when you add the project. Each has its own adapter default:
>
> | Provider | CLI binary | Default model | Emergency rollback |
> |----------|-----------|---------------|--------------------|
> | Claude Code | `claude` | `sonnet` | — |
> | Codex CLI | `codex` | `gpt-6.1-sol` | `SPECRAILS_CODEX_BETA=0` |
> | Gemini CLI | `gemini` | `gemini-3.5-flash` | `SPECRAILS_GEMINI_BETA=0` |
> | Kimi Code | `kimi` | `k3` | — |
>
> The provider set is **immutable after the project is created**.

---

## Authentication

The app is protected by a **mandatory** API token — there is no "off" switch and no UI to set it.

- On first run the server generates a token (two concatenated random UUIDs) and writes it to `~/.specrails/desktop.token` with mode `0600`. The same file is reused on every subsequent start.
- Every `/api/*` route requires the token via an `Authorization: Bearer <token>` or `X-Desktop-Token: <token>` header. The only exceptions are `GET /api/health` and `GET /api/token`.
- WebSocket upgrades carry the token as the `desktop-token.<token>` subprotocol.
- The browser client fetches the token same-origin from `GET /api/token`, so you never type it in.

Two more layers keep the app local-only:

- **Loopback bind** — the server listens on `127.0.0.1` exclusively (`server.listen(port, '127.0.0.1')`).
- **CORS allow-list** — only `localhost`, `127.0.0.1`, `tauri.localhost`, and `tauri://localhost` origins are accepted; anything else gets a `403`.

To rotate the token, stop the app, delete `~/.specrails/desktop.token`, and start again — a fresh token is generated.

---

## App settings

App settings apply across all projects. Open them from the **left sidebar → Settings**, or via the Command Palette (`Cmd/Ctrl+K`) → **Settings**. They are persisted in `~/.specrails/desktop.sqlite` under the `desktop_settings` key/value table.

The Global Settings page is organised into the sections below (it also surfaces a read-only **Registered Projects** list, an **Onboarding** replay button, and a **Desktop Information** diagnostics block, which carry no stored settings):

| Section | What it controls | Stored key / default |
|---------|------------------|----------------------|
| **Appearance** | App-wide UI theme. Five built-ins: `specrails` (default), `dracula`, `aurora-light`, `obsidian-dark`, `matrix`. | `ui_theme` = `specrails` |
| **Language** | App-wide UI language (hot-switch, no restart). Eight built-ins: `en`, `es`, `fr`, `de`, `pt`, `it`, `zh`, `ja`. | `ui_language` (unset = follow the OS language; only an explicit pick is persisted) |
| **Mobile Access** | Enable the mobile-companion gateway, pair/revoke devices, and rotate the device cert identity. | — (loopback + token still enforced server-side) |
| **specrails-tech** | Base URL for the external specrails-tech agents service. | `specrails_tech_url` = `http://localhost:3000` (the `SPECRAILS_TECH_URL` env var is only a fallback when this setting is unset — the stored setting wins) |
| **Budget & Alerts** | App-wide daily spend cap (queues auto-pause when exceeded; rail/loop launches get `409 daily_budget_exceeded` and running loops pause `budget_paused` between AI steps; a running Core workflow (engine 2) whose retained Core announces `pauseRuns` is paused mid-run through `runtime pause --reason budget` as soon as recorded spend crosses the budget — its current step finishes, Core exits 2 with `state.pause`, and the run parks on the same resumable pause; an older Core keeps the between-invocation check — see [tracking cost](../tracking-cost.md#rails-and-loops-over-budget)) and a per-job cost alert threshold. | `desktop_daily_budget_usd`, `desktop_weekly_budget_usd`, `desktop_monthly_budget_usd`, `desktop_run_cap_usd`, `cost_alert_threshold_usd` (all unset by default = no cap / no alert). Weekly / monthly caps are edited in Analytics ▸ Budget |
| **OS Notifications** | Desktop notification preferences for long-running jobs and budget events. | — |
| **Outbound Webhooks** | HTTP webhooks fired on `job.completed`, `job.failed`, `job.canceled`, `daily_budget_exceeded`, and `desktop_daily_budget_exceeded`. | webhooks table (a hook created without an explicit events list defaults to `["job.completed","job.failed","job.canceled"]`) |
| **Code section** | Plain-language file-summary language (`en` / `es`) and the monthly summary budget cap. | `summary_language` = `en`, `summary_monthly_budget_usd` = `5.00` |
| **Mission agent** (AI providers) | The person's own instructions for the mission agent, appended after the operator core on every turn (≤ 8,000 characters); whether agents may find and clone public GitHub repositories of other owners (enforced server-side on every agent clone, [repository-access](../../server/modules/repository-access/README.md)); the folder agent-proposed clones go to. | `mission_agent_instructions` (unset; a project's own instructions replace it, see below), `agent_public_github_repos` = `false`, `agent_clone_root` (unset = `<home>/repos`) |
| **Agent instructions** (project settings) | The project's own instructions for the Specrails agent. When set they replace the app-wide Mission agent instructions in that project's mission and Intent turns; empty = inherit. Stored outside every repository ([agent-instructions](../../server/modules/agent-instructions/README.md)). | `<home>/.specrails/projects/<slug>/agent-instructions.md` (absent) |
| **Terminal Panel** | App-wide defaults for the integrated terminal (font, render mode, copy-on-select, shell integration, image rendering, long-command threshold). | `terminal.*` keys |

> There is **no** global provider-model setting. The default is the adapter
> default (`sonnet`, `gpt-6.1-sol`, `gemini-3.5-flash`, or Kimi `k3`) resolved at
> spawn time. Kimi low/high/max effort is valid only for K3.

**Port is not a live setting.** `desktop_settings` does store a `port` value, but it is display-only. The port the server actually binds is taken from the `--port` argv (default `4200`); changing the stored value does not rebind a running server. Set the port with `--port <n>` on `specrails-desktop start`.

---

## Project settings

Project settings apply to a single project. Open them from the project's **Project settings** entry in the right sidebar (route: `/settings`). The page is titled **Project Settings** and has these sections:

| Section | What it controls |
|---------|------------------|
| **Pipeline Telemetry** | Opt-in toggle that injects OpenTelemetry env vars into pipeline job spawns so they emit OTLP signals back to the app. Off by default. |
| **Rail Pre-prompt** | Text prepended to every rail launch for this project. |
| **Freestyle pre-prompt** | API-only (no editor in the UI). Text prepended to legacy Freestyle queue jobs that were enqueued before Freestyle left the built-ins. A Freestyle loop added from the gallery uses its own prompt (`{{cmd:freestyle}}`), not this setting. |
| **Worktree environment** | Names of environment variables passed to the project's agents (values are read at spawn time, never stored). |
| **Agent environment** | `inherit` (default) or `minimal`. See [Agent environment mode](#agent-environment-mode). |
| **Budget** | Per-project daily spend cap (with queue auto-pause) and a per-job cost alert threshold. Weekly and monthly caps and the per-run soft cap live in Analytics ▸ Budget (`queue_state` keys `config.weekly_budget_usd`, `config.monthly_budget_usd`, `config.run_cap_usd`). |
| **Review limit** | `reviewWipLimit` (`config.review_wip_limit`): how many deliveries may wait for review at once. Running (`building`), undecided (`on_review`) and open app PRs (`pr_draft`/`pr_ready`) count, one per top-level delivery. Empty = no limit (default); the UI suggests 5. At the limit every rail launch door refuses a **new** delivery with `409 review_wip_limit_reached`. Changes to an existing delivery (revision, Relaunch, PR follow-up) stay allowed. See [safe PR flow](safe-pr-review-flow.md#review-wip-limit). |
| **Agent actions audit** | `agentAuditRetentionDays` (default 30, 1–3650): how long the project keeps its log of what agents read, wrote, executed, called over MCP or fetched. Older rows are deleted 5 seconds after the project opens and then daily. See [agent actions audit](agent-actions-audit.md). |
| **Existing-project anchoring** | Two opt-in switches (both off by default, each gated on a Core capability; without it the switch is disabled with an "update Core" note). `jiraPostClarifications` (`config.jira_post_clarifications`, Core `architectClarifications: 1`): when a run pauses with the architect's questions or proceeds on assumptions, post them as one comment on the linked Jira issue and record a reply there as a `clarification` addendum. `baselineOnTouch` (`config.baseline_on_touch`, Core `baselineOnTouch: 1`): forwarded to Core's runtime config so a change that reaches code no spec describes first writes characterization tests and an as-built spec. See [existing-project anchoring](existing-project-anchoring.md). |
| **Project rules** | The rules inventory Core writes to `.specrails/rules.json` (Core `rulesInventory: 1`): the project's gates and every written rule classified as enforced, automatable, human-only or unclassified (Core's `init` inventories offline, so rules stay unclassified until **Re-run inventory** runs with a configured provider); **Create spec** turns an automatable rule into a spec (source `rules`). Human-only rules appear in every review packet as "Needs human eyes". |
| **Work slots** | `executionSlots` (`config.execution_slots`, default `[]` = off): classes of heavy work that take turns on this machine, `{ name, capacity 1-16, scope: project\|machine, commands?, match?, maxWaitSec? }`; the UI offers one preset, `heavy` (one machine-wide slot). Applied only while the selected Core advertises `slots: 1`. See [execution slots](../../server/modules/execution-slots/README.md). |
| **Terminal Settings** | Per-project overrides for the terminal panel defaults (project override → app default → built-in). |
| **Verification commands** | Repository checks Core runs after the developer finishes; failures go back to the developer (or the fixer). Stored under `verification` in `.specrails/agent-runtime.json`; an empty list lets the architect propose the project's own checks. When a Python repository pins an interpreter (its Dockerfile `FROM python:3.11`, `.python-version`, `runtime.txt`, `.tool-versions`), the pinned interpreter is on the host PATH and Git ignores `.venv`, a run with no configured checks or setup for it builds a `.venv` from that interpreter in setup and runs `.venv/bin/python -m pytest` instead of the system `python3` (frozen per run, never saved). The failure card offers to save the same plan (`GET/POST /agent-runtime/environment-plan[/apply]`). The suggestions list offers the rules inventory's plain gate commands first (Core `rulesInventory: 1`), then the commands detected in each repository. |
| **Setup commands** | Idempotent commands Core runs inside the repository checkout before every verification plan, for example `npx playwright install chromium`. Same entry shape as `verification` (`repositoryId`, `command`, `args`, optional `cwd`, `env`, `timeoutMs`, `key`, `label`), stored under `setup`, no auto-detection. Credential-like `env` keys are refused and `key` values must be unique across `setup` and `verification`. A failing setup command ends the run as blocked by the host environment. The list reaches Core only when the installed Core advertises the `setupCommands` capability; older cores receive the configuration without it and the run log records a one-line note. |

> The project's **provider(s)** — **Claude, Codex, Gemini, Kimi, or any
> compatible combination** — are chosen when you add the project and are
> **immutable after creation**. All four are enabled by default; there is no
> provider switch in Project Settings.

---

## Jira status mapping and pending updates

In the project's Jira connector, map **To Do**, **In Progress**, **On Review**,
**Done** and **Cancelled** to the real Jira statuses you want to use. Automatic
uses Jira's status categories; an explicit selection uses the selected status
identity, even when its category differs. The API accepts status names or status
IDs, never transition IDs. Both
outbound transitions and inbound polling honor the mapping. When several logical
states share a destination, On Review retains precedence; other ambiguities use
the category-derived state. Prefer distinct destinations when possible.

The pending-updates panel identifies the issue and requested destination. After
correcting a mapping or a Jira workflow restriction, retry the current failed
operation. A failed transition replaced by a later status intention is retained
as `superseded` history and removed from attention counts; retrying it cannot
revert newer work. Comments and field updates remain independently retryable.
Older pending retries are also suppressed when a newer status transition has
already completed. Normal pending operations retain their per-issue FIFO order.

Jira still determines which transitions the signed-in account can apply. A
missing reverse transition cannot be bypassed by selecting a target, and the
connector does not move through arbitrary statuses to discover possible paths.
If loading the status list fails, the connector preserves the saved mapping and
offers a retry instead of silently reducing the picker to Automatic.

## CLI

The `specrails-desktop` CLI is documented in full in [../cli.md](../cli.md). Quick reference:

### Global flags

These can appear in any position and are stripped before the command runs.

| Flag | Description | Default |
|------|-------------|---------|
| `--port <n>` | Connect to (or start) the app on port `<n>` | `4200` |
| `--project <name\|path>` | Target a specific registered project (by name or path) | auto-detect from `cwd` |
| `--version`, `-v` | Print the CLI version and exit | — |
| `--help`, `-h` | Print usage and exit | — |
| `--status` | Print server status and exit | — |

> Project auto-detection is an **exact canonical-path match** (`realpathSync(cwd)` compared against registered project paths). It does **not** walk up parent directories — running from a subdirectory of a registered project will not match. Use `--project` to target a project from anywhere.

### Server management

```bash
specrails-desktop start                  # Start the app server (daemonized)
specrails-desktop stop                   # Stop the app server
specrails-desktop list                   # List all registered projects
specrails-desktop add <path>             # Register a project by absolute path
specrails-desktop remove <project-id>    # Unregister a project by ID
```

### Running work

```bash
specrails-desktop implement "#42"                  # Queue /specrails:implement for spec #42
specrails-desktop implement "#40" "#41" "#43"        # One aggregate implement run over several specs
specrails-desktop "any raw prompt"                 # Pass a raw prompt straight to the AI CLI
specrails-desktop /specrails:retry                 # Pass any slash command directly
```

> **Always quote issue refs.** An unquoted `#` starts a shell comment, so `implement #40 #41` silently drops the refs. Quote each one: `"#40" "#41"`.

**Known verbs** (automatically prefixed with `/specrails:`; `KNOWN_VERBS` in `cli/args.ts`): `implement`, `retry` — the only `/specrails:*` commands Core 6 ships. The removed `batch-implement` verb is mapped to `implement`. Any other first argument (including retired Core commands such as `why` or `health-check`) is passed as a raw prompt.

### Port override example

```bash
specrails-desktop --port 5000 start
specrails-desktop --port 5000 implement "#42"
```

---

## Environment variables

### Project execution environment

Project Settings stores the **names** of environment variables to pass through,
such as `NODE_AUTH_TOKEN`; it never stores their values. One parent project setting
applies to every repository and workspace admitted to its rails, including isolated
worktrees. The same policy is applied to retained runtime controls and recovery.

Non-empty values already inherited by Desktop take precedence. For missing configured names
on macOS/Linux, Desktop probes the login shell, using `SHELL` or the account's login
shell when a GUI launch does not supply it. A zsh login shell reads `~/.zprofile`
(and interactive configuration); configure the real credential there rather than
adding it to tracked repository files. Windows uses its inherited environment.

Recovered values stay in a project-owned in-memory overlay, not the server's global
environment, SQLite or runtime snapshots. Removing a configured name drops its
recovered value and status immediately. A missing value remains absent: Desktop
never substitutes a dummy credential or treats a blocked package-manager command as passed.

#### Agent PATH (same Node as verification)

Core runs a project's installs and verification with the login shell's PATH first
(`$SHELL -l -c`), so checks use the person's own Node. Desktop starts its children
with the bundled Node first. Every project agent (missions and Intent sessions, rail
jobs, loop steps, spec and refine runs) therefore gets the same order from
`resolveProjectAgentEnv` (`withProjectLoginPath` in `server/path-resolver.ts`):
login-shell entries first, the inherited ones after, so a machine without its own
Node still finds the bundled one. Without it an agent that runs `npm install` or
`npm rebuild` builds native addons (better-sqlite3) for the bundled Node, and every
check that loads them fails with a `NODE_MODULE_VERSION` mismatch. The probe runs
once per shell, is warmed at startup, is skipped on Windows, and
`SPECRAILS_PROJECT_LOGIN_PATH=0` (the same opt-out Core reads) keeps the inherited PATH.

#### Login-shell recovery and resolution status

The login-shell probe runs `$SHELL -l -i -c 'printf …'` and reads only the requested
names from a block bracketed by sentinels. Text a profile prints outside that block
(banners, instant prompts) is ignored. A complete block is accepted **whatever the
shell's exit status**; a non-zero exit is kept only as a diagnostic.

- **Asynchronous warm cache.** Desktop probes in the background when a project opens,
  when its configured names change, and about a minute before a successful result
  expires. The probe never blocks the server's event loop. Its budget is 10 seconds by
  default; set `SPECRAILS_LOGIN_SHELL_TIMEOUT_MS` (milliseconds, capped at 120000) to
  change it. The refresh stops when the project is removed.
- **Spawn-time reads.** Rail jobs, loop steps and retained runtime controls read the
  warm cache synchronously. Only a name that was never checked (or whose success
  expired) gets the short synchronous fallback, bounded at 1.5 seconds. When that
  fallback fails, the asynchronous probe is started immediately so the next spawn can
  use its result.
- **Lifetimes.** Recovered values stay valid for 10 minutes and are refreshed before
  then; a failed refresh keeps a still-valid value. Failed or empty lookups are retried
  after 30 seconds. Changing `SHELL`, `HOME` or `ZDOTDIR` discards cached results.

Each configured name has a value-free status, kept in the owning project's memory
together with the shell used and the time of the check:

| Status | Meaning |
|--------|---------|
| `inherited` | Present in the environment Desktop started with. |
| `recovered` | Read from the login shell. |
| `not-defined` | The probe succeeded but the shell does not export the name (also used on Windows, where there is no login-shell recovery). |
| `probe-timeout` | The shell did not print the block within the budget. |
| `probe-failed` | The shell could not be started, or its output had no complete sentinel block. |

`GET /api/projects/:projectId/env-passthrough/status` returns these statuses
(`pending` appears only for a name that has never been checked), and
`POST /api/projects/:projectId/env-passthrough/recheck` probes immediately. The
Project Settings environment card shows them as chips with a **Check again** action,
and the MCP `specrails_env` tool exposes them through `get`, `status` and `recheck`.
When a rail, loop or queued job starts with a configured name unresolved, its run log
receives one aggregated warning, for example
`[environment] NODE_AUTH_TOKEN not available (probe-timeout); configure it in the login shell or launch from a terminal`.
Statuses, logs and MCP output contain names and states only, never values.

#### Agent environment mode

The project setting `agentEnvMode` (Project Settings → **Agent environment**,
stored as `config.agent_env_mode`) decides what the Desktop server environment
an agent process receives.

- **`inherit`** (default). Unchanged behavior: agents receive the Desktop
  environment, plus the passthrough overlay on the paths that already applied it
  (rail jobs, loops, runtime controls).
- **`minimal`**. Agents receive a fresh environment built from:
  - a shared allowlist: `PATH`, `HOME`, `USER`, `LOGNAME`, `SHELL`, `LANG`,
    `LANGUAGE`, `LC_*`, `TMPDIR`, `TMP`, `TEMP`, `TERM`, `COLORTERM`, `TZ`,
    `XDG_CONFIG_HOME`, `XDG_DATA_HOME`, `XDG_CACHE_HOME`, `XDG_STATE_HOME`,
    `XDG_RUNTIME_DIR`, `HTTP_PROXY`, `HTTPS_PROXY`, `NO_PROXY`, `ALL_PROXY` (both
    cases), `SSL_CERT_FILE`, `SSL_CERT_DIR`, `NODE_EXTRA_CA_CERTS`;
  - Windows essentials, matched case-insensitively on Windows: `SystemRoot`,
    `SystemDrive`, `windir`, `ComSpec`, `PATHEXT`, `USERPROFILE`, `USERNAME`,
    `USERDOMAIN`, `HOMEDRIVE`, `HOMEPATH`, `APPDATA`, `LOCALAPPDATA`,
    `ProgramData`, `ALLUSERSPROFILE`, `PUBLIC`, `ProgramFiles`,
    `ProgramFiles(x86)`, `ProgramW6432`, `CommonProgramFiles*`,
    `NUMBER_OF_PROCESSORS`, `PROCESSOR_*` (architecture, identifier), `OS`,
    `COMPUTERNAME`. `windowsSpawnEnv` still backfills the canonical values;
  - Specrails' own variables (`SPECRAILS_*`), including the relocation,
    profile, telemetry and repo-map overlays added per spawn;
  - the auth/config names each provider adapter declares in `envAllowlist`:

    | Provider | Names |
    |----------|-------|
    | Claude | `ANTHROPIC_*`, `CLAUDE_CONFIG_DIR`, `CLAUDE_CODE_*`, `DISABLE_AUTOUPDATER` |
    | Codex | `CODEX_*`, `OPENAI_API_KEY`, `OPENAI_BASE_URL`, `OPENAI_ORG_ID`, `OPENAI_ORGANIZATION`, `OPENAI_PROJECT` |
    | Gemini | `GEMINI_*`, `GOOGLE_API_KEY`, `GOOGLE_APPLICATION_CREDENTIALS`, `GOOGLE_CLOUD_PROJECT`, `GOOGLE_CLOUD_LOCATION`, `GOOGLE_GENAI_USE_VERTEXAI`, `CLOUDSDK_CONFIG` |
    | Kimi | `KIMI_*`, `MOONSHOT_*` |
    | Local engine | the connection's `apiKeyEnv`, when set |

    A spawn receives only its provider's names. Core-hosted work (loop
    definitions, Implement runs driven by Core, runtime controls, mission
    session hosts) receives every registered provider's names, because Core may
    launch any configured role provider. Loop shell steps receive no provider
    names;
  - the project's passthrough names, with login-shell recovery as above.

  Everything else (cloud credentials such as `AWS_*`, `GITHUB_TOKEN`, database
  URLs, unrelated API keys) is withheld. Add a name to the passthrough list when
  a tool needs it, for example `AWS_PROFILE` for Claude on Bedrock.

Every project agent spawn path builds its base environment through one builder
(`resolveProjectAgentEnv` / `projectAgentSourceEnv` in `server/project-env.ts`,
pure policy in `server/modules/execution/domain/agent-env.ts`): rail jobs
(headless and interactive), loop AI steps, deciders, shell steps and Core
definition runs, runtime controls, missions (legacy runners and the Core session
host of a project scope), project chats and Explore, spec generation, proposals,
Contract Refine, SMASH, agent refinement and AI ticket edits. Not covered yet:
the project setup wizard, project builder chat, file summaries, agent generation
and conversation-title helpers; they keep the Desktop environment.

The mode applies to processes started after the change. A running mission
session host keeps the environment it started with until it restarts.

`GET /api/projects/:projectId/agent-env/status` returns, without values, the
mode, the shared allowlist patterns, the Desktop variable names that pass them,
the configured passthrough names and, per provider, its patterns and the extra
names they admit. The Project Settings card renders this list. The MCP
`specrails_env` tool reports the mode in `get` but cannot change it, so an agent
cannot widen its own environment.

A few env vars are read directly by the app. The two most useful operational ones:

| Variable | Description |
|----------|-------------|
| `SPECRAILS_TECH_URL` | Fallback specrails-tech base URL. Resolution order is the `specrails_tech_url` app setting **first**, then this env var, then `http://localhost:3000` — so a stored app setting takes precedence over this var. |
| `SPECRAILS_LOGIN_SHELL_TIMEOUT_MS` | Budget in milliseconds for the asynchronous login-shell probe that recovers configured project environment names (default `10000`, capped at `120000`). The synchronous cold fallback keeps its 1.5 s bound. See [Login-shell recovery](#login-shell-recovery-and-resolution-status). |
| `SPECRAILS_AGENT_POLICY_HOOK` | `false` stops installing the in-turn agent policy hook and removes it from the mission cwd and worktrees Specrails writes next (emergency rollback). Default on. See [agent policy and continuity](agent-policy-and-continuity.md). |
| `SPECRAILS_WORKTREE_PREPARATION` | `false` turns off prepared run checkouts (Launch all prewarm and preparation alongside the launch fetch); worktrees are then created with a plain `git worktree add`, still with `checkout.workers=4` unless `checkout.workers` is configured. See [delivery › Faster run worktrees](../../server/modules/delivery/README.md#faster-run-worktrees). |
| `WM_ZOMBIE_TIMEOUT_MS` | Zombie-job detection timeout in milliseconds (default `1800000` = 30 min). This is a stuck-job watchdog, **not** a hard "kill after N minutes" cap. |

### Run worktree ports

Every isolated run worktree (rails, loops, Intent sessions: any mount under
`~/.specrails/projects/<slug>/worktrees/`) leases a block of 10 ports so rails
launched together never fight over `:3000`. Its AI steps, shell checks, queue
jobs, Core definition runs (including resumes and forks) and background
processes started in it receive:

| Variable | Value |
| --- | --- |
| `PORT` | First port of the block, **only when `PORT` is not already set** (a project or shell that pins its own port keeps it). |
| `SPECRAILS_RUN_PORT` | First port of the block, always. |
| `SPECRAILS_RUN_PORT_RANGE_START` / `SPECRAILS_RUN_PORT_RANGE_END` | The whole block (inclusive), for an API, HMR socket, preview or e2e server. |

A dev or e2e config that reads `PORT` (Vite `server.port: Number(process.env.PORT)`,
Playwright `webServer.port`, Next, Express, most frameworks) needs no change.

The block is chosen from a hash of the worktree path (stable), skipping blocks
leased to other live worktrees and, before a run's first spawn, blocks where
something already listens. Leases are kept in `~/.specrails/run-ports.json`
(mode 0600) so a resumed run keeps its ports after a restart, and are dropped
once their worktree directory is gone. The reserved area is configurable on
the server:

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPECRAILS_RUN_PORT_BASE` | `30100` | First port of the area (below the Linux, macOS and Windows ephemeral ranges). |
| `SPECRAILS_RUN_PORT_BLOCK_SIZE` | `10` | Ports per run. |
| `SPECRAILS_RUN_PORT_BLOCKS` | `200` | Blocks in the area (30100–32099 by default). |

The Resources panel lists ports served from run worktrees (`GET /api/resources/ports`),
and a check that fails because its port was taken is diagnosed as `port_in_use`,
not as failed tests. Module: [terminals › Run worktree ports](../../server/modules/terminals/README.md#run-worktree-ports).

### Run browser tool

Every process of a run worktree also receives `SPECRAILS_BROWSE`: the launcher of Desktop's
headless browser tool, written to `~/.specrails/browser-tool/` at startup. Agents use it to
look at the UI they build (screenshots at chosen viewports, console errors, page text). It may
open files inside the run's repositories, public sites, and loopback only on the run's own
ports above. Chromium is the app's bundled one when present, otherwise Playwright's in
`~/.specrails/browsers`, downloaded on first use; the launcher sets `PLAYWRIGHT_BROWSERS_PATH`
for itself only, so the project's own Playwright setup is untouched.

| Variable | Default | Meaning |
| --- | --- | --- |
| `SPECRAILS_PLAYWRIGHT_DIR` | the app's own `playwright` package | Playwright package directory the tool loads. Without one, runs get no `SPECRAILS_BROWSE`. |

Module: [browser › Run browser tool](../../server/modules/browser/README.md#run-browser-tool).

### Provider rollback gates

Both extra providers are **enabled by default** and only need these levers if you want to turn one off app-wide (an emergency rollback — no redeploy needed):

| Variable | Effect |
|----------|--------|
| `SPECRAILS_CODEX_BETA=0` | Disables the Codex provider (only the exact string `0` disables it; `1`/`true`/unset = enabled). The legacy name `SPECRAILS_HUB_CODEX_BETA` is honoured as a fallback when this is unset. |
| `SPECRAILS_GEMINI_BETA=0` | Disables the Gemini provider (only the exact string `0`). Unlike Codex, Gemini has **no legacy `SPECRAILS_HUB_*` fallback name**. |

A disabled provider stops appearing in Add Project and is rejected by the create-project API; existing projects that already use it are unaffected on disk.

Provider credentials are not stored by Desktop. Each CLI authenticates on its
own: Claude through its login/config, Codex via `codex login`, Gemini through
its native key/config, and Kimi via `kimi login` or user-managed
`~/.kimi-code/config.toml`. See [Codex](../codex.md) and the
[provider adapters](../../server/providers/).

### Mission read-only policy

| Variable | Effect |
|----------|--------|
| `SPECRAILS_MISSION_READ_ONLY` | Default on. Mission (agent chat) turns use the provider's native read-only boundary, and the `specrails_*` MCP tools stay callable. Claude spawns with only read-only built-in tools, Codex uses its read-only sandbox, Gemini uses plan mode plus a plan-scoped MCP policy, and local engines use the runner's read-only tool set. Core mission sessions get the matching `permissions`/`tools` policy. Kimi has no native read-only mode and is unchanged. Set to `false` to restore the previous write-capable mission argv and session policy without a release. See [read-only missions](mission-read-only-policy.md). |

### MCP v2 (rollout)

| Variable / key | Effect |
|----------|--------|
| `SPECRAILS_MCP_V2` | Default on (unset). New external MCP sessions get the v2 catalog (15 tools, envelope v2, server instructions) with every v1 tool kept as a hidden, deprecated alias; `false` forces the v1 catalog (the escape hatch), `true` forces v2 over a stored `'false'`. In-app mission/Intent turns always get v2 (plus the first-party `specrails_mission`), whatever this variable or the setting says. See [MCP v2](mcp-v2.md). |
| `desktop_settings.mcp_v2` | `'false'` (Settings ▸ MCP ▸ Simplified MCP tools off) serves v1 to new external sessions when the variable is unset; anything else is v2. |
| `desktop_settings.mcp_confirm_above_usd` | v2 "Ask before spending" threshold in USD (default `0.5`): a costly MCP call whose forecast exceeds it, or that starts more than one run, needs a confirmToken. |

### PR CI loop (pr-ci-loop)

| Variable | Effect |
|----------|--------|
| `SPECRAILS_PR_CI_LOOP` | Default on. `false` hides the mission's "Watch and fix the CI of PR #N" offer and the Fix CI action (availability reads false) and makes `POST /rails/:railIndex/pr-ci` answer 403. A Core without the `hostTasks` capability hides the feature regardless. |
| `VITE_FEATURE_PR_CI_CARD` | Client build flag, default on. `false` stops rendering `pr-ci-offer` rows and the Fix CI action. |

The loop's budgets are fixed in the recipe (5 fix rounds, 3 conflict rounds, 60 minutes per CI wait); failures the code does not cause (flaky tests, infrastructure) are reported, never retried; see [safe PR flow](safe-pr-review-flow.md#pr-ci-loop-pr-ci-loop).

### Core agent sessions (rollout)

| Variable | Effect |
|----------|--------|
| `SPECRAILS_CORE_SESSIONS` | `auto` (default) uses Core's agent session host (`specrails-core runtime host`) when the selected Core advertises the `sessions` capability and its session contract is compatible. `on` behaves like `auto` but is reported as forced. `off` keeps conversational features on their legacy transports. It cannot enable sessions on a Core that lacks them, and Desktop logs the reason. |

With sessions enabled, Desktop runs one Core host per project, plus one for
project-less missions. Session journals live in
`~/.specrails/sessions/<project>/sessions.sqlite`, owned by Core. Desktop
stores only a rebuildable projection. See
[agent sessions](../../server/modules/agent-sessions/README.md).

**Allow sub-agents** is a setting, not a flag, and it is on by default (only an
explicit `'false'` row disables it). The
project setting `allowSubagents` (`config.allow_subagents`) applies to that
project's conversational agents (missions, explore, refinements). The app
setting (`agent_allow_subagents` in `desktop_settings`) covers missions without
a project. Implement pipelines never read it. Desktop sends the resolved value
to Core as `policy.subagents`. Core enforces it through the provider switch, and
it also stops any sub-agent a provider starts anyway. A change reaches open
sessions immediately: idle sessions apply it, and sessions with running
sub-agents report it as deferred. The setting is read-only over the Specrails
MCP, so an agent cannot grant itself sub-agents.

**Run sub-agents with** chooses who launches them. The project setting
`subagentRuntime` (`config.subagent_runtime`, JSON) and the app setting
(`agent_subagent_runtime` in `desktop_settings`) hold `null` (the default: the
mission agent's own provider launches native sub-agents) or
`{ provider, model, effort }`. Missions on that provider keep native sub-agents
with that model and effort; missions on another provider get sub-agents that
Core launches on the chosen provider (delegated), at the cost of a cold start
and no shared prompt cache. The UI asks for confirmation before leaving the
default. The setting is read-only over the Specrails MCP. See
[agent sessions](agent-sessions.md#sub-agent-runtime-who-launches-them).

**Reviewer model family suggestion.** When two or more providers are usable, the
loop editor suggests running the reviewer on a different model family than the
developer (Claude ↔ Codex first, then Gemini, Kimi and local engines), since a
different family catches different mistakes. It is advisory only: the default
roles never change unless the user clicks **Apply**, which edits the loop draft.
**Dismiss** stores `reviewerFamilySuggestionDismissed` (`config.reviewer_family_suggestion_dismissed`,
row removed when `false`) for that project.

### Spec triage and role engines

| Variable | Effect |
|----------|--------|
| `SPECRAILS_SPEC_TRIAGE` | Default on. A created or edited `draft`/`todo` spec is triaged automatically (debounced, asynchronous). Set to `false` to stop the automatic triggers; **Recalculate** (`POST /tickets/:id/triage`) keeps working. See [spec triage](spec-triage.md). |

Desktop-owned role engines live in `<workspace>/.specrails/loop-role-engines.json`
(`GET/PUT /:projectId/agent-runtime/loop-roles`), next to Core's
`agent-runtime.json`. Each role is `{ provider, model?, effort? }`; an absent
role falls back as described:

| Role | Used by | Default when absent |
|------|---------|---------------------|
| `verifier` | Loop ai-steps under a `roles` rail launch | The rail's primary engine |
| `decider` | The Loop Decider under a `roles` rail launch | The rail's primary engine |
| `triage` | [Spec triage](spec-triage.md), one structured-output call per spec; edited in project settings ▸ Agent runtime ▸ **Spec triage engine** | The project's primary provider and its cheapest priced catalog model (for example `haiku` on Claude) |

A role whose provider is no longer detected falls back to its default. A stale
model falls back to the provider's default model. The triage role must name a
provider that can enforce a pure-output tool policy, otherwise the triage is
recorded as unavailable.

For the full catalogue of feature flags and kill switches (`SPECRAILS_*` server gates, `VITE_FEATURE_*` client flags, `SPECRAILS_CODEX_BETA`, `SPECRAILS_GEMINI_BETA`, `SPECRAILS_EXPLORE_*`), see [../customizing.md](../customizing.md#environment-variables).

---

### Host log folder

The desktop host sets `SPECRAILS_HOST_LOG_DIR` (an absolute path) for the server
it launches. The server reads crash markers and the host logs from it for crash
notices and "Report a problem", and writes only `crashes/acknowledged.json`.
Unset (browser build, `npm run dev`), the report has no host files and no crash
notices are shown. See [server recovery and problem reports](server-recovery-and-diagnostics.md).

### Development build next to the installed app

`npm run dev:desktop` (`scripts/dev-desktop.mjs`) runs the Tauri development
build as a separate app, so it can stay open while the installed Specrails runs:

| | Installed app | `npm run dev:desktop` |
|---|---|---|
| App identifier (single instance, window state) | `sh.specrails.hub` | `sh.specrails.hub.dev` (**Specrails Staging**) |
| Dock / taskbar icon | `icons/` | `icons/dev/`: the same icon with a red **STAGING** band, as on the staging Companion's icons (`icons/icon-dev.svg`, regenerated by `npm run generate-icons`) |
| Server port | `4200` | `4300` (`SPECRAILS_DEV_SERVER_PORT`) |
| Vite dev client | — | `4301` (`SPECRAILS_DEV_CLIENT_PORT`) |
| Data home (contains `.specrails/`) | `~` | `~`, shared with the installed app; `~/.specrails-dev` with `--isolated` (`SPECRAILS_REGISTRY_HOME` overrides both) |
| Host log folder (`sidecar.log`, `desktop.log`, `crashes/`; exported to the server as `SPECRAILS_HOST_LOG_DIR`) | `~/Library/Logs/Specrails/` | `~/Library/Logs/Specrails Staging/` |

Without a flag, the development app opens your projects: it uses the installed
app's `~/.specrails`, with the same registry, history and worktrees. Only one
server may use a data home at a time, because two servers on the same databases
would recover each other's running jobs and race on the queues. So the launcher
refuses to start while the installed app answers on `4200`. In addition, the
server takes `.specrails/server.lock` (`server/data-home-lock.ts`) before opening
any database and exits if another live Specrails server holds it. A lock left by
a crash, or a PID now used by an unrelated process, does not block startup.

`npm run dev:desktop -- --isolated` starts an empty environment in
`~/.specrails-dev` that can run next to the installed app. A bare `tauri dev`
(without the launcher) also falls back to `~/.specrails-dev`.

`npm run dev:desktop -- --core [dir]` runs a local specrails-core checkout instead
of the installed or bundled Core: the launcher sets `SPECRAILS_CORE_RUNTIME_PATH`
to `<dir>/dist/agent-runtime/index.js`. Without a folder it uses the sibling
`../specrails-core`, also from a linked worktree (`.worktrees/<name>`) of the main
checkout. It refuses to start when the checkout is missing or not built; rebuild
Core (`npm run build` there) and restart the app to pick up Core changes.

The launcher also points the development server at this checkout's
`node_modules/playwright` (`SPECRAILS_PLAYWRIGHT_DIR`, unless already set): the
installed app ships Playwright next to its server, the development one runs from
`src-tauri/target`, and without it runs get no `$SPECRAILS_BROWSE` browser tool.

Neither app moves to another port by itself: the host profile
(`src-tauri/src/host_profile.rs`) uses the configured port and reports a conflict
if it is taken. Every per-user
`.specrails` path in server and CLI code goes through
`server/util/specrails-home.ts`, and `server/util/specrails-home.test.ts` fails if
a new one is built on `os.homedir()`. Tool homes such as `~/.claude` and `~/.codex`
stay shared, so agents keep their sign-ins.

## `~/.specrails/` directory structure

```
~/.specrails/
  desktop.sqlite          # App-level SQLite: project registry + desktop_settings
  desktop.token           # Auto-generated API token (mode 0600)
  manager.pid             # PID of the running specrails-desktop server process
  desktop.log             # Server stdout/stderr (appended on each start)
  run-ports.json          # Port blocks leased to run worktrees (mode 0600)
  execution-slots/        # Core's slot store: <scope>/<class>/class.json (written by the app), slots and queues (Core)
  bin/sr-slot             # Execution-slot wrapper (bundled Node + Core `slot`); only with a Core that supports slots
  bin/projects/<slug>/    # A project's command shims and its slot ledger (.slot-classes.json)
  projects/
    <project-slug>/
      jobs.sqlite         # Per-project job history, invocations, telemetry pointers
      jobs/<jobId>/       # Per-job snapshots (profile.json, plugins.json) — chmod 400
      telemetry/          # OTEL blobs (<jobId>.ndjson.gz) when telemetry is on
      explore-cwd/        # App-managed cwd for Explore Spec turns
      terminals/          # Per-session shell-integration shim dirs
      codex-home/         # Per-project CODEX_HOME (Codex projects only)
      browser-profile/    # Persistent browser-capture profile
      attachments/        # Spec attachments, keyed by ticket
      user-mcp.json       # Materialised user-approved MCP config (chmod 600)
```

**Slug generation.** The slug is derived from the project directory name: lowercased, every run of non-alphanumeric characters collapsed to a single hyphen, and leading/trailing hyphens stripped. Example: `My App v2!` → `my-app-v2`.

**Backup.** To back up all app data, copy `~/.specrails/`. Your project source code lives in your repos, not here.

**Reset.** To clear project registrations and job history:

```bash
specrails-desktop stop
rm -rf ~/.specrails/desktop.sqlite ~/.specrails/projects/
```

> This leaves `desktop.token`, `manager.pid`, and `desktop.log` in place. For a full wipe (including the API token), `rm -rf ~/.specrails`. Either way, your project source and specrails-core installations are untouched.

---

## Further reading

- [Getting started](../getting-started.md) — user-facing install guide
- [Architecture](architecture.md) — server modules, data flow, WebSocket protocol
- [CLI reference](../cli.md) — every command and flag in detail
- [Customising the app](../customizing.md) — feature flags, env vars, keybindings
- [Codex](../codex.md) — using the Codex CLI provider
- [Adding a provider](adding-a-provider.md) — wiring a new AI CLI adapter

## Spend caps (daily, weekly, monthly, per run)

Caps are plain settings; there is no feature flag. The week starts on **Monday 00:00** and the month on the
**1st 00:00**, both in the **local** time of the machine running the server; the day is the local day for
every cap, the app-wide daily budget included (it used the UTC day before). A cap counts the recorded
`total_cost_usd` of `ai_invocations` plus the mission and Intent turns of the app ledger (`agent_invocations`):
pinned turns count for their project, every turn counts app-wide. The part priced from the local rate card is
reported apart in the Budget panel. Spend "today" in Analytics and the MCP status uses the same local day.

| Cap | Project key (`queue_state`) | App-wide key (`desktop_settings`) |
| --- | --- | --- |
| Daily | `config.daily_budget_usd` | `desktop_daily_budget_usd` |
| Weekly | `config.weekly_budget_usd` | `desktop_weekly_budget_usd` |
| Monthly | `config.monthly_budget_usd` | `desktop_monthly_budget_usd` |
| Per run (soft) | `config.run_cap_usd` | `desktop_run_cap_usd` |

All of them go through the one admission gate: rail and loop launches and resumes are refused with
`409 daily_budget_exceeded` (`period` says which cap), queues auto-pause, and a running loop parks as
`budget_paused` (a running Core workflow through its cooperative pause, `pauseRuns`). The tightest cap wins; the
project scope is reported before the app-wide one. The per-run soft cap pauses a run when *its own*
provider-reported cost reaches it (the tighter of the project and app-wide default, or the launch's `runCapUsd`);
Continue waives it for that run and Raise moves it up (persisted in `loop_runs.run_cap_usd`, migration 85). A cap
that is reached also appears in the inbox ("Raise cap").

## Run capacity (parallel rails)

| Variable | Default | Effect |
| --- | --- | --- |
| `SPECRAILS_RUN_ADMISSION` | on | `off` starts every rail run at once (no queue). |
| `SPECRAILS_MAX_ACTIVE_RUNS` | 1.2 × cores (2–24) | Runs working at once on this machine; more launches start **queued** and start by themselves. |
| `SPECRAILS_MAX_RUNS_PER_PROJECT` | half of the above | Runs working at once in one project. |
| `SPECRAILS_MAX_RUNS_PER_PROVIDER` | none | Per-provider caps, `claude=8,codex=2`. |
| `SPECRAILS_VERIFY_SLOTS` (Core) | cores ÷ 4 (1–4) | Machine-wide verification turns inside runs. |
| `SPECRAILS_SLOTS_ROOT` | `~/.specrails/execution-slots` | Where Core's execution-slot store lives (the app declares classes there; `sr-slot` pins it). |

Execution slots ration heavy work *inside* runs and missions (builds, full suites) by the classes a project
declares; agents get `SPECRAILS_SLOT`, `SPECRAILS_SLOT_SCOPE` and `SPECRAILS_SLOT_LABEL` and the shims on PATH
([execution slots](../../server/modules/execution-slots/README.md)).

See the [capacity module](../../server/modules/capacity/README.md) for the rules (CPU, memory and usage-window checks) and `GET /api/capacity`.


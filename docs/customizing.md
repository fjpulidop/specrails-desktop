# Customising the app

Every setting you can change, grouped by where you'll find it.

## Themes

Open **Settings** (gear icon at the bottom of the left sidebar) → **Appearance**.

Built-in themes:

| Theme | Vibe |
|-------|------|
| **Graphite** *(default, dark or light with your system)* | Neutral graphite — white type and icons, colour only for state and the brand mark. On macOS the left sidebar is faintly translucent |
| **Graphite Light** | Graphite by daylight — black type on white, colour only for state and the brand mark |
| **Specrails** | Brand theme — deep navy-indigo with saturated cyan accents |
| **Dracula** | The original — dark purple-tinted with vivid neon accents |
| **Aurora Light** | Daylight drafting table — ink on warm paper, depth from soft shadows |
| **Obsidian Dark** | Premium dark — near-black blue-tinted with electric accents |
| **Code Rain** | Phosphor terminal — soft mint on green-tinted near-black |
| **Galaxy** | Deep space — blue-black with starlight accents |

A new install follows the operating system: Graphite on a dark system, Graphite Light on a light one. The sun / moon button in the title bar switches between the two and keeps your choice; it shows only while one of them is active. **Settings → Appearance → Match the system** goes back to following it.

The selection is app-wide (one theme across all projects) and applies instantly:

- All UI components recolour live.
- The terminal panel reconfigures without losing scrollback or shell integration.
- Recharts charts in Analytics recolour live.
- Syntax-highlighted code blocks recolour live.

There's an inline anti-FOUC script in `client/index.html` so a page refresh never shows a flash of the wrong theme.

The active theme persists to `desktop_settings.ui_theme` on the server and mirrors to `localStorage` so the desktop app and browser stay in sync if you use both.

> Want another theme? It's a small contribution — see `client/src/features/settings/lib/themes.ts` and [internals/architecture.md](internals/architecture.md) for the contract.

## Sidebars

Each sidebar is either **shown** or **hidden** — its title-bar button toggles it. A shown sidebar takes its own room and the content sits beside it; it never floats over the content, in any window size. The **left** sidebar (projects and missions) starts shown, the **right** one hidden. Both run to the top of the window; on macOS the window buttons sit on the left sidebar.

Drag a sidebar's inner edge to resize it (or focus the edge and use the arrow keys; **Home** resets).

Keyboard shortcuts (the VS Code / Cursor convention):

| Shortcut | Action |
|----------|--------|
| `Cmd+B` / `Ctrl+B` | Show or hide the **left** sidebar (projects and missions) |
| `⌥⌘B` / `Ctrl+Alt+B` | Show or hide the **right** sidebar (project sections, or **On workspace** in Mission mode) |
| `⌘[` `⌘]` / `Ctrl+[` `Ctrl+]` or `Alt+←` `Alt+→` | **Back / Forward** through the places you have visited (also the title-bar **← →** buttons and the mouse back/forward buttons; ignored while typing) |

State is per-machine (local UI preference, not synced).

> Press `?` anywhere for the full keyboard-shortcuts cheatsheet. `Cmd+K` / `Ctrl+K` opens the command palette; `Cmd+J` / `Ctrl+J` toggles the terminal panel.

## Per-project settings

Open **Settings** from the project navbar (top right of any project page).

### Budget

Spend caps (daily, weekly, monthly and per-run, per project and app-wide) are edited in **Analytics → Spend limits**. **Project settings → Spend limits** shows the current daily cap with an **Open Spend limits** button, and holds the **Per-job cost alert (USD)**: an OS notification when a single job in this project exceeds that amount (blank = disabled).

Caps count the local day, include mission spend, and pause the queue, refuse launches and park running loops when reached. See [Tracking cost](tracking-cost.md#setting-a-budget) for the enforcement details.

### Rail pre-prompt

A custom instruction appended to every **Implement** rail job, after the ticket context and before execution. Use it for stable project guidance that should accompany every rail run (e.g. "keep migrations backward compatible, add tests for every change"). Leave it blank for none.

### Freestyle pre-prompt

The instruction sent to the selected provider for **Freestyle** rails. Freestyle skips the OpenSpec pipeline — it hands that provider this pre-prompt plus the spec text and lets it implement autonomously. Claude, Codex, Gemini, Kimi and local engines support Freestyle; only Claude adds the interactive in-job chat. The spec text is appended automatically after the pre-prompt. Leave it blank to use the built-in default.

### Telemetry

Opt-in OpenTelemetry capture for rail runs.

| Setting | Behaviour |
|---------|-----------|
| **Enable pipeline telemetry** | Default ON (a project without a saved choice records telemetry). When ON, every queued pipeline job spawn gets OTLP env vars injected (see Scope below). Each rail's traces/metrics/logs are captured to a `.ndjson.gz` blob. |

When telemetry is on, the **Diagnostic ZIP** button appears on every job's detail page. The ZIP contains `job-metadata.json`, `telemetry.ndjson`, `logs.txt`, `summary.md`, and per-job snapshots of the agent profile and active plugins.

Retention: raw blobs > 7 days old are compacted at startup (file deleted, aggregates kept).

Scope: jobs that run through the project's job queue (CLI pipeline runs: rails when Loops are disabled, and `implement` commands from the CLI). Telemetry env injection happens only in the queue manager, so loop runs (the default rail path), the sidebar chat, Explore, AI Edit and missions are not instrumented.

### Terminal panel

Hot-reload semantics: font family/size, copy-on-select, long-running command threshold, and notify-on-completion apply **live** to existing sessions on save. Render mode, shell integration, and image rendering apply on **the next spawned session**.

| Setting | Default | What it does |
|---------|---------|--------------|
| Font family | `'DM Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace` | Terminal font |
| Font size | 12 px | Cmd+= / Cmd+- live-zooms within a session |
| Copy on select | off | Auto-copy when text is selected |
| Render mode | auto | `auto` picks WebGL when available; falls back to canvas on context loss |
| Shell integration | on | Inject OSC 133 / 1337 shim per shell |
| Image rendering | on | Decode Sixel + iTerm2 inline images (`@xterm/addon-image`) |
| Long-running command threshold | 60 s | Trigger a notification after this duration |
| Notify on completion when unfocused | on | Emits a desktop notification when a long-running command finishes and the window isn't focused |

Project overrides win per-field; missing fields fall back to app defaults; missing app defaults fall back to built-ins.

See [terminal.md](terminal.md) for the full reference of keyboard shortcuts and shell integration.

## App-wide settings

Open **Settings** from the bottom of the left sidebar. These apply across every project.

| Section | What it does |
|---------|--------------|
| **Appearance** | Theme picker — see above. |
| **Language** | UI language picker. Eight locales (English, Spanish, French, German, Portuguese, Italian, Chinese, Japanese). Hot-switches the whole app — no restart. First run follows your OS language until you pick one explicitly. |
| **Code section** | Defaults for the Code section: the plain-language file-summary language (English or Spanish) and a monthly summary budget cap in USD. Hidden when the Code section is disabled. |
| **Registered projects** | The project registry. Re-resolve, rename, or remove projects. |
| **specrails-tech** | Base URL for the external specrails-tech agents service (default `http://localhost:3000`). |
| **Budget & Alerts** | App-wide daily budget (a global spend cap across all projects — queues auto-pause when exceeded) plus a per-job cost alert threshold. Distinct from the per-project budget. |
| **OS Notifications** | Native desktop notifications when jobs complete or fail. Notifications only fire when the tab isn't focused. Filter on all / completed-only / failed-only. |
| **Outbound webhooks** | Notify external tools (Slack, Zapier, CI/CD) on app events. Requests are signed with `X-Specrails-Signature` when a secret is set. |
| **Terminal Panel** | The same terminal fields as per-project, applied app-wide as defaults. Per-project values override them. |
| **Onboarding** | Re-run the welcome tour. |
| **Desktop Information** | Version, paths, and diagnostics. |

## Authentication

There is no token to configure — the app manages it for you.

On first run the app generates a token and persists it to `~/.specrails/desktop.token` (mode `0600`). Every `/api/*` route requires it (the only exceptions are `/api/health` and `/api/token`), and WebSocket upgrades carry it as a subprotocol. The browser client fetches the token same-origin, so you never see it.

The app binds to `127.0.0.1` only, so it's never exposed to your network. To rotate the token, stop the app, delete `~/.specrails/desktop.token`, and start it again — a fresh token is generated on the next boot.

## Environment variables

Most settings live in the UI. A few app-level switches are env-only because they're guardrails ops people want to flip without opening the dashboard.

### Server-side (read at app startup or by spawned children)

| Variable | Effect |
|----------|--------|
| `SPECRAILS_CORE_BIN` | Override the `specrails-core` binary (default: the Core bundled with the desktop app; without a bundle, `npx --yes --prefer-online specrails-core@^6.0.0`, the `CORE_PACKAGE_SPEC` range in `server/core-package.ts`) |
| `SPECRAILS_TECH_URL` | Override the specrails-tech proxy base URL |
| `SPECRAILS_LOGIN_SHELL_TIMEOUT_MS` | Budget in milliseconds for reading configured project environment names from your login shell (default `10000`, max `120000`). Raise it when the Environment card shows **Shell timed out**. See the [project environment guide](guide/en/settings/6-project-environment.md) |
| `SPECRAILS_AGENTS_SECTION=false` | Hide the Agents section from every project |
| `SPECRAILS_PLUGINS_SECTION=false` | Hide the Integrations section from every project |
| `SPECRAILS_JIRA_SECTION=false` | Hide the Jira integration and 404 its routes |
| `SPECRAILS_TERMINAL_PANEL=false` | Disable the bottom terminal panel everywhere |
| `SPECRAILS_CODE_EXPLORER=false` | Disable the Code section server-side |
| `SPECRAILS_INTERACTIVE_JOBS=false` | Disable interactive jobs everywhere (every Claude job — and every Claude loop step — is interactive by default): jobs fall back to the legacy one-shot spawn and the per-job message/finalize routes return 403 |
| `SPECRAILS_BROWSER_CAPTURE=false` | Disable Add-Spec-from-browser capture |
| `SPECRAILS_CODEX_BETA=0` | Emergency rollback — disable the Codex provider (only the exact string `0`; the legacy `SPECRAILS_HUB_CODEX_BETA` is read as a fallback **only when `SPECRAILS_CODEX_BETA` is unset**) |
| `SPECRAILS_SMASH=0` | Kill switch for SMASH spec decomposition (`0` / `false` / `off`; endpoints return 409) |
| `SPECRAILS_EXPLORE_CONTRACT_REFINE=0` | App-wide kill switch for Contract Refine (auto-fire + retry endpoint; accepts `0` / `false` / `off`) |
| `SPECRAILS_EXPLORE_LEGACY_CWD=1` | Force every Explore spawn to use the project root instead of the app-managed `explore-cwd/` or a relocated workspace |
| `SPECRAILS_ALLOW_LOCAL_WEBHOOKS=1` | Allow outbound webhooks to target loopback / private-network addresses |

### Client-side (Vite — set at build time)

These feature flags are **default ON**. Set the flag to `false` to hide the feature.

| Variable | Effect |
|----------|--------|
| `VITE_FEATURE_TERMINAL_PANEL=false` | Hide the bottom terminal panel |
| `VITE_FEATURE_AGENTS_SECTION=false` | Hide the Agents section |
| `VITE_FEATURE_CODE_EXPLORER=false` | Hide the Code section |
| `VITE_FEATURE_JIRA=false` | Hide the Jira integration UI (Plugins entry + spec badges) |
| `VITE_FEATURE_INTERACTIVE_JOBS=false` | Hide the in-job chat UI (the composer on Job Detail / the job modal, plus its Finalize / Wrap-up actions) |
| `VITE_FEATURE_EXPLORE_REVIEW=false` | Disable the Review step in the Explore shell |
| `VITE_FEATURE_EXPLORE_PREMIUM_UX=false` | Disable the "Conectando…/Pensando…/Consultando código…" pills above the Explore streaming bubble |

> **Port:** the app doesn't read an env var for its port — use the `--port <n>` global flag: `specrails-desktop --port 5000 start`.

Set them in the shell that launches the app. Desktop app users can set them in their shell rc files since the desktop app inherits the launchd PATH and env.

> **Not env vars:** a few `SPECRAILS_*` names you might spot in the source are *not* settings you can flip. `SPECRAILS_DIR` is a code constant; `SPECRAILS_PROFILE_PATH`, `SPECRAILS_PLUGINS_ACTIVE`, and `SPECRAILS_PLUGINS_SNAPSHOT` are values the app injects *into* the AI CLI it spawns. Setting them yourself has no effect. The desktop-only `SPECRAILS_IS_DESKTOP` / `SPECRAILS_BUNDLED_RUNTIMES_PATH` are set by the packaged app, never by you.

## Resetting the app

> **This deletes your specs.** Specrails keeps each project's specs, agent profiles and plugin settings under `~/.specrails/projects/`, not in your repository. Make a [backup](#backup) first.

To start over with no projects, specs, history or settings, keeping your source code:

```bash
specrails-desktop stop
rm -rf ~/.specrails/desktop.sqlite* ~/.specrails/projects/
specrails-desktop start
```

The `desktop.sqlite*` glob also removes the SQLite WAL/SHM sidecars. This deletes the project registry, every project's specs, profiles and plugin settings, and all run history. Your repositories on disk are untouched. `desktop.token` and `manager.pid` regenerate harmlessly on the next start.

For a more surgical reset (e.g. clear job history for one project but keep the registration), see [internals/operations-runbook.md](internals/operations-runbook.md).

## Backup

Everything the app knows is in `~/.specrails/`. Back it up:

```bash
tar -czf specrails-backup-$(date +%F).tar.gz -C ~ .specrails
```

Restore by extracting the archive in `~/`.

That includes every project's specs, profiles and plugin settings: they are not in your repositories, so `git` does not back them up. (Projects set up long ago may still keep theirs in `<project>/.specrails/`.)

## Where to go next

- [Tracking cost](tracking-cost.md) — set a daily budget so you can stop checking the bill.
- [Terminal panel](terminal.md) — fine-tune the bottom panel.
- [Operations runbook](internals/operations-runbook.md) — port conflicts, stale PID files, recovery procedures.

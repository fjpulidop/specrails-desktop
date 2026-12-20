# Customising the app

Every setting you can change, grouped by where you find it. ⌘K / Ctrl+K also finds any setting by name.

## Themes

**Settings → Appearance**:

| Theme | Look |
|-------|------|
| **Graphite** *(default)* | Neutral graphite: white type, colour only for state and the brand mark. On macOS the left sidebar is faintly translucent |
| **Graphite Light** | Graphite by daylight: black type on white |
| **Specrails** | Deep navy-indigo with cyan accents |
| **Dracula** | Dark purple with neon accents |
| **Aurora Light** | Ink on warm paper |
| **Obsidian Dark** | Near-black blue with electric accents |
| **Code Rain** | Soft mint on green-tinted black |
| **Galaxy** | Blue-black with starlight accents |

A new install follows the operating system: Graphite on a dark system, Graphite Light on a light one. The sun/moon button in the title bar switches between the two; **Match the system** goes back to following it. The theme is app-wide, applies at once (terminal, charts and code blocks included) and is saved on the server and in the browser so both stay in step.

To add a theme, see `client/src/features/settings/lib/themes.ts`.

## Sidebars and shortcuts

Each sidebar is shown or hidden from its title-bar button; a shown sidebar never floats over the content. Drag its inner edge to resize it (or focus the edge and use the arrow keys; **Home** resets).

| Shortcut | Action |
|----------|--------|
| `⌘B` / `Ctrl+B` | Left sidebar (projects and missions) |
| `⌥⌘B` / `Ctrl+Alt+B` | Right sidebar |
| `⌘[` `⌘]` / `Ctrl+[` `Ctrl+]` or `Alt+←` `Alt+→` | Back / forward through the places you visited |
| `⌘K` / `Ctrl+K` | Command palette |
| `⌘J` / `Ctrl+J` | Terminal panel |
| `?` | All keyboard shortcuts |

## App settings

Open **Settings** from the bottom of the left sidebar.

| Section | What it holds |
|---------|---------------|
| **Appearance** | Theme, language (English, Spanish, French, German, Portuguese, Italian, Chinese, Japanese; switches at once), interface level (a new install starts as a chat and shows the board, Specs and rails when they become useful), accessibility, editor |
| **Effects** | Visual flourishes, each can be turned off; follows the system's reduced-motion setting |
| **Code** | Language of file summaries and their monthly limit (USD) |
| **Terminal** | Terminal defaults for every project (see below) |
| **Notifications** | What reaches you: a system notification when you are away, a toast when you are elsewhere in the app |
| **AI providers** | Provider connections (including local engines), the mission agent's instructions and connectors, sub-agents |
| **Subscription usage** | Plan allowance of the signed-in Claude and Codex accounts |
| **MCP** | Connect Claude Code or Codex to Specrails, and MCP preferences |
| **Mobile** | Pair the companion app |
| **Projects** | Registered projects, and the welcome tour |
| **Advanced** | The app-wide daily limit (edited in Analytics → Spend limits) and fresh sessions at plan steps |
| **Webhooks** | Outbound webhooks for Spec events: started, delivered, stopped, closed, discarded. A signing secret adds `X-Specrails-Signature` |
| **Updates** | App and Core updates and the update channel |
| **About** | Version, paths and diagnostics |

## Project settings

Open **Settings** from a project page.

| Section | What it holds |
|---------|---------------|
| **General** | The project's repositories |
| **Agent instructions** | Instructions every agent of this project receives |
| **Verification commands** | The commands Specrails runs to verify a Spec's work |
| **Sub-agents** | Whether agents may use sub-agents, and fresh sessions at plan steps |
| **Branch** | The branch work starts from and pull requests target |
| **Environment** | Environment variables and env files for checkouts, how agents get the environment, and work slots (heavy commands take turns on this machine) |
| **Spend limits** | The current limit, with a button to Analytics → Spend limits, and a cost alert |
| **Telemetry** | The agent actions audit and how long it is kept |
| **Rules** | The rules of a rail for every Spec of this project, and the project's own rules |
| **Terminal** | Terminal overrides for this project |
| **Recently deleted** | Deleted Specs, kept 30 days |

### Terminal

Font, size, copy on select and the long-command notification apply to open sessions on save; render mode, shell integration and image rendering apply to the next session.

| Setting | Default | What it does |
|---------|---------|--------------|
| Font family | `'DM Mono', 'JetBrains Mono', ui-monospace, Menlo, monospace` | Terminal font |
| Font size | 12 px | `⌘=` / `⌘-` zoom within a session |
| Copy on select | off | Copy selected text |
| Render mode | auto | WebGL when available, canvas otherwise |
| Shell integration | on | OSC 133 / 1337 shim per shell |
| Image rendering | on | Sixel and iTerm2 inline images |
| Long-running command threshold | 60 s | Notify after this long |
| Notify on completion when unfocused | on | Desktop notification when a long command ends and the window is not focused |

A project value wins per field; a missing one falls back to the app default, then to the built-in. See [Terminal panel](terminal.md).

## Authentication

Nothing to configure. On first run the app writes a token to `~/.specrails/desktop.token` (mode `0600`). Every `/api/*` route needs it except `/api/health` and `/api/token`; WebSocket upgrades carry it as a subprotocol. The app binds to `127.0.0.1` only. To rotate it, stop the app, delete the file and start again.

## Environment variables

Most settings live in the app. A few switches are environment-only (set them in the shell that launches the app):

| Variable | Effect |
|----------|--------|
| `SPECRAILS_CORE_BIN` | Use another `specrails-core` package instead of the bundled one |
| `SPECRAILS_LOGIN_SHELL_TIMEOUT_MS` | How long to wait for your login shell when reading project environment names (default `10000`, max `120000`) |
| `SPECRAILS_JIRA_SECTION=false` | Turn off the Jira integration |
| `SPECRAILS_PLUGINS_SECTION=false` | Turn off the plugins routes |
| `SPECRAILS_TERMINAL_PANEL=false` | Turn off the terminal panel |
| `SPECRAILS_CODE_EXPLORER=false` | Turn off the Code section |
| `SPECRAILS_BROWSER_CAPTURE=false` | Turn off the embedded browser capture |
| `SPECRAILS_CODEX_BETA=0` | Turn off the Codex provider |
| `SPECRAILS_ALLOW_LOCAL_WEBHOOKS=1` | Allow webhooks to loopback or private addresses |

Build-time client flags (default on): `VITE_FEATURE_TERMINAL_PANEL`, `VITE_FEATURE_CODE_EXPLORER`, `VITE_FEATURE_JIRA`. The full list is in [Configuration](internals/configuration.md).

The port is not an environment variable: use `--port <n>` (see the [CLI](cli.md)).

## Resetting the app

> **This deletes your specs.** Specrails keeps each project's specs and settings under `~/.specrails/projects/`, not in your repository. Make a [backup](#backup) first.

```bash
specrails-desktop stop
rm -rf ~/.specrails/desktop.sqlite* ~/.specrails/projects/
specrails-desktop start
```

This removes the project registry, every project's specs and settings, and all history. Your repositories are untouched. `desktop.token` and `manager.pid` are recreated on the next start.

## Backup

Everything the app knows is in `~/.specrails/`:

```bash
tar -czf specrails-backup-$(date +%F).tar.gz -C ~ .specrails
```

Restore by extracting the archive in `~/`. Specs are not in your repositories, so `git` does not back them up (projects set up long ago may still keep theirs in `<repo>/.specrails/`).

## See also

- [Tracking cost](tracking-cost.md)
- [Terminal panel](terminal.md)
- [Operations runbook](internals/operations-runbook.md)

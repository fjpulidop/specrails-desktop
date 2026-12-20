# CLI reference

The `specrails-desktop` CLI starts and stops the local server, registers projects, and connects Claude Code or Codex to Specrails over MCP. Work itself (defining a Spec, building it, delivering it) happens in the app or through MCP, not through the CLI.

## The server

```bash
specrails-desktop start                 # default port 4200
specrails-desktop start --port 5000
specrails-desktop stop
```

`start` runs the server in the background, writes its PID to `~/.specrails/manager.pid` and its output to `~/.specrails/desktop.log`, waits until it answers, prints its URL and returns. Watch the log with `tail -f ~/.specrails/desktop.log`.

The desktop app bundles the server and starts it for you; you only need `start` when you run the server without the app.

> **From source:** `start` runs `server/dist/index.js`. When nothing is built yet it falls back to `server/index.ts` with `tsx`.

`stop` sends `SIGTERM`; the server shuts down and removes its PID file.

## Status

```bash
specrails-desktop status     # running or not, PID, URL, registered projects
specrails-desktop --status   # one line: app version and, when the server reports it, the API version
```

Both print plain text.

## Projects

```bash
specrails-desktop list                   # ID, NAME, PATH
specrails-desktop add .                  # register the current directory
specrails-desktop add /path/to/project   # absolute or relative path; it must exist
specrails-desktop remove <project-id>    # unregister; the folder is not touched
```

`add` does what adding a project in the app does. The project's Specrails data lives outside the repository, under `~/.specrails/projects/<slug>/`, and stays there after `remove`.

## Connect Claude Code or Codex (MCP)

```bash
specrails-desktop mcp connect --client claude      # or codex, or all
specrails-desktop mcp connect --client codex --scope project --dry-run
specrails-desktop mcp status
specrails-desktop mcp doctor                       # diagnose the connection, with fixes
specrails-desktop mcp disconnect --client claude
```

The running app registers its MCP bridge in the client's own configuration (backed up first, no token written) and checks the connection. Options: `--scope user|project`, `--dry-run`, `--force` (replace a `specrails` entry that is not the Specrails bridge), `--no-verify`, `--json`. Details: [Connecting a client](mcp.md#connecting-a-client).

## Flags

| Flag | What it does |
|------|--------------|
| `--port <n>` | Use a server on a port other than 4200 |
| `--version`, `-v` | Print the CLI version |
| `--help`, `-h` | Print usage |

`--port` may appear anywhere in the command.

## Authentication

Against a running server the CLI reads `~/.specrails/desktop.token` (older installs: `~/.specrails/hub.token`) and sends it as a `Bearer` token. The file must hold at least 32 characters. If commands fail against a server you know is running, check that this file exists.

## Old run commands

`implement`, `retry`, `--jobs`, `--project` and raw prompts (`specrails-desktop "…"`) belonged to the job runner, which no longer exists. With the server running they fail, because it has no route for them. Without the server, the CLI hands the text to `claude` in the current folder, and nothing is recorded. Start work from a mission in the app or through MCP instead.

## See also

- [Getting started](getting-started.md)
- [MCP server](mcp.md)

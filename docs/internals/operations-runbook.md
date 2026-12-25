# Operations runbook

Running, recovering and updating Specrails Desktop. The server binds to
`127.0.0.1` only. Data layout, settings and environment variables:
[configuration](configuration.md).

## Start, stop, status (CLI)

```bash
specrails-desktop start                # start the server in the background
specrails-desktop --port 5000 start    # another port (the flag may go anywhere)
specrails-desktop stop
specrails-desktop status               # running, PID, URL, projects
specrails-desktop --status             # short probe: version, projects
```

`start` detaches the server, which writes its PID to `~/.specrails/manager.pid`
and appends its output to `~/.specrails/desktop.log`. `stop` sends `SIGTERM`
and removes a stale PID file itself. Both status forms exit non-zero when the
server is not running. Full CLI: [CLI reference](../cli.md).

The desktop app starts and stops its own server; you do not need the CLI for it.

## Logs

- Started by the CLI: `~/.specrails/desktop.log` (append mode; rotate it by hand).
- Desktop app: `~/Library/Logs/Specrails/` on macOS (`sidecar.log`,
  `desktop.log`, `crashes/`).

```bash
tail -f ~/.specrails/desktop.log
```

## Backups

Copy the data directory with the app stopped:

```bash
specrails-desktop stop
cp -r ~/.specrails/ ~/specrails-backup-$(date +%Y%m%d)/
```

Your code lives in your repositories and is not part of this backup.
Deleting `desktop.token` (or all of `~/.specrails`) creates a new token on the
next start; reload any open window afterwards.

## Troubleshooting

### Port already in use

```bash
lsof -i :4200
specrails-desktop stop
kill "$(cat ~/.specrails/manager.pid)"   # last resort
```

Only one server may use a data home: the server takes `.specrails/server.lock`
before opening any database and exits if another live server holds it. A lock
left by a crash does not block startup.

### Server won't start after a crash

```bash
rm ~/.specrails/manager.pid
specrails-desktop start
```

### The server stops while the desktop app is open

The desktop app restarts the server by itself (at most 3 times a minute) and
explains each stop in a banner; after repeated stops it shows **Try again**.
**Settings ▸ About ▸ Report a problem** packages the evidence, redacted, as a
local ZIP. See [server recovery and problem reports](server-recovery-and-diagnostics.md).

### Process fault policy

[`server/process-fault-handlers.ts`](../../server/process-fault-handlers.ts)
logs an `unhandledRejection` and keeps running. Background work attaches
`logRejection('<scope>')` ([`server/util/log-rejection.ts`](../../server/util/log-rejection.ts)).
An `uncaughtException` is logged, then the normal shutdown runs with exit code
1 (children tree-killed, PID file and lock released); after 10 s the process
is forced to exit.

Subprocess probes on request and background paths go through the bounded
runner [`server/util/bounded-exec.ts`](../../server/util/bounded-exec.ts),
which kills the whole tree on timeout. Do not add `execSync`/`spawnSync` there.

### A Spec on a rail is not moving

- `GET /api/projects/:id/spec-rails` lists rails, the capacity
  (`harness_rail_capacity`, default 2) and any spending limit reached. While one
  is at rest, `standing` says for what and `wait` since when, when it tries again
  and what was said.
- The supervisor writes one line per action in
  `~/.specrails/projects/<slug>/specs/<id>/supervisor.json`. Every stop names
  the rule that caused it. A wait is one line, however often it is tried.
- What an engine takes is read from how its last turns ended: `failed_why` and
  `failed_with` of `agent_invocations`, in `~/.specrails/desktop.sqlite`. Nothing
  has to be cleared: it goes on by itself, or at once with **Retry**.
- What only the person can put right (a sign-in, an engine that keeps failing) is
  one item of the inbox, for all the rails that wait for it.
- A reached spending limit holds every rail of the project (or all projects);
  the inbox shows it. Raise or clear the limit to let them go on.

### Missions on Core agent sessions

With `SPECRAILS_CORE_SESSIONS` at `auto` (default) or `on`, missions run in one
Core host process per scope (`specrails-core runtime host --stdio --scope …`).
Log prefix: `[agent-sessions]`.

- **Status.** `GET /api/agent/session-hosts` lists each scope: `starting`,
  `ready`, `restarting`, `degraded`. A degraded scope sends new turns through
  the older transport, and the mission shows why with a **Retry** button
  (`POST /api/agent/session-hosts/:scope/retry`). Causes that degrade at once:
  another instance holding the journal (`journal_locked`), an incompatible
  Core (`protocol_mismatch`), a Core without the host (`driver_unavailable`).
- **Session data.** Core owns the journals in
  `~/.specrails/sessions/<scope>/sessions.sqlite`; Desktop keeps a projection.
  Rebuild it for one mission with
  `POST /api/agent/conversations/:id/session/rebuild` (no duplicated messages
  or spend).
- **Turn it off.** `SPECRAILS_CORE_SESSIONS=off`.
- **Live check (paid, opt-in).** `SPECRAILS_LIVE_PROVIDER_SMOKE=1 npx vitest run server/modules/missions/runtime/mission-core-sessions.live.test.ts`
  runs real Claude missions against the local `../specrails-core` build. Add
  `SPECRAILS_LIVE_PROVIDERS=claude,codex` for Codex and
  `SPECRAILS_LIVE_<PROVIDER>_MODEL` to choose a model.

### Turn off a provider or feature

Set the variable in the server's environment and restart. No data is lost.

- A provider: `SPECRAILS_CODEX_BETA=0` or `SPECRAILS_GEMINI_BETA=0` (only the
  exact string `0`).
- A feature: `SPECRAILS_JIRA_SECTION=false`, `SPECRAILS_PLUGINS_SECTION=false`,
  `SPECRAILS_CODE_EXPLORER=false`, and the others in
  [configuration › Switches](configuration.md#switches).

### Reset the registry (unregisters every project)

`desktop.sqlite` holds the registry, app settings and missions.

```bash
specrails-desktop stop
cp ~/.specrails/desktop.sqlite ~/.specrails/desktop.sqlite.bak
rm -f ~/.specrails/desktop.sqlite*     # also the -wal and -shm files
specrails-desktop start
specrails-desktop add /path/to/project
```

### Reset one project's database (keeps it registered)

```bash
specrails-desktop stop
rm -f ~/.specrails/projects/<slug>/jobs.sqlite*
specrails-desktop start
```

This clears the project's AI call history, settings, Jira state and audit.
Spec records (`projects/<slug>/specs/`) and cards (`workspace/`) are kept.

## Updates

- npm install: `npm update -g specrails-desktop`, then stop and start.
- Desktop app: updates itself; Core updates are checked and installed from
  Settings (`/api/core-update/*`).

## Desktop builds

Needs the Rust toolchain and `@tauri-apps/cli`, plus both `npm install` trees
(root and `client/`).

```bash
npm run dev:desktop      # development app (Specrails Staging, port 4300)
npm run build:desktop    # build:server → client → build:sidecar → tauri build
npm run build:sidecar    # the packaged server only
npm run generate-icons   # icons from src-tauri/icons/icon.svg
```

There is no `npm run tauri` script. macOS builds are signed and notarized;
Windows builds are unsigned (SmartScreen: **More info → Run anyway**). See
[macOS](../platforms/macos.md) and [Windows](../platforms/windows.md).

## CI

The `CI` workflow runs quality checks (types, Core compatibility, scripts,
build, npm package, module boundaries, generated source map), server/CLI
coverage and client coverage on separate runners, plus native macOS, Windows
and runtime portability jobs. The final `test` job keeps the check name branch
protection uses and fails on any failed, skipped or cancelled lane.

The paired Core lane pins a Core commit in `.github/workflows/ci.yml`. When
Desktop needs new Core behaviour, push the Core commit first and update the
pin in the same change. Run the paired suites locally with
`SPECRAILS_CORE_SOURCE_DIR` pointing at a built Core checkout; without it they
are skipped. More: [CI and releases](../ci-cd.md), [CI performance](ci-performance.md).

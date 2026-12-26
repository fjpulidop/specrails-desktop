# terminals

Terminals, background processes, resource views and the processes and ports of a
Spec's checkout. Runtime files hold effectful coordination and adapters; `domain/`
is pure.

## App addresses

A mission's dev server is opened in the device's own browser, not an embedded
one. `domain/app-urls.ts` extracts the `local` and `network` (private LAN/VPN)
addresses a process prints; `runtime/app-urls.ts` attaches them as `appUrls` to
running processes on read (REST, mission MCP tools, WS events). The operator
prompt asks the user before launching a dev server exposed on the local network;
nothing here binds or proxies ports. When a process announces a new address, the
port scan below is invalidated so the next Resources read sees it.

## The terminal of a mission's commands

The commands that a mission's reply offers (its Run button), the ones of
`specrails_system(terminals, op run)` with `options.mission` and the terminal that the
person opens in the mission are one interactive shell: what one command leaves (a
variable, a folder, a function) is there for the next.

- **Which one.** `TerminalManager.shared(projectId, { conversationId, run? })` gives the last
  one the mission used while its shell can take a command. If that one is busy, or the
  mission works in another checkout by now, it opens another with the variables that the
  commands had changed (the exported ones), in the folder where they were; in another
  checkout, at its root and without the values that name the old one. It returns null where
  that cannot be (a shell without a shim, shell integration off, a shell that gave no
  marks), and the command runs in a PTY of its own (`runArgs`). `sharedInTurn` is for
  commands asked for one after another: each waits for the one before, up to 3 s, to find
  what it leaves.
- **How a command gets in** ([shared-shell.ts](runtime/shared-shell.ts), the shims in
  `server/shell-integration/`). Once the prompt is drawn, the app leaves the command in the
  file `next` of that terminal's folder (0600) and presses a key that nobody types. The shim
  moves the file to `taken`, and whoever moves it has it, so that it never runs twice: the
  app moves it back only if the shell has not. Then zsh, fish and PowerShell run it: zsh
  gives the person's half-written line back, PowerShell leaves it in its history, and fish
  forgets it. Bash fills its line with it, and bash 3 has it typed, so there the
  half-written line stays on the screen. A line that the shell wants more of (a mark in its
  second prompt says so) is left first. A key without an answer is tried again on a new
  prompt; after three, the frame is `unanswered` and the window runs the command on its own.
  So it is with a shell that writes something to read and then nothing for 4 s without a
  mark, or that has given none in 20 s. What the console of Windows writes before the shell
  begins (a cleared screen, a title) is not something to read.
- **Where its output begins and ends.** The shell signs its marks (OSC 133) with a name that
  is taken out of the environment at once (`SPECRAILS_SHELL_MARK`): a mark written by
  something that runs inside is not taken for its own. The socket tells each command by its
  `runId`, between the bytes it belongs between: `{ type: 'command', id, phase, exitCode? }`,
  where `phase` is `taken`, `start`, `end` or `unanswered`. Whoever attaches later is told
  the last 200 in their place.
- **Stop** is Ctrl-C; asked again for the same command, the foreground process group is
  killed. The shell stays, with what it knows.
- **Its life.** It counts among the ten of the project. An idle one that nobody has looked
  at or written in gives its place up; deleting the mission ends them (`endMission`, wired
  in `server/index.ts`), and one that only waits in a checkout ends before that checkout is
  taken off the disk (`endIdleIn`, in `server/spec-checkout-release.ts`). Its folder on disk
  goes with it, and nothing outlives the app.

Tests: `domain/shared-shell.test.ts` and `runtime/shared-shell.test.ts` (the rules, with a
pretend shell) and `runtime/shared-terminal.test.ts` (the real shells of the machine: zsh,
bash, fish and, on Windows, both PowerShells). CI runs it with bash, and Windows parity with
the PowerShells: after a change in a shim, run it where the others are too. One version
does not speak for another: bash 3.2, 5.2 and 5.3 differ in what a key may do.

## Checkout ports

Specs built at the same time each start their own dev or e2e server; without a port of
their own they all reach for `:3000` and one fails with `EADDRINUSE`, read as "tests
failed".

- **Assignment.** `domain/run-ports.ts` (pure) defines the reserved area (default
  30100–32099, 200 blocks of 10; `SPECRAILS_RUN_PORT_BASE`, `_BLOCK_SIZE`, `_BLOCKS`),
  the hashed home block per checkout and the env: `PORT` (only when unset: a pinned
  port is kept), `SPECRAILS_RUN_PORT`, `SPECRAILS_RUN_PORT_RANGE_START/END`.
  `runtime/run-port-leases.ts` holds one machine-wide lease table (`runPortLeases`;
  one server hosts every project), persisted to `<home>/.specrails/run-ports.json`
  (0600) so a restart keeps the ports, and garbage-collected when a checkout directory
  is gone. Only paths under `<home>/.specrails/projects/<slug>/worktrees/` lease.
  `runPortLeases.ensure()` runs before the first spawn and skips blocks where something
  already listens; `withRunPortEnv` then reads the lease synchronously. Consumers: a
  mission's turns while it builds a Spec (`missions/runtime/agent-chat-manager.ts`),
  Core verification (`harness/runtime/core-verification.ts`), background processes
  (`server/transient-children.ts`; POSIX) and checkout release, which frees the lease
  (`server/spec-checkout-release.ts`).
- **Attribution.** `runtime/listening-ports.ts` reads listeners off the event loop and
  only on demand: macOS one `lsof -b -w -nP -iTCP -sTCP:LISTEN -F pcn` plus one
  `lsof -a -d cwd -p <pids>`; Linux `/proc/net/tcp{,6}` LISTEN rows, inode → pid via
  `/proc/<pid>/fd`, then `cwd` and `comm`; Windows unsupported. Scans are shared (3 s
  TTL, one in flight) and invalidated by an announced URL. `attributeListeners` maps
  each listener to a leased checkout: `cwd` when the process works inside it,
  `command` when it or an ancestor (process table) names it, else `none`; a foreign
  listener inside a leased block is `squatting`. `GET /api/resources/ports`
  (`server/app-resources-router.ts`) labels them with the Spec whose checkout it is
  (`spec: { projectId, projectName, specId, branch }`, from the Specs' own workspace
  files; a chain's shared checkout is named by the Spec being built).

Tests: `domain/run-ports.test.ts`, `runtime/run-port-leases.test.ts` (real listener
skips a busy block), `runtime/listening-ports.integration.test.ts` (a real server in
a temp cwd attributed by `cwd`), `server/app-resources-router.ports.test.ts`.

## Apps of a Spec being built

`runtime/mission-checkout.ts` answers where a mission works: the checkout of the
Spec its conversation is building (`missionCheckout`: its path, its repository, the
build's `flowId`, and whether the build is at work or stopped), or nothing when it
builds none. While it builds, the mission MCP starts background processes in that
checkout and tags them with the build's `flowId` (`BackgroundProcess.flowId`,
persisted in the history metadata); it may start and stop those without the
registry's confirmation step (anything else destructive needs the person's yes live).
A new terminal of the mission opens there too. `resolveBackgroundCwd` takes the root's
name for its refusal.

## Mission resources

`GET /:projectId/missions/:chatId/resources` (`server/project-router-mission-resources.ts`)
is a read-only view of what a mission uses. `domain/mission-resources.ts` parses a
process-table snapshot and totals the process tree of each root the mission owns (its
agent session, its registered background processes and any process whose command line
references the checkout of the Spec it is building), counting a shared descendant once.
An observed background process (`registerObservedProcess`: work Specrails runs elsewhere,
such as the app's own tests, reported into the mission's Processes with its log and
outcome, never stoppable from the list) is counted while it has a process, and is not a
root of its own. In the app-wide view the simulators and emulators of the Tapflow plugin
are measured by physical footprint (`withDeviceFootprints`): `rssBytes` is the part in
RAM and `swappedBytes` the part compressed or swapped out, summed apart so totals stay
within the machine's RAM; `runawayProcess` flags a device process leaking memory (≥ 2 GB
out of RAM or an 8 GB footprint; never an emulator VM), and
`POST /api/resources/devices/:deviceId/shutdown` shuts a Tapflow device down. The client
lists running devices in a status-bar chip (`DevicesIndicator`). `runtime/resource-sampler.ts`
reads the process table per platform and runs the checkout disk scan only on
`POST .../resources/worktree-scan`, asynchronously, with the result cached per project
and chat. Core provider roots are matched through the mission-specific MCP capability
file in their command line; the shared host itself is excluded.

- **CPU scale:** the table measures each process as a percent of ONE core; every API
  response converts it to a share of the whole machine (0-100 %, divided by the logical
  cores: `cpuShareOfMachine`) and carries `cpuCores`. Stored history keeps the raw value
  and is converted on read.
- **macOS/Linux:** one `ps -axo` call; CPU is `ps`'s own percent, disk is `du -sk`.
- **Windows:** one PowerShell `Get-CimInstance Win32_Process` query (`powershell.exe`,
  hidden window). Windows reports cumulative CPU time, so CPU is derived from the
  difference with the previous sample of the same reader: the first reading shows
  0% CPU. Scans are shared (500 ms cache, one query in flight). Paths match with either
  separator and case-insensitively. Disk uses a Node directory walk (no `du`) that does
  not follow symlinks. If PowerShell is unavailable the snapshot is reported as
  `supported: false`. Each router registration creates its own reader so CPU baselines
  are never shared across projects.

The mission composer opens Resources and Processes as non-modal panels beside their
triggers in DOM order: Tab enters their controls and continues into the composer,
Shift+Tab returns through the trigger, and no focus scope traps keyboard users. Escape
and outside clicks dismiss them. The native Popover API places the panel in the browser
top layer to escape composer clipping.

### History

`runtime/mission-resource-history.ts` records each working mission's totals so the
panel shows its history after a reload or restart. A recorder owned by the project
context (`ctx.missionResourceRecorder`, started by `startMissionResourceRecording`
and stopped with the project) ticks every 3 s. It measures only conversations with a
live turn (plus any still holding processes, so the closing zero is recorded) and
stores `shouldRecordSample` points in `mission_resource_samples` (migrations 89–90, in
the project database). Each conversation keeps its newest 600 points (30 minutes); an
idle mission adds nothing. `GET .../resources` returns the newest 300 as `history`,
oldest first.

Missions live in the desktop database and are shared across projects: active
conversation IDs are filtered by `pinned_project_id` before reaching the recorder.
History survives soft deletion and restoration and has no age-based expiry. Permanent
deletion (including expired-trash purge) notifies every open project through the
router's injected `onPermanentlyDeleted` callback; closed projects and failed cleanups
catch up on their next open, when the store prunes IDs absent from both project chats
and desktop missions (trash included). Existence is independent of the current pin, so
moving a mission to another project keeps its history. The recorder rechecks existence
after measuring so an in-flight sample cannot recreate deleted history; if a lookup
fails, nothing is pruned.

## App resources

`GET /api/resources` (composed in `server/app-resources-router.ts`) is the app-wide
counterpart behind the status-bar Resources control. `domain/app-resources.ts`
attributes one process-table snapshot with a claimed set, so each process is counted
once, under the first owner that reaches it: agent sessions (missions, labelled with
the conversation title and project; a Spec built alone is its mission's session), live
background processes, terminal shells (`TerminalManager.listProcessRoots`), Tapflow and
its devices, then the server's remaining children classified by command line (agent
CLIs, MCP bridge/local runner/MCP servers, git, other), and finally the server process
itself. The `ps`/CIM query is excluded. `runtime/app-resources.ts` reads the table
through `cacheProcessTableReader` (500 ms, shared in-flight read) and keeps up to 100
totals points in memory only while a client polls; the history restarts after 30 s
without requests. Nothing is persisted or sampled in the background.

## Leftover processes in Spec checkouts

Provider CLIs and the tools they drive start test and preview servers in their own
process group (Playwright `webServer` spawns `detached`; Bash-tool commands outlive the
CLI). When the CLI exits, or is tree-killed, those processes are re-parented to
init/launchd: no ppid walk from the agent's root reaches them.

`domain/worktree-leftovers.ts` selects a checkout's leftovers from one process-table
snapshot: every top-most process whose command line references the checkout path (the
`findWorktreeRoots` boundary rules: `ticket-4` never matches `ticket-40`; Windows
separators and case are normalized), with its descendants. It never selects, nor
descends into, the trees of live owned roots (`listAppResourceRoots`: agent sessions,
registered background processes, terminal shells, Tapflow), the server, its ancestors or
its own `git`/`ps` children. `isReapableWorktreePath` refuses relative or shallow paths
and any path equal to or above the home directory, the Specrails home, the server cwd or
a registered project checkout. The working directory is not read (`lsof` is too
expensive): a process that never names the path is not matched.

`runtime/worktree-process-reaper.ts` sends SIGTERM to each selected pid (Windows:
`taskkill /T` to the top-most ones), logs one `[worktree-reaper]` line per process,
then after 3 s sends SIGKILL (`taskkill /T /F`) only to pids still present with the
same command line. The call resolves after the first signal; escalation runs on an
unreferenced timer. `runtime/worktree-container-reaper.ts` force-removes the
`docker compose` containers started from a reaped checkout (skipped silently without
Docker). `server/worktree-process-reaper.ts` installs the app-wide reaper at startup;
`reapWorktreeLeftovers` is a no-op without one and never throws. It runs when a
finished Spec's checkout is released (`server/spec-checkout-release.ts`, after the
build's own background processes are stopped). The project checkout itself is never
reaped: the user's own processes there carry the same path. The log lines are the
audit trail.

## Reviewed public entry points

- [domain/shared-shell.ts](domain/shared-shell.ts)
- [runtime/app-urls.ts](runtime/app-urls.ts)
- [runtime/background-process-control.ts](runtime/background-process-control.ts)
- [runtime/background-process-service.ts](runtime/background-process-service.ts)
- [runtime/background-process-store.ts](runtime/background-process-store.ts)
- [runtime/background-windows-bootstrap.ts](runtime/background-windows-bootstrap.ts)
- [runtime/mission-checkout.ts](runtime/mission-checkout.ts)
- [runtime/terminal-manager.ts](runtime/terminal-manager.ts)
- [runtime/terminal-marks-store.ts](runtime/terminal-marks-store.ts)
- [runtime/terminal-settings.ts](runtime/terminal-settings.ts)
- [runtime/worktree-process-reaper.ts](runtime/worktree-process-reaper.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/terminals` and any affected consumers.

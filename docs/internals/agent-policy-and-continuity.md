# In-turn agent policy and restart continuity

Two safety nets around agent work that the agent's own permission mode cannot
provide:

- **In-turn policy** — a Claude `PreToolUse` hook that denies a short list of
  destructive or credential-touching tool calls *before* they run, in every
  directory Specrails owns.
- **Restart continuity** — durable markers for mission turns in flight, a
  "Pick up where you left off" dialog after a restart, and an update card that
  waits until nothing is running.

Modules:
[agent-policy](../../server/modules/agent-policy/README.md),
[continuity](../../server/modules/continuity/README.md),
[client continuity](../../client/src/features/continuity/README.md).

## Why a hook

Claude missions and build sessions launch with `--dangerously-skip-permissions`
(`server/providers/claude-adapter.ts`, Core's Claude driver).
Claude Code still runs `PreToolUse` hooks in `bypassPermissions` mode and honours
a `deny` decision — verified on Claude Code 2.1.322 with a haiku turn: the tool
result became `PreToolUse:Bash hook error: <reason>` and the stream carried
`tool_result_meta[].permission_decision.source: "hook"`. The hook is therefore the
only enforcement point that covers adapter-launched turns and Core sessions alike.

## Deny list

For the tools that run a command line (`Bash`, `Monitor`) and those that take a path.
Implemented in `server/modules/agent-policy/domain/rules.ts`; the git rules come
from [`server/git-guardrails.ts`](../../server/git-guardrails.ts), the same file the
app's own push path (`pr-publisher`) uses — one rule set.

| Rule id | Denies |
|---|---|
| `git-force-push` | `push --force`/`-f`/`--force-with-lease[=…]`/`--mirror`/combined short flags, `+src:dst` refspecs |
| `git-push-protected` | a push whose destination is `main`, `master`, the checkout's `origin/HEAD` branch or the target repo's; an implicit push (`git push`, `HEAD`) resolves to the current branch; an unresolvable destination is denied |
| `git-push-delete` | `push --delete`/`-d`, `:dst` refspecs |
| `git-reset-hard` | `reset --hard` unless the target dir is inside the run directory, on the run's own branch, and that branch is not protected |
| `git-branch-delete` | deleting a protected branch, the run's own branch, or any branch when the target is outside the run directory |
| `gh-pr-merge` | `gh pr merge` |
| `rm-outside-run` | `rm -r*`, `rimraf`, `npx rimraf`, `find … -delete`/`-exec rm`, `git clean -f` whose targets are not strictly inside the run directory or a temp dir (`os.tmpdir()`, `/tmp`, `/private/tmp`); targets that cannot be resolved (`$VAR`, `$(…)`, `xargs`) are denied; a trailing `/` follows a symlinked operand (warm `node_modules` links point at the base checkout) |
| `machine-install` | Installing or changing a tool for the whole machine: `brew`/`apt-get`/`port`… install, upgrade or remove, `npm`/`pnpm`/`bun` with `-g`, `yarn global`, `cargo install`, `go install`, `gem install` without `--install-dir`, `pipx`, `pip install --user`/`--break-system-packages`, `rustup target/toolchain/component add`, `rustup default/update`, `corepack enable`, version managers (`nvm`, `asdf`, `mise`, `pyenv`…) installs, `dotnet tool -g`/`workload`, `xcode-select --install`. The deny reason tells the agent to report the exact install command instead. Workspace-local installs (`npm install`, a `.venv`, `npx --yes`, `bundle install`) are unaffected |
| `secret-access` | any tool path or shell word resolving (lexically or through symlinks) into `~/.ssh`, `~/.aws`, `~/.gnupg`, `~/Library/Keychains`, `/Library/Keychains`, or the Specrails secret store (`<home>/.specrails/{jira-secret.key,desktop.token,hub.token,mcp.token,cloud-identity.json*,desktop.sqlite*,hub.sqlite*,mobile/}`: the database has the phones that may come in), also through a pattern (`~/.specrails/*.token`), as what is sent (`curl -d @…`, `-T…`, `file://…`), by giving `~/.specrails` whole to any program that is not one that only shows names (`ls`, `du`, `find`…), by searching or copying from above it (`grep -r … ~`), by a list of its files that something opens (`find … \| xargs cat`, `cat $(…)`), through a variable of the same script, or named in the code of an interpreter (`node -e`, `python3 - <<EOF`, `echo … \| sh`), in the SQL of `sqlite3` or in what `$SPECRAILS_BROWSE --start` runs; starting the `specrails-mcp` bridge by hand, which would pass for the person's own assistant; `security find-*-password`/`dump-keychain`/`export`/`unlock-keychain`; asking the app for `/api/token`, `/api/cloud` or `/api/mobile` (below). For the tools of a connected MCP server, a value that is one of those paths, or a `command` |
| `policy-tamper` | writes into `<home>/.specrails/agent-policy/` |
| `policy-error` | fail-closed fallback, below |

The run directory is `CLAUDE_PROJECT_DIR` (Claude sets it for hooks): a Spec's
checkout or the app-owned mission cwd. Git facts (current branch, `origin/HEAD`) are read
from `.git` files — the hook never spawns `git`. The shell reader
(`domain/shell.ts`) splits commands on `;`, `&&`, `||`, `|`, `&`, newlines and
parentheses, follows `cd`/`pushd`, strips wrappers (`sudo`, `env`, `command`,
`timeout`, `nice`, assignments), reads nested scripts (`$(…)`, backticks,
`bash -c`, `powershell -Command`, `cmd /c`, `eval`) and does not read heredoc bodies as commands. It is a guard rail,
not a sandbox: an agent determined to evade it (writing a script then running it) is
out of scope.

### The routes of the app that are the person's

The app answers `/api/token` to whoever asks from this computer, and with that token
everything else: `/api/cloud`, with the person's account, computers and profile keys, and
`/api/mobile`, which lets phones in. An agent has its own MCP token, with what it may do,
so the three are denied
([`domain/private-api.ts`](../../server/modules/agent-policy/domain/private-api.ts)).

A project may have routes with the same names: only the ports of the app count, which the
hook gets in its command line (`--app-ports`: the server's, and the development client's,
which passes on what it is asked). An address with its port is ours only if the port is.
One put together from pieces (`$BASE/api/token`, `{ port: 4200, path: '/api/token' }`)
is ours when the command mentions a port of the app at all. Commands that only show,
search or keep text (`grep`, `git commit`, `cat > file <<EOF`) ask nobody, unless what
they write goes to something that runs or sends it (`| sh`, `| xargs curl`, `| nc`,
`curl $(…)`, `/dev/tcp/…`). The port that Specrails leases to a run
(`$SPECRAILS_RUN_PORT`) is the project's.

### What an agent hands to Specrails

A process, a terminal line, a proof, a check, a connected MCP server or an attached file
reach the server through Specrails' tools, where the hook sees no command. The same
`secret-access` rules are asked there
([`adapters/commands.ts`](../../server/modules/agent-policy/adapters/commands.ts)), for
every assistant, Codex included, and whoever said yes. `$SPECRAILS_BROWSE` never opens
the app's ports, whatever `PORT` says: the launcher carries them.

This is a guard rail, not a sandbox. It stops an agent that is asked, or tricked, into a
plain command. Not one that writes a program to get around it, or that starts another
assistant in a folder without the hook.

## Detached-process steering

Also agent-facing guidance on the busy-wait channel, in a Spec's build only (the
directories its turns run in are marked interactive). A Bash call that leaves a
process running after it ends is turned back, with or without the shell tool's
background option: `nohup`, `setsid` or `disown` anywhere, or a command ending in
`&` with no `wait`, `kill`, `pkill` or `killall` after it and no `trap` in the
command line. The answer points to `specrails_system` background start, which
runs the process in the build's checkout and shows it in the mission's Processes
(Desktop and the phone) with its log and a stop. Parallel work the command waits
for, a server started and stopped by the same command, and a backgrounded
`timeout …` pass. Codex has no hook: it has the same line in its build
instructions.

## Execution-slot steering

Not a deny-list rule: agent-facing guidance on the same channel as busy-wait
steering (no `systemMessage`, no marker, no audit entry), evaluated after the
deny list. When the agent's environment names a project scope
(`SPECRAILS_SLOT_SCOPE`, set only while the selected Core advertises execution
slots) and the host's ledger for it
(`<home>/.specrails/bin/projects/<slug>/.slot-classes.json`) declares classes, a
Bash call that runs a class's command or a command line its globs cover outside
`sr-slot` is turned back with the wrapped form, `sr-slot run <class> -- <command>`.
Codex has no hook; it gets the same PATH shims and turn note. See
[execution slots](../../server/modules/execution-slots/README.md).

## Failure policy (fail open, except the deny list)

`hook/policy-hook.ts` documents it; tests cover each case.

- The hook never answers `allow` (that would skip Claude's own permission checks
  such as plan mode or `--disallowedTools`); it prints `{}` (no decision) or a deny.
- Malformed/empty input, another event, no tool name → `{}`.
- An exception while evaluating → deny (`policy-error`) only if the raw tool input
  matches a deny-list shape (`DENY_LIST_HINT`), else `{}`.
- 3 s watchdog → `{}`. Claude's own `timeout: 10` → non-blocking error (tool runs).
- The hook cannot start (Node missing, script deleted, app moved) → Claude reports
  a non-blocking hook error and the tool runs. A broken install must never wedge
  every tool call; the server rewrites the script at startup and the settings on
  the next mission turn or checkout preparation.

Measured cost: ~70 ms per tool call (Node start + evaluation).

## Installation

- **Script**: `scripts/build-policy-hook.mjs` bundles `hook/main.ts` (rules +
  `git-guardrails.ts`, no dependencies) into a CommonJS string in
  `hook/policy-hook-bundle.generated.ts` (checked in; a test fails when stale;
  `npm run build:policy-hook`). The server writes it at startup to
  `<home>/.specrails/agent-policy/specrails-policy-hook-<hash>.cjs` (0600), so dev,
  npm package and packaged sidecar ship it identically with no extra resource.
  Superseded versions are kept 14 days for sessions still referencing them.
- **Command**: `'<node>' '<script>' --specrails-home '<home>' --app-ports '<port,…>'`; `<node>` is the
  bundled runtime when present, else `node` on PATH.
- **Where**: `.claude/settings.local.json` (Claude runs use
  `--setting-sources project,local`), only in directories Specrails owns:
  - the app-owned mission cwd (`<home>/.specrails/agent-cwd`), merged before each
    Claude mission turn; the connectors deny-list writer
    (`writeClaudeConnectorDenyFile`) now owns only `deniedMcpServers` and keeps
    every other key, and the policy owns only hook entries whose command names
    `specrails-policy-hook` (`domain/settings.ts`);
  - a Spec's checkouts, through the worktree overlay
    ([worktree-overlay.ts](../../server/worktree-overlay.ts)). A Spec's checkout
    gets no framework files (`surface: 'none'`), but the overlay still manages
    `.claude/settings.local.json`: a copy plus the hook, never a link that could
    write through to the person's repo. It is excluded from commits and from what
    the review counts as the work, and removed when the checkout is released. A
    checkout that brings its own `settings.local.json` keeps it and goes without
    the hook (overlay warning).
- **Not covered**: the person's own checkout (Specrails never writes there);
  Windows (the rules are POSIX); Codex (its hooks live in the user's Codex home
  and need trust approval, so installing them would change the person's own Codex
  configuration). What they hand to Specrails is still asked (above).
- **Kill switch**: `SPECRAILS_AGENT_POLICY_HOOK=false` stops installing and strips
  the entry from the files Specrails writes next.

## Reporting a denial

The hook needs no token or server. Denials travel two ways:

1. **In band.** The deny reason ends with `[specrails-policy:<rule>]`. Every
   stream Specrails consumes carries the blocked call's error result:
   - Claude stream-json (`user` frames): the audit stream tap records a row
     (`source: policy-hook`, target `denied by policy (<rule>): <attempted target>`)
     next to the attempt it already recorded;
   - legacy mission turns (`tool-result` events) and Core sessions (`turn.tool`
     completed, `isError`) record the audit row and post a `policy-denied`
     system row in the mission (deduplicated per tool-use id).
   Recognition (`parsePolicyDenial`) requires the text to start with the hook's
   lead (`Blocked by Specrails policy:`, optionally behind Claude's prefix) and end
   with the marker, so command output that prints the marker is not a denial.
2. **Disk spool.** The hook also writes each denial to
   `<home>/.specrails/agent-policy/denials/*.json` (0600, at most 1000 waiting).
   The server drains it every 15 s after a 20 s grace (streams record first),
   matches the checkout to a recorded run (`rail_worktrees.run_id`), skips denials
   a stream already recorded (`hasPolicyDenial`), redacts the command and records
   the row. Mission-cwd reports are dropped (always in band); unmatched ones are
   kept an hour.

## Restart continuity

Server: `server/modules/continuity` (state file
`<home>/.specrails/turn-continuity.json`, 0600, atomic).

- `AgentChatManager` reports turn start/settle through `setTurnLifecycleObserver`.
  A start writes a marker `{conversationId, startedAt, provider, sessionId,
  trigger: 'crash'}`; a settle removes it, except `interrupted` settles and anything
  after shutdown began.
- `shutdown()` calls `recordShutdown()` first: markers become `quit`, or `update`
  when the client announced an update restart (`POST /api/continuity/shutdown-intent`
  within 5 minutes). A marker never
  stamped stays `crash`.
- Startup promotes markers to offers before any turn runs. `offers()` drops
  stale ones: mission deleted/archived/running now, provider changed, or a different
  session — compared by root: the session the turn started with must still be the
  mission's; a session born during the cut turn (null at start) still matches. A new
  turn in the mission removes its offer.
- Routes: `GET /api/continuity/resume-offers` (offers, `bootedAt`),
  `POST /api/continuity/resume-offers/settle` (`{conversationIds}`),
  `POST /api/continuity/shutdown-intent` (`{trigger:'update'}`),
  `GET /api/continuity/active-work` (`missions`; `runs`, the Specs built alone, also
  while they wait or are in line; `total`).

Client:

- `ResumeAfterRestartDialog` (main window, once per launch) lists offers.
  Nothing runs without a click. A mission resumes through the normal send path with a short localized
  continuation message and queue id `resume-<conversation>-<startedAt>`
  (idempotent); its provider session is resumed (`--resume` / Core session).
  "Not now" dismisses the offers. A rail needs no offer: its supervisor picks it
  up again on its next pass. Pending messages still show their `interrupted` receipt; they are never replayed.
- Launch order is owned by `client/src/lib/startup-queue.ts`: crash banner (not
  modal) → this dialog (the only launch modal; it holds the queue) → product tour
  (clean first launch only; deferred after a crash or with offers) → the update
  offer (a status-bar chip after ~30 s idle with no dialog open) → attention
  toasts held during a launch modal, then grouped.
- The update card asks `/active-work` before restarting. Busy → it says what would
  stop and offers **Install when nothing is running** (polls every 5 s, restarts at
  zero) or **Restart now**. Every restart first posts the `update` intent.

## Session ids passed to `--resume`

`server/providers/session-id.ts` rejects ids that are empty, longer than 512
characters, padded, start with `-`, or contain control characters. Applied in the
Claude, Codex, Gemini and local adapters and to Core's `providerSessionRef`
(`core-session-runner.ts`); Kimi already validated its ids.

## Follow-ups

- Codex: an opt-in Codex hook in a Specrails-managed `CODEX_HOME`.
- Use `Stop`/`Notification` hook events for exact Core-session waiting/finished
  status (not done: Core already reports turn boundaries).

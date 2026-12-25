# Agent policy

A Claude `PreToolUse` hook that denies a short list of destructive or
credential-touching tool calls inside agent turns (Claude runs with
`--dangerously-skip-permissions`; hooks still run). Feature guide:
[agent policy and continuity](../../../docs/internals/agent-policy-and-continuity.md).

## Where to change behavior

| Change | Owner |
| --- | --- |
| Deny rules (non-git) and run-directory reasoning | [domain/rules.ts](domain/rules.ts) |
| Busy-wait steering (agent-facing, interactive sessions only) | [domain/busy-wait.ts](domain/busy-wait.ts), `evaluateGuidance` in [domain/rules.ts](domain/rules.ts) |
| Detached-process steering (agent-facing, builds only) | [domain/detached.ts](domain/detached.ts), `evaluateGuidance` in [domain/rules.ts](domain/rules.ts) |
| Execution-slot steering (agent-facing, any session whose project declares classes) | [domain/slots.ts](domain/slots.ts); the ledger the hook reads is written by [execution-slots](../execution-slots/README.md) |
| The interactive run profile the hook reads | [domain/run-profile.ts](domain/run-profile.ts); `markInteractiveRunDirectory` in [adapters/install.ts](adapters/install.ts) |
| Git rules (shared with the app's push path) | [../../git-guardrails.ts](../../git-guardrails.ts) |
| The app's own routes that no agent may ask (`/api/token`, `/api/cloud`, `/api/mobile`), by the app's ports | [domain/private-api.ts](domain/private-api.ts) |
| What is off limits in a command, file or address an agent hands to Specrails, for every assistant | [adapters/commands.ts](adapters/commands.ts), `evaluateOffLimits` in [domain/rules.ts](domain/rules.ts) |
| What a command that reads a whole folder gets to (`find`, `grep`, `rg`, `cp`, `tar`…), with the options of each program, and patterns of names | [domain/readings.ts](domain/readings.ts), [domain/globs.ts](domain/globs.ts) |
| Shell reading (separators, `cd`, wrappers, nested scripts, heredocs) | [domain/shell.ts](domain/shell.ts) |
| Denial marker and its recognition | [domain/denial.ts](domain/denial.ts) |
| Merging our hook into Claude settings (owned entries only), and how long a command of the shell holds a build's turn before it goes on in the background | [domain/settings.ts](domain/settings.ts), `refreshPolicyHookIn` in [adapters/install.ts](adapters/install.ts) |
| Spooled denial format | [domain/report.ts](domain/report.ts) |
| Hook process contract, fail-open policy, git facts from files | [hook/policy-hook.ts](hook/policy-hook.ts), [hook/main.ts](hook/main.ts) |
| Script on disk, mission-cwd settings, shared `settings.local.json` writer | [adapters/install.ts](adapters/install.ts) |
| Spool drain and placement in a project's audit | [adapters/spool.ts](adapters/spool.ts), [adapters/ingest.ts](adapters/ingest.ts) |

Worktree installation lives in [worktree-overlay.ts](../../worktree-overlay.ts)
(managed `.claude/settings.local.json`), fed by `resolveOverlaySources`
(`delivery/runtime/isolated-worktree.ts`). Composition: `server/index.ts`
(script at startup, spool drain), `missions/runtime/agent-chat-manager.ts`
(mission cwd before each Claude turn).

## What an agent hands to Specrails

The hook reads the agent's own shell and file tools. A command it gives to a Specrails
tool runs in the server, where no hook is, so those tools ask here first:
`refusedCommand` (a background process, a terminal, a proof), `refusedEntry` (what is
left written: the project's checks and setup, a connected MCP server) and `refusedFile`
(an attached file). Give them the folder where it will really run: its relative paths are
read from there, and a Spec's checkout is inside `~/.specrails`. Only the `secret-access` part of the list applies, also
after the person said yes: a yes may come from whoever has their phone. A new tool
that takes a command, a path or an address from an agent has to ask too.

## Busy-wait steering

A directory marked interactive (`markInteractiveRunDirectory`: `server/index.ts`
marks every directory a Spec's build turn works in, before the turn; those
sessions are notified when a background command ends) gets
`evaluateGuidance` after the deny list: a foreground Bash call that
busy-waits (`while`/`until` loops that sleep, loops or sleeps of 5 s or more
next to process probes, `for` loops sleeping 5 s or more per pass, a single
sleep of 60 s or more) is turned back with advice to run it in the background
(`run_in_background: true` passes). Short sleeps in sequences, bounded retries
and loops bounded by `timeout ≤ 60s` pass. The answer has no `systemMessage`
and no policy marker: no mission row, no audit entry. Unmarked directories are
never steered. Stack-neutral: no tool or engine name is special.

## Detached-process steering

In the same interactive directories (a Spec's build), a Bash call that leaves a
process running after it ends is turned back, background option or not: `nohup`,
`setsid` or `disown` anywhere, or a command ending in `&` with no `wait`, `kill`,
`pkill` or `killall` after it and no `trap` in the command line. Only the agent
would know it is there; the advice points to `specrails_system` background
start, which runs it in the build's checkout and shows it in the mission's
Processes with its log and a stop. Parallel work the command waits for, a server
started and stopped by the same command, and a backgrounded `timeout …` pass.
Same channel as busy-wait steering: no `systemMessage`, no marker, no audit entry.
Stack-neutral.

## Execution-slot steering

When the agent's environment names a project scope (`SPECRAILS_SLOT_SCOPE`,
set only while the Core advertises execution slots) and that project's ledger
(`~/.specrails/bin/projects/<slug>/.slot-classes.json`) declares classes, a Bash
call that runs one of a class's `commands` (by basename, wherever it sits in the
script: after `cd`, wrappers, assignments, inside `sh -c`, `eval` or a command
substitution) or a command line its `match` globs cover, outside `sr-slot`,
`"$SPECRAILS_SLOT"` or `specrails-core slot`, is turned back with the wrapped
form (`sr-slot run <class> -- <command as written>`). Background calls too: a
background build needs its slot. Same channel as busy-wait steering: no
`systemMessage`, no marker, no audit entry. The deny list is evaluated first.
Stack-neutral: the project's own declaration is the only list of commands.

## Invariants

- Never write into a person's checkout; only the app-owned mission cwd and
  isolated worktrees (as an overlay-owned copy, never through a link).
- Only touch hook entries whose command names `specrails-policy-hook`; every
  other settings key (the connectors' `deniedMcpServers`, the person's own hooks
  and plugins that [user-environment](../user-environment/README.md) chains
  beside ours) is kept.
- A command of a build's shell holds its turn 60 seconds, and 90 when the agent asks
  for more; then Claude goes on with it in the background. Whoever sets either limit,
  in the project or on their computer, keeps theirs.
- The hook never answers `allow`; it fails open except for deny-list shapes.
- Steering is agent-facing only: never a marker, a spooled report or a
  `systemMessage`.
- `hook/main.ts` is bundled, never imported by the server. After changing
  anything it reaches, run `npm run build:policy-hook` (a test fails otherwise).

## Verify a change

```bash
npx vitest run server/modules/agent-policy server/git-guardrails.test.ts server/worktree-overlay.test.ts server/modules/audit
node scripts/build-policy-hook.mjs --check
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [index.ts](index.ts)
- [domain/denial.ts](domain/denial.ts)

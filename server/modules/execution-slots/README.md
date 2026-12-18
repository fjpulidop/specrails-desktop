# Execution slots

The Desktop half of Core's execution slots (Core contract 5.23,
`agentRuntime.slots`, `runtime api` capability `slots: 1`; Core's guide is
`docs/execution-slots.md`). A project may declare **classes** of heavy work
(builds, full test suites, emulators) with a small capacity; every agent
process of the machine then takes a slot of the class before starting that
work and waits first come, first served while all are held.

Fully generic: no tool or engine name and no built-in class. The setting
defaults to `[]` (off: nothing written, nothing injected, zero prompt tokens);
the app offers one preset, `heavy` (capacity 1, machine scope). Provider
neutral: Claude and Codex get the same PATH shims, environment and notes;
Claude additionally gets the policy hook's steering.

## Where to change behavior

| Change | Owner |
| --- | --- |
| The setting's shape and rules, the ledger format, command-line globs (shared with the hook) | [../../shared/execution-slots.ts](../../shared/execution-slots.ts) |
| Declarations (machine classes merged strictly), shim commands, agent environment, notes, liveness, release requests | [domain.ts](domain.ts) |
| Status and confirmed release over the store | [application.ts](application.ts), [ports.ts](ports.ts) |
| Wrapper and command shim text (POSIX `sh`, Windows `.cmd`) | [shims.ts](shims.ts) |
| Core's store on disk (read; `class.json` writer; forced release), the ledger, the shims, bell watch | [adapters/filesystem.ts](adapters/filesystem.ts) |
| Stale release through Core's own `slot release --stale --json` | [adapters/core-cli.ts](adapters/core-cli.ts) |
| `GET /api/execution-slots`, `POST /api/execution-slots/release` | [adapters/http.ts](adapters/http.ts) |
| Coordinator: capability gate, sync on settings change, env, notes, polling and `slots.state` | [runtime/service.ts](runtime/service.ts) |
| The bound service for spawn paths (`applyExecutionSlotEnv`) | [runtime/binding.ts](runtime/binding.ts) |
| Production wiring (Core capability, Node + Core CLI, store under the registry home) | [runtime/composition.ts](runtime/composition.ts), [server/index.ts](../../index.ts) |
| The `executionSlots` project setting | [project-settings](../project-settings/README.md) |
| The Claude steering rule | [agent-policy/domain/slots.ts](../agent-policy/domain/slots.ts) |

## On disk

```text
~/.specrails/execution-slots/<scope>/<class>/class.json     Core's declaration, written here (Core never writes it)
~/.specrails/execution-slots/<scope>/<class>/slot-N/…       Core's holders and queue, read here
~/.specrails/bin/sr-slot (Windows sr-slot.cmd)              bundled Node + Core CLI `slot "$@"`, store pinned
~/.specrails/bin/projects/<slug>/<command>[.cmd]            one shim per command a class names
~/.specrails/bin/projects/<slug>/.slot-classes.json         the ledger: the project's classes (hook + machine merge)
```

`SPECRAILS_REGISTRY_HOME` moves all of it (tests use temporary homes);
`SPECRAILS_SLOTS_ROOT` moves the store. `<scope>` is the project slug for a
project class and `machine` for a machine class. A machine class is declared by
every project that names it: its `class.json` takes the smallest capacity and
the shortest declared wait of all ledgers. A class removed from every ledger
loses its `class.json` only (holders and waiters are Core's), so it runs at
once with Core's warning.

A command shim resolves the real binary on every call, skipping every directory
at or below `~/.specrails/bin` (it can never find itself or another project's
shim), and runs it as `sr-slot run <classes> --label "<holder label>: <cmd>" -- <real> "$@"`.
Nested calls pass through in Core (`SPECRAILS_SLOT_HELD`).

## Agent environment

Only while the selected Core advertises `slots: 1` and the project declares a
class: `resolveProjectAgentEnv` (rails, loops, missions, every project agent
spawn) puts `~/.specrails/bin/projects/<slug>` and `~/.specrails/bin` first on
PATH (after the login-shell PATH) and sets `SPECRAILS_SLOT` (the wrapper),
`SPECRAILS_SLOT_SCOPE=<slug>` and `SPECRAILS_SLOT_LABEL` (`<project> · <job
command>` for rails; the project name otherwise). A Core session host gets it
whenever the Core supports slots (`always`, label `<project> · missions`),
because the host outlives settings changes: a class declared later applies to
its open sessions through the shims, the hook ledger and the turn note.

## What agents read

- Missions and Intent: one line per turn, ` | Slots: heavy=any heavy command;
  e2e=suite-runner,"run e2e *"` (an Intent turn carries it in `intentTurnNote`'s
  optional `slots` input, a mission turn in its prefix), and one persona line
  (`SLOT_PERSONA_LINE`) while the pinned project declares classes
  (`AgentChatManager.setSlotTurnContext`, wired in `server/index.ts`). Codex
  missions outside Intent read the operator core from their cwd file, so they
  get the turn line but not the persona line.
- Rails and loops: one self-contained line appended to every role definition of
  a new run (`appendRoleContextNote` in the runtime bridge, via
  `projectRuntime.slotNote`); resumes keep the frozen config.
- Claude: the policy hook turns back a Bash call that runs a declared command or
  matching command line outside `sr-slot` with the wrapped form (agent-facing
  guidance, never audited). Codex has no hook: shims and notes.

## Visibility

- WS `slots.state` (`{ available, classes: [{ key, scope, name, capacity, declared,
  projects, holders, queue }] }`), sent when the state changes; polled every 2 s
  while classes are declared, and woken by Core's bell files.
- `GET /api/execution-slots[?projectId=]`; `POST /api/execution-slots/release`
  with `{ mode: 'stale' }` (Core reclaims what dead processes left) or
  `{ mode: 'force', class, slot, pid }` (frees a slot the person judged stuck;
  the holder's command keeps running). Both need `confirmed: true` (409 with a
  preview otherwise; `preview: true` answers the preview alone).
- MCP v2: `specrails_system(action: "slots", op: list | release)` (release is
  destructive and confirmed) and `specrails_settings(section: "slots")`.
- Client: Project settings ▸ Environment ▸ Work slots (collapsed, offers the
  `heavy` preset) and a live view in the App resources popover, shown only when
  classes exist.

## Invariants

- Nothing is written or injected unless the selected Core advertises `slots: 1`.
- Desktop never reclaims stale entries itself; Core does (`slot release --stale`).
- Only files carrying the shim marker are removed from a shim directory.
- Domain, application and ports are pure; the filesystem and Core are adapters.

## Verify a change

```bash
npx vitest run server/modules/execution-slots server/modules/agent-policy server/mcp/v2/tools/system-slots.test.ts server/mcp/v2/tools/settings.test.ts
npm run test --prefix client -- src/features/background/components/__tests__/ExecutionSlotsSection.test.tsx src/features/settings/components/__tests__/ExecutionSlotsSettingsSection.test.tsx
npm run typecheck && npm run audit:architecture
```

## Reviewed public entry points

- [index.ts](index.ts)
- [adapters/http.ts](adapters/http.ts)
- [runtime/binding.ts](runtime/binding.ts)
- [runtime/composition.ts](runtime/composition.ts)

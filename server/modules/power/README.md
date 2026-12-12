# Power: keep the machine awake while work runs

The server process holds one system-sleep assertion while anything is active, so
it does not depend on a window being open (headless and MCP-only use included).
The manual keep-awake toggle of the native shell
([desktop_status.rs](../../../src-tauri/src/desktop_status.rs)) is a second,
independent assertion: the operating system composes them, and either one alone
keeps the machine awake.

## What holds it

| Holder key | When |
| --- | --- |
| `work:run:<project>/<id>` | a loop run is executing |
| `work:job:<project>/<id>` | a rail job is executing |
| `work:mission:<conversation>` | a mission has work in flight: a turn (an Intent builds inside one), a turn the agent started on its own, or sub-agents still running in its Core session |
| `work:resume:mission/<conversation>` | an autonomous mission with plan steps left may continue on its own after a limit, within its background window since its last activity and its daily cap ([mission autonomy](../missions/runtime/mission-autonomy.ts)). Not on battery, like a scheduled resume |
| `work:resume:<project>/<id>` | a resume is scheduled: a usage-limit reset with automatic resume on, or a daily-budget hold that resumes when the day resets. Not on battery (macOS reports it): a wait of hours would drain it, and the resume fires when the machine is next awake |
| `resume:<project>/<id>` | startup is continuing a run the restart interrupted |
| `always` | the setting is `always` |

The `work:` holders are read every 5 s from the loaded projects
([power-wiring.ts](../../power-wiring.ts)); a failed read keeps the last holders.
The assertion is released when the last holder goes.

## Mechanism per platform

| Platform | Child process | Ends with the server because |
| --- | --- | --- |
| macOS | `/usr/bin/caffeinate -i -s -w <server pid>` | `-w` waits on the server's pid |
| Windows | built-in Windows PowerShell: `SetThreadExecutionState(ES_CONTINUOUS \| ES_SYSTEM_REQUIRED)`, then `Wait-Process` on the server's pid | the thread that set the state ends with the process |
| Linux | `systemd-inhibit --what=idle:sleep --mode=block cat` | `cat` reads a pipe the server holds |
| Linux without `systemd-inhibit`, anything else | none | state `unsupported`, with the reason logged once |

A child that dies while still wanted is started again after 2 s, at most 3
times in a row (a child that lived a minute resets the count); after that the
state is `failed` until nothing asks any more. Nothing here ever throws into
the work that asked: failing to keep the machine awake never fails a run.

## What it cannot do

Closing a laptop lid sleeps the machine whatever is held (on battery always; on
mains unless an external display is attached). Core's limits count awake time,
so a run is not failed by the sleep: it waits and continues on wake. The status
says so in `note` whenever the machine is on battery (macOS), the setting is
off, or there is no mechanism; startup writes that note into the log of a run
it continues after a restart.

## Settings and API

| Surface | What |
| --- | --- |
| `GET/PUT /api/settings` `keepAwake` | `runs` (default), `always`, `off`; applied at once |
| `GET/PUT /api/settings` `resumeRunsAfterRestart` | default `true`; see [loop-restart-resume.ts](../loops/runtime/loop-restart-resume.ts) |
| `GET /api/power` | `{ mode, platform, state, guarantee, holders, powerSource, reason, note, since }` |
| MCP v2 | `specrails_settings(get \| set, section: app)`: both keys, and the live state under `power` |

## Where to change behavior

| Change | Owner |
| --- | --- |
| Commands per platform, modes, the note, the restart budget of the child | [domain.ts](domain.ts) (pure) |
| Reference counting, child lifecycle, status | [application.ts](application.ts) |
| Injected process access | [ports.ts](ports.ts), [adapters/process.ts](adapters/process.ts) |
| Periodic read of what is active | [activity.ts](activity.ts), composed in [power-wiring.ts](../../power-wiring.ts) |
| Setting keys | [settings.ts](settings.ts) |
| The controller of this process for project-scoped code | [registry.ts](registry.ts) |

## Verify a change

```bash
npx vitest run server/modules/power server/power-wiring.test.ts server/modules/architecture.test.ts
```

The Windows and Linux commands are covered with an injected spawner only; check
them on a real machine before relying on a change to them (`powercfg /requests`
on Windows, `systemd-inhibit --list` on Linux, `pmset -g assertions` on macOS).

## Reviewed public entry points

- [index.ts](index.ts)
- [activity.ts](activity.ts)
- [settings.ts](settings.ts)
- [adapters/http.ts](adapters/http.ts)
- [adapters/process.ts](adapters/process.ts)

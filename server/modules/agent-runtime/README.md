# agent-runtime

What Desktop needs from the Core package it is paired with, and the two things a
person configures for it: the provider connections and the checks of a project.
Runtime files contain effectful coordination and adapters.

## Reviewed public entry points

- [runtime/agent-runtime-loader.ts](runtime/agent-runtime-loader.ts)
- [runtime/agent-runtime-package.ts](runtime/agent-runtime-package.ts)
- [runtime/agent-runtime-package-schedule.ts](runtime/agent-runtime-package-schedule.ts)
- [runtime/agent-runtime-settings-router.ts](runtime/agent-runtime-settings-router.ts)
- [runtime/agent-runtime-settings.ts](runtime/agent-runtime-settings.ts)
- [runtime/core-capabilities.ts](runtime/core-capabilities.ts)

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over
an eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/agent-runtime` and any affected consumers.

## Finding Core and asking what it can do

[`runtime/agent-runtime-loader.ts`](runtime/agent-runtime-loader.ts) finds the
selected Core package (`findCoreAgentRuntimeCli`, `findCoreAgentRuntimeEntry`)
and reads its `api` answer once per package content (`loadCoreAgentRuntime`).
Core is ESM and Desktop ships both CJS and a packaged sidecar, so Core is always
reached as an ordinary Node process. Desktop reads only the capability map of
that answer:

| Capability | Read by |
| --- | --- |
| `sessions` | `agent-sessions` (an agent conversation runs on a Core session) |
| `slots` | `execution-slots` |
| `rulesInventory` | [`runtime/core-capabilities.ts`](runtime/core-capabilities.ts): the project rules panel and the check suggestions |

Any failure to find or probe Core reads as "nothing announced".

## Provider connections

`~/.specrails/runtime-providers.json` lists the CLI providers and the
OpenAI-compatible engines an agent can run on, shared by every project
([`runtime/agent-runtime-settings.ts`](runtime/agent-runtime-settings.ts):
`loadRuntimeProviders`, `validateRuntimeProviders`, `saveRuntimeProviders`).
Without a file the four CLI providers are the list. An OpenAI-compatible
connection may carry a label, a default model, its rates and what the endpoint
supports. A key is never stored: a connection only names the environment
variable that holds it (`apiKeyEnv`), and a URL with credentials, a query or a
fragment is refused without echoing it.

`GET` / `PUT /api/runtime-providers` and `POST /api/runtime-providers/test`
live in [`desktop-router-runtime-providers.ts`](../../desktop-router-runtime-providers.ts).

## The checks of a project

`<specrailsDir>/agent-runtime.json` holds the `verification` commands Specrails
runs on the host to verify a Spec of the project and the `setup` commands it
runs before them (`loadProjectChecks`, `validateProjectChecks`,
`saveProjectChecks`). A verification reads them through
`runnableProjectChecks`, which keeps every well-formed command and never throws:
one malformed entry does not take the others with it, and a project with no
checks falls back to each repository's standard check.

The file has the checks **in use**. A list that another computer or a phone wrote waits
beside it until the person accepts it here, and then it is written in the file
([accepted-commands](../accepted-commands/README.md)). The routes show and edit the
one that waits when there is one.

Only `verification` and `setup` are read; a save replaces those two and
leaves every other key of the file as it was. A file that carries its own
`providers` has them moved to the shared list the first time the checks are
read; one that differs from a shared connection of the same id gets an id of
its own.

A command never carries a secret: an environment entry whose name looks like a
credential is refused, and no refusal echoes a submitted value.

Routes ([`runtime/agent-runtime-settings-router.ts`](runtime/agent-runtime-settings-router.ts)):

| Route | What it does |
| --- | --- |
| `GET /:projectId/agent-runtime/config` | The checks (`setup` always a list), whether the file exists and whether Core was found. `waiting`: who wrote the ones that wait, which of them have to be accepted, and the ones in use meanwhile |
| `PUT /:projectId/agent-runtime/config` | Saves `verification` and `setup` from the body; with `only`, just the lists it names. What is written here is accepted with it, but for a phone (`fromPhone`) |
| `POST /:projectId/agent-runtime/config/accept` | The person accepts the list that waits, by its `id`; 409 `checks_changed` when it is another one by now |
| `GET /:projectId/agent-runtime/verification-suggestions` | Each repository's own checks, detected offline; the gates of the rules inventory first |
| `GET /:projectId/agent-runtime/environment-plan` | Per repository, the setup and checks its pinned interpreter calls for |
| `POST /:projectId/agent-runtime/environment-plan/apply` | Merges one repository's plan into the checks |

## The Core build cache

`runtime-packages` under the Specrails data home holds copies of Core builds;
Desktop never adds to it. [`runtime/agent-runtime-package-schedule.ts`](runtime/agent-runtime-package-schedule.ts)
collects it a few minutes after boot and every six hours: it keeps the three
most recently used builds and every build a pin file on disk still names, and
deletes the rest under the cache's own lock
([`runtime/agent-runtime-package-gc.ts`](runtime/agent-runtime-package-gc.ts),
[`runtime/agent-runtime-package-lock.ts`](runtime/agent-runtime-package-lock.ts)).

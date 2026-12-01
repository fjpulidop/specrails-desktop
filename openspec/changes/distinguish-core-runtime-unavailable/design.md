## Context

`server/modules/tapflow/adapters/mobile-offer.ts` asks Core what it can do before starting Test in Mobile Device:

```ts
async function coreCapabilities(env) {
  try { return await (env.capabilities ?? (async () => (await loadCoreAgentRuntime()).api?.capabilities))() }
  catch { return undefined }
}
const runsHostTasks = (caps) => caps?.engineV2 === 1 && caps.workflowDefinitions === 1 && caps.hostTasks === 1
```

Three callers use the answer:

| Caller | Today |
| --- | --- |
| `startMobileTest` (HTTP start route, MCP `specrails_background` `mobile_test`) | 409 `engine_unsupported`, "This Specrails Core cannot run host tasks; update Core." |
| `mobileTestOptions` (the start form) | `hostTasks: false`; the dialog shows `runOnDevice.errors.engine_unsupported` |
| `offerMobileTest` (the card on a delivery) | no offer |

A failed load (`loadCoreAgentRuntime` throws: no runtime entry, the `api` probe fails or times out, a malformed answer) and a Core without `hostTasks` give the same answer. The load error is never logged.

`loadCoreAgentRuntime` already throws a readable message. When no entry is found it throws a generic one ("Programmatic agent runtime is unavailable…"), while `getCoreRuntimeStatus().error` (`server/core-runtime.ts`) holds the specific reason, such as "Core framework 6.12.3 is installed, but its runtime package is unavailable…".

## Goals / Non-Goals

**Goals:**

- A start refused because Core could not be loaded has its own code and a message with the reason.
- The start form shows the same distinction before the person presses Start.
- The load failure is in the server log.
- `engine_unsupported` keeps its meaning and its text for a Core that loads and lacks a capability.

**Non-Goals:**

- The other `engine_unsupported` callers (PR CI loop, loops router, workflow definitions).
- How a development build finds its Core, or repairing a missing runtime package.
- Changing `loadCoreAgentRuntime`, `getCoreRuntimeStatus` or the Core contract.
- Offering the delivery card when Core cannot be loaded.

## Decisions

### 1. The probe returns a result that keeps the failure

`coreCapabilities` becomes:

```ts
type CoreProbe = { loaded: true; capabilities: Record<string, number> | undefined } | { loaded: false; reason: string }
```

- `loaded: true` with capabilities that fail `runsHostTasks` → `engine_unsupported` (as today, including a Core whose `api` has no `capabilities`).
- `loaded: false` → `core_unavailable`.

`hostTasksSupported(env)` stays as a boolean helper over the probe for `offerMobileTest`, so the offer path does not change.

Alternative considered: let the error propagate and catch it in each caller. Rejected: three callers would repeat the same catch, and the offer path must stay silent.

### 2. The reason comes from the most specific source

`reason` is `getCoreRuntimeStatus().error` when it is set, else the thrown error's message. It is cut to one line of at most 300 characters. The reason is text Specrails wrote (`core-runtime.ts`, `agent-runtime-loader.ts`) or a child process error; it can name a path under the person's home, which the same person reads in their own app, so it is not redacted.

To keep the module boundary, `MobileOfferEnv` gains an optional `coreStatusError?: () => string | null`; the default reads `getCoreRuntimeStatus().error`. Tests inject it, as they inject `capabilities` today. If `server/modules/boundaries.json` does not already allow the tapflow module to import `server/core-runtime`, the composition root passes it in instead and the manifest is not changed.

### 3. Refusal shape

```ts
{ ok: false, status: 409, code: 'core_unavailable',
  error: `Specrails Core could not be loaded: ${reason} Updating Core does not fix this; restart Specrails, and reinstall it if this repeats.` }
```

- 409, like the other "not runnable now" refusals of this function.
- The message is what the MCP tool throws, so a mission agent reads it as written. It says that a Core update does not help, because the agent's guide (`server/mcp/guide.ts`) tells it to offer `core_update_check` for Core problems.
- `engine_unsupported` keeps its current text.

### 4. Start form

`mobileTestOptions` adds `coreError: string | null` next to `hostTasks` (which stays `false` when Core did not load, so an older client still blocks the start). The dialog's blocker order becomes:

1. Tapflow not installed
2. `coreError` set → `runOnDevice.errors.core_unavailable` with the reason as `{{reason}}`
3. `hostTasks` false → `engine_unsupported`
4. Tapflow off

`core_unavailable` joins `KNOWN_ERRORS` in `RunOnDeviceDialog.tsx`. For a start refused with that code the dialog shows the server's message rather than the translated one, because only the server's message has the reason at that point; the translated text is used for the blocker, where `options.coreError` supplies it. All 8 locales get the key.

### 5. Logging

The probe writes `[tapflow] Core runtime could not be loaded: <reason>` to the server log, once per distinct reason per process (a module-level `Set`, capped at 16 entries). The start form polls options, so logging every call would flood `sidecar.log`.

### 6. Tests

- `server/modules/tapflow/__tests__/`: `startMobileTest` returns `core_unavailable` with the reason when `env.capabilities` rejects; `engine_unsupported` when it resolves without `hostTasks`; the status error wins over the thrown message; `mobileTestOptions` returns `coreError`; `offerMobileTest` makes no offer in both cases; the log line is written once for a repeated reason.
- `server/mcp/tools`: `mobile_test` throws the `core_unavailable` message.
- Client: the dialog shows the new blocker and keeps Start disabled.

## Risks / Trade-offs

- [A reason from a child process error can be long or multi-line] → one line, 300 characters.
- [An old client with a new server ignores `coreError`] → `hostTasks` stays `false`, so it still blocks with the old text; no regression.
- [Advice in the message ("restart, reinstall") is wrong for a development build] → the reason itself names what is missing; the advice is for the installed app, which is what people other than Specrails developers run.
- [The probe result is not cached beyond what `loadCoreAgentRuntime` already caches, so a failing load is retried on each options poll] → same cost as today; a retry is what lets the form recover after the person fixes the install.

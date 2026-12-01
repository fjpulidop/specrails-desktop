## Why

Test in Mobile Device refuses to start with "This Specrails Core cannot run host tasks; update Core." in two different situations: the loaded Core does not advertise `hostTasks`, and the Core runtime could not be loaded at all. The second case is swallowed (`coreCapabilities` in `server/modules/tapflow/adapters/mobile-offer.ts` catches every load error and returns `undefined`), so a person or a mission agent is told to update Core when no update can help.

This happened in a mission on 2026-11-30: a development build without a usable Core runtime answered `engine_unsupported`, and the agent offered an app-global Core update, although the active framework was already the newest release (6.12.3).

## What Changes

- Starting Test in Mobile Device tells "Core could not be loaded" apart from "Core is too old":
  - a new refusal code `core_unavailable` (HTTP 409) whose message carries the reason Specrails gives for the failed load and does not ask for a Core update;
  - `engine_unsupported` stays for a Core that loads and lacks `engineV2`, `workflowDefinitions` or `hostTasks`.
- The start form's options (`mobileTestOptions`) report the same distinction, and the Run on a device dialog shows a message for it (all 8 locales).
- The agent path (`specrails_background` `mobile_test`) returns the new message, so a mission agent no longer proposes a Core update for a Core that failed to load.
- The server logs the load failure once per distinct reason, so the cause is in `sidecar.log`.
- The automatic offer on a delivery keeps its behaviour: no offer when Core cannot run host tasks, for either reason.

Not in this change: the other `engine_unsupported` callers (PR CI loop, loops router, workflow definitions), and how a development build finds its Core.

## Capabilities

### New Capabilities

- `mobile-device-testing`: the requirement that a start refused because the Core runtime could not be loaded says so, apart from a Core that is too old. (The capability's other requirements are in the open change `add-mobile-device-testing`, which is not archived yet; this change adds one requirement and does not restate them.)

### Modified Capabilities

None.

## Impact

- `server/modules/tapflow/adapters/mobile-offer.ts`: capability probe result, `startMobileTest`, `mobileTestOptions`.
- `server/modules/tapflow/adapters/http.ts`: the options response gains one optional field; the start route passes the new code through.
- `server/mcp/tools/background.ts`: no logic change expected (it throws `started.error`); covered by a test.
- `client/src/features/loops/components/RunOnDeviceDialog.tsx` and `client/src/locales/*/loops.json` (8 locales): one new message.
- `docs/internals/api-reference.md` and `server/modules/tapflow/README.md`: the new code.
- Tests: `server/modules/tapflow/__tests__/`, the dialog's client test.
- No database migration, no Core contract change, no new dependency.

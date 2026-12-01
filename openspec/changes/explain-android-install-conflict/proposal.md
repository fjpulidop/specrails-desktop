## Why

When an Android emulator refuses an APK because of an app it already has, Test in Mobile Device shows adb's raw text and "Ask the agent to run it again once that is fixed", without saying what to fix. On 2026-11-30 the `store` build of `shopAndroidApp` (`com.example.shop`) was refused with `INSTALL_FAILED_DUPLICATE_PERMISSION` because a 2022 build of another flavor (`com.example.shop.beta`) on the emulator owns a permission both declare. The same class of failure, `INSTALL_FAILED_UPDATE_INCOMPATIBLE`, follows from a run signed with Specrails' temporary key over an app signed with the team's.

## What Changes

- An install refused with `INSTALL_FAILED_DUPLICATE_PERMISSION` or `INSTALL_FAILED_UPDATE_INCOMPATIBLE` is explained: which installed app is in the way, why, and that removing it loses its data on that device.
- The failed run's card and the Run on a device dialog offer "Uninstall <package> and run again". Nothing is removed without that press; the new run removes only that package, from an emulator, through `adb uninstall`, and keeps the temporary signing key of the failed run.
- "Run again" (`POST …/mobile-test/runs/:runId/again`) accepts `uninstall` (the package the failed run named); `POST …/mobile-test/start` accepts `uninstall` (a list). An agent (MCP) cannot set it.

Not in this change: physical devices, iOS, clearing an app's data without removing it, and removing apps before an install is refused.

## Capabilities

### New Capabilities

- `mobile-device-testing`: the requirement that an install refused because of an installed app is explained and can be resolved by the person. (The capability's other requirements are in open changes not archived yet.)

### Modified Capabilities

None.

## Impact

- Server: `server/modules/tapflow/android-install.ts` (new, pure), `adapters/delivery.ts`, `adapters/mobile-handlers.ts`, `adapters/mobile-runs-store.ts` (the `options` column holds the approved packages; no migration), `adapters/mobile-offer.ts`, `adapters/http.ts`.
- Client: `MobileInstallConflictHelp.tsx` (new), the mission card, `RunOnDeviceDialog.tsx`, `locales/*/agent.json` (8 locales).
- Tapflow README, API reference, tests.

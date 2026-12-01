## Why

On 2026-11-30 a Test in Mobile Device run built, uploaded and installed `com.example.shop` on the emulator `Pixel_3a_API_33_arm64-v8a` and then failed with "No launchable activity found for com.example.shop". The app declares its launcher activity correctly; the emulator has a screen lock nobody had entered since it booted (`RUNNING_LOCKED`), and until then Android resolves only direct-boot-aware components. The message sent the failure analysis looking for an application id mismatch that does not exist.

## What Changes

- When launching on an Android emulator fails because no activity resolves, Specrails asks adb whether the device is still locked since boot and, if so, fails saying that the device is locked, to unlock it in its window and run again, and how to avoid it (no screen lock).
- The failed run's card and the Run on a device dialog offer "Open <device>" (its window, where the person enters the PIN or pattern) and "Run again".
- "Run again" on a failed run keeps the options the person chose for it (a temporary signing key, apps to remove).
- A run that finds the device held by another Tapflow session (`session-busy`; Tapflow allows one per device, and the device window in Specrails is one) asks the app to close that window, waits up to 20 s for the device, and goes on. If it stays busy the failure says what can hold it. This is what "Open <device>" then "Run again" needs, and it also covers a run started while the window of an earlier launch is open.
- Specrails does not unlock the device and never asks for its credential.
- Any other launch failure, an unlocked device, or adb unable to tell keep today's message.

Not in this change: checking the lock before installing, physical devices, iOS.

## Capabilities

### New Capabilities

- `mobile-device-testing`: the requirement that a launch refused on a locked Android device says so. (The capability's other requirements are in open changes not archived yet.)

### Modified Capabilities

None.

## Impact

- Server: `server/modules/tapflow/android-install.ts`, `adapters/delivery.ts`, `adapters/mobile-handlers.ts`, `adapters/mobile-offer.ts`.
- Client: `MobileLockedDeviceHelp.tsx` (new), the mission card, `RunOnDeviceDialog.tsx`, `locales/*/agent.json` (8 locales).
- READMEs, tests. No migration.

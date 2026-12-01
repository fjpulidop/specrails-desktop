## Context

`createTapflowDelivery` returns `The app did not launch: <text>` for any `launch_app` error. Tapflow resolves the launcher activity through the package manager, which on a device in `RUNNING_LOCKED` (before the first unlock after boot) matches only direct-boot-aware components.

## Goals / Non-Goals

**Goals:** name the real cause; no cost for runs that launch.

**Non-Goals:** unlocking, checking before the install, physical devices.

## Decisions

1. **Checked only on the failure it explains.** `noLaunchableActivity(text)` gates one adb call (`adb -s <serial> shell dumpsys user`), so a run that launches pays nothing and no other failure is rewritten.
2. **Pure reader** `userLocked(output)` in `android-install.ts`: the `Started users state: [0=RUNNING_LOCKED]` line, else a `State: RUNNING_LOCKED` line. `lockedByAdb` (adapter) finds the emulator's serial by its AVD name like `uninstallByAdb`; it returns null when adb cannot tell, and then the original message stays.
3. **Injected** as `deps.deviceLocked` for tests.
4. **The way on is in the failure.** The outcome carries the device (`id`, `name`, `sessionId`, `buildId`: what `openDeviceWindow` needs); the run records it as `result.lockedDevice`, and `MobileLockedDeviceHelp` offers "Open <device>" and "Run again" in the mission card and the dialog.
5. **"Run again" keeps the failed run's options** (`restartMobileTest`): without it a run again after a temporary key would stop on the signing file once more.

6. **A device held by its window.** `connect_device` answering `session-busy` makes the delivery call `deps.freeDevice(deviceId)` once (the composition root broadcasts `mobile_test.device_busy`, the message app flows already use, and the app closes that window) and retry the connect every 2 s for up to 20 s. No `device_free` follows: the launched run opens the window itself.

## Risks / Trade-offs

- [`dumpsys user` wording differs on another Android version] → not read as locked; today's message stays.
- [A device locked again after its first unlock is `RUNNING_UNLOCKED`] → apps launch there, behind the keyguard; not this failure.

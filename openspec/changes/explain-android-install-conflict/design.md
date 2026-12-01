## Context

`createTapflowDelivery` (`adapters/delivery.ts`) installs through Tapflow's `install_app` and returns `Tapflow could not install the build: <text>` on any error. Tapflow's MCP server has no uninstall tool; Specrails already calls `adb` (`runningEmulators`) and knows an emulator as `avd:<name>`.

## Goals / Non-Goals

**Goals:** the refusal in plain words; one press to remove the app and run again; removal only of what the person approved.

**Non-Goals:** physical devices, iOS, automatic removal, a list of the device's apps.

## Decisions

1. **Pure reader** `android-install.ts`: `installConflict(text)` reads the two refusals and returns the installed package in the way (the owner for a duplicate permission; the package itself for a signature mismatch); `installConflictMessage`; `isPackageName`.
2. **Consent travels as a run option.** `mobile_test_runs.options` (JSON, migration 103) gains `uninstall: string[]`. `restartMobileTest(…, { uninstall })` accepts only the package the failed run recorded (`result.installConflict`), adds it to the failed run's list and keeps its `temporarySigning`. The MCP path never sets it.
3. **Delivery** removes a package only when the install was refused because of it and it is in `request.uninstall` (at most three in one delivery), with `adb -s <serial> uninstall <package>` on the running emulator of that AVD, then installs again. Otherwise the outcome carries `conflict` and the message.
4. **Client**: `MobileInstallConflictHelp` beside `MobileSigningHelp`, in the mission card and the dialog. The dialog keeps what the person chose across restarts of a branch run (a temporary key, packages), since such a run restarts from the form's request.

## Risks / Trade-offs

- [Removing an app loses its data on the emulator] → said on the button's text; only on a press; only the named package.
- [adb's wording changes between Android versions] → an unread refusal keeps today's raw message.
- [Removing the owner reveals a second conflict] → the new run stops again and names the next package.

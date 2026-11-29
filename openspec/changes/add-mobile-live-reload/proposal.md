## Why

Once a run has the app on a device, seeing an edit means a whole new Test in Mobile Device run: build, upload,
install, launch. Mobile developers are used to seconds (React Native's Fast Refresh, Flutter's hot reload, Xcode's
and Android Studio's incremental build and relaunch), and an agent iterating on a screen pays the full run each time.

## What Changes

- **Followed apps**: every app a run launches is followed on its device until another run takes the device.
- **React Native / Expo**: Metro already serves the working copy, so Fast Refresh applies saved files by itself; a
  reload asks Metro to reload the app (its `/message` socket).
- **Flutter**: Specrails attaches `flutter attach --machine` to the debug app through the VM service URL the app
  logged (read from the run's app log capture), keeps it attached, hot reloads every saved `.dart` file under `lib/`
  (debounced, generated files left out), and attaches again when the app is relaunched. A hot restart can be asked
  for. A compile error is a failed reload with its file:line; the app keeps the previous code.
- **Native (Xcode, Gradle)**: a reload is an incremental build of that platform, then the app reinstalled and
  relaunched on the same device (`simctl` / `adb`); its log session follows the new process.
- **Surfaces**: per device under the run's card: the mode, whether saved files apply by themselves, the last reload
  (time, or its compile errors) and Apply changes / Hot restart. Each reload is a marker in the app's log and a line
  in the run's log. Agents: `specrails_background(mobile_reload)` and `specrails_integrations(mobile_reload)`; the
  guides tell them to reload instead of a new run while iterating.

## Impact

- New: `server/modules/tapflow/live-reload.ts` (pure), `adapters/live-reload.ts`, `adapters/live-reload-service.ts`,
  routes `GET|POST /api/projects/:id/mobile-test/runs/:runId/reload`, WS `mobile_reload.changed`,
  `MobileLiveReloadRows`.
- Changed: builds record each artifact's app source (stack and directory), the delivery follows launched apps, Metro
  reload, MCP tools and guides, i18n (8 languages). No migration: what is followed lives in memory (a restart forgets
  it; a new run follows again).

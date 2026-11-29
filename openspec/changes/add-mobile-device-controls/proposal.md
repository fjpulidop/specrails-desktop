## Why

Testing a mobile app means putting the device in the situation the code handles: somewhere else in the world, opened
from a link, receiving a push, with a permission denied, in dark mode, with Face ID failing, without network.
Specrails ran the app but left all of that to Xcode, Android Studio or the terminal, and an agent could not
reproduce any of it.

## What Changes

- **Controls** on the simulator/emulator of a launched run: location (a point, a route at a speed, clear), deep or
  universal links into the app, push notifications (iOS), permissions (grant, deny, ask again), appearance,
  biometrics (recognized, not recognized, enroll) and network (Android airplane mode).
- **iOS** through `xcrun simctl` and the simulator's BiometricKit notifications; **Android** through `adb` (`emu geo
  fix`, `am start`, `pm grant|revoke`, `cmd uimode`, `cmd connectivity airplane-mode`, `emu finger touch`), every shell
  argument quoted. A route on Android is walked one fix per second.
- **Honest limits**, with a code the UI translates: iOS cannot set camera or notification permissions from outside the
  app, nor take one simulator offline (the device window's "Take device offline" can); Android push comes from FCM;
  an Android fingerprint is enrolled once in the emulator's Settings; Android permissions the app does not declare are
  named.
- **Surfaces**: a Device controls dialog from the run's card; each action a marker in the app's log; routes; MCP
  `specrails_background(mobile_device)` and `specrails_integrations(mobile_device)`; guide text.

## Impact

- New: `server/modules/tapflow/device-controls.ts` (pure), `adapters/device-controls.ts`,
  `adapters/device-controls-service.ts`, `adapters/device-identity.ts` (shared with live reload), routes
  `GET|POST /api/projects/:id/mobile-test/runs/:runId/device`, `MobileDeviceControlsDialog`.
- Changed: run card, MCP tools and guides, i18n (8 languages). No migration.

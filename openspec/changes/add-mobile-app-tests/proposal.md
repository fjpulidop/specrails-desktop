## Why

A mobile developer in Specrails can build, launch, drive and read the logs of their app, but not run the tests the
project already has. XCTest, Gradle unit and instrumented tests, `flutter test` and Jest stay a trip to Xcode,
Android Studio or a terminal, and an agent that changes the app has no way to check it broke nothing beyond tapping
through it.

## What Changes

- **Discovery**: from the project's mobile apps (the same detection as builds), Specrails plans the suites the
  project has: XCTest on an iOS simulator (the app's scheme), Gradle unit tests (`src/test`) and instrumented tests
  (`src/androidTest`) on an emulator, `flutter test` (`test/`) and `flutter test integration_test` on a device, and
  Jest when the project uses it. Flutter and JavaScript suites run once, whatever the platforms. Scope `unit` leaves
  out everything that needs a device.
- **Run**: in the mission's working copy, after the same preparation as a build (JS dependencies, pods, Expo
  prebuild), on a booted or started simulator/emulator; suites run one after another, each one an observed process in
  the mission's Processes with its live output.
- **Results**: each suite's counts, duration and failures with test name, message and the project's own file and
  line, read from the tool's report (`.xcresult` through `xcresulttool`, JUnit XML, `--machine` events, Jest
  `--json`), kept per run (migration 102) so they survive a restart; a run interrupted by a restart settles as error.
- **Card**: a mission card updated live: state, each suite with counts and duration, failures one click away, re-run.
  The Test in Mobile Device offer card gains "Run tests".
- **Agents**: `mobile_tests` (in-app `specrails_background`, read through `mobile_status`) and
  `mobile_tests` / `mobile_tests_status` (external `specrails_integrations`); the guides tell the agent to run the
  tests after changing a mobile app and to fix failures at the file and line they name.

## Impact

- New: `server/modules/tapflow/app-tests.ts` (pure plans and report parsers), `adapters/mobile-tests.ts` (runner and
  store), `adapters/mobile-tests-service.ts` (card and events), routes under `/api/projects/:id/mobile-test/tests`,
  `AgentMobileTestsCard`.
- Changed: mobile builder (shared preparation, scheme, flavor, environment), MCP tools and guides, offer card, i18n
  (8 languages), migration 102 (`mobile_test_suite_runs`).

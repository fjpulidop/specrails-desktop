# tapflow

App-global plugin for [Tapflow](https://github.com/jo-duchan/tapflow) (MIT): iOS Simulator and Android
emulator streaming, with an MCP server agents can drive. Not installed and inactive by default; offered
only on macOS on Apple Silicon, where Tapflow's agents run.

Lifecycle: **Install** opens an installer terminal (app scope `__app__`) that installs the pinned
`tapflow@0.33.0` and `@tapflowio/mcp-server@0.33.0`, and their whole dependency tree from
[pinned/package-lock.json](pinned/package-lock.json) with `npm ci`, with Specrails' Node and npm into
`~/.specrails/tools/tapflow`, then runs Tapflow's interactive `tapflow setup`; exit 0 records the install.
**Activate** starts a supervised `tapflow start` on port 4310 (lean, no audio, display sleep allowed, one
automated devices, one per platform), kept on loopback by a preload, and creates its admin account and token on first use.
**Deactivate** stops it with SIGTERM. A crash shows as inactive with the reason; an active service is
started again at app start; a Tapflow the person runs themselves is shown as running-external and never
stopped.

New Macs:

- **Login shell PATH.** The installer terminal is a login shell, so the profile puts its own `node` first. The
  script sets PATH again so that `better-sqlite3` builds for Specrails' Node, then checks the module and
  rebuilds it when it does not load.
- **Xcode license.** When Xcode's license is not accepted, the installer asks before running
  `sudo xcodebuild -license accept`.
- **Before each start.** **Activate** checks the module with the Node that runs Tapflow and rebuilds it
  (`repairNativeModule`), which covers older installs and a newer bundled Node.
- **Test environment.** The app's own tests get the person's shell variables that the server lacks
  ([adapters/user-shell-env.ts](adapters/user-shell-env.ts)), for example a registry token exported in
  `~/.zshrc`.

## Updating Tapflow (only on purpose)

Tapflow never updates itself, and an install never resolves newer dependencies. To move to a new version:
bump `TAPFLOW_VERSION` in [domain.ts](domain.ts) and the two versions in
[pinned/package.json](pinned/package.json), regenerate the lockfile in a scratch folder with Specrails'
Node (`npm install --package-lock-only` there, then copy `package-lock.json` into `pinned/`), run the
tapflow tests (they check the lockfile matches the version and that every package has an integrity hash),
and verify iOS and Android live before shipping it.

**What Specrails works around in Tapflow 0.33, to review on every upgrade** (a test fails until the device
window script is re-reviewed for the new version: bump `REVIEWED_FOR_TAPFLOW` in
[device_window_inject.js](../../../src-tauri/src/device_window_inject.js) once checked):

| Workaround in Specrails | Why (Tapflow 0.33) | Remove when Tapflow… |
| --- | --- | --- |
| Loopback preload (`LOOPBACK_PRELOAD`, `NODE_OPTIONS=--require`) | the relay binds every interface, no host option | lets us choose the bind address (e.g. `TAPFLOW_HOST`) |
| Device window script: confirm "Start again", press Launch | a person cannot take over an automation session; a new session reinstalls and waits for Launch | hands a session to a person keeping the app, or relaunches after "Start again" |
| Device window script: collapsed Comments / Recordings, device fitted (page zoom asked through the title) | fixed-size device, no collapsible side panel | has a collapsible panel and "fit to window" (or an embed mode) |
| Android SDK on the service PATH, `TAPFLOW_MAX_AUTOMATED_DEVICES=2` | the Android agent needs `which adb`; one automated device by default | — (configuration) |

**Phase 4 — proposals to Tapflow upstream** (MIT, github.com/jo-duchan/tapflow; each published from the
person's GitHub account only with their OK): "Start again" relaunches the app; collapsible side panel and
fit-to-window zoom in the device viewer; an embed mode for showing a device inside another app; handing an
automation session to a person without losing the app state; a bind-address option. When one ships, delete the
matching workaround above.

## Where to change behavior

| Change | Owner |
| --- | --- |
| Pinned version, eligibility, status derivation, service environment/config, installer script, resource roots by signature | [domain.ts](domain.ts) (pure) |
| Install / activate / deactivate / uninstall / boot restore / shutdown and their ports | [application.ts](application.ts) |
| Managed install paths, Node/npm resolution, installer terminal, supervised service, loopback preload | [adapters/process.ts](adapters/process.ts) |
| Liveness probe, admin + token bootstrap, 0600 secrets | [adapters/relay.ts](adapters/relay.ts) |
| `desktop_settings` key `plugins.tapflow.state` | [adapters/store.ts](adapters/store.ts) |
| `GET/POST /api/global-plugins/tapflow[/install|activate|deactivate|uninstall]`, `POST …/tapflow/device-window[/release]` | [adapters/http.ts](adapters/http.ts), mounted by [global-plugins-router.ts](../../global-plugins-router.ts) |
| Device windows (single-use ticket, signed-in redirect, hold, release and shutdown of a device) | [adapters/device-window.ts](adapters/device-window.ts) |
| The simulator or emulator the app's device tests run on | [adapters/devices.ts](adapters/devices.ts) |
| Android SDK and JDK discovery | [adapters/android-toolchain.ts](adapters/android-toolchain.ts) |
| Devices in Resources: physical footprint (`top`, background, at most every 15 s) and simulator names | [adapters/footprint.ts](adapters/footprint.ts), [adapters/simulator-names.ts](adapters/simulator-names.ts) |
| The pinned dependency tree the installer writes | [adapters/pinned.ts](adapters/pinned.ts) |
| Wiring (bundled Node, terminal manager, WS `plugin.tapflow_status`) | [runtime.ts](runtime.ts), created in [index.ts](../../index.ts) |

## App tests

The project's own test suites, run in a mission's working copy: the checkout of the Spec it is building, else
the project's repository ([app-tests.ts](app-tests.ts) plans and parses, [adapters/mobile-tests.ts](adapters/mobile-tests.ts)
runs and stores, [adapters/mobile-tests-service.ts](adapters/mobile-tests-service.ts) publishes). Only an in-app
agent starts them, through MCP:

- **Plan** (`testSuitesFor`): XCTest (`xcodebuild test` on a simulator, the app's scheme, `-resultBundlePath`, no
  signing); Gradle `:module:test<Variant>UnitTest` when `src/test` exists and `connected<Variant>AndroidTest` on an
  emulator when `src/androidTest` exists; `flutter test --machine` when `test/` exists and
  `flutter test integration_test --machine -d <device>`; Jest (`--ci --json --outputFile`) when the project depends on
  it. Flutter and Jest run once whatever the platforms; scope `unit` drops every suite that needs a device.
- **Run**: `prepare` first ([adapters/mobile-build.ts](adapters/mobile-build.ts): a JavaScript app's packages with
  its own package manager when `node_modules` is missing or older than the lockfile, and `pod install` when
  `Pods/Manifest.lock` differs from `Podfile.lock`), then a booted or started device (`iosTestDevice`,
  `androidTestDevice` in [runtime.ts](runtime.ts), [adapters/devices.ts](adapters/devices.ts)); suites one after
  another, each an observed process of the mission. Gradle report dirs are cleaned first so old XML never counts.
  An Android module with product flavors is tested on its default flavor, else the first it declares
  ([android-flavors.ts](android-flavors.ts)). A project with no app says why when an Xcode project is there and is
  not an iOS app (`explainNoIosApp`).
- **Reports**: `.xcresult` through `xcrun xcresulttool get test-results summary|tests` (the failure node
  `File.swift:48: message` gives file and line), JUnit XML (the first stack frame in the app's package), `--machine`
  events (hidden loading tests skipped; a location inside `flutter_test` falls back to the test's own file), Jest
  `--json` (a file that failed to load is one failure).
- **State**: table `mobile_test_suite_runs` (migration 102); a run the last server left running is settled as an
  error the first time the project's tests are started or read. WS `mobile_tests.changed` and the mission card
  (`mobile-tests` system row, upserted per run). MCP `specrails_background(mobile_tests)` read through
  `mobile_status`, `specrails_integrations(mobile_tests | mobile_tests_status)`. No HTTP route.

### Linters

Scope `lint` (default with `unit` and `device`) adds the linters the project set up: SwiftLint (`.swiftlint.yml`,
`--reporter json --output`), Android Lint (`:module:lint<Variant>`, `build/reports/lint-results-<variant>.xml`) for
native Gradle apps, detekt / ktlint (checkstyle XML under every module's `build/reports/<tool>`) and Spotless
(`spotlessCheck`, its list of unformatted files) when the build files, the version catalog or `build-logic` /
`buildSrc` sources mention them — a declared but unapplied plugin ("Task … not found") is `skipped` — the Dart analyzer
(`dart analyze --format=machine`; INFO lints count as warnings) and ESLint (`-f json -o`). `lintResult`: errors fail the
suite, warnings are listed after them; `issues` carries both counts.

### Xcode project files

Before XCTest, `checkXcodeProject` reads each `*.xcodeproj/project.pbxproj` (Pods' left out)
and stops on merge conflict markers with the lines and how to resolve them ([xcode-project.ts](xcode-project.ts)),
instead of xcodebuild's "The project … is damaged and cannot be opened".

### JSON projects (`project.xcproj`)

Xcode 27 can store a project as `<Name>.xcodeproj/project.xcproj`: JSON with trailing commas, flat `build-settings`,
targets with a `product-type` (`application`, `bundle.unit-test`, `app-extension`…) and files listed by path under
their group. `readXcodeJsonProject` in [xcode-project.ts](xcode-project.ts) takes what Specrails needs from it
(targets, their build settings, the `.xcconfig` paths of the file tree) and answers null for anything else, which
reads as "could not be read", never as "no app". A `.xcodeproj` is read from `project.pbxproj` when it has one, else
from `project.xcproj`, in the three places that read a project: detection (`iosAppProblem` in
[mobile-project.ts](mobile-project.ts): only the project's and the application targets' settings say iOS), the
scheme memory and its application-target fallback, and the conflict check (`xcodeProjectFile` in
[adapters/mobile-build.ts](adapters/mobile-build.ts)). A conflicted JSON file is read by its first side
(`conflictFirstSide`), so the app is still found and the tests stop with the conflict lines. The format was learned
from projects written by Xcode 27.2; `xcodebuild` stays the authority.

## Facts measured in the spike (2026-11-28, Apple Silicon, Xcode 26.4, Tapflow 0.33.0)

- Install with the bundled Node: 5 s, 80 MB. The Node that installs runs it (`better-sqlite3` ABI).
- The relay binds `::` with no option: the preload rewrites wildcard listens to `127.0.0.1` (checked with `lsof`).
- `tapflow start` ignores `TAPFLOW_ADMIN_*`; `POST /api/v1/auth/init` from loopback creates the account.
- Idle service: one process, 60–130 MB, 0 % CPU. One iPhone with an app: ~0.7–0.9 GB in all.
- A session left connected is never released (restart the service); capture keeps running after a
  disconnect until `shutdown_device`. Later changes must always disconnect and shut devices down.
- SIGTERM stops everything in 0.1 s without orphans; SIGKILL would orphan XCUITest runners (last resort only).

## Tests

`npx vitest run server/modules/tapflow` — domain rules, use cases over fakes, and adapters against real
processes (the preload binding a wildcard listen to loopback, the supervised service's SIGTERM stop) and a
fake relay (account and token once, 0600 secrets).

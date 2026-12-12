# tapflow

App-global plugin for [Tapflow](https://github.com/jo-duchan/tapflow) (MIT): iOS Simulator and Android
emulator streaming, with an MCP server agents can drive. Not installed and inactive by default; offered
only on macOS on Apple Silicon, where Tapflow's agents run. OpenSpec change: `add-tapflow-plugin`.

Lifecycle: **Install** opens an installer terminal (app scope `__app__`) that installs the pinned
`tapflow@0.33.0` and `@tapflowio/mcp-server@0.33.0`, and their whole dependency tree from
[pinned/package-lock.json](pinned/package-lock.json) with `npm ci`, with Specrails' Node and npm into
`~/.specrails/tools/tapflow`, then runs Tapflow's interactive `tapflow setup`; exit 0 records the install.
**Activate** starts a supervised `tapflow start` on port 4310 (lean, no audio, display sleep allowed, one
automated devices, one per platform), kept on loopback by a preload, and creates its admin account and token on first use.
**Deactivate** stops it with SIGTERM. A crash shows as inactive with the reason; an active service is
started again at app start; a Tapflow the person runs themselves is shown as running-external and never
stopped.

New Macs (OpenSpec change `fix-mobile-setup-on-new-macs`):

- **Login shell PATH.** The installer terminal is a login shell, so the profile puts its own `node` first. The
  script sets PATH again so that `better-sqlite3` builds for Specrails' Node, then checks the module and
  rebuilds it when it does not load.
- **Xcode license.** When Xcode's license is not accepted, the installer asks before running
  `sudo xcodebuild -license accept`.
- **Before each start.** **Activate** checks the module with the Node that runs Tapflow and rebuilds it
  (`repairNativeModule`), which covers older installs and a newer bundled Node.
- **Build environment.** Builds and tests get the person's shell variables that the server lacks
  ([adapters/user-shell-env.ts](adapters/user-shell-env.ts)), for example a keystore path exported in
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
| Admission retry in delivery (`ADMISSION_REFUSAL`) | refuses sessions while the Mac is over 80 % CPU/memory | — (keep; mirrors its own runner) |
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
| `GET/POST /api/global-plugins/tapflow[/install|activate|deactivate|uninstall]` | [adapters/http.ts](adapters/http.ts), mounted by [global-plugins-router.ts](../../global-plugins-router.ts) |
| Wiring (bundled Node, terminal manager, WS `plugin.tapflow_status`) | [runtime.ts](runtime.ts), created in [index.ts](../../index.ts) |

## Test in Mobile Device (`factory:mobile-test`, OpenSpec change `add-mobile-device-testing`)

Two Desktop host tasks build the app (`mobile.build`, [adapters/mobile-build.ts](adapters/mobile-build.ts):
the project's own tools; Xcode's DerivedData goes to `~/.specrails/mobile-build/<working-copy hash>/ios`, never the
repository (Swift package checkouts carry their own `.git` and broke a loop's change set), pruned after 7 days unused;
a Gradle build gets ANDROID_HOME and a JDK 17+ from
[adapters/android-toolchain.ts](adapters/android-toolchain.ts), since a worktree has no `local.properties`)
and put it on a device (`tapflow.deliver`, [adapters/delivery.ts](adapters/delivery.ts): upload, pick or the
chosen device, boot, install, launch, always disconnect). The run's target lives in `mobile_test_runs`
(migrations 98-99). It starts three ways, all through `startMobileTest` in
[adapters/mobile-offer.ts](adapters/mobile-offer.ts):

- the mission card after a delivery (the delivery's worktree, or the checkout after a local merge);
- Loops ▸ Test in Mobile Device ▸ Run on a device (the checkout as it is, a delivery on review, or a branch
  built in a temporary worktree beside the project database, removed when the run ends);
- the agents' MCP `specrails_integrations(mobile_test)` with the same targets.

A start is refused with a `code` the dialog translates. Two of them are about Core and are not the same
(OpenSpec change `distinguish-core-runtime-unavailable`): `engine_unsupported` is a Core that loads and lacks
`engineV2`, `workflowDefinitions` or `hostTasks` (update Core); `core_unavailable` is a Core that could not be
loaded at all (no runtime package selected, or its `api` probe failed), where an update repairs nothing. Its message
carries the reason (why no package is selected, else the load error, one line of at most 300 characters), the start
form gets it as `coreError` in `GET /mobile-test/options`, and the server logs each reason once
(`[tapflow] Core runtime could not be loaded: …`). The offer on a delivery is not made in either case.

A mission sees its runs: the agent of an Intent session runs the app with `specrails_integrations`
`mobile_test` target `mission` (allowed inside its own active Intent below the usual level) on the Intent worktree (a one-line rule in
[agent-flow-prompt.ts](../missions/runtime/agent-flow-prompt.ts); the full guidance is the v2 guide topic
`mobile-apps` in [guide.ts](../../mcp/v2/guide.ts), read on demand). A run with a mission shows in its
Processes as an observed background process ([adapters/mobile-run-process.ts](adapters/mobile-run-process.ts):
the run log, Tapflow's service log tailed during the run, the build PID, the outcome; history in the
background process store), and in its Resources (`missionTapflowRoots`: the launched device while it runs,
the build in progress, the service). The app-wide Resources' Tapflow category lists builds, devices (simulators
by name, [adapters/simulator-names.ts](adapters/simulator-names.ts)) and the service.

**Device window adjustments** ([device_window_inject.js](../../../src-tauri/src/device_window_inject.js), injected by
the host into device windows only, `127.0.0.1` pages): Tapflow cannot hand an automation session to a person
(a held session is a read-only watch; "Take over" only exists once its holder dropped, losing the app state),
and a person's session reinstalls the build and waits for Launch. So the window confirms "Start again",
presses Launch once the reinstall finished, keeps the Comments / Recordings column collapsed (a button
brings it back, remembered) and fits the device to the window by PAGE zoom: it measures the device column and
sets its title to `specrails-fit:<zoom>`, which the host (no bridge to the page) turns into `set_zoom` within
0.4–1. CSS zoom (the first version) drew Tapflow's pointer marker off the pointer, since Tapflow places it at
the pointer's offset inside the scaled device. Written for the pinned 0.33: review it when Tapflow is upgraded; proposed upstream.

**MCP control** (everything above, for Claude, Codex or any client): `specrails_integrations` `plugins_*`
for the plugin, `mobile_options` (what can be tested, Tapflow's devices), `mobile_test` (delivery,
checkout, branch, or `mission` = the caller's Intent), `mobile_status`, `mobile_open_device` (the main
window opens it: WS `mobile_test.open_device`), `mobile_release_device` (grace period, or `now`); the run
itself through `specrails_runs` / `specrails_wait`; the mission's processes and resources through
`specrails_missions` and `specrails_insights` (`resources`). In-app agents use the same v2 actions (the v1
`specrails_background(mobile_*)` names stay as hidden aliases). A run the agent started shows in its mission as the offer card
(`refreshMissionRunCard`), and the client opens the device once it runs (`autoOpen`, once per run).

Routes under `/api/projects/:id/mobile-test`: `POST /start`, `GET /options` (what the dialog offers,
Tapflow's devices included while it is on), `GET /runs/:runId`, `POST /dismiss`. The loop is an editable
built-in: it keeps its id (never copied), and publishing an edit keeps its build and device steps
(`mobileTestGraphContractErrors`).

**Speed and device state** ([benchmark](../../../docs/internals/mobile-test-performance.md)): `mobile.build`
boots the run's simulator (`createSimulatorPrewarm`, simctl) or emulator (`createEmulatorPrewarm`, Tapflow) while
the app builds, and `tapflow.deliver` waits for that boot (`deliver.prewarm_wait`), never booting twice. Tapflow's
device status goes stale after a device is shut down outside a session, so iOS is checked with simctl
(`ensureSimulatorBooted`) and Android with adb (`runningAvdNames`) before installing. The first install after a simulator boots costs 8–30 s
(its installer services starting), later ones under 1 s: after booting the simulator for a build the prewarm makes
that first request with a stub it uninstalls right after (`warmSimulatorInstaller`). Tapflow refuses joins for
seconds after a build while the CPU is over its limit (the simulator settling); those refusals retry every 2 s for
the first half minute (Tapflow re-reads the load every 5 s). Both tasks run inline in
Core's process (`hostTaskInline`, see [agent-runtime](../agent-runtime/README.md#host-tasks)). Every run records its
phase timings (`build.*`, `deliver.*`) in the run view; `scripts/benchmark/mobile.mjs` reads them.

The Resources view lists a `tapflow` category (service tree, one root per booted simulator's
`launchd_sim` and per emulator) through `listAppResourceRoots` in
[app-resources-router.ts](../../app-resources-router.ts), only while a Tapflow service runs.

### Android signing a clone lacks (OpenSpec change `explain-missing-android-signing-file`)

A Gradle build that stops on "Keystore file '…' not found for signing config 'debug'" usually lacks a git-ignored
properties file the build script reads. [android-signing.ts](android-signing.ts) (pure) reads that script
(`readSigningSetup`: the config's block in `signingConfigs`, the `.properties` file it names, the key per role, whether
it also reads the environment, the README line that names the file) and `signingMessage` says it in the project's
terms. It returns names only: no value of the file leaves the module. The build returns it as `signing` on that
failure, the handler records it in the run's result, and the run view and the mission row carry it. Three ways on,
offered by `MobileSigningHelp` (mission card, Run on a device dialog):

- **Set up signing**: `POST /mobile-test/runs/:runId/signing` ([adapters/android-signing-service.ts](adapters/android-signing-service.ts)).
  `keytool -list` (password through the environment) checks the keystore and the alias; the file is written `wx`,
  mode 0600, in the run's working copy and in the checkout, only where git ignores it and it does not exist. Nothing
  of the request is logged or stored, and no error carries a value.
- **Temporary key**: a run with `options.temporarySigning` (migration 103, `mobile_test_runs.options`; set from the
  HTTP routes only, the agents' MCP action has no such argument). The build makes a debug keystore once under
  `<build root>/android-temporary-signing/` and passes a Gradle init script that sets the debug signing config in
  the Android Gradle Plugin's `finalizeDsl` (`temporarySigningInitScript`; tried on a real project with Gradle 9.9).
  The log and the run's summary say the app is signed with a temporary key.
- **Run again**: `POST /mobile-test/runs/:runId/again` (`restartMobileTest`: the delivery, the checkout or the
  mission's Intent session; a branch run is started again by the dialog, which knows the branch).

A run in a working copy other than the checkout gets the checkout's signing file when git ignores it there
(`carry`): `worktreeEnvFiles` copies only `.env*`. The AI analysis of such a run offers no model change
(`resolutionKindsFor(…, { modelFree })`).

### One Android variant first (OpenSpec change `build-one-android-variant-first`)

The first build of an Android module reads the product flavors of its build script (`android-flavors.ts`,
`readProductFlavors`) and assembles one debug variant: the flavor marked `isDefault`, else the first by name (the
one `pickDebugApk` takes from a build of every variant). Only flavors of one dimension declared plainly
(`create("x") {`, `x {`) are read; otherwise, or when Gradle does not know the variant, every variant is built as
before. A finished build writes the flavor to `android-variants.json`. A build that reaches the step limit names the
variant, or the flavors when it was building all of them. The failure analysis of a mobile test whose build stopped
offers no model change (`buildStopped` in `server/project-router-jobs.ts`).

### An installed app in the way (OpenSpec change `explain-android-install-conflict`)

An emulator that refuses the APK with `INSTALL_FAILED_DUPLICATE_PERMISSION` or `INSTALL_FAILED_UPDATE_INCOMPATIBLE`
has an app in the way (`android-install.ts`, `installConflict`). The run fails naming that package and records it
(`result.installConflict`); the card and the dialog offer "Uninstall <package> and run again"
(`POST …/mobile-test/runs/:runId/again` with `{ uninstall: "<package>" }`, only the package the failed run named;
`POST …/mobile-test/start` takes `uninstall: string[]`). The approval is a run option (`options.uninstall`): the
delivery removes a package only when the install was refused because of it and the person approved it, with
`adb uninstall` on the emulator (`uninstallByAdb`), and installs again. An agent cannot set it.

### A locked emulator (OpenSpec change `explain-locked-android-device`)

An Android device nobody unlocked since it booted (`RUNNING_LOCKED`: it has a PIN, pattern or password) resolves
only direct-boot-aware components, so `launch_app` answers "No launchable activity found" for an app that is
installed. On that answer the delivery asks adb (`lockedByAdb`, `adb shell dumpsys user`, read by `userLocked` in
`android-install.ts`) and, when the device is locked, fails saying so and records the device
(`result.lockedDevice`): the card and the dialog offer to open its window (the person unlocks it there) and to run
again (`MobileLockedDeviceHelp`). "Run again" keeps the options of the failed run (a temporary key, apps to
remove). Specrails never unlocks a device.

Tapflow allows one session per device and the device window is one: a delivery whose `connect_device` answers
`session-busy` asks the app to close that window (`freeDevice`, the `mobile_test.device_busy` message), retries
for up to 20 s, and otherwise fails saying what can hold the device.

### Flavor properties for the build (OpenSpec change `pass-flavor-properties-to-android-build`)

Projects that read their flavor configuration as Gradle project properties (`project.findProperty("…")`) expect
whoever builds to pass a properties file. A Gradle build of Test in Mobile Device passes one through an init
script written under `<buildRoot>/android-properties/` (`gradlePropertiesInitScript` in `android-flavors.ts`): it
holds the file's path, never a value, and sets a key only when the build does not define it already. Which file is
the project setting `mobileGradleProperties` (`server/modules/project-settings`): `auto` (default) the flavor's
`properties/<flavor>.properties` when git tracks it, `file` a path inside the repository (a missing one fails the
build), or `none`. The handlers read the setting per run (`gradleProperties` dep). `GET …/mobile-test/gradle-properties`
answers `{ gradleApp, flavor, automatic, root }` for the settings section, shown only when `gradleApp`.

### Large apps (OpenSpec change `fit-large-apps-in-tapflow-upload`)

Tapflow's relay refuses an upload over `TAPFLOW_MAX_BUILD_BYTES` (500 MiB by default; unpacked, four times that)
with 400 "File exceeds the upload size limit". A stored zip is as large as the app, and a Debug simulator build of a
big app passes 500 MB (525 MB measured: 238 MB of frameworks, 168 MB of `<App>.debug.dylib`). So:

- the delivery adds up the app's files (`directoryBytes`) and, from 400 MiB (`STORED_ZIP_MAX_BYTES`), zips at
  level 1 (`zipLevelFor`): 259 MB in 6 s for that app (level 6: 247 MB in 13 s). Smaller apps stay stored;
- `serviceEnvironment` starts the service with a 2 GiB limit (`TAPFLOW_MAX_BUILD_BYTES` in
  [domain.ts](domain.ts)); a value the person exports wins. It applies when the service next starts;
- a refusal for size says the file and its size and how to raise the limit (`buildRefusalMessage`).

## App flows (OpenSpec change `add-mobile-flows`)

A project's flows are Tapflow YAML files at `.tapflow/flows/<name>.yaml` in its repository (a mission with an
active Intent: its worktree, `flowsRoot` in [adapters/flows-service.ts](adapters/flows-service.ts)). Tapflow's
schema rejects extra keys, so a flow's description is its top comment ([flows.ts](flows.ts)).

- Save: [adapters/flows.ts](adapters/flows.ts) `createFlows().save` names the file from the flow name (same name
  overwrites), validates with the managed install's `@tapflowio/flow-runner` `parseFlow` (falls back to YAML +
  steps when Tapflow is not installed) and writes atomically. Saving or deleting forgets the stored result and
  broadcasts `mobile_flows.changed`.
- Run: an open device window holds the device's only Tapflow session, so the run holds the device (`holdDevice`: its window closing does not shut it down), broadcasts `mobile_test.device_busy` (the main window closes it, `device_window_close`) and `mobile_test.device_free` (reopens it), and retries while Tapflow says "busy". `runFlows` spawns `tapflow flow run <files> --relay … --build … --device … --junit <tmp>` with
  `TAPFLOW_TOKEN` in the environment (never argv), on the build of the latest launched Test in Mobile Device
  (`latestLaunchedRun`: the mission's, else the project's). Output goes to an observed process of the mission;
  per-flow results from the JUnit report go to `mobile_flow_results` (migration 101).
- Surfaces: HTTP `/api/projects/:id/mobile-test/flows` (list, `/:file` get/put/delete, `/run`), MCP v1
  `specrails_background` `flows|flow_get|flow_save|flow_delete|flows_run`, v2 `specrails_integrations`
  `mobile_flows|mobile_flow_get|mobile_flow_save|mobile_flow_delete|mobile_flows_run`, the client
  `MissionFlowsPill` (hidden without flows).
- Outside an active Intent, save/delete write the project's checkout only when the app setting
  `mobileFlowsOutsideIntent` (Settings ▸ AI providers, off by default) is on; otherwise they are refused
  (`outside_intent`) and the listing says `writable: false`. Listing and running stay allowed.
- A Tapflow upgrade: re-check the flow schema keys and the JUnit shape (`<testcase name>` per flow).

## Flutter, React Native, Expo and CocoaPods (OpenSpec change `add-mobile-cross-platform-builds`)

Before the build ([adapters/mobile-build.ts](adapters/mobile-build.ts)): a JavaScript app's packages with its own
package manager (`jsInstallCommand`, when `node_modules` is missing or older than the lockfile; no lockfile is written
for a project without one), and `pod install` when `Pods/Manifest.lock` differs from `Podfile.lock` (`podsNeedInstall`;
native apps with a Podfile and React Native, never on every build). React Native debug builds bundle their JavaScript
(iOS `FORCE_BUNDLING=1`; Android a Gradle init script, `REACT_NATIVE_BUNDLE_INIT`, written beside the builds), so the
app runs without Metro. A managed Expo app is prebuilt and built in `<build root>/<working copy>/expo` (rsync without
node_modules or native folders, node_modules linked; prebuild again only when the app config changed), so the working
copy stays clean. React Native and Expo runs start or reuse Metro on 8081 before launch
([adapters/js-dev-server.ts](adapters/js-dev-server.ts)): a debug Expo app on iOS has no bundled fallback. Flutter
failures name a newer Dart SDK, a pub workspace member or a path dependency outside the project (`flutterFailureHint`).
Measured (cold / warm, s): React Native iOS 51 / 22, Android 39 / 24; Expo iOS 117 / 20, Android 143 / 11–16; CocoaPods
28 / 8; Flutter compass_app iOS 38 / 25, Android 27 / 14.

## App logs (OpenSpec change `add-mobile-app-logs`)

Every run records the launched app's own log on its device ([adapters/app-log-capture.ts](adapters/app-log-capture.ts)),
started by the delivery right before `launch_app` (`beforeLaunch`), so the first lines of a launch are there. One
session per launch, until the device goes down, the next run on the device supersedes it, or 4 hours pass:

- **iOS**: `simctl spawn <udid> log stream --style ndjson --level debug` with `iosLogPredicate` (the app's executable
  wherever the simulator installed it, without Apple's own debug messages: 804 → 171 lines for a launch, measured).
  `print()` never reaches the unified log (only `Logger` / `os_log` / `NSLog`); the explorer and the guides say so.
  A server that died leaves its `log stream` in the simulator: the next start sweeps those orphans.
- **Android**: `adb -s <serial> logcat -v epoch --uid=<uid>` (the package from `aapt2 dump packagename`, its uid from
  `pm list packages -U`), so relaunches stay in one session.
- **Lifecycle and crashes**: the app's process is looked up every second (`ps` for a simulator, `pidof` on Android).
  Start, close and restart are markers, settled in order (an exit waits for its crash report before the next start is
  written). iOS crashes come from the simulator's `.ips` report matched by pid (exception, reason, crashing thread,
  the app's frames marked; a reason that only names the signal is replaced by the process's last words, e.g. "Fatal
  error: Index out of range"); Android crashes from the `FATAL EXCEPTION` block (the cause is the title).
- **Storage**: `<home>/.specrails/mobile-logs/<sessionId>/` with `meta.json` (owner project, run, device, app, crash)
  and `log.ndjson` (synchronous appends, rotated once to `log.1.ndjson` past 40 MB), pruned after 7 days. Live
  sessions hold their newest 100,000 entries in memory. Rows store only the session id (`result.devices[].logSessionId`);
  [adapters/app-logs-service.ts](adapters/app-logs-service.ts) refuses another project's session as not found.
- **Read**: routes under `/mobile-test/logs/:sessionId` (a page with `levels`, `scope` app|all, `query`, `regex`,
  `tag`, `before` / `after` / `around`; `summary`; `digest`; `download`), WS `mobile_logs.changed|crash|ended`, the
  client explorer ([MobileAppLogsDialog](../../../client/src/features/missions/components/MobileAppLogsDialog.tsx)) from
  the run's card, MCP `specrails_background(mobile_logs)` and `specrails_integrations(mobile_logs)` (a digest by
  default: counts, crash, errors grouped by message shape, the newest lines). Flows mark their start and end in the
  device's live session, and a failed flow's result carries the warnings and errors logged meanwhile.

## App tests (OpenSpec change `add-mobile-app-tests`)

The project's own test suites, run in a mission's working copy ([app-tests.ts](app-tests.ts) plans and parses,
[adapters/mobile-tests.ts](adapters/mobile-tests.ts) runs and stores, [adapters/mobile-tests-service.ts](adapters/mobile-tests-service.ts)
publishes):

- **Plan** (`testSuitesFor`): XCTest (`xcodebuild test` on a simulator, the app's scheme, `-resultBundlePath`, no
  signing); Gradle `:module:test<Variant>UnitTest` when `src/test` exists and `connected<Variant>AndroidTest` on an
  emulator when `src/androidTest` exists; `flutter test --machine` when `test/` exists and
  `flutter test integration_test --machine -d <device>`; Jest (`--ci --json --outputFile`) when the project depends on
  it. Flutter and Jest run once whatever the platforms; scope `unit` drops every suite that needs a device.
- **Run**: the builder's `prepare` first (JS dependencies, pods, Expo prebuild in its shadow copy), then a booted or
  started device (`iosTestDevice`, `androidTestDevice` in [runtime.ts](runtime.ts)); suites one after another, each an
  observed process of the mission. Gradle report dirs are cleaned first so old XML never counts.
- **Reports**: `.xcresult` through `xcrun xcresulttool get test-results summary|tests` (the failure node
  `File.swift:48: message` gives file and line), JUnit XML (the first stack frame in the app's package), `--machine`
  events (hidden loading tests skipped; a location inside `flutter_test` falls back to the test's own file), Jest
  `--json` (a file that failed to load is one failure).
- **State**: table `mobile_test_suite_runs` (migration 102), `settleInterrupted` at startup; routes `POST
  /mobile-test/tests/run` (202 with `runId`), `GET /mobile-test/tests/runs/:runId`, `GET /mobile-test/tests/latest`;
  WS `mobile_tests.changed` and the mission card (`mobile-tests` system row, upserted per run). MCP
  `specrails_background(mobile_tests)` read through `mobile_status`, `specrails_integrations(mobile_tests |
  mobile_tests_status)`.

### Linters (OpenSpec change `add-mobile-lint-checks`)

Scope `lint` (default with `unit` and `device`) adds the linters the project set up: SwiftLint (`.swiftlint.yml`,
`--reporter json --output`), Android Lint (`:module:lint<Variant>`, `build/reports/lint-results-<variant>.xml`) for
native Gradle apps, detekt / ktlint (checkstyle XML under every module's `build/reports/<tool>`) and Spotless
(`spotlessCheck`, its list of unformatted files) when the build files, the version catalog or `build-logic` /
`buildSrc` sources mention them — a declared but unapplied plugin ("Task … not found") is `skipped` — the Dart analyzer
(`dart analyze --format=machine`; INFO lints count as warnings) and ESLint (`-f json -o`). `lintResult`: errors fail the
suite, warnings are listed after them; `issues` carries both counts.

### Xcode project files (OpenSpec change `add-xcode-project-check`)

Before an iOS build and before XCTest, `checkXcodeProject` reads each `*.xcodeproj/project.pbxproj` (Pods' left out)
and stops on merge conflict markers with the lines and how to resolve them ([xcode-project.ts](xcode-project.ts)),
instead of xcodebuild's "The project … is damaged and cannot be opened".

### JSON projects (`project.xcproj`, OpenSpec change `support-xcode-json-project`)

Xcode 27 can store a project as `<Name>.xcodeproj/project.xcproj`: JSON with trailing commas, flat `build-settings`,
targets with a `product-type` (`application`, `bundle.unit-test`, `app-extension`…) and files listed by path under
their group. `readXcodeJsonProject` in [xcode-project.ts](xcode-project.ts) takes what Specrails needs from it
(targets, their build settings, the `.xcconfig` paths of the file tree) and answers null for anything else, which
reads as "could not be read", never as "no app". A `.xcodeproj` is read from `project.pbxproj` when it has one, else
from `project.xcproj`, in the three places that read a project: detection (`iosAppProblem` in
[mobile-project.ts](mobile-project.ts): only the project's and the application targets' settings say iOS), the
scheme memory and its application-target fallback, and the conflict check (`xcodeProjectFile` in
[adapters/mobile-build.ts](adapters/mobile-build.ts)). A conflicted JSON file is read by its first side
(`conflictFirstSide`), so the app is still found and the build stops with the conflict lines. The format was learned
from projects written by Xcode 27.2; `xcodebuild` stays the authority for the build.

## Live reload (OpenSpec change `add-mobile-live-reload`)

Each app a run launches is followed on its device ([adapters/live-reload.ts](adapters/live-reload.ts), pure rules in
[live-reload.ts](live-reload.ts)) until another run takes the device; nothing is persisted (a restart forgets it):

- **React Native / Expo** (`fast-refresh`): Metro serves the working copy, so a saved file applies by itself. Metro
  is started without `CI` (in CI mode Metro and Expo stop watching files). A reload is a `{version: 2, method:
  "reload"}` broadcast on Metro's `/message` socket.
- **Flutter** (`hot-reload`): `flutter attach --machine --no-track-widget-creation --debug-url <url>` with the VM
  service URL the app logged (from its app log session; `flutter build` compiles without widget-creation tracking,
  so attach must too). `lib/**/*.dart` is watched (generated files left out, 300 ms debounce) and hot reloaded;
  `full` is a hot restart. A relaunched app logs a new URL: the stale attach is dropped and a new one attached. A
  compile error (`file:line:col: Error:`) or an exception printed right after the reload is a failed reload. Measured:
  first attach ~10–25 s (syncs the sources), then reloads of 0.4–0.8 s on iOS and Android.
- **Native** (`rebuild`): the builder's incremental build of the platform, then `simctl install` + `simctl launch
  --terminate-running-process`, or `adb install -r` + `am start -n` of the resolved launcher activity (the emulator's
  serial from its AVD name). Measured: 1.4 s (Android, no change) to 4.7 s (iOS, one SwiftUI edit).
- **Surfaces**: `GET|POST /mobile-test/runs/:runId/reload` (another project's run is not found; a device a newer run
  took is refused), WS `mobile_reload.changed`, rows under the run card
  ([MobileLiveReloadRows](../../../client/src/features/missions/components/MobileLiveReloadRows.tsx)), a marker in the
  app's log per reload, MCP `specrails_background(mobile_reload)` and `specrails_integrations(mobile_reload)`.

## Device controls (OpenSpec change `add-mobile-device-controls`)

What the app sees on a run's simulator/emulator ([device-controls.ts](device-controls.ts) validates and plans,
[adapters/device-controls.ts](adapters/device-controls.ts) runs, [adapters/device-identity.ts](adapters/device-identity.ts)
resolves the emulator serial from its AVD name and the app id from the build):

| Control | iOS Simulator | Android emulator |
| --- | --- | --- |
| location / route / clear | `simctl location set|start --speed|clear` | `emu geo fix lon lat`; a route walked one fix per second; no clear |
| open_url | `simctl openurl` | `am start -W -a VIEW -d <url> <package>` |
| push | `simctl push <udid> <bundle> -` (aps payload on stdin) | refused: FCM |
| permission | `simctl privacy grant|revoke|reset <service> <bundle>` (no camera/notifications) | `pm grant|revoke` per runtime permission; reset clears the user flags; undeclared ones are named |
| appearance | `simctl ui appearance` | `cmd uimode night` |
| biometric | BiometricKit notifications (`pearl` / `fingerTouch` match, nomatch; enrollment) | `emu finger touch 1` (match) / `9`; enroll is manual |
| network | refused: the device window's "Take device offline" (Tapflow's filter) | `cmd connectivity airplane-mode` |

`adb shell` joins its arguments into one device shell line, so each is quoted (`shellQuote`). A refusal carries a
stable code (`ios_network`, `android_push`, …) the client translates; the English reason goes to agents. Routes
`GET|POST /mobile-test/runs/:runId/device`, the Device controls dialog on the run card, a marker in the app log per
action, MCP `specrails_background(mobile_device)` (`filter: { control, … }`) and
`specrails_integrations(mobile_device)`.

### iOS console capture (OpenSpec change `add-ios-console-capture`)

`print()` writes to stdout, which a simulator app launched outside Xcode sends nowhere. `captureConsole(deviceId)`
relaunches it with `simctl launch --terminate-running-process --stdout=<session>/console.out --stderr=<session>/console.err`
and `SIMCTL_CHILD_NSUnbufferedIO=YES` (without it stdout is block-buffered and lines arrive minutes later); the files are
read every 400 ms into `stdout` / `stderr` entries of the app's pid. NSLog also writes to stderr once it is redirected:
those echoes (`yyyy-mm-dd hh:mm:ss.sss App[pid:tid] …`) are left out. Tapflow's nethook is set with `launchctl setenv`
in the simulator, so the relaunch keeps it. Live reload's iOS relaunches add `consoleLaunch(deviceId)`.

## App debugging (OpenSpec change `add-mobile-app-debug`)

- **Performance** ([adapters/app-perf.ts](adapters/app-perf.ts), pure parsing and summary in [app-debug.ts](app-debug.ts)):
  every 2 s from the process the log capture follows (`appLogCapture().appOn(deviceId)`), kept 30 minutes per device
  and run. CPU = CPU-time delta / wall time (% of one core). iOS: `ps -o cputime=,rss=` and `footprint -p <pid> -f
  bytes` (~70 ms; RSS misses compressed memory: 48 MB against a 214 MB footprint, measured). Android: `cat
  /proc/<pid>/stat /proc/<pid>/status` (100 ticks/s) and `dumpsys meminfo <pkg>` TOTAL PSS every fifth sample (~0.25 s
  on the device). `smaps_rollup` is not readable by adb's shell user.
- **Network (iOS)**: `networkRequests` joins CFNetwork's `Task <id>` lines (resuming, setting up / now using
  Connection N, received response, `summary for task success|failure|redirection {…}`, `finished with error`) with
  libnetwork's `[C<n> … url: <url>,` connection lines. A connection's URL is the one that opened it, so a later task
  on it is `hostOnly`. No proxy and no certificate: what the app's own log says.
- **Surfaces**: `GET /mobile-test/runs/:runId/debug/perf|network`, the Debug dialog on the run card, MCP
  `specrails_background(mobile_status, filter: { view: "perf" | "network" })` and
  `specrails_integrations(mobile_perf | mobile_network)`.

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

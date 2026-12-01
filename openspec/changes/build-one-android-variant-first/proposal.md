## Why

The first Test in Mobile Device build of an Android module assembles every debug variant (`:module:assembleDebug`), because Specrails only learns which product flavor to build from the APKs of a finished build (`android-variants.json`). An app with several flavors therefore pays for all of them the first time, and a large one never finishes.

This happened on 2026-11-30 with `shopAndroidApp` (run `f529a9d7`): four flavors (`store`, `storeStaging`, `system`, `storeE2e`) were compiled, transformed and dexed in parallel, and Gradle was stopped at the 30 minute step limit while still in `dexBuilder…Debug`. Since no build finished, no flavor was remembered, so every retry repeats the same 30 minutes. The message ("gradlew did not finish within 30 min building the android app.") does not say why.

## What Changes

- Before the first build of an Android module, Specrails reads the product flavors its build script declares and assembles one variant (`:module:assembleStoreDebug`) instead of all of them.
  - The flavor is the one marked `isDefault`, else the first by name, which is the one `pickDebugApk` already installs after a build of every variant; the app a person gets does not change, only the time.
  - Only a module with one flavor dimension is narrowed. With several dimensions, or flavors the script declares in a way the patterns do not read, the build stays as today.
  - A flavor read from the script that Gradle does not know falls back to every variant, as a remembered flavor that no longer exists does today.
- A Gradle build that reaches the step limit while assembling every variant of a module with several flavors says so, and names the flavors, instead of only "did not finish within 30 min".
- The failure analysis of a build that reached the step limit does not offer "Change the agent model settings": no model takes part in a Gradle build, so that choice cannot help (it was the only choice offered for run `f529a9d7`).

Not in this change: letting a person choose the flavor, a longer or configurable step limit, and Flutter or React Native variant selection.

## Capabilities

### New Capabilities

- `mobile-device-testing`: the requirements that the first Android build assembles one variant when the build script declares product flavors, and that a stopped build is not offered a model change. (The capability's other requirements are in open changes that are not archived yet; this change adds one requirement and does not restate them.)

### Modified Capabilities

None.

## Impact

- `server/modules/tapflow/mobile-project.ts` (or a pure file beside it): reading product flavors from `build.gradle(.kts)`.
- `server/modules/tapflow/adapters/mobile-build.ts`: the flavor of a first build, the fallback, the timeout message.
- `server/project-router-jobs.ts`: the choices offered for a build that timed out.
- `server/modules/tapflow/README.md`.
- Tests in `server/modules/tapflow/__tests__/`.
- No database migration, no client change, no Core contract change, no new dependency.

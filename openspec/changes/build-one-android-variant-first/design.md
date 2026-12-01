## Context

`createMobileBuilder` (`server/modules/tapflow/adapters/mobile-build.ts`) builds a Gradle app with `:module:assemble<Flavor>Debug`. The flavor comes from `android-variants.json`, written after a finished build from the APK `pickDebugApk` chose. Before that, the task is `:module:assembleDebug`: every variant. `shopAndroidApp` has four flavors and did not finish in the 30 minute step limit, so nothing was ever remembered.

The failure analysis offered only "Change the agent model settings", because `resolutionKindsFor` drops that kind only when the run stopped on a signing file (`signingStopped` in `server/project-router-jobs.ts`).

## Goals / Non-Goals

**Goals:** one variant on the first build when the script says which exist; the same APK a person got before; a timeout message that names the cause; no model choice for a build that stopped.

**Non-Goals:** choosing the flavor in the UI, a configurable step limit, several flavor dimensions, flavors from convention plugins, Flutter and React Native variants, a new "run again" resolution kind in the analysis.

## Decisions

### 1. A pure reader of `productFlavors`

`server/modules/tapflow/android-flavors.ts`: `productFlavors(script)` and `readProductFlavors(files, appRoot, module)` (the module's `build.gradle.kts`, else `build.gradle`). It walks the top level of the `productFlavors { }` block; each block there must be `create("x") {`, `register("x") {`, `maybeCreate("x") {` or Groovy `x {`. Anything else (`forEach {`, `all {`) returns null: the list would be incomplete. It returns null too for fewer than two flavors and for more than one dimension (`flavorDimensions` literals plus each flavor's `dimension`).

Alternative considered: `./gradlew :module:tasks --all`. Rejected: it configures the whole build (minutes on a large app) before every first build.

### 2. Which flavor

`isDefault` when a flavor has it (the Android Gradle Plugin's own notion), else the first by name with the order `pickDebugApk` uses for the folders under `outputs/apk`. So the installed app is the one a build of every variant gave.

### 3. In the builder

Only when the memory has no entry for the module (`undefined`; `null` means "no flavors", learned from a build). The existing fallback for an unknown task now also covers a flavor read from the script. A finished build always writes the memory when it had no entry.

### 4. Timeout message

`gradlew did not finish within 30 min building every debug variant of the android app (a, b); one variant could not be chosen.` when every variant was built and the flavors are known; `…building the <flavor> debug variant of the android app.` when one was.

### 5. Analysis choices

`signingStopped` becomes `buildStopped`: the mobile run failed and its result has `signing` or `command` (the result carries `command` only for a failed build). `resolutionKindsFor(…, { modelFree })` is unchanged.

## Risks / Trade-offs

- [The script is read with patterns] → what is not plain is null and the build is as before; a wrong name falls back through "Cannot locate tasks".
- [One variant of a very large app can still pass 30 minutes on a cold cache] → not solved here; the message then names the variant.
- [A build with no analysis choice left] → the analysis text still explains; the person starts the test again from the dialog or the mission.

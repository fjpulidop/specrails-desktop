## Context

`createMobileBuilder` runs `./gradlew [-I init…] :module:assemble<Flavor>Debug`. It already passes init scripts (React Native bundling, the temporary signing key). `shopAndroidApp` reads about 30 values with `project.findProperty(…) ?: ""` and keeps them in the tracked `properties/store.properties`, which nothing in its tracked build loads; the app built by Specrails had an empty `facebook_app_id` and crashed at start.

## Goals / Non-Goals

**Goals:** the build gets the project's properties file without changing the project; a setting that decides which file, shown for Gradle Android projects only; no value copied, stored or logged.

**Non-Goals:** several files, per-flavor files chosen by hand, release builds, Flutter and React Native, reporting a launched app that crashes.

## Decisions

1. **An init script that reads the file at build time** (`gradlePropertiesInitScript(file)`): `allprojects { … project.ext.set(key, value) }` for each key the project does not already have (`hasProperty`), so `-P` and `gradle.properties` win. The script holds the path only. It is written under `<buildRoot>/android-properties/<hash>.init.gradle`, outside every repository. Tried on the real project: the generated resources carry the values.
   - Alternative: `-Pkey=value` arguments. Rejected: values would be in the command line, which the run logs.
2. **The setting** `mobileGradleProperties` in `server/modules/project-settings`: `{ mode: 'auto' | 'none' }` or `{ mode: 'file', file }`; stored as JSON in `config.mobile_gradle_properties`, no row for the default. `file` is validated as a relative `.properties` path without `..`.
3. **Automatic** uses `properties/<flavor>.properties` under the app root when it exists and git tracks it (`git ls-files --error-unmatch`). An untracked file is a person's own: only a named file can use it. No flavor (every variant is built): nothing.
4. **A named file** applies to every flavor and to a build of every variant. It must be a file inside the working copy (real path checked); a missing one fails the build before Gradle starts, saying where to correct it.
5. **The setting reaches the build per run**: `createMobileTestHandlersFor(db)` gives the handlers `gradleProperties: () => getProjectSettings(db).mobileGradleProperties`; the builder takes it as `BuildOptions.gradleProperties`.
6. **The section** (`ProjectMobileGradlePropertiesSection`, Environment) asks `GET …/mobile-test/gradle-properties` → `{ gradleApp, flavor, automatic, root }` and renders nothing unless `gradleApp`. `root` lets the desktop file panel's absolute path become a path inside the repository; a file outside it is refused in the form and by the server.

## Risks / Trade-offs

- [Another project uses `properties/<flavor>.properties` for something else] → keys are only extra project properties, and only when undefined; the setting has None.
- [Gradle's configuration cache] → the file is read with `FileInputStream`, which Gradle tracks as a configuration input.
- [The file lacks a key the app needs] → the app can still fail at start; not solved here.

## Why

Some Android projects keep the configuration of each product flavor in a tracked properties file (`properties/<flavor>.properties`) and read it in the build script as Gradle project properties (`project.findProperty("facebook_app_id") ?: ""`), expecting whoever builds to pass that file. Test in Mobile Device runs `./gradlew :module:assemble<Flavor>Debug` and passes nothing, so every such property is empty.

On 2026-11-30 the `store` debug build of `shopAndroidApp` installed and launched, then crashed at start: `facebook_app_id` was empty, the Facebook SDK did not initialise, and `ShopApplication.onCreate` threw. `properties/store.properties` is tracked and holds that key and 24 more; nothing in the project's tracked build loads it. Passing it through an init script was tried on the real project: the generated resources then carry the values.

## What Changes

- **A project setting, "Gradle properties for Test in Mobile Device"**, shown in the project's settings whenever the project has a Gradle Android app (not for projects without one). Three choices:
  - **Automatic** (default): the tracked `properties/<flavor>.properties` of the flavor being built, when the working copy has it.
  - **A file**: a properties file of the repository the person names (path relative to the repository, chosen with the Mac's file panel in the desktop app or typed). It applies to every flavor.
  - **None**: nothing is passed.
- When Test in Mobile Device builds an Android Gradle app, Specrails passes the keys of that file to the build as project properties, through a Gradle init script outside the project. A property already defined (`-P`, `gradle.properties`, `~/.gradle/gradle.properties`) keeps its value. The project's files are not changed.
- The run's log says which file was passed and how many keys, never a value. The setting shows which file "Automatic" finds now.
- Limits: the file must be inside the repository; in Automatic it must be tracked by git (a person's private file is theirs to name, not Specrails' to pick); a named file that is missing fails the build with a message that says so; Flutter and React Native apps are not covered.

Not in this change: several files or one per flavor, properties for release builds, and saying on the card that a launched app crashed at start.

## Capabilities

### New Capabilities

- `mobile-device-testing`: the requirement that the flavor's tracked properties file reaches the build. (The capability's other requirements are in open changes not archived yet.)

### Modified Capabilities

None.

## Impact

- Server: `server/modules/project-settings/` (the setting: domain, SQLite, HTTP), `server/modules/tapflow/android-flavors.ts` (the init script, pure), `server/modules/tapflow/adapters/mobile-build.ts` and the run's wiring (the file for a build, the log line), an endpoint that says whether the project has a Gradle app and which file Automatic finds.
- Client: a section in the project's settings (route and `ProjectSettingsDialog`), 8 locales.
- READMEs, configuration docs, API reference, tests. The setting is a row of the existing project `config` table: no migration.

## Why

When a Gradle build stops on "Keystore file '…' not found for signing config 'debug'", Specrails says that the path "comes from something this build did not get: an environment variable, ~/.gradle/gradle.properties, or a git-ignored file such as keystore.properties". The project itself says which: its build script names the file and the keys, the file is absent, and its README says where to get it. The person has to find that out by reading the build script.

Seen on 2026-11-30: a debug signing config read `signing.store.file` from `<root>/keystore.properties`, which a fresh clone lacks. The failure analysis called it a local configuration problem, and the only choice offered was "Run the agent on a stronger model", with the note that it would not help.

## What Changes

- On that Gradle failure, Specrails reads the project and says what is missing in the project's own terms:
  - the properties file the signing config reads (named in the build scripts, absent from the working copy) and where it goes;
  - the keys the build reads from it, and that the same names as environment variables work too, when the script reads them that way;
  - the line of the project's README (or CONTRIBUTING) that names the file, when there is one;
  - when the file exists but the keystore it points to does not, that instead.
  It never prints the file's values, and never creates the file or a keystore.
- The general sentence stays for a project where nothing of this is found.
- The failure's choices for this case: "Run again" (after adding the file) is offered, and "Run the agent on a stronger model" is not, since no agent or model is involved in a build that lacks a local file.

- Guided setup, "Set up signing": a form with what the build asks for (the keystore file and the values of the keys the script reads). Specrails checks the keystore with `keytool`, then writes the properties file where the build reads it, only when git ignores that file and it does not exist yet. The values go from the form to the file: not to a model, a log or a database. Specrails cannot provide the team's keystore; the form says where the project documents it.
- A working copy other than the checkout (a delivery on review, an Intent session, a branch) gets the checkout's signing file when it lacks it and git ignores it there.
- A second choice for this case: "Sign with a temporary debug key". Specrails makes a debug keystore of its own outside the repository (under `~/.specrails/mobile-build/`, with `keytool` of the JDK the build uses) and gives it to this build only, so the app starts on the device without the team's keystore.
  - Never by itself: only when the person picks it, for the debug build of a simulator/emulator run. Never for a release build.
  - Nothing is written in the working copy and nothing can be committed: no `keystore.properties`, no keystore file in the project.
  - The choice says what may happen: the app is signed with another key than the team's, so what depends on the signature (Google sign-in, Firebase App Check, API keys restricted by certificate) can fail in the app, and it cannot be installed over a copy signed with the real key.
  - The run's summary says that the app was signed with a temporary key.

Not in this change: iOS signing, other Gradle failures, remembering the temporary key as a project setting (each use is a choice).

## Capabilities

### New Capabilities

- `android-signing-diagnosis`: a build stopped by a missing signing file says which file, which keys and where the project documents it, and offers choices that can work: run again after adding it, or sign this run with a temporary debug key.

### Modified Capabilities

None. (The build's requirements are in open changes not archived yet.)

## Impact

- `server/modules/tapflow/adapters/mobile-build.ts` (`signingHint` gets the project's files), a pure reader of signing references in `server/modules/tapflow/` with tests.
- `server/project-router-jobs.ts` and `server/modules/recovery/analysis.ts`: the AI analysis of such a run does not offer a model change.
- `server/db/migrations.ts`: migration 103, `mobile_test_runs.options`.
- Client: the mission's mobile test card and the Run on a device dialog (`client/src/features/missions`, `client/src/features/loops`), 8 locales.
- `server/modules/tapflow/README.md`.
- No new dependency.
- Risk: build scripts are code, read with patterns; what the patterns do not find falls back to today's sentence.
- Risk: the temporary key reaches the build through a Gradle init script that sets the debug signing config in the Android Gradle Plugin's `finalizeDsl` (tried on a real project: its `validateSigning…Debug` task passed). A plugin without `androidComponents` (older than 7.0) fails the build with Gradle's own error.

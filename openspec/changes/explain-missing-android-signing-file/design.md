## Context

A Gradle build that stops on `Keystore file '<path>' not found for signing config '<name>'` gets a general hint (`signingHint`, `adapters/mobile-build.ts`). The run's failure reaches the person in three places: the mission's mobile test card (`AgentMobileTestOfferCard`, a system row built by `rowFor`), the Run on a device dialog, and the run's job detail with its AI analysis, whose choices always include `change-model` (`resolutionKindsFor`).

What a project says about its signing, for example (`build.gradle.kts` of the application module):

```kotlin
signingConfigs {
    getByName("debug") {
        storeFile = file(readSecret("signing.store.file", "${project.rootDir.absolutePath}/keystore.properties"))
        storePassword = readSecret("signing.store.password", "…/keystore.properties")
        keyAlias = readSecret("signing.key.alias", "…/keystore.properties")
        keyPassword = readSecret("signing.key.password", "…/keystore.properties")
    }
```

A project like this keeps the file git-ignored and names it in its README. Tried on such a project: a Gradle init script that sets the debug signing config in `androidComponents.finalizeDsl` made `validateSigningStoreDebug` pass with a keystore made by `keytool` (Gradle 9.9, 2 s).

`worktreeEnvFiles` copies only `.env*` files to run worktrees, so a worktree never has the signing file.

## Goals / Non-Goals

**Goals:** say what is missing in the project's terms; let the person configure it from Specrails; let them run with a temporary key instead; no secret in a model, a log or a database; nothing written in a working copy that git could commit.

**Non-Goals:** iOS signing; release builds; getting the team's keystore; a general "missing local file" framework (signing is the first case; the reader and the form are kept apart from it).

## Decisions

### 1. Reading the signing setup (`android-signing.ts`, pure)

`readSigningSetup(files, appRoot, module, config)` reads `<module>/build.gradle(.kts)` and the root build script:

- the block of the signing config (`getByName("debug") {`, `create("debug") {`, `debug {` inside `signingConfigs {`), by matching braces;
- per assignment (`storeFile`, `storePassword`, `keyAlias`, `keyPassword`): the string literals on its lines. A literal ending `.properties` names the file; a literal shaped like a key (`signing.store.file`, `KEYSTORE_PASSWORD`) is the key of that role;
- `readsEnv`: the scripts call `System.getenv`;
- where the file goes: the Gradle root when the literal mentions `rootDir`/`rootProject` or the file is named in the root script, else the module; whether it exists;
- `doc`: the first line of `README.md`, `CONTRIBUTING.md` or `docs/README.md` that names the file;
- when the file exists: whether the path under the store key is a file (the value is not returned).

Result `AndroidSigningSetup { config, file, exists, keys: { role, name }[], readsEnv, doc, keystoreMissing }`, or null when no properties file is found (today's sentence stays). `signingMessage(setup)` writes the sentence.

### 2. The build

`build(targetPath, platforms, log, onProcess, options)` with `options.temporarySigning`. On the keystore failure the outcome carries `signing` (the setup plus `temporary: true` when a temporary key can be used: a Gradle stack that is not Flutter). The handler records it in the run's result; the run view and the mission row expose it.

Temporary key: `<buildRoot>/android-temporary-signing/debug.keystore` (made once with the build's JDK `keytool`, PKCS12, the conventional debug alias and password, which protect nothing) and `init.gradle` beside it. `buildPlan` takes several init scripts. The log says the app is signed with a temporary key; the run's summary ends with "(temporary signing key)".

Alternative considered: environment variables of the names the script reads. Rejected: works only for scripts that read the environment; the init script covers both.

### 3. The run remembers the choice

Migration 103 adds `mobile_test_runs.options` (JSON, null for runs without options). `MobileStartRequest.temporarySigning` is accepted from the HTTP routes only; the agents' MCP action has no such argument, so an agent cannot choose it.

`POST /mobile-test/runs/:runId/again { temporarySigning? }` starts a run with the target of an earlier one (delivery, checkout, or the mission's Intent session). A branch run is refused (its worktree is gone; the dialog starts it again itself).

### 4. Guided setup

`POST /mobile-test/runs/:runId/signing { keystorePath, storePassword, keyAlias, keyPassword }`:

1. reads the setup again from the run's working copy (nothing from the request says which file or keys);
2. the keystore path is absolute and a file; `keytool -list` with the password in an environment variable (`-storepass:env`) confirms it opens and has the alias; a wrong password or alias is a 400 with keytool's reason and no value;
3. the properties file must be ignored by git (`git check-ignore -q`) and must not exist, in the project checkout and in the run's working copy; otherwise 409 and nothing is written;
4. writes `key=value` per role with mode 0600 (values escaped for `.properties`), to the checkout and to the run's working copy when it is another folder.

Nothing of the body is logged or stored; errors name fields, not values.

### 5. Working copies

`startMobileTest`, for a target that is not the checkout: when the checkout has the signing file and the target does not, and git ignores it in the target, it is copied (0600). Only that file: the keystore is referenced by its absolute path.

### 6. Client

`MobileSigningHelp` (missions feature, used by the mission card and the dialog): the message, "Set up signing" (the form: keystore path, typed or chosen with the Mac's file panel in the desktop app, alias, two passwords; the keys shown as the labels' hints; the README line), "Sign with a temporary key" (with what may happen, before the click) and "Run again". The buttons call the two routes; a run started again replaces the card's state as a new run does today.

### 7. AI analysis

`resolutionKindsFor(diagnosis, { modelFree })`: without `change-model` when the run stopped on something no model did. `project-router-jobs.ts` passes `modelFree` when the job is a mobile test run whose result has `signing`.

## Risks / Trade-offs

- [Build scripts are code] → patterns; anything not found falls back to today's sentence, and the setup form is not offered without a file and a store key.
- [A temporary key changes the app's signature] → said on the choice and in the run's summary; debug only; a person's choice each time.
- [Passwords typed into Specrails] → sent to the local server on loopback, used for one `keytool` call through the environment, written to a 0600 file git ignores; not kept.
- [The key password is not checked] → `keytool -list` checks the store password and the alias; a wrong key password fails the next build with Gradle's own message.
- [AGP older than 7.0] → the init script fails the build; the person still has the other two choices.

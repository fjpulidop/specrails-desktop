# Core runtime selection and updates

Desktop uses one Core runtime for agent sessions, host verification, execution
slots and the rules inventory. Core installs nothing into projects: an update
only changes which retained package Desktop starts. `server/core-runtime.ts`
performs read-only discovery; it never executes a PATH shim or installs a
global package.

## Which Core runs

An explicit `SPECRAILS_CORE_BIN` wins when it resolves to a usable package
(`SPECRAILS_CORE_RUNTIME_PATH`, a developer's Core, is just as explicit).
Otherwise Desktop selects the newest usable package among the managed one an
update activated, the bundled one, a local dependency and an external CLI on
PATH. Supported majors are 4 to 7 (`SUPPORTED_CORE_MAJORS` in
`server/core-package.ts`). Core 7 publishes integration contract 6.0
(`EXPECTED_CORE_CONTRACT_SCHEMA_VERSION` in `server/core-compat.ts`); a 5.x
contract (Core 6) is still read. Desktop never runs a Core older than the one an
update activated.

The activated version is recorded in `~/.specrails/core/current.json`. An
installation from before Core stopped installing a framework has no such file;
its version is then read (never written) from `~/.specrails/framework/current`,
so it keeps running the Core it was on.

## Capability-gated features

What Desktop uses of a Core is gated by the capabilities its `runtime api`
reports, never by the version or contract, so an older Core keeps working with
less. Examples: agent sessions (`sessions`; see [agent sessions](agent-sessions.md)),
execution slots (`slots: 1`; without it Desktop writes no `class.json`, no
`sr-slot` wrapper or shims and injects no slot environment, see
[execution slots](../../server/modules/execution-slots/README.md)) and the rules
inventory (see [existing-project anchoring](existing-project-anchoring.md)). The
`sr-slot` wrapper names the selected Core's CLI and Node by absolute path and is
rewritten at startup, so a Core update takes effect on the next start.

## The bundled Core

The release bundle pins Core 6.15.0 in `desktop-release.yml` and
`scripts/assemble-bundled-core.lock.json`. Move every pin together with
`node scripts/bump-bundled-core.mjs <version>`: it updates the lock's
specrails-core entry, `CORE_BUNDLE_VERSION`, the paired Core commit of CI and of
the MCP evaluation (the `v<version>` tag) and this page, and refuses a version
whose dependencies changed (regenerate the lock deliberately then). Release Core
first, then bump Desktop before its release PR.

`.github/workflows/core-bundle-follow.yml` runs daily, picks the newest
compatible Core (`scripts/resolve-compatible-core.mjs` reads the majors and the
Desktop level from `server/core-package.ts`) and, when it is newer than the
lock, opens a pull request to `staging` with that script. A release never
resolves Core on the fly, so a tag rebuild bundles the same Core.

`scripts/assemble-bundled-core.mjs` relocates any pnpm virtual store a
dependency leaks into its tarball to `<dir>/_pnpm/<entry>`, rewriting the
relative imports that cross it, so every staged path stays inside the MSI limit
(`MAX_STAGED_RELATIVE_PATH`, 120 characters).

The paired CI checkout uses the immutable Core 7.0.0 staging commit
`5b807889b8532c0da4d544cfc0ba7c416731fcf5` (Core's branch for the harness, ahead of
the 7.0.0 release; `node scripts/bump-bundled-core.mjs 7.0.0` moves it to the release commit).

Every release build checks the Core it just staged before packing it
(`scripts/check-bundled-core-contract.mjs`): its integration contract must be the
one this Desktop expects (`EXPECTED_CORE_CONTRACT_SCHEMA_VERSION`), with a session
protocol Desktop speaks and host verification. Desktop's runtime accepts any Core
whose session protocol it speaks, so without this check a Desktop released before
its Core was published and pinned would start, then fail the first Spec it
verified. A validation build (`validation_only`) reports the mismatch as a warning;
a publication stops on it. Bundle smoke checks use Node 22.22.3,
matching Core's minimum supported Node version and the Desktop release runtime.

## Updates

`CoreUpdateManager` (`server/core-update-manager.ts`) installs a Core version
with npm into a temporary directory (or copies a package an earlier attempt
retained, offline), checks its version and Desktop level, publishes it under
`~/.specrails/core/<version>/` with a same-filesystem rename, and then records
it as the Core in use under the registry lock. If another Desktop process
activated a newer Core meanwhile, the update refuses to downgrade. A package
replaced at the same version is kept as `.previous-<version>-*`; older packages
stay for diagnosis. Progress is broadcast as `core_update.progress`.

### Choosing the version

`fetchCompatibleRelease` reads npm's install metadata (one request, nothing
downloaded):

- the channel's dist-tag is the cap (`latest`, or `stable` with its fallback);
- below it, the newest release version (no prerelease) of a supported major
  that is not deprecated on npm;
- whose `engines["specrails-desktop-level"]` (">=N") is at most this Desktop's
  `DESKTOP_LEVEL` (2: Desktop drives a Core without its engine or installer). A
  Core without the key fits every Desktop; a value in another form fits none.

The newest version under the cap that needs a newer Desktop is reported as
`needsNewerDesktop`. `update()` refuses to activate a package whose level this
Desktop does not meet, however it was requested. `DESKTOP_LEVEL` is a whole
number, not the Desktop version: raise it when Desktop gains something a later
Core may rely on. A version with a bad defect is withdrawn with
`npm deprecate`; Desktop never installs a deprecated version on its own.

### Automatic updates

Only a packaged app (a bundled Core is present) updates on its own, and never
when `SPECRAILS_CORE_BIN` or `SPECRAILS_CORE_RUNTIME_PATH` is set; the status
reports `autoUpdate.inactiveReason` (`not-packaged`, `developer-core`). The
first pass runs a minute after startup, then every six hours. While a mission is
working the update waits, looking again every five minutes. Failures leave the
installed Core in place and show in `autoUpdate.lastError`. The app setting
`coreAutoUpdate` (default on; Settings ▸ Updates, or `specrails_settings`) turns
it off; the manual check and update stay available. `SPECRAILS_CORE_REGISTRY`
points the check and the install at an npm mirror.

## Version reporting

Status distinguishes the selected runtime and its source, the version included
in Desktop and the last registry check (`~/.specrails/core/update-status.json`).
Installing an explicit target does not overwrite a newer known registry
version, and a registry-cache write failure does not erase the installed
version.

Tests use temporary installations and fake npm processes; no global CLI or
user project is touched.

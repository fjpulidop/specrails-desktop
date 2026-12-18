# Core runtime selection and updates

Desktop resolves one Core runtime for framework materialization, project setup,
compatibility checks and execution helpers. `server/core-runtime.ts` performs
read-only discovery; it does not execute a PATH shim or install a global package.

An explicit `SPECRAILS_CORE_BIN` wins when it resolves to a usable compatible
package. Otherwise Desktop selects the newest compatible package from its
activated managed installation, bundled resources, local dependency and external
CLI on PATH. Supported Core majors are 4, 5 and 6 (`SUPPORTED_CORE_MAJORS` in
`server/core-package.ts`). A runtime older than the active
framework is rejected rather than silently replacing an update.

## Persistence and publication

The release bundle pins Core 6.15.0 in `desktop-release.yml` and
`scripts/assemble-bundled-core.lock.json`. Core 6 is the Desktop-only engine: it
publishes integration contract 5.22 (no standalone `update`) and ships only the
implement and retry workflows (Batch was folded into implement; Desktop no
longer requires `batch-implement` but stays compatible with Cores that still ship it). Move every pin together with `node scripts/bump-bundled-core.mjs <version>` (the
`core-bundle-follow` workflow opens that pull request on its own, see
[Automatic updates](#automatic-updates)): it updates the
lock's specrails-core entry, `CORE_BUNDLE_VERSION`, the paired Core commit of CI and the MCP evaluation (the `v<version>` tag)
and this page, and refuses a version whose dependencies changed (regenerate the lock
deliberately then). Release Core first, then bump Desktop before its release PR, and check
compatibility against the staged published package; retained runs still use their original runtime.

`scripts/assemble-bundled-core.mjs` relocates any pnpm virtual store a
dependency leaks into its tarball (today `@langchain/langgraph-sdk` ships
`dist/node_modules/.pnpm/…` and imports it by relative path) to
`<dir>/_pnpm/<entry>`, rewriting the relative imports that cross it, so the
module still loads while every staged path stays inside the MSI budget
(`MAX_STAGED_RELATIVE_PATH`, 120 characters).

The paired CI checkout uses the immutable Core 6.15.0 release commit
`f37af753933435f314661615c3c62810e0413a29`. Bundle smoke checks use Node 22.22.3,
matching Core's minimum supported Node version and the Desktop release runtime.

Desktop updates retain the complete npm installation, including dependencies,
under `~/.specrails/core/<version>/`. The registry home override applies to this
directory. Only the managed package corresponding to the active framework is
eligible; an unpublished staging directory is not an installation candidate.

Updates verify the downloaded version, retain the package, materialize every
requested provider without swapping, and persist recovery state before moving
`framework/current`. The publication step (downgrade re-check, recovery state,
`swap-current`) runs under the async variant of the registry lock
(`withFileLockAsync`: same lock file, token, TTL and heartbeat, timer-based
waiting), so the server keeps serving while the swap child runs. The startup
`versionCheck` and workspace `assemble` still use the synchronous lock and child;
see the Core update notes in `server/framework-manager.ts`. Incomplete retained packages are moved to a retained
`.previous-<version>-*` directory before their verified replacement is published.
Previous framework versions are retained. Windows repair reads the activated
version instead of choosing the highest directory, which could be an unfinished
stage.

Before a Windows rail starts, command repair also checks the `specrails`
namespace inside populated, real command directories. Missing command files and
dangling links are filled from that activated version even when OpenSpec or
custom commands are already present. Existing files and live links are preserved;
the repair does not write through a live link into another tree. This repair is
disabled on macOS and Linux.

Changing the shared pointer does not update copied project files. The update
therefore waits for all affected workspaces to be assembled again. Existing
provider installation configuration and MCP configuration are preserved. A
workspace's version marker and any runtime helper declared by the selected Core
contract are verified before that workspace is considered refreshed.

## Automatic updates

The installed app keeps Core on the newest published version it can run, so a Core
release reaches users without a Desktop release. `CoreUpdateManager` chooses it from
npm's install metadata (`fetchCompatibleRelease`: one request, nothing downloaded):

- the channel's dist-tag is the cap (`latest`, or `stable` with its fallback);
- below it, the newest release version (no prerelease) of a supported major that is
  not deprecated on npm;
- whose `engines["specrails-desktop-level"]` (">=N") is at most this Desktop's
  `DESKTOP_LEVEL` (`server/core-package.ts`). A Core without the key fits every
  Desktop; a value in another form fits none.

The newest version under the cap that needs a newer Desktop is reported as
`needsNewerDesktop` (Settings and `system(updates)` say so). When that Desktop
updates, its higher level admits that Core, and the first check after startup
installs it. Whatever the request, `update()` refuses to activate a downloaded
package whose level this Desktop does not meet.

**Raising the level.** `DESKTOP_LEVEL` is a whole number, not the Desktop version, so a
Core can require a Desktop that is not released yet. Raise it when Desktop gains
something a later Core may rely on and an older Desktop lacks; the Core that relies
on it declares the new level (Core's `docs/release-policy.md`, "Desktop level").
A version with a bad defect is withdrawn with `npm deprecate`: Desktop never
installs a deprecated version on its own.

**When it runs.** `registerCoreUpdateRoutes` starts the automatic pass only in a
packaged app (a bundled Core is present) and never when `SPECRAILS_CORE_BIN` or
`SPECRAILS_CORE_RUNTIME_PATH` points Desktop at a developer's Core; status reports
`autoUpdate.inactiveReason` (`not-packaged`, `developer-core`). The first pass runs a
minute after startup and always asks the registry, then every six hours. An update
found while anything runs (mission turns, sub-agents, rail jobs, loop runs: the same
check as the update restart) waits, looking again every five minutes, and installs
at the first quiet moment through the normal update path (materialize, publish,
refresh every project). Failures leave the installed Core in place and show in
`autoUpdate.lastError`. The setting `coreAutoUpdate` (default on; Settings ▸ Updates
▸ Specrails Core, or `settings(set, app, {coreAutoUpdate})`) turns it off; the manual
check and update stay available either way. `SPECRAILS_CORE_REGISTRY` points the
check and the install at an npm mirror.

**The installer's Core.** The bundled Core is what a first run and an offline machine
use. It still moves only through the reviewed lock: `.github/workflows/core-bundle-follow.yml`
runs daily, chooses the same newest compatible Core (`scripts/resolve-compatible-core.mjs`
reads the level and majors from `server/core-package.ts`), and when it is newer
than the lock opens a pull request to `staging` with `scripts/bump-bundled-core.mjs`.
A release never resolves Core on the fly, so a tag rebuild bundles the same Core.

## Partial refresh and recovery

The global `core/update-status.json` stores a pending version before publication.
Affected workspaces receive `.specrails/core-update-pending.json` before the
first asynchronous assembly. New implementations in those workspaces are
blocked until verification clears the marker; reading projects and conversations
remains available. The global pending state also protects an old workspace whose
local marker could not be written.

If one workspace fails after publication, Desktop reports a partial update and
retains the pending state across restart. It does not claim that a global pointer
rollback restored already updated copies. **Finish updating** retries with the
retained package and works offline. Successful completion is emitted only after
all workspace refreshes and the final recovery-state write succeed.

Core 6 registry updates and same-version runtime repairs are offered using the
same supported-major policy as runtime selection, plus the Desktop level (see
[Automatic updates](#automatic-updates)).

## Role definitions follow the engine

Core owns how the implement roles think: `rolePromptDefaults()` returns the
factory architect, developer, reviewer and fixer definitions (one shared senior
engineer identity, blast-radius discipline, quality bar and the mandatory
OpenSpec binding). Desktop owns the workflows that use those roles, and never
keeps a copy of those definitions.

- The Implement rail (engine 1) reads the defaults from the selected Core at
  launch, merged with the user's global overrides from Settings.
- Loop recipes store `inherit` for the built-in definitions (and
  `inherit:<role>` for declared recipe roles such as `plan`/`build`). The
  launch bridge resolves them to the same Core defaults plus global overrides
  and freezes the result with the run, so every loop follows the installed
  Core automatically. Text the user edits in the loop editor is stored verbatim
  and stays frozen with the loop; "Use the Core definition" returns a role to
  `inherit`. `/api/loop-agent-defaults` returns `rolePromptDefaults` so the
  editor can preview what `inherit` resolves to today.

## Version reporting

Global status distinguishes the selected runtime and its source, the active
framework, the version included in Desktop, and the last successful registry
check. Installing an explicit target does not overwrite a newer known registry
version. Registry-check cache failures do not erase installed-version information;
recovery-state write failures prevent publication or successful completion.

Project status reports provider link versions separately from the workspace seed
marker. Mixed links/copies or a pending refresh produce `mixed: true` and no
single claimed installed version. Copied and deliberately pinned projects retain
their own version instead of inheriting global `current`.

Core 5 uses deterministic installation. Legacy enrichment entry points complete
only when the native Core 5 role and command artifacts are present; otherwise
they request installation repair and never invoke a removed enrichment command.

Tests use temporary installations and fake CLI processes, including a fresh Node
process that resolves an updated package and materializes another provider
offline. No global CLI or user project is updated by these tests.

## Capability-gated features

Desktop gates each Core feature on the selected runtime's `runtime api`
capabilities, so an older Core keeps working unchanged. Execution slots (Core
contract 5.23, `slots: 1`) are one: without the capability Desktop writes no
`class.json`, no `sr-slot` wrapper or shims, injects no slot environment and
shows nothing ([execution slots](../../server/modules/execution-slots/README.md)).
The `sr-slot` wrapper names the selected Core's CLI and Node by absolute path
and is rewritten at startup, so a Core update takes effect on the next start.

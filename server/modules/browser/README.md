# browser

Two browsers: the capture window behind "Add Spec from browser" (one shared,
persistent Chromium context driven through Playwright), and the headless
`$SPECRAILS_BROWSE` tool an agent uses to look at the UI it builds. And a page
driver, for the tests of a project whose pages nothing opens yet.

## Reviewed public entry points

- [runtime/browser-capture-manager.ts](runtime/browser-capture-manager.ts)
- [runtime/browser-capture-types.ts](runtime/browser-capture-types.ts)
- [runtime/browser-context-pool.ts](runtime/browser-context-pool.ts)
- [runtime/browser-playwright.ts](runtime/browser-playwright.ts)
- [runtime/page-driver.ts](runtime/page-driver.ts)
- [runtime/run-browse-tool.ts](runtime/run-browse-tool.ts)

The capture side: `BrowserCaptureManager` (one per project, built in
`server/project-context-managers.ts`; the persistent context launches on the
first session), the shared context pool, the Playwright/CDP implementation (the
only file that imports `playwright`), and pure helpers for the network ring
buffer ([runtime/browser-network.ts](runtime/browser-network.ts)) and viewport
bounds ([runtime/browser-viewport.ts](runtime/browser-viewport.ts)).

The [boundary manifest](../boundaries.json) records dependencies for every
production file and subpaths consumed outside this capability. The architecture
test rejects undeclared dependency changes. Prefer a focused public subpath over an
eager barrel that initializes all effectful adapters.

Run `npx vitest run server/modules/browser` and any affected consumers.

## Agent browser tool

`$SPECRAILS_BROWSE` lets an agent working in a worktree with leased ports (a Spec's build
turns, its verification) check the UI it builds, headless: open a page,
run simple actions, read the PNG screenshots it writes. What it does on the page can
be said as a person says it (`--tap "Add to cart"`, `--fill "Email=ana@example.com"`,
`--choose "Delivery=Pick up"`), and `--see` and `--gone` make it fail when a text is
not there or still is: one line is then a proof, in any project that has pages. Pieces:

| File | Role |
| --- | --- |
| [tool/browse-policy.ts](tool/browse-policy.ts) | Pure: arguments and which URLs it may open (loopback only on the worktree's leased ports and never the app's own, files only inside its repositories, never private hosts) |
| [tool/main.ts](tool/main.ts) | Process entry: Chromium launch (bundled, or Playwright's in `~/.specrails/browsers`, installed on first use under a lock), `--start`, actions, screenshots, report |
| [tool/browse-tool-bundle.generated.ts](tool/browse-tool-bundle.generated.ts) | The bundled script; regenerate with `npm run build:browse-tool` (a test fails when stale) |
| [runtime/run-browse-tool.ts](runtime/run-browse-tool.ts) | Writes script and launcher at startup; `runBrowseToolEnv()` feeds `withRunPortEnv` ([terminals](../terminals/runtime/run-port-leases.ts)), so only processes with a port lease get it |

## Page driver

[tool/page.mjs](tool/page.mjs) is one file without dependencies that a project's own
tests can use to open its pages as a person would: the project's server answers, the
page's scripts run, and only what can be read, pressed or filled in is. It also does
what goes wrong most often: a second press at once or after the page answered
(`times`, `late`, of a button or of Enter), and going back to the page as the browser
kept it (`back({ kept: true })`). Nothing is drawn: what needs a real browser goes
through `$SPECRAILS_BROWSE`.

[runtime/page-driver.ts](runtime/page-driver.ts) says when it is of use: the repository
has a `package.json` and an HTML page, and none of its packages drives pages or makes
ones that need a build. It is then written beside the tool above, in the app's folder,
and the builder's briefing says where to copy it from; Specrails never writes it in a
checkout. Once a project has it, the briefing says so, and the reviewer is not given
again a copy that has not been changed. It goes in the app as
[tool/page-driver.generated.ts](tool/page-driver.generated.ts), which
`npm run build:browse-tool` writes too.

## Checks

Neither tool relaxes `isNavigableUrl` of the app's own browser panel. Run
`npx vitest run server/modules/browser` (the integration test uses an already installed
Playwright Chromium and skips otherwise).

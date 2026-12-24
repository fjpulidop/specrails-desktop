# browser

Two browsers: the capture window behind "Add Spec from browser" (one shared,
persistent Chromium context driven through Playwright), and the headless
`$SPECRAILS_BROWSE` tool an agent uses to look at the UI it builds.

## Reviewed public entry points

- [runtime/browser-capture-manager.ts](runtime/browser-capture-manager.ts)
- [runtime/browser-capture-types.ts](runtime/browser-capture-types.ts)
- [runtime/browser-context-pool.ts](runtime/browser-context-pool.ts)
- [runtime/browser-playwright.ts](runtime/browser-playwright.ts)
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
run simple actions, read the PNG screenshots it writes. Pieces:

| File | Role |
| --- | --- |
| [tool/browse-policy.ts](tool/browse-policy.ts) | Pure: arguments and which URLs it may open (loopback only on the worktree's leased ports and never the app's own, files only inside its repositories, never private hosts) |
| [tool/main.ts](tool/main.ts) | Process entry: Chromium launch (bundled, or Playwright's in `~/.specrails/browsers`, installed on first use under a lock), `--start`, actions, screenshots, report |
| [tool/browse-tool-bundle.generated.ts](tool/browse-tool-bundle.generated.ts) | The bundled script; regenerate with `npm run build:browse-tool` (a test fails when stale) |
| [runtime/run-browse-tool.ts](runtime/run-browse-tool.ts) | Writes script and launcher at startup; `runBrowseToolEnv()` feeds `withRunPortEnv` ([terminals](../terminals/runtime/run-port-leases.ts)), so only processes with a port lease get it |

The tool never relaxes `isNavigableUrl` of the app's own browser panel. Run
`npx vitest run server/modules/browser` (the integration test uses an already installed
Playwright Chromium and skips otherwise).

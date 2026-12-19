# Windows feature parity

What Windows covers, the automated gates that check it, and the checks on real devices still needed before claiming full parity. It is not a certificate that every Windows configuration or third-party sign-in has been tested.

## Feature coverage

| Feature | Windows implementation and checks |
| --- | --- |
| Installation, native runtimes | Native x64/ARM64 NSIS builds; WebView2 provisioning through the embedded bootstrapper; bundled Node, Git and Core; staged SQLite and ConPTY/WinPTY dependency validation. |
| Desktop updates | The updater targets the NSIS installer; earlier MSI installs are removed by the NSIS installer. Missing, empty or ambiguous installer/signature pairs fail manifest generation. |
| Startup and project catalog | The real Windows profile is found (never `C:\Users\Default`); the catalog reopens under Unicode or spaced profile paths. |
| Projects with several repositories | Repository identity uses real paths; junction and case aliases cannot add one repository twice. |
| Missions and live messages | Claude streaming keeps stdin open and puts system context in prompt files; large Codex prompts avoid command-line limits. |
| Building a Spec | Windows-safe process wrappers, environment and working folder; stopping ends the process trees Specrails owns. Your own verification commands must use syntax your configured shell supports. |
| Background applications and logs | A Windows Job Object owns the application before it starts and keeps descendants after launchers exit. Stop waits for them to end; a graceful shutdown drains processes and logs first. |
| Terminal | The bundled ConPTY helper forks the bundled Node. File drops are quoted for the session's shell. |
| Files | Same read-only tree, search, activity, diff and summaries; a deleted watcher root degrades and retries instead of looking healthy. |
| MCP and plugins | Scope stays explicit. A plugin's app-managed Codex MCP configuration is injected into provider processes without replacing your sign-in home. |
| Native browser | WebView2 browsing, capture and selection share the host API; remote pages get no privileged desktop IPC. Browser and popup ownership follow the calling window. |
| Detached mission windows | Independent native windows share the original backend and running agent. Handoffs need the destination's acknowledgement; native close reintegrates, main close hides to tray. |
| Keyboard, language | Shortcut hints show Windows modifiers; terminal errors are translated in all eight locales. |

## Automated gates

`.github/workflows/windows-parity.yml` runs on `windows-latest` (x64) and `windows-11-arm` for every push to `staging`, and for a push to `main` whose files did not already pass it. It type-checks, runs the release and PTY helper tests, native filesystem and process tests (retried once), the build, native host build and tests, and four native fixtures: WebView2 capture and selection, authentication popups, mission window handoff, and browser transfer between windows. It is separate from `ci.yml` so a slow Windows run never delays a release PR; Desktop Release still builds and installs on Windows before publishing. The client test suite runs on Linux only.

`.github/workflows/desktop-release.yml` builds the installers and runs `scripts/smoke-windows-installers.ps1` before publishing. It fails on any MSI bundle, installs the NSIS package into a temporary path with spaces and drives `scripts/smoke-installed-windows.mjs` with the installed Node, in an isolated user profile:

1. The installed server starts with its bundled resources and authenticates API access.
2. A temporary Git repository is registered as a project.
3. A source file can be read through the project API.
4. A real PTY runs a Node helper in the right folder and streams its output.
5. Closing the terminal ends that helper.
6. A background wrapper exits leaving a descendant alive; its card stays running and Stop ends the descendant before confirming.
7. Shutdown is clean, and after a restart the project is still there.
8. The package is uninstalled and the fixture removed.

Run the manifest and staged-helper tests locally:

```sh
node --test scripts/build-updater-manifest.test.mjs scripts/stage-windows-pty.test.mjs
```

A workflow definition is not evidence of a passing Windows run. The `native-macos` job runs the same four fixtures against WebKit. See [Detachable mission windows](../features/detachable-mission-windows.md) for that behaviour and its test matrix.

## Real-device acceptance

Before claiming full Windows parity, record passing x64 and ARM64 CI and release runs, and try the installed app on supported Windows versions:

- Clean installs, in-place upgrades (including an MSI install migrating through the updater), relaunch, tray quit and uninstall: one installation entry, projects and logs kept.
- Browsing and capture at 100%, 150% and 200% scaling; resize, maximise, moving between monitors, keyboard and clipboard, popups, and the intended single sign-on tenant. Detach two working missions, minimise main, move them between monitors and reattach into a window with its own open browser; both sessions and queued messages stay intact.
- Provider sign-in and one real mission and one Spec built per enabled provider; steering during a tool call; cancellation; a project with several repositories.
- Long-running frontend and backend processes, a process that fails at once, stopping nested processes, quitting or updating during work, and logs after a restart.
- File reveal and save and notifications under normal user permissions, plus corporate security or network-drive policies where customers use them.

Installers are not Authenticode-signed, so the SmartScreen behaviour in the [Windows guide](windows.md) applies.

## Platform references

- [Tauri Windows installers and WebView2 provisioning](https://v2.tauri.app/distribute/windows-installer/)
- [Tauri updater](https://v2.tauri.app/plugin/updater/)
- [Node filesystem watcher caveats](https://nodejs.org/api/fs.html#caveats)
- [WebView2 runtime distribution](https://learn.microsoft.com/microsoft-edge/webview2/concepts/distribution)
- [Windows Job Objects](https://learn.microsoft.com/en-us/windows/win32/procthread/job-objects)

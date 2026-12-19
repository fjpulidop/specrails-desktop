# Native mission browser and Retina capture

A Chromium screencast sends one JPEG pixel per CSS pixel, so Retina screens
show a low-resolution image; raising JPEG quality or `deviceScaleFactor` does
not change that (a DPR 2 context still emits CSS-sized frames). On macOS the
mission browser therefore uses the real WKWebView, and the Chromium path keeps
CSS-sized frames with high-density PNG captures. Enlarging the compositor
surface with `Emulation.setVisibleSize` once left the page in the upper-left
quarter of the pane; the checks below inspect markers at all four corners of
real frames so that cannot return.

## How it works

- **Native mission browsing on macOS.** `AgentBrowserCapture` checks native capture support before mounting a browser. The supported route uses the real WKWebView; no Playwright session, frame stream, canvas repaint or input relay runs during navigation. The address bar accepts HTTP localhost development servers and remembers the last URL per project.
- **Capture the page the user is actually viewing.** Rust evaluates a fixed selector in WebKit's isolated client world and calls WKWebView's snapshot API. Screenshots preserve the display's backing resolution, including zoom and clipped visible element bounds. There is no second navigation or transfer to another cookie profile. Element selection suppresses page actions, including long presses. Custom application commands are rejected centrally for any webview other than the main app view; this also covers the native page and login popups. Tauri otherwise allowed custom commands without an app ACL manifest, so merely omitting remote capability origins was insufficient.
- **Keep annotations and retry failures.** The native pane is hidden while the shared image editor annotates the captured bitmap, then shown again without reloading when returning to the page. Flattening uses natural image dimensions. Image redaction is opaque in both preview and PNG, avoiding the unsupported canvas blur path in WebKit. Rendering/upload failures retain the editor and its changes instead of silently sending the original uncensored image. Both the native and advanced flows await the attachment destination before closing. Advanced captures run from the pointer event, outside React state updaters, so StrictMode does not execute each capture twice.
- **Scope pane operations to their owner.** Each mount has a distinct owner ID, propagated through commands and events. Open/close calls are serialized; stale cleanup cannot close another pane. Late listeners are released, changed URLs navigate the existing pane, geometry updates are deduplicated, and transient startup probe failures can recover.
- **Correct sizing for advanced capture and fallback.** Both fallback browser surfaces fit their actual containers. The interactive Chromium page keeps its normal CSS viewport and DPR 1. `Page.captureScreenshot` uses `clip.scale` to render PNGs at the host display density, bounded by a 3840×2400 raster limit and scale 2, without changing page state. Its live screencast stays CSS-sized (see [browser capture performance](browser-capture-performance.md#capture-density-and-cdp-streaming-limitation) for the rejected alternatives). Viewport updates are retained before connection, deduplicated, and follow monitor density changes. Desktop native browsing supplies actual display-resolution rendering without that CDP limitation.
- **Recover the capture transport.** Failed screencast starts release the partial CDP state and can retry; permanently failed streams disconnect clearly. Stale popup frames are ignored. Chromium uses its default graphics path, with an explicit environment opt-out for incompatible drivers.

## Checks

Reproducible checks include:

- `scripts/smoke-browser-rendering.mjs`: isolated local Chromium fixture; full-page coverage at all four corners of real JPEG frames, CSS input and wheel events after resizing/scrolling, and Retina screenshot crops, including fractional density. Half-pixel patterns verify that the 2× PNG retains detail unavailable in an interpolated 1× bitmap. It checks image content as well as dimensions. No production profile or database is used.
- The macOS native browser smoke under `src-tauri`: actual WKWebView snapshots, same-page element selection, long-press suppression, zoom, isolated picker state and stale-owner cleanup. A 900×550 logical view produced a 1800×1100 PNG on the Mac's 2× display. `src-tauri/examples/native-browser-selector-smoke.mjs` uses real WebKit clicks to verify cross-origin iframe selection without activating page buttons, open Shadow DOM, long presses and restored browsing.
- `scripts/smoke-browser-annotations.mjs`: real client CSS and the shared editor in Chromium and WebKit; landscape/portrait Retina images fit the editor, controls remain visible, exported pixels preserve redactions, and encoding failures retain annotations for retry.
- Frontend regression tests cover native/fallback routing, pane lifetime, deferred listeners, native capture/annotation, stable viewport synchronization, uploads and preservation of annotations after failures. Failed native selector polling releases its input shield; if native cleanup itself fails, the UI keeps the selector active with an error and allows cancellation to be retried.

Native capture is macOS-only; other platforms keep the Chromium path. Native changes require rebuilding the desktop app. Tauri exposes the platform webview through [`with_webview`](https://docs.rs/tauri/2.10.3/tauri/webview/struct.Webview.html#method.with_webview).

# Browser login popups

How the in-app browser handles sign-in windows (`window.open`, `target=_blank`,
OAuth popups), in the native macOS webview and in the Chromium fallback. The
streamed (Chromium) side is described in
[browser capture performance](browser-capture-performance.md#popup-support-oauth-login-windows).

## Failures these rules prevent

- macOS WKWebView: a popup that opened a second popup was denied, and a page
  that closed itself (`window.close()` after `postMessage`) left its window open.
- Chromium: popups opened before the listener subscribed were missed, closed
  pages were adopted late, and a failed popup screencast disconnected the whole
  session.
- Streamed UI: navigation targeted the root page while a popup was visible, and
  a failed view switch still changed the client.

## Rules

- Native windows retain the engine-supplied `NewWindowFeatures`, including the opener configuration. They are actual related browser windows; an OAuth URL is not reopened in an unrelated browser profile.
- Nested native windows share the same pane owner and have a bounded live-window count. Closing a pane releases only its own windows. Creation failures produce an owner-scoped, localized error without exposing an OAuth URL or raw native error.
- The macOS close delegate handles only `webViewDidClose:` and forwards Wry's existing delegate behavior. It uses the public WebKit callback, without rewriting a site's JavaScript or exposing an application command to the page.
- Playwright subscription replay checks the direct opener, skips closed pages, deduplicates delivery and invalidates pending lookups when the parent closes. Late close subscriptions notify once. A superseded popup's failed CDP startup does not disconnect the opener.
- Streamed navigation targets the page selected when the action starts. Popup navigation returns `target: 'popup'` and does not replace or persist root-page metadata; the client takes popup metadata from the existing WebSocket events. View switching remains tied to server state, and failures remain visible without pretending a switch succeeded. Late responses are checked against the session, popup revision and latest switch request.

HTTP/HTTPS/about:blank navigation restrictions, Chromium request guards and the native app-command boundary stay enforced. Specrails never disables browser origin isolation, alters an identity provider's COOP policy, or transfers cookies to the system browser. A provider whose COOP headers separate browsing contexts needs its redirect flow; overriding that policy would not be a fix.

## Checks

`node scripts/smoke-browser-popups.mjs` exercises the production Playwright page handle and session manager with temporary state and two synthetic local origins. It covers blank-window creation, cross-origin HTTP redirects, login input, cookies, `postMessage`, self-close, iframe-initiated login, nested second-factor windows, repeated immediate callbacks, late listener attachment and isolation between browser sessions.

The native popup fixture is under `src-tauri/examples/native-browser-popup-smoke.rs`. From `src-tauri`, run `cargo run --offline --example native-browser-popup-smoke --features native-browser-smoke` on macOS. It uses a temporary authentication fixture and an ephemeral browser store. It checks actual WebKit behavior, rather than substituting mocked window events: asynchronous opening, opener communication and cookies, nested windows, `_blank`, an iframe, immediate self-close, the window limit and retry, owner cleanup and denied remote app commands. The existing `native-browser-smoke` example also passes the Retina snapshot and selector regression checks after installing the popup delegate.

Unit and component regressions cover lifecycle races, navigation ownership, failed view switches and localized native popup errors. See the browser rendering and capture checks in [the Retina audit](browser-native-retina-audit.md) for the independent viewport and screenshot guarantees.

No real identity-provider tenant, credentials or user browser profile is used, so passing these synthetic flows does not certify every organization's policy. Windows native behavior needs a real Windows smoke run. Native changes require rebuilding the desktop app.

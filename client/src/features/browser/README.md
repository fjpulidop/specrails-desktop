# browser

The in-app browser: opening links inside the app ([WebViewModalContext](context/WebViewModalContext.tsx),
[WebViewModal](components/browser-capture/WebViewModal.tsx)), the native embedded pane
([NativeBrowserPane](components/browser-capture/NativeBrowserPane.tsx), [native-browser](lib/native-browser.ts),
host side `src-tauri/src/browser.rs`), the screencast browser of "Add Spec from browser"
([BrowserCaptureModal](components/browser-capture/BrowserCaptureModal.tsx),
[useBrowserCaptureSession](components/browser-capture/useBrowserCaptureSession.ts)) and the capture's annotation
editor ([AnnotationEditor](components/browser-capture/AnnotationEditor.tsx), [annotations](lib/annotations.ts)).
The server side is [server/modules/browser](../../../../server/modules/browser/README.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/browser-capture/BrowserCaptureModal.tsx](components/browser-capture/BrowserCaptureModal.tsx)
- [components/browser-capture/NativeBrowserPane.tsx](components/browser-capture/NativeBrowserPane.tsx)
- [context/WebViewModalContext.tsx](context/WebViewModalContext.tsx)
- [lib/browser-capture.ts](lib/browser-capture.ts)
- [lib/native-browser.ts](lib/native-browser.ts)

## Feature dependencies

No direct feature dependencies.

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## Rules

- **Fallback ladder** (`WebViewModal`): the native child webview when the desktop host reports `browser_supported`;
  if the native probe or open fails, the screencast variant for that session; in a plain browser, the screencast.
- **Latest frame wins**: screencast frames arrive on `/ws/browser`; [browser-frame-pipeline](lib/browser-frame-pipeline.ts)
  keeps only the newest undecoded frame so the canvas never falls behind.
- **Sessions are per project** (`/api/projects/<id>/browser/sessions`) and torn down on close.
- The capture types in [browser-capture](lib/browser-capture.ts) mirror
  `server/modules/browser/runtime/browser-capture-types.ts`; change both together. The client gate is
  `VITE_FEATURE_BROWSER_CAPTURE` (default on); the server gates independently.
- Annotation logic (model, undo/redo, geometry) stays pure in `lib/annotations.ts`, in coordinates normalised to the
  captured image; the canvas shells are excluded from coverage.
- The three surfaces share one dialog shell (focus trap, Escape stacking); a handler that forwards keys to the remote
  page must call `stopPropagation()`.

Run the adjacent tests with `npm run test --prefix client -- src/features/browser`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

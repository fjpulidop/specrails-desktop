# Proposal

## Why

When the Terminal panel opens, its toggle disappears from the bottom-right of the status bar and a second collapse chevron appears in the panel's top bar, hundreds of pixels higher. Users have to look for the button and move the mouse to close the panel again. The 14×10 px frame-with-flipping-chevron icon also does not show at a glance whether the panel is open or closed. The "Pixel-perfect chevron alignment" requirement was meant to hide this jump, but in practice the two buttons do not share a position.

## What Changes

- The status-bar terminal toggle is rendered in every panel visibility (`hidden`, `restored`, `maximized`) while the terminal panel feature is on and a project is active. Clicking it collapses an open panel (restored or maximized → hidden) and opens a hidden one (hidden → restored). It stays on the same element at the same position in every state.
- The toggle renders two clearly different panel-bottom icons: an outline with an empty lower area when closed, and a filled lower area when open. The existing `panelChevron.expand` / `panelChevron.collapse` aria-label and tooltip strings and `aria-expanded` are kept.
- The Terminal top bar in the main window (which has the status bar) no longer renders its own collapse chevron. Maximize, new terminal, CLI, browser, quick script and kill stay where they are.
- Native mission windows have no status bar (footerless `BottomPanel`). There, the top-bar toggle stays as the only pointer control that closes the panel, so the panel can never get stuck open.
- With no active project, or with `FEATURE_TERMINAL_PANEL` off, the toggle is not rendered. (Today it renders as a no-op with no project.)
- Cmd+J / Ctrl+J, the curtain animation, persistence and PTY lifetime are unchanged. Collapsing never kills a terminal.
- **BREAKING (spec)**: the `Pixel-perfect chevron alignment` requirement is removed and replaced by `Single status-bar panel toggle`.

## Capabilities

### New Capabilities
<!-- none -->

### Modified Capabilities
- `project-terminal-panel`: the two pixel-aligned chevrons are replaced by a single status-bar toggle with distinct open and closed icons. The "Minimizing panel preserves PTYs" scenario now refers to the status-bar toggle, and the toggle visibility scenario on first open refers to the closed-panel icon.

## Impact

- Client code: `client/src/features/terminals/components/terminal/PanelChevronButton.tsx` (icons and doc comment), `TerminalTopBar.tsx` (the collapse button becomes optional and renders only when a handler is supplied), `BottomPanel.tsx` (passes the collapse handler only when footerless), `client/src/App.tsx` (status-bar slot), and a new shell component `client/src/components/TerminalPanelStatusToggle.tsx` that owns the slot's gating and toggle semantics so it can be unit-tested.
- Tests: `PanelChevronButton.test.tsx`, `TerminalTopBar.test.tsx`, `BottomPanel.test.tsx`, a new `TerminalPanelStatusToggle.test.tsx`, and the comment in `ProjectLayoutExtended.test.tsx`.
- Docs: the integrated-terminal user guide (`docs/guide/*/insights/2-the-integrated-terminal.md`) where it mentions "the chevron".
- No server, API, data model, i18n key or boundary-manifest changes. `PanelChevronButton.tsx` and `TerminalsContext.tsx` are already public paths of the `terminals` feature.

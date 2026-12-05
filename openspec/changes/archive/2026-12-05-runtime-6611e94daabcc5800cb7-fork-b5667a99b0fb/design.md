# Design

## Context

See proposal.md (Why). Current code:

- `client/src/App.tsx` (~L673) builds `chevronSlot` only when `panelState.visibility === 'hidden'`. It renders `<PanelChevronButton isOpen={false}>` and calls `terminals.setVisibility(activeProjectId, 'restored')`. It renders even with no active project, with a no-op click. The slot is passed to `<StatusBar rightSlot={chevronSlot}>` (~L791).
- `TerminalTopBar.tsx` L101 always renders `<PanelChevronButton isOpen onClick={onCollapse} />`. `onCollapse` is a required prop.
- `BottomPanel.tsx` L223 defines `handleCollapse` (setVisibility hidden) and passes it as `onCollapse`. `BottomPanel` is mounted in two places. In `App.tsx` it sits above the StatusBar (`statusBarHeight={STATUSBAR_HEIGHT_PX}`). In `MissionWindowSurface.tsx` it sits in a native mission window with `statusBarHeight={0}`. `BottomPanel` already derives `footerless = statusBarHeight === 0`. The mission window has no StatusBar, workspace sidebar or `useKeyboardShortcuts`. The panel there opens through mirrored or programmatic `setVisibility` (`MissionWindowBindings`, `AgentMessage`).
- `PanelChevronButton.tsx` draws a 14×10 frame with an up or down chevron. Existing tests (`__tests__/PanelChevronButton.test.tsx`) cover the labels, aria-expanded and click.
- `setVisibility('hidden')` only changes client visibility state. PTYs are killed only by `kill` (trash or tab ✕), so collapsing is already PTY-safe.

## Goals / Non-Goals

**Goals:**
- One stable toggle element in the StatusBar for every visibility, with a toggle semantic and two distinct icons.
- Make the slot's gating (feature flag, active project) and toggle semantic unit-testable without mounting `DesktopApp`.
- Never leave a surface where the open panel cannot be closed with the pointer.

**Non-Goals:**
- Changing `togglePanel`, Cmd+J handling, the curtain animation, persistence, the maximize control or other top-bar controls.
- Adding active or highlight styling to the toggle.

## Decisions

1. **Extract `TerminalPanelStatusToggle` shell component** (`client/src/components/TerminalPanelStatusToggle.tsx`, next to `StatusBar.tsx`). It takes props `{ enabled: boolean; projectId: string | null }`. It reads `useTerminals()` and `useProjectTerminals(projectId)`, both public exports of `features/terminals/context/TerminalsContext.tsx`, and calls them unconditionally before any early return. It returns `null` when `!enabled || !projectId`. Otherwise it renders `<PanelChevronButton isOpen={visibility !== 'hidden'} onClick={…} />`, where the click calls `setVisibility(projectId, isOpen ? 'hidden' : 'restored')`. `App.tsx` replaces the inline `chevronSlot` expression with `<TerminalPanelStatusToggle enabled={FEATURE_TERMINAL_PANEL} projectId={activeProjectId} />`. It is always the same element type in the same slot, so React keeps the DOM node across state changes and the position cannot shift.
   - *Alternative:* keep the logic inline in `App.tsx`. Rejected because App.test mocks too much to assert the hidden/restored/maximized behaviour cheaply. The ticket's suggested `ProjectLayoutExtended.test.tsx` cannot cover it: `ProjectLayout` no longer renders the slot, since it was hoisted to `DesktopApp`. That file's L189 assertion stays correct, and only its comment is clarified.
   - *Alternative:* put the component inside `features/terminals`. Rejected because a new public feature path would need a boundary-manifest change. A shell component that imports already-public paths needs none.
   - Open uses `setVisibility('restored')`, same as today's StatusBar click. The ticket did not ask for focus-on-click, so none is added.

2. **Icons**: inline SVG in `PanelChevronButton`, 16×16 viewBox, rendered at `h-4 w-4` (the StatusBar is 28 px). Lucide-style outline frame `rect x=3 y=3 w=18 h=18 rx=2` (24 viewBox scaled) with a horizontal divider at the lower third. Closed: the lower region is empty, plus a small up chevron inside it (`PanelBottomOpen` look). Open: the lower region is filled with `fill="currentColor"` (a solid bar), with no chevron. A fill versus an empty area stays readable at small size and in every theme because it uses `currentColor`. Each variant carries `data-icon="panel-open"` or `data-icon="panel-closed"` so tests can assert that the SVG content differs. Add `title` equal to the aria-label for the tooltip. The button keeps `h-5 w-6`, its classes and `forwardRef`, so the StatusBar layout is unchanged.
   - *Alternative:* import lucide `PanelBottom` / `PanelBottomOpen` / `PanelBottomClose`. This is acceptable if the installed lucide-react version exports them (the implementer may check `client/node_modules/lucide-react`). The pair chosen must still differ by fill versus empty and not only by chevron direction. Inline SVG avoids a version dependency.

3. **Top bar collapse becomes optional, passed only when footerless.** `TerminalTopBarProps.onCollapse` becomes `onCollapse?: () => void`. `PanelChevronButton` renders only when it is provided. `BottomPanel` passes `onCollapse={footerless ? handleCollapse : undefined}`. In the main window (with a StatusBar) the top bar has no collapse control, which meets the ticket. In the footerless mission window the panel would otherwise be impossible to close with the pointer: there is no StatusBar, sidebar or Cmd+J. Keeping the control there preserves "the panel can be closed" without adding a status bar to mission windows.
   - *Alternative:* remove `onCollapse` entirely, as in the ticket's contract layer. Rejected because it strands the panel open in mission windows, a regression the ticket did not consider. Its acceptance criteria concern the panel shown with a StatusBar, and the spec delta states the footerless exception explicitly.

4. **Rapid clicks during the curtain animation**: `isOpen` is derived from context `visibility` on every render, not from animation phase, so `aria-expanded` always matches the state. No extra guard is needed.

## Risks / Trade-offs

- [The two icons are not distinct enough in some theme] → They use fill versus outline with `currentColor`. A `[human]` check in tasks covers visual taste. Unit tests assert different SVG markup.
- [Reviewers read "top bar never has a collapse button" literally] → The spec delta states the footerless exception with its own scenario, and the decision is recorded here.
- [StatusBar right slot width changes when the icon grows] → The button keeps the `h-5 w-6` box, and only the inner SVG changes.

## Migration Plan

Client-only and no persisted-state changes. Rollback by reverting the commit.

# sidebar-pin-states Specification

## Purpose

Defines how the left (`ArcSidebar`) and right (`ProjectRightSidebar`, Agent Mode `AgentWorkspaceSidebar`) sidebars are shown. Each sidebar is either shown — docked, taking its width from the content — or hidden. A sidebar never floats over the content: there is no hover reveal and no overlay, in any window width. One action (title bar button, keyboard shortcut or command palette entry) toggles a sidebar and the choice persists per sidebar in `localStorage`. The stored values keep their historical names: `pinned-open` (shown) and `pinned-collapsed` (hidden).

## Requirements

### Requirement: Sidebars are shown or hidden

Each sidebar SHALL have a `mode` taking exactly one of two values: `pinned-open` (shown) or `pinned-collapsed` (hidden). Left and right modes are independent.

#### Scenario: Default mode on first run
- **WHEN** the user opens the app with no persisted sidebar mode in `localStorage`
- **THEN** the left sidebar is shown (`pinned-open`) and the right sidebar is hidden (`pinned-collapsed`)

#### Scenario: Persisted mode restored on reload
- **WHEN** `localStorage['specrails-desktop:sidebar-mode:left']` is `pinned-collapsed` and the page loads
- **THEN** the left sidebar mounts hidden

#### Scenario: The floating mode of earlier versions reads as hidden
- **WHEN** a persisted mode is `unpinned` (a floating mode earlier versions had)
- **THEN** that sidebar mounts hidden

#### Scenario: Invalid persisted value falls back to default
- **WHEN** a persisted mode contains an unrecognised string (e.g., `"foo"`)
- **THEN** that sidebar mounts with its side's default

### Requirement: A sidebar never floats over the content

A shown sidebar SHALL reserve its width, so the work area reflows beside it. A hidden sidebar SHALL take no width and MUST NOT expand on hover, focus or an edge hot zone. A narrow window MUST NOT turn a shown sidebar into an overlay.

#### Scenario: Shown sidebar reserves its width
- **WHEN** the left sidebar is shown
- **THEN** its wrapper takes the sidebar width and the work area starts beside it

#### Scenario: Hidden sidebar ignores hover and focus
- **WHEN** the right sidebar is hidden and the cursor enters, or focus reaches, its edge
- **THEN** it stays hidden

#### Scenario: Narrow window keeps the sidebar docked
- **WHEN** the window is narrow and the left sidebar is shown
- **THEN** it stays docked beside the work area, not over it

### Requirement: One toggle per sidebar

The title bar button, the keyboard shortcut (`⌘B` left, `⌥⌘B` right) and the command palette entry for a sidebar SHALL all invoke the same toggle, which alternates shown and hidden. Toggling one side MUST NOT change the other.

#### Scenario: Toggle hides a shown sidebar
- **WHEN** the left sidebar is shown and the user presses `⌘B`
- **THEN** it is hidden

#### Scenario: Toggle shows a hidden sidebar
- **WHEN** the right sidebar is hidden and the user clicks its title bar button
- **THEN** it is shown

### Requirement: The toggle names its next action

The title bar button's `aria-label` and `title`, and the command palette entry's label, SHALL name the action the next activation performs ("Hide left sidebar" while shown, "Show left sidebar" while hidden). The title bar button SHALL expose `aria-pressed="true"` while its sidebar is shown.

#### Scenario: Label while shown
- **WHEN** the left sidebar is shown
- **THEN** its button is labelled "Hide left sidebar" and is pressed

#### Scenario: Label while hidden
- **WHEN** the right sidebar is hidden
- **THEN** its button is labelled "Show right sidebar" and is not pressed

### Requirement: Mode persistence to localStorage

Whenever a sidebar's mode changes, the new value SHALL be written to `localStorage['specrails-desktop:sidebar-mode:left']` or `:right`. Persistence failures (e.g., quota exceeded, private mode) MUST NOT crash or block the UI.

#### Scenario: Successful write
- **WHEN** the user hides the left sidebar
- **THEN** `localStorage['specrails-desktop:sidebar-mode:left']` equals `"pinned-collapsed"`

#### Scenario: Write failure is swallowed
- **WHEN** `localStorage.setItem` throws
- **THEN** the in-memory mode still updates and the UI reflects it

### Requirement: Sidebars run to the top of the main window

In the main window the title bar SHALL float, transparent, over the top band of the shell, so both sidebars run to the top edge of the window (on macOS the window controls sit over the left sidebar). The sidebars and the work area SHALL each reserve that band, so no content sits under the title bar. Secondary windows keep their regular title bar.

#### Scenario: Left sidebar reaches the top edge
- **WHEN** the main window shows the left sidebar
- **THEN** the sidebar's surface starts at the top edge of the window and its first control sits below the title bar band

# Spec Delta

## MODIFIED Requirements

### Requirement: Per-project bottom panel visibility states
Each project SHALL have an independent bottom terminal panel with three mutually exclusive visibility states: **hidden**, **restored**, and **maximized**. The state MUST be tracked per `projectId` so switching projects does not affect another project's panel state.

#### Scenario: Panel defaults to hidden on first project open
- **WHEN** a project is opened for the first time in a session and no persisted state exists
- **THEN** the panel is in **hidden** state and no terminal UI is visible in the project viewport
- **AND** the panel toggle is visible in the StatusBar at the far right, showing the closed-panel icon

#### Scenario: Opening panel restores previous height
- **WHEN** the user clicks the StatusBar panel toggle on a hidden panel
- **THEN** the panel transitions to **restored** state using the user's last dragged height (default 320px if unset)
- **AND** the active terminal receives keyboard focus

#### Scenario: Minimizing panel preserves PTYs
- **WHEN** the user clicks the StatusBar panel toggle on a restored or maximized panel
- **THEN** the panel transitions to **hidden** state
- **AND** no `kill` is sent to any PTY
- **AND** all terminal sessions remain in the server-side registry

#### Scenario: Maximize fills viewport above StatusBar
- **WHEN** the user clicks the maximize button (`▲`)
- **THEN** the panel transitions to **maximized** state, occupying the full project viewport height minus the StatusBar
- **AND** the user's dragged `userHeight` is preserved unchanged

#### Scenario: Restore returns to user height
- **WHEN** the user clicks the restore button on a maximized panel
- **THEN** the panel returns to **restored** state with the exact `userHeight` recorded before maximize

## REMOVED Requirements

### Requirement: Pixel-perfect chevron alignment
**Reason**: Two separate chevrons (one in the panel top bar, one in the StatusBar) never reliably shared a screen position, so the toggle jumped hundreds of pixels when the panel opened.
**Migration**: A single StatusBar panel toggle now serves every panel state; see "Single status-bar panel toggle" and "Distinct open and closed toggle icons".

## ADDED Requirements

### Requirement: Single status-bar panel toggle
While the terminal panel feature is enabled and a project is active, the StatusBar SHALL render one panel toggle at its right end in every visibility state (hidden, restored, maximized). The toggle MUST keep the same position across states. A click on a hidden panel MUST open it to restored, and a click on a restored or maximized panel MUST hide it without killing any PTY.

#### Scenario: Toggle stays in place when opening
- **WHEN** the panel is hidden and the user clicks the StatusBar toggle
- **THEN** the panel transitions to **restored**
- **AND** the same toggle remains rendered at the same position in the StatusBar

#### Scenario: Toggle collapses a restored panel
- **WHEN** the panel is restored and the user clicks the StatusBar toggle without moving the pointer
- **THEN** the panel transitions to **hidden** and no PTY is killed

#### Scenario: Toggle collapses a maximized panel
- **WHEN** the panel is maximized and the user clicks the StatusBar toggle
- **THEN** the panel transitions to **hidden** and no PTY is killed

#### Scenario: Shortcut keeps the toggle in sync
- **WHEN** the user presses `Cmd+J` / `Ctrl+J` to open or close the panel
- **THEN** the StatusBar toggle's icon, `aria-expanded` and `aria-label` reflect the new state

#### Scenario: No toggle without a project or with the feature off
- **WHEN** no project is active, or the terminal panel feature flag is off
- **THEN** no panel toggle is rendered and no error is thrown

### Requirement: Distinct open and closed toggle icons
The panel toggle SHALL show one icon when the panel is hidden and a visibly different icon when it is open, readable at StatusBar size without hover or tooltip. It MUST expose `aria-expanded` equal to whether the panel is open, and an accessible label and tooltip that use the existing expand translation when hidden and the collapse translation when open.

#### Scenario: Closed state
- **WHEN** the panel is hidden
- **THEN** the toggle shows the closed-panel icon, `aria-expanded="false"` and the expand label

#### Scenario: Open state
- **WHEN** the panel is restored or maximized
- **THEN** the toggle shows the open-panel icon, which differs from the closed-panel icon, with `aria-expanded="true"` and the collapse label

### Requirement: Panel top bar has no collapse control when a StatusBar is present
When the panel is shown above a StatusBar, the panel top bar SHALL NOT render a collapse or expand control. Its maximize/restore, new terminal, CLI, browser, quick script and kill controls MUST remain. A surface without a StatusBar (a native mission window) MUST keep a collapse control in the panel top bar so the panel can always be closed with the pointer.

#### Scenario: Main window top bar
- **WHEN** the panel is open in the main window, which has a StatusBar
- **THEN** the panel top bar shows no collapse control
- **AND** its maximize, new terminal and kill controls are available

#### Scenario: Footerless mission window
- **WHEN** the panel is open in a native mission window, which has no StatusBar
- **THEN** the panel top bar shows the panel toggle in its open state, and clicking it hides the panel without killing any PTY

# mission-sidebar-active-filter Specification

## Purpose
Lets a person narrow the Mission-mode left sidebar with one filter: every current mission (the default), only the missions working right now, or the archived ones; and always see at a glance that the list is filtered.

## Requirements

### Requirement: One mission filter in the sidebar
In Mission mode with the sidebar expanded, the system SHALL show one icon-only filter button at the right end of the "Projects" section label, with a localized accessible name and tooltip, operable by keyboard. Activating it SHALL open a menu of three choices, each with a short localized description: All (every mission not archived, the default), Active (only missions working right now) and Archived (only archived missions). The current choice SHALL be checked (`menuitemradio` with `aria-checked`).

#### Scenario: Button visible in expanded Mission mode
- **WHEN** Mission mode is on and the sidebar is expanded
- **THEN** one filter button with an accessible name is visible beside the "Projects" label, and no other mission filter control

#### Scenario: Button hidden otherwise
- **WHEN** the sidebar is collapsed to the rail, or Mission mode is off
- **THEN** the filter button is not rendered

#### Scenario: Choosing
- **WHEN** the person opens the filter and picks a choice
- **THEN** the menu closes, the list follows that choice, and reopening the menu shows it checked

### Requirement: Filter state is visible
While the choice is Active or Archived, the filter button SHALL use a distinct lit style with a dot, and its accessible name SHALL name the choice shown. With All it SHALL rest unlit.

#### Scenario: Filtered
- **WHEN** Active or Archived is chosen
- **THEN** the filter button is lit, shows the dot and its name says which missions are shown
- **AND** choosing All returns it to rest

### Requirement: Active limits missions to live ones
With Active chosen, Favorites, Home and every project group SHALL list only non-archived missions the sidebar already marks live (a turn streaming or agents working in the background), subject to the open-mission exception. Missions only awaiting a decision or failed are not included unless also live or open.

#### Scenario: Active
- **WHEN** some missions are live and Active is chosen
- **THEN** every group lists only the live missions, subject to the open-mission exception

#### Scenario: Back to All
- **WHEN** All is chosen again
- **THEN** every mission not archived is listed again in its original order

### Requirement: Open mission stays visible
With Active chosen, the currently open mission SHALL remain listed in its group even when it is not live, provided it is not archived.

#### Scenario: Open idle mission
- **WHEN** Active is chosen and the open mission is not live and not archived
- **THEN** that mission is still listed

#### Scenario: Open archived mission
- **WHEN** Active is chosen and an archived mission is open
- **THEN** the archived mission is not listed

### Requirement: Empty groups and empty state
While a choice leaves Favorites or Home empty, those groups SHALL be hidden and project rows SHALL stay visible without a mission tree. If no mission remains anywhere, the sidebar SHALL show a localized line for the choice: no mission is working right now (Active), no archived missions (Archived), no missions yet (All).

#### Scenario: Nothing working
- **WHEN** Active is chosen, no mission is live and none is open
- **THEN** the "No mission is working right now" line is shown and the Favorites and Home groups are not rendered

### Requirement: Live updates without reload
The Active list SHALL follow liveness changes without a reload, including in the collapsed rail.

#### Scenario: Mission stops being live
- **WHEN** Active is chosen and a live, non-open mission finishes
- **THEN** it disappears from the list

#### Scenario: Mission starts streaming
- **WHEN** Active is chosen and an idle mission starts streaming
- **THEN** it appears in the list

#### Scenario: Collapsed rail
- **WHEN** Active is chosen and the sidebar is collapsed
- **THEN** rail indicators reflect only the filtered missions

### Requirement: Filter state persists
The choice SHALL be stored locally and restored on reload; a missing, invalid or retired stored value (the former "archived and current together" scope) SHALL mean All, and storage failures SHALL NOT break the sidebar.

#### Scenario: Restored on reload
- **WHEN** Active or Archived was chosen and the app is reloaded
- **THEN** that choice is restored

#### Scenario: Corrupt stored value
- **WHEN** the stored value is not a valid state
- **THEN** the choice is All

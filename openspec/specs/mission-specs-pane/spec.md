# mission-specs-pane Specification

## Purpose
Lets a user see the whole backlog of the mission's project and each spec's status from inside Mission mode, without asking the agent or leaving the mission.

## Requirements

### Requirement: Specs pane lists the project backlog with status
Mission mode SHALL provide a Specs side pane, opened from the right toolbar, listing every Spec of the mission's project with its id, title and where it stands: Intent, Saved, Being built (what its rail says of it when the agent builds it alone: working, or what it waits for), Stopped with the rule that stopped it, Delivered, Closed or Discarded. The state SHALL come from the Spec's record, not from the card's stored status; a card with no record reads as an Intent unless it is already done or cancelled. Open Specs SHALL appear first ordered being built or stopped, delivered, saved, intent; closed and discarded Specs SHALL be folded by default.

#### Scenario: Open and closed specs
- **WHEN** the user opens the Specs pane in a mission whose project has open and closed Specs
- **THEN** open Specs are listed by that order and closed/discarded Specs are collapsed under an expandable group

#### Scenario: Live status update
- **WHEN** a Spec of the project changes state while the pane is open
- **THEN** the pane reflects the new state without a reload

### Requirement: Specs pane availability and exclusivity
The Specs tool SHALL be disabled when the mission has no pinned project, and opening it SHALL close the Rails, Files and Analytics panes.

#### Scenario: Home mission
- **WHEN** the mission has no pinned project
- **THEN** the Specs tool is disabled

#### Scenario: One pane at a time
- **WHEN** the Rails pane is open and the user opens Specs
- **THEN** Rails closes and Specs is shown

### Requirement: Spec detail and chat reference
Clicking a spec SHALL open the existing ticket detail modal. Dragging a spec into the composer SHALL add it as a spec reference, and it SHALL be hidden from the pane while it remains in that draft.

#### Scenario: Drag to chat
- **WHEN** the user drops a spec onto the composer
- **THEN** a reference is added and the spec disappears from the pane until the reference is removed or the message is sent

### Requirement: Specs pane shows where each Spec stands
A row SHALL be outlined in its state's tone while its Spec is being built, is stopped, or holds an amendment that waits for the person; a Spec at rest SHALL NOT be outlined. While the Spec still has work (it is not closed or discarded) and belongs to a mission other than the one being viewed, the row SHALL offer one shortcut that opens that mission; a Spec of the mission being viewed SHALL offer none.

#### Scenario: Built from another mission
- **WHEN** Spec #15 is being built alone from another mission
- **THEN** its row is outlined as working, reads "Working alone", and its shortcut opens that mission

#### Scenario: Built alone and waiting
- **WHEN** Spec #15 is built alone and waits for its plan's usage limit, the network or a sign-in
- **THEN** its row is outlined as paused and reads what it waits for, as its row in Rails does

#### Scenario: Waits for the person
- **WHEN** a rule stopped a Spec, or its agent proposed an amendment
- **THEN** its row is outlined as waiting and a stopped one names the rule

#### Scenario: Built by the open mission
- **WHEN** the Spec belongs to the mission being viewed
- **THEN** the row offers no shortcut

### Requirement: Pane layout behaviour
The pane SHALL be resizable by a full-height handle, SHALL block text selection only during the drag, and newly created specs SHALL animate in unless reduced motion is requested.

#### Scenario: Resize
- **WHEN** the user drags the handle
- **THEN** the width changes within limits and text selection is restored on release

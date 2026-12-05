# pr-ci-repair-log-access Specification

## Purpose
Lets the person open the repair job's log from the PR CI repair card in the agent panel, whether the repair was launched from a mission or from a rail, so they can follow what the repair agent is doing.

## Requirements

### Requirement: View log opens the repair job log for any origin
When the PR CI repair card has a run id, activating its "View log" button SHALL open that run's log in the job detail modal, for both mission-originated and rail-originated repairs.

#### Scenario: Mission-originated repair
- **WHEN** a mission-originated CI repair card (no delivery, with admission and repository) in the started state has a run id and the person clicks "View log"
- **THEN** the job detail modal for that run opens

#### Scenario: Rail-originated repair
- **WHEN** a rail-originated CI repair history row has a run id and the person clicks its log button
- **THEN** the job detail modal for that run opens, exactly once

### Requirement: Log access in every result state
The log button SHALL open the run's log in the started, green, no-ci and needs-attention states whenever a run id exists.

#### Scenario: Result states on a mission card
- **WHEN** a mission-originated card in the green, no-ci or needs-attention state has a run id and the person clicks "View log"
- **THEN** the job detail modal for that run opens

### Requirement: Without a run id the button focuses the PR card
When the row has no run id but has an owning delivery, the button SHALL keep focusing the owning PR card and SHALL NOT open the log modal.

#### Scenario: No run id
- **WHEN** the row has no run id and the person clicks the open-run button
- **THEN** the owning PR card is focused and no job detail modal opens

### Requirement: Other card actions are unchanged
The "Open PR" link and the repair launch flow SHALL behave as before.

#### Scenario: Open PR and start unaffected
- **WHEN** the card is rendered in any origin or state
- **THEN** the "Open PR" link targets the same PR URL and Start/Not now call the same endpoints as before

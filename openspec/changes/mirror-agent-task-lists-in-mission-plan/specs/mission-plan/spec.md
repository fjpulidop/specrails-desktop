## ADDED Requirements

### Requirement: Live task-list mirroring
The mission plan SHALL follow the agent's own task list call by call. Claude's `TaskCreate` SHALL add a pending step and its result SHALL name the task id that later `TaskUpdate` calls use; `TaskUpdate` SHALL move that step's status, or remove it when the status is `deleted`; a `TaskCreate` after every step was completed SHALL start a new plan. Whole-list tools (Claude's `TodoWrite`, Codex's `update_plan`) SHALL replace the plan. A call reported on more than one event stream SHALL be applied once.

#### Scenario: Claude moves one task at a time
- **WHEN** a Claude agent creates three tasks, then marks the first in progress and later completed
- **THEN** the mission's plan shows three steps, the first in progress and then completed, the others still pending, each change as it happens

#### Scenario: Codex plan updates
- **WHEN** a Codex agent updates its plan with the first step completed and the second in progress
- **THEN** an `update_plan` tool call is reported (Core session, Desktop app-server session or `codex exec` todo list alike) and the mission's plan shows those states

#### Scenario: The same call twice
- **WHEN** a Core turn's task creation arrives through both the session projector and the turn's event stream
- **THEN** the plan holds the task once

### Requirement: Step-by-step plan guidance
The Intent persona and each Intent turn SHALL ask the agent to mark a step in progress right before starting it and completed as soon as it is done, one at a time and never all at the end, preferring its own task list over the `specrails_missions` plan action. Each turn's user message SHALL carry the plan that is still open, with each step's state.

#### Scenario: Resuming an open plan
- **WHEN** the person sends a message while the mission's plan has a step in progress
- **THEN** the agent's turn includes that plan with the step marked in progress

### Requirement: Plan pacing outside Intent
Each mission turn outside Intent SHALL ask the agent, when its work has several steps, to call `specrails_missions plan` before the first step and again as each step starts and ends, one step at a time. The plan action's reply SHALL name the next step to mark in progress, and SHALL say so when one call closed more than one step at once.

#### Scenario: Steps closed all at once
- **WHEN** a mission agent's plan has one step in progress and three pending, and it reports all four completed in one call
- **THEN** the plan action's reply tells it that the person saw several steps jump and to update the plan one step at a time from then on

### Requirement: Plan updates are not unread messages
A plan update SHALL NOT mark its mission unread.

#### Scenario: Background mission
- **WHEN** an agent in another mission completes a plan step
- **THEN** that mission is not marked unread because of it

## ADDED Requirements

### Requirement: Where flows live
A project's app flows SHALL be Tapflow YAML files in its repository at `.tapflow/flows/<name>.yaml`. A mission with an active Intent SHALL read and write the flows in its Intent worktree; otherwise the project's repository. A flow's description SHALL be the comment at the top of its file.

#### Scenario: Mission in Intent
- **WHEN** the agent of a mission with an active Intent saves a flow
- **THEN** the file is written under `.tapflow/flows/` in the Intent worktree and travels with its delivery

### Requirement: Agent manages flows
The mission's agent SHALL know the flow format and location, list the flows before writing one, save a flow by name (the same name, in any case, overwriting the same file), and delete flows that no longer apply. A save SHALL be validated with the installed Tapflow's own parser; a flow Tapflow would not run SHALL not be written and the reason SHALL be returned. Saving a flow SHALL clear its stored last result.

#### Scenario: Overwrite
- **WHEN** the agent saves "Add Task" after "Add task" exists
- **THEN** `add-task.yaml` is replaced and no second file is created

#### Scenario: Invalid flow
- **WHEN** the agent saves a flow with an unknown step
- **THEN** nothing is written and the agent gets Tapflow's reason

### Requirement: Flows pill
When the project has flows, the mission composer SHALL show a Flows pill with their count; hovering or focusing it SHALL list each flow with its name, description, last result, and on click its steps, tags, failure detail and path. Without flows no pill SHALL show. The pill SHALL refresh when a flow is saved or deleted, and its badge SHALL show failure when any flow last failed.

#### Scenario: First flow
- **WHEN** a project has no flows and the agent saves one
- **THEN** the Flows pill appears with 1

### Requirement: Run on demand
Flows SHALL run only when asked, from the pill or by the agent at the person's request, with `tapflow flow run` against the build and device of the latest launched Test in Mobile Device (the mission's, else the project's). The Tapflow token SHALL not appear on the command line. The run SHALL show in the mission's Processes with the runner's output and a summary, and each flow's result SHALL be kept as its last result. Without a launched build the run SHALL be refused with a reason. Tapflow allows one session per device: while the run uses the device, an open device window for it SHALL close, the device SHALL stay booted, the run SHALL wait while Tapflow still reports the device busy, and the window SHALL open again when the run ends.

#### Scenario: Run all
- **WHEN** the person presses Run all after Test in Mobile Device launched the app
- **THEN** a "Tapflow flows" process appears in Processes and each flow shows passed or failed

#### Scenario: Device open in its window
- **WHEN** the person runs a flow from the pill while the device is open in its window
- **THEN** the window closes, the flow runs on that device, and the window opens again afterwards

#### Scenario: No build
- **WHEN** a flow run is asked before any Test in Mobile Device
- **THEN** it is refused, saying to run Test in Mobile Device first

### Requirement: Flows outside an Intent
Outside an active Intent the mission agent SHALL save or delete flows in the project's checkout only when the app setting "App flows outside Explore" is on; it SHALL be off by default. When off, a save or delete outside an Intent SHALL be refused with the reason and how to allow it, nothing SHALL be written, and the flows listing SHALL say the location is not writable; listing and running existing flows SHALL stay allowed. Inside an active Intent flows SHALL always be writable. The setting SHALL be in Settings ▸ AI providers and in the MCP app settings. When the agent may not save a flow there and the person wants one, it SHALL offer to explore it (an Intent where the flow is written), naming the setting as the person sees it in their language.

#### Scenario: Default
- **WHEN** a mission without an active Intent asks to save a flow and the setting is off
- **THEN** nothing is written and the agent explains flows are kept inside Explore, or allowed in Settings

#### Scenario: Allowed
- **WHEN** the person turns the setting on and the agent saves a flow outside an Intent
- **THEN** the file is written uncommitted in the project's checkout and listed in the Flows pill

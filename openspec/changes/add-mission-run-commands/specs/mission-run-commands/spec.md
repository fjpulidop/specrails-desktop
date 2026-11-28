## ADDED Requirements

### Requirement: Which blocks
A mission reply's fenced code block SHALL show Run beside Copy when its language is a shell (`bash`, `sh`, `zsh`, `shell`, `console`) and it holds exactly one command (a leading prompt such as `$ ` is not part of it). A block of several lines, an unfinished continuation, another language, a mission without a project, or a terminal panel showing another project SHALL show Copy only.

#### Scenario: Install command
- **WHEN** the agent replies with a `bash` block holding `brew install swiftlint`
- **THEN** the block shows Run and Copy

#### Scenario: Script
- **WHEN** the block holds two commands on two lines
- **THEN** it shows Copy only

### Requirement: Run
Run SHALL open a new terminal of the mission's project in the bottom panel, named after the command, type the command and start it, only on the person's click, so the person sees its output and can answer its prompts.

#### Scenario: Run it
- **WHEN** the person presses Run on `brew install swiftlint`
- **THEN** the terminal panel opens with a new terminal running that command

### Requirement: Where
The terminal SHALL open in the mission's active Intent worktree, else in the project; the server SHALL decide from the mission and SHALL never use a working directory the client sends.

#### Scenario: Mission in Intent
- **WHEN** Run is pressed in a mission with an active Intent
- **THEN** the command runs in the Intent's worktree

### Requirement: Agent guidance
The mission and Intent personas SHALL put a command the person must run on their machine alone in a fenced `bash` block, one command per block, never only inline.

#### Scenario: Missing tool
- **WHEN** a build fails because a tool is not installed
- **THEN** the agent's reply gives the install command in its own `bash` block

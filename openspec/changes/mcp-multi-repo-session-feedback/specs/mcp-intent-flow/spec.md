## ADDED Requirements

### Requirement: The MCP states the app's flow
The MCP server instructions SHALL state that a change to existing code starts as an Intent, that Explore builds in the Intent's worktrees, that Hand off turns the built change into a spec and a delivery, and when to use the blueprint or plain specs instead.

#### Scenario: An agent new to Specrails
- **WHEN** an MCP client reads the server instructions before acting on a change to an existing project
- **THEN** it learns to start an Intent with the goal, and that Hand off needs built changes

### Requirement: The first message reaches the Intent agent
`intent_start` with a message SHALL send that message as the Intent agent's first turn and return the reply.

#### Scenario: Starting with a goal
- **WHEN** a client starts an Intent with a message describing the goal
- **THEN** the agent answers that message in the same call

### Requirement: No Hand off without built changes
A Hand off of an Intent whose worktrees differ from their base in no file SHALL be refused before anything is frozen or launched, saying that the change must be built first.

#### Scenario: Handing off too early
- **WHEN** the person hands off an Intent that has not changed any file
- **THEN** the hand-off is refused, and no run starts

### Requirement: Every repository in diffs and reviews
An Intent's diff SHALL include every repository it works in, with each file under its repository's name. A delivery's change listing over MCP SHALL include every repository of the group. An Intent delivery's changes SHALL be measured from the Intent's base.

#### Scenario: Reviewing a two-repository change
- **WHEN** a client reads the changes of a delivery spanning two repositories
- **THEN** it sees both repositories' files, measured from the commit the Intent started from

### Requirement: CI repair checks before it starts
CI repair SHALL refuse to start, naming the repository and changing no delivery, when a repository it would fix has no local verification command, configured or detected.

#### Scenario: A repository without checks
- **WHEN** CI repair is requested and one repository has no check
- **THEN** it is refused with the repository's name, and the existing deliveries are unchanged

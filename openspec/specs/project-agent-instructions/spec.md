# project-agent-instructions Specification

## Purpose
Lets each project give the Specrails agent its own instructions, stored outside the project repositories, managed from project settings and the MCP, and applied to mission and Intent turns.

## Requirements

### Requirement: Instructions are stored outside repositories
The system SHALL store a project's agent instructions in `~/.specrails/projects/<slug>/agent-instructions.md` and MUST NOT create any file or folder inside a project repository for this feature. It MUST reject a storage directory or file that is a link or not a regular directory/file.

#### Scenario: Saving instructions
- **WHEN** a project's instructions are saved
- **THEN** the text is written to that file in the project's app-data folder, owner-only, and nothing is written to the repository

#### Scenario: Saving empty text
- **WHEN** an empty text is saved
- **THEN** the file is removed and the project inherits the app-wide instructions

#### Scenario: Linked storage
- **WHEN** the project data directory or the instructions file is a link into a repository
- **THEN** reading or writing fails and the linked repository is left untouched

#### Scenario: Clear fails
- **WHEN** removing the file fails for a reason other than the file being absent
- **THEN** the write returns an error, no change event is broadcast and the previous text still applies

### Requirement: Instructions are bounded and validated
The system SHALL normalize instructions to LF line endings and trimmed text, and MUST reject non-string values or normalized text over 8,000 UTF-16 code units with `invalid_agent_instructions`. HTTP and MCP v2 MUST apply the same normalization and limit.

#### Scenario: Over-long text
- **WHEN** a PUT carries more than 8,000 characters after normalization
- **THEN** it is rejected with 400 and nothing is stored

#### Scenario: Same boundary on both surfaces
- **WHEN** a text is exactly at the limit only after trimming or CRLF conversion
- **THEN** HTTP and MCP v2 both accept it, and a text above the limit is rejected by both

#### Scenario: Hand-edited long file
- **WHEN** the stored file exceeds the bound
- **THEN** the effective text is cut to 8,000 characters

### Requirement: Project instructions replace app-wide ones
The system SHALL resolve effective instructions as the project's own text when non-empty, else the app-wide mission agent instructions, else none, and report the source as `project`, `app` or `none`.

#### Scenario: Project has its own
- **WHEN** the project and the app both have instructions
- **THEN** only the project's text applies and the source is `project`

#### Scenario: Project has none
- **WHEN** the project text is empty and the app-wide text is set
- **THEN** the app-wide text applies and the source is `app`

#### Scenario: Neither set
- **WHEN** neither source has text
- **THEN** no instruction block is added to the mission prompt

### Requirement: Read and write over HTTP
The system SHALL expose `GET` and `PUT /:projectId/agent-instructions`, returning the project text, update time, file path, bound, inherited app-wide text and effective source, and SHALL broadcast `project.agent_instructions_changed` for that project after a successful write.

#### Scenario: Write then read
- **WHEN** a client PUTs `{ instructions }`
- **THEN** the response is the new view and open settings screens of that project are notified

#### Scenario: Failed write
- **WHEN** the store write fails
- **THEN** the response is 500 `agent_instructions_write_failed` and no event is broadcast

### Requirement: Mission turns apply the instructions
The system SHALL apply the effective instructions on every mission turn, reading them per turn so a set, edit or clear applies on the next turn of an existing mission without a restart, for Claude and for Codex, Gemini and Kimi (including resident Core sessions, whose system prompt is updated in place). When Core defers the prompt update (a turn or sub-agents are running), the turn waits a short grace (2.5 s) for it to settle and is then submitted anyway; Core applies the prompt at its next idle point. User input MUST NOT be held behind a deferred update. They MUST NOT relax the core rules (permission ladder, confirmations, spec gate).

#### Scenario: Edit between turns
- **WHEN** instructions change between two turns of a mission
- **THEN** the next turn uses the new text

#### Scenario: Clear on a resident session
- **WHEN** the override is cleared on a resident Core session, including one with a pending or deferred prompt
- **THEN** the session's system prompt is updated to the remaining (app-wide or empty) text

#### Scenario: Clear while another update is pending
- **WHEN** a clear is requested while an earlier prompt update is still deferred and the snapshot already shows the same prompt text
- **THEN** within the grace the runner waits for Core to apply a prompt equal to the requested one (or to report the pending change `superseded` or `dropped`), an unrelated applied update does not release the wait, and after the grace the turn is sent anyway

#### Scenario: Prompt deferred while sub-agents run
- **WHEN** Core defers the update and never applies it before the grace ends
- **THEN** the turn is sent with a logged warning and its receipt moves to received once Core journals the input

#### Scenario: Stop while waiting
- **WHEN** the person stops the turn while it waits for the prompt update
- **THEN** the turn ends without being sent

### Requirement: Intent applies the effective instructions
The system SHALL give Intent sessions the same effective instructions after the Intent persona through the session's system prompt for every driver, while Intent keeps reading the repository's own AI artifacts; implementation rails MUST NOT receive them.

#### Scenario: Intent with project text
- **WHEN** an Intent turn runs in a project with its own instructions
- **THEN** the session system prompt carries the persona followed by those instructions

#### Scenario: Intent without any text
- **WHEN** the project has none and the app-wide text is empty
- **THEN** no instruction block is added, but the persona still carries the conflict-escalation rule

### Requirement: Contradictions are raised to the person
The system SHALL instruct the agent, when two instructions contradict (repository files, project or app-wide instructions, or each other), to name both and ask the person which to follow. This rule is part of the Intent persona and of both instruction preambles, so the Intent prompt changes even with no instructions and the inherited app-wide preamble text differs from before; the mission operator prompt without instructions is unchanged.

#### Scenario: Conflicting rules
- **WHEN** a project instruction contradicts a repository file
- **THEN** the agent names both and asks which to follow

### Requirement: Codex isolation per project
The system SHALL give Codex a project-specific operator cwd when the project has its own instructions, so two projects never overwrite each other's core file, and MUST open a new Core session generation, seeded with mission history, when adding or clearing the override changes that cwd.

#### Scenario: Two projects with instructions
- **WHEN** both run Codex
- **THEN** each uses its own cwd

#### Scenario: Override added to an existing Codex mission
- **WHEN** a Codex mission's project gains or loses its own instructions
- **THEN** the cwd mismatch is detected and a new generation opens with the new cwd

### Requirement: Managed from project settings
The system SHALL offer an "Agent instructions" section in project settings to view, create, edit and remove the project's instructions, showing the inherited app-wide text, with localized strings. Fetches, saves, removal confirmations and retries MUST stay bound to the project that started them, and a person MUST be able to remove an override by clearing the editor and saving, after the removal confirmation.

#### Scenario: Remove
- **WHEN** the person clears the editor, saves and confirms removal
- **THEN** the project falls back to the app-wide instructions

#### Scenario: Project switch during a save
- **WHEN** the active project changes while a save is in flight
- **THEN** the late response does not change the next project's editor state

#### Scenario: Failed initial load
- **WHEN** the initial load of the current project fails
- **THEN** the card shows a load error with a retry instead of an empty "no instructions" editor, editing is unavailable, and the previous project's draft, removal confirmation and save retry are not exposed

#### Scenario: Retry after a failed load
- **WHEN** the person retries the load and it succeeds
- **THEN** the current project's instructions load and editing is restored

#### Scenario: Change elsewhere
- **WHEN** the instructions change through the MCP for this project
- **THEN** the screen refreshes, and changes for other projects are ignored

### Requirement: MCP parity
The system SHALL let the MCP read and change the same instructions: v2 `specrails_settings` section `agent_instructions` and v1 `specrails_settings` with `projectId` and `projectAgentInstructions`; changing via v2 MUST always require confirmation. A v1 mixed request MUST settle the project instructions write before committing other app settings.

#### Scenario: v2 change
- **WHEN** a v2 set is issued without a confirm token
- **THEN** a confirmation is required and the PUT occurs only after the token is supplied

#### Scenario: v1 without projectId
- **WHEN** v1 sets `projectAgentInstructions` without `projectId`
- **THEN** it fails with "requires projectId" and no other field of the request is applied

#### Scenario: v1 rejected project write
- **WHEN** a mixed v1 request's project instructions write is rejected
- **THEN** the request fails and the other app settings are unchanged

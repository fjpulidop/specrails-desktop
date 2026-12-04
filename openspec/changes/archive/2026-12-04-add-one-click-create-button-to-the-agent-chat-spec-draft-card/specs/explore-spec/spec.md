# Structured draft publication delta

## MODIFIED Requirements

### Requirement: Commit endpoint for structured draft

The app SHALL expose `POST /api/projects/:projectId/tickets/from-draft` for direct persistence to the project’s `local-tickets.json` without regenerating the draft. It SHALL accept the existing structured payload including title, description, labels, priority, and acceptance criteria for Explore and other callers, and resolve a mission draft from its saved assistant message when `agentDraft` is supplied. The route MUST reject an empty or whitespace-only title with HTTP 400.

#### Scenario: Successful commit returns the ticket
- **WHEN** the client posts a valid structured draft without `agentDraft`
- **THEN** the server inserts a new ticket with the supplied fields for the insert path
- **AND** returns HTTP 201 with the inserted ticket, including its assigned numeric `id` and `source: "propose-spec"`

#### Scenario: Empty title rejected
- **WHEN** the client posts `{ title: "  ", description: "..." }`
- **THEN** the server responds 400 with an error message identifying the missing title
- **AND** no ticket is inserted

#### Scenario: Invalid priority normalised
- **WHEN** the payload contains `priority: "weird"` and other valid fields
- **THEN** the server defaults `priority` to `"medium"` and inserts the ticket
- **AND** the response reflects the normalised priority

#### Scenario: Labels and criteria default to empty
- **WHEN** the payload omits `labels` and `acceptanceCriteria`
- **THEN** the inserted ticket has `labels: []` and `acceptanceCriteria: []`

#### Scenario: Explore continues publishing with one click
- **WHEN** the user presses the existing Create Spec button in Explore
- **THEN** Explore SHALL submit its existing structured draft and applicable Explore identifiers to the shared endpoint
- **AND** the mission framing gate and follow-up card SHALL apply only to the mission path
- **AND** Explore’s structured repository selection SHALL continue to be validated from its request body

#### Scenario: The structured repository scope is invalid
- **WHEN** a structured from-draft request includes a repository ID outside the target project
- **THEN** the server SHALL return HTTP 400 with `invalid_repository_ids` before authoring side effects

#### Scenario: Mission submission uses the stored snapshot
- **WHEN** a mission request supplies `agentDraft: { missionId, messageId }` for a current eligible assistant draft in the target project
- **THEN** the server SHALL use the last valid stored spec snapshot for the ticket fields and validate its repository selection against that project
- **AND** it SHALL preserve the validated explicit repository IDs and their order
- **AND** conflicting body fields, including refinement preferences and provider overrides, or Explore identifiers SHALL have no effect on the ticket
- **AND** the client SHALL omit the mission ID from `conversationId` and the ticket SHALL have no Explore origin
- **AND** the server SHALL create a Backlog ticket with status `todo`, broadcast its creation, and return HTTP 201 with the ticket and message receipt
- **AND** the mission path SHALL request the existing post-persist Contract Layer refinement using the mission provider, subject to provider support and the refinement checks

#### Scenario: Publication and replay ignore request-body repository scope
- **WHEN** a mission publication request carries invalid body repository IDs but the saved draft’s selection is valid
- **THEN** the server SHALL use the saved selection and publish the draft
- **AND** invalid body repository IDs SHALL also be ignored on replay

#### Scenario: The saved repository scope is invalid
- **WHEN** the saved draft’s selection is invalid on fresh publication
- **THEN** the server SHALL return HTTP 400 with `invalid_repository_ids` and create no ticket, even if the request body supplies valid IDs

#### Scenario: A settled mission snapshot has inline closing backticks
- **WHEN** the otherwise eligible saved draft ends with closing backticks on the same line as the settled JSON, optionally followed by valid choices
- **THEN** the server SHALL accept the snapshot and publish it

#### Scenario: A newer inline draft precedes a framing block
- **WHEN** the saved reply contains an older complete snapshot and a newer valid snapshot with inline closing backticks before a legacy problem frame
- **THEN** the server SHALL use the same snapshot displayed in the mission card and publish the newer snapshot’s fields and repository selection

#### Scenario: Mission reference does not resolve to a stored draft
- **WHEN** the mission or message is outside the target project or conversation, the referenced message is not an assistant message, or it has no valid snapshot for fresh publication
- **THEN** the server SHALL refuse creation with HTTP 404

#### Scenario: Mission reference lacks identifiers
- **WHEN** a mission draft reference lacks a string mission or message ID
- **THEN** the server SHALL refuse creation with HTTP 400

#### Scenario: A mission draft is ineligible for fresh publication
- **WHEN** the draft is inherited in a fork or superseded, or its mission is archived or deleted
- **THEN** the server SHALL return HTTP 409 with `draft_superseded`, with no ticket or creation receipt

#### Scenario: A mission turn is busy
- **WHEN** the mission turn is busy
- **THEN** the server SHALL return HTTP 409 with `draft_streaming`, with no ticket or creation receipt

#### Scenario: Concurrent or repeated creates
- **WHEN** the same mission draft is submitted again in its project after a creation receipt exists
- **THEN** the server SHALL return HTTP 200 with the recorded ticket ID and receipt without allocating another ticket

#### Scenario: Ticket insertion succeeded before receipt persistence failed
- **WHEN** the user retries in the same project after a ticket was written but its receipt failed
- **THEN** the server SHALL recover the existing ticket, write the missing receipt and return HTTP 200 after matching the ticket to the originating draft message in the original project
- **AND** it SHALL broadcast ticket creation without inserting a second ticket

#### Scenario: A mission is repinned after the ticket is saved
- **WHEN** a draft’s publication was recorded in one project and the mission is repinned before replay in a different project
- **THEN** the server SHALL refuse replay there with HTTP 409 and `draft_project_changed`, even if the message receipt was never written
- **AND** it SHALL create no ticket in the second project
- **AND** a retry after repinning to the original project SHALL be able to recover the existing ticket and receipt

#### Scenario: A marked ticket is missing after its number was allocated
- **WHEN** a draft has a publication record but no receipt or saved ticket with the same originating draft message, and the original store has already allocated the recorded ticket number
- **THEN** the server SHALL return HTTP 409 with `draft_superseded` and create no replacement

# Mission spec framing delta

## ADDED Requirements

### Requirement: Create a mission spec from its draft card

The mission conversation SHALL offer Create on the latest committed assistant message’s titled, non-inherited spec draft when the conversation is pinned to a project, unarchived, and settled. Create SHALL appear at the right edge of the card footer. One click SHALL submit publication without a further confirmation or chat turn.

#### Scenario: Create appears on the settled draft
- **WHEN** the current mission draft is eligible for publication
- **THEN** the card SHALL show Create at the right edge of its footer

#### Scenario: Superseded or streaming draft
- **WHEN** another assistant message supersedes the draft, a turn is in flight, or the draft is still being streamed
- **THEN** the draft SHALL offer no active Create action

#### Scenario: Eligibility follows the assistant transcript
- **WHEN** a user message follows the newest settled assistant draft without an assistant response in flight
- **THEN** the draft SHALL remain eligible for Create
- **AND** a later settled assistant draft SHALL take over eligibility

#### Scenario: A settled draft has inline closing backticks
- **WHEN** a valid titled draft ends with closing backticks on the same line as the settled JSON, with or without a valid trailing options block
- **THEN** the card SHALL display the draft and offer Create when otherwise eligible

#### Scenario: Publication in progress
- **WHEN** the user presses Create
- **THEN** the action SHALL show Creating and be disabled while the request is in flight
- **AND** an additional press SHALL submit no second request

#### Scenario: Publication succeeds
- **WHEN** the server returns the created Backlog ticket
- **THEN** the draft card SHALL show its spec number in a created state and replace the Create action
- **AND** reloading the conversation with its creation receipt SHALL restore that state

#### Scenario: Framing is incomplete
- **WHEN** the server refuses creation with `intent_incomplete`
- **THEN** the draft SHALL show an inline warning that the Intent is incomplete
- **AND** the draft SHALL remain available for retry

#### Scenario: Publication request fails
- **WHEN** the publication request fails for another reason
- **THEN** the draft SHALL show a retryable creation error and retain the draft content

### Requirement: Decide whether to assign a created mission spec

After creation, when mission rail cards are enabled, the mission SHALL show a separate Assign and Discard card in the project where the spec was created. The first saved decision SHALL be retained on the draft message and restored with the conversation.

#### Scenario: Compact follow-up layout
- **WHEN** the post-creation offer is visible
- **THEN** the separate card SHALL sit on the right and size to its content within the available width
- **AND** the card SHALL use the rail-card border and accent treatment
- **AND** the question and Assign and Discard controls SHALL align to the right in a row that wraps as space requires

#### Scenario: Discard the offer
- **WHEN** the user presses Discard and the decision is saved
- **THEN** the follow-up card SHALL disappear and the created spec SHALL remain
- **AND** the follow-up SHALL stay hidden after reload

#### Scenario: Assign the spec
- **WHEN** the user presses Assign and the decision is saved
- **THEN** the existing rail launch card SHALL appear with the new spec selected and the draft’s explicit repository IDs carried into the proposal
- **AND** Assign SHALL leave the rail unmodified and unlaunched until the user presses Play on the rail card
- **AND** reloading the conversation with Assign saved SHALL restore the rail card when it is still eligible

#### Scenario: The draft explicitly selects an additional repository
- **WHEN** Assign opens the rail launch card for a draft that explicitly includes a project repository beyond the saved ticket’s minimum scope
- **THEN** the launch card SHALL also preselect the repository from the draft

#### Scenario: Save a follow-up decision
- **WHEN** Assign or Discard is submitted
- **THEN** both controls SHALL be disabled while the request is in flight
- **AND** a conflicting decision SHALL restore the decision already stored on that message
- **AND** a failure without a stored decision SHALL leave the choice retryable

#### Scenario: Mission rail cards are disabled
- **WHEN** the server disables mission rail cards
- **THEN** the conversation response SHALL report the setting, and the draft SHALL still support Create and show its created state
- **AND** the client SHALL hide the follow-up and any rail launch card derived from a saved Assign decision
- **AND** the server SHALL refuse an Assign decision with HTTP 403 and `mission_rail_cards_disabled`

#### Scenario: Keep decisions bound to the creation receipt
- **WHEN** a caller attempts to set the creation receipt via the message intent patch
- **THEN** the server SHALL reject it

#### Scenario: Refuse an ineligible follow-up
- **WHEN** a follow-up decision references the wrong conversation, has no creation receipt, or targets a mission repinned away from the receipt’s project
- **THEN** the server SHALL refuse to persist it

### Requirement: Direct the operator to card creation

When a mission spec is ready, the operator guidance SHALL direct the user to Create on the rendered draft. It SHALL retain the existing `commit_draft` tool path for an explicit chat request to save the draft.

#### Scenario: A draft is ready to save
- **WHEN** the operator presents the final spec draft
- **THEN** the operator prompt and the embedded refinement guidance SHALL point the user to the card’s Create action
- **AND** the embedded refinement guidance SHALL describe Assign as opening rail configuration that still requires Play

#### Scenario: An embedded draft has an agreed repository scope
- **WHEN** the embedded operator emits the draft or revises it after repository scope has been agreed
- **THEN** the operator prompt and the embedded draft protocol SHALL instruct the operator to include the agreed `repositoryIds` in every full snapshot
- **AND** the guide SHALL specify the selected project repository IDs as a JSON array of strings

#### Scenario: The user asks the operator to save in chat
- **WHEN** the user expressly asks the operator to save the draft in chat
- **THEN** the guidance SHALL use the tool commit without an Explore `conversationId` or `draftTicketId`
- **AND** Contract Layer enrichment SHALL remain the default on tool commits, with the explicit user opt-out

### Requirement: Offer spec creation and assignment in external MCP chat

The external MCP guides SHALL describe a text-based refinement flow using the existing creation and rail tools for their respective MCP versions.

#### Scenario: An external draft is ready
- **WHEN** an external MCP agent has a complete draft
- **THEN** the guidance SHALL have it show the draft in readable Markdown and offer Create spec or Keep editing in the user's language
- **AND** it SHALL wait for approval of the current draft before calling `commit_draft` on MCP v1 or `specrails_specs(create, mode:"draft")` on MCP v2 with the agreed repository scope
- **AND** if the person requests edits, the guidance SHALL have the agent show the revision and ask again

#### Scenario: The external draft is saved
- **WHEN** the creation tool succeeds
- **THEN** the guidance SHALL have the agent report the saved spec and offer Assign or Discard in text
- **AND** Assign SHALL prepare a rail proposal for the saved spec and its repository scope, listing available rails and showing the proposed configuration
- **AND** the guidance SHALL require separate launch confirmation before rail changes or launch, using the existing preview and confirmation protocol in v2
- **AND** Discard SHALL close the offer and retain the saved spec in Backlog

#### Scenario: External creation fails
- **WHEN** the creation tool fails
- **THEN** the guidance SHALL have the agent report the error and keep the draft available for retry
- **AND** it SHALL offer Assign only after a successful creation

## MODIFIED Requirements

### Requirement: Persisting an agent-authored spec requires an answered frame

First-party `specrails_specs(commit_draft)` and mission draft Create SHALL use the conversation’s framing gate. While framing is enabled, the conversation SHALL supply an unconsumed `intent-draft` or valid legacy `problem-frame` followed by a user reply. Tool refusals SHALL retain their existing tier-refusal shape and state the missing artifact and next action. Refusals SHALL create no ticket, write no partial spec, and trigger no Contract Layer enrichment.

#### Scenario: Commit without any frame is refused

- **WHEN** the first-party agent calls `commit_draft` in a conversation that contains no valid frame or intent
- **THEN** the call SHALL be refused with a message naming the missing framing artifact
- **AND** no ticket SHALL be created

#### Scenario: Commit with an unanswered frame is refused

- **WHEN** the agent emits a frame or intent and calls `commit_draft` before any user message follows it
- **THEN** the call SHALL be refused
- **AND** no ticket SHALL be created

#### Scenario: Commit after an answered frame succeeds

- **WHEN** a frame or intent was emitted, at least one user message followed it, and the agent then calls `commit_draft`
- **THEN** the call SHALL proceed through the existing tool commit
- **AND** Contract Layer enrichment SHALL run according to its existing default and opt-out

#### Scenario: A user reply that disagrees still satisfies the gate

- **WHEN** the user's message following a frame rejects or corrects the agent's framing
- **THEN** the gate SHALL treat the frame as answered
- **AND** the agent SHALL emit a corrected frame rather than persist the spec

#### Scenario: Create uses saved framing

- **WHEN** the user invokes mission draft Create without satisfying the framing gate, including when the request body supplies an intent of its own
- **THEN** the server SHALL return HTTP 409 with code `intent_incomplete`
- **AND** no ticket or creation receipt SHALL be written

#### Scenario: An answered Intent is saved with the spec

- **WHEN** an eligible mission draft is created with an answered `intent-draft`
- **THEN** the server SHALL attach the answered Intent derived from the conversation

#### Scenario: The user waived framing
- **WHEN** the conversation carries an explicit user framing waiver
- **THEN** an otherwise eligible mission draft SHALL be publishable without an answered Intent

### Requirement: One frame authorises one spec

While framing is on, a frame SHALL authorise one successful spec creation in its conversation, whether via `commit_draft` or mission draft Create. A new spec SHALL require framing emitted and answered after the most recent commit. A commit clears both answered and pending framing from before that boundary. For mission publication, a saved ticket SHALL consume its original frame even if the message receipt fails, and receipt recovery SHALL leave later framing available.

#### Scenario: A second spec in one conversation needs its own frame

- **WHEN** a spec has been persisted in a conversation and the agent attempts a second `commit_draft` without a new frame
- **THEN** the second call SHALL be refused
- **AND** the refusal SHALL name the missing frame for the new spec

#### Scenario: A saved mission draft consumes the frame

- **WHEN** the user creates a mission draft and then tries to create a different draft in the same conversation without fresh framing
- **THEN** the second creation SHALL be refused with `intent_incomplete`
- **AND** replaying the already-created draft SHALL return its existing ticket ID

#### Scenario: Replying to a pre-commit frame cannot authorise the next spec
- **WHEN** a mission spec is created using an answered frame while another frame is pending, and the user replies to that older pending frame after creation
- **THEN** attempting to create the next draft SHALL return HTTP 409 with `intent_incomplete`
- **AND** the refusal SHALL create no ticket or creation receipt and emit no creation broadcast
- **AND** once a fresh frame is emitted and answered after the commit, an eligible revised draft SHALL be publishable using the fresh Intent

#### Scenario: Ticket saved but receipt failed
- **WHEN** the ticket write succeeds and recording the message receipt fails
- **THEN** attempting to publish a different draft without fresh framing SHALL return `intent_incomplete`
- **AND** recovering the first draft’s receipt after a new frame is answered SHALL leave the new frame available to publish a later draft

#### Scenario: Ticket write fails
- **WHEN** the ticket write throws before the ticket is stored
- **THEN** the server SHALL release that publication’s frame consumption record
- **AND** the same answered frame SHALL remain available for an eligible retry or a revised draft

#### Scenario: Reconcile an interrupted ticket write
- **WHEN** an interruption leaves a mission publication reservation and the ticket number is still unallocated or belongs to a different originating draft
- **THEN** the reservation SHALL release its frame for a later eligible draft
- **AND** if the number now belongs to another ticket, replay of the original draft SHALL be refused instead of treating that ticket as its publication

### Requirement: The gate applies only to first-party in-app calls

The framing precondition SHALL apply to mission draft Create and to tool commits carrying a first-party agent capability. External MCP clients SHALL continue to use their existing draft creation tools without evaluating Desktop mission framing.

#### Scenario: An external MCP client is unaffected

- **WHEN** an external MCP client calls `commit_draft`
- **THEN** the framing precondition SHALL NOT be evaluated
- **AND** the call SHALL use the existing external tool behavior

#### Scenario: The user creates a draft from the mission card

- **WHEN** an eligible mission draft is submitted for fresh publication
- **THEN** the app SHALL evaluate framing from the mission that owns the saved draft

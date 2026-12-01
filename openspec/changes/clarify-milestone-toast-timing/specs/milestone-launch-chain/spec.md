## MODIFIED Requirements

### Requirement: Unified milestone notification content
The five existing milestone toasts SHALL share a localized title containing the available project name, milestone label and event text. Rail launches and checkpoints SHALL add a secondary status; delivery and completion SHALL add their status with the available total elapsed time; a pause SHALL add no secondary status, because its title already says it is paused and why. Rail launches and checkpoints SHALL retain rail k of n; pauses SHALL retain their reason; delivery SHALL retain review-count context. Project names SHALL resolve client-side by message projectId from the existing project list.

#### Scenario: Rail launch identifies its project
- **WHEN** rail 4 of 8 launches for project specrails and milestone M1, 38 minutes after the chain began
- **THEN** the title reads the localized equivalent of “specrails · M1 — rail 4 of 8 launched” and the description reads “Running”, without an elapsed time

#### Scenario: Checkpoint shares the layout
- **WHEN** rail 1 of 3 delivers and the chain waits for approval
- **THEN** the title contains project, M1 and the rail 1 of 3 checkpoint prompt, and the description contains the awaiting-approval status without an elapsed time

#### Scenario: Pause says what is next, not how long
- **WHEN** a chain paused two days ago for a known reason
- **THEN** the title contains its project, milestone and localized pause reason, and the secondary line carries no status and no elapsed time, only the next step when one is known

#### Scenario: Delivery is distinct from completion
- **WHEN** a milestone becomes delivered with eight specs on review
- **THEN** its title identifies project, milestone and eight specs waiting for review, and its secondary status says delivered/awaiting review with the total time rather than completed

#### Scenario: Completion shares the layout
- **WHEN** every milestone spec is merged and the existing completion event arrives
- **THEN** the title identifies project, milestone and completion, and its secondary line uses the localized “Completed in” wording when elapsed is available

### Requirement: Static total milestone elapsed time
Elapsed SHALL appear only on delivered and completed toasts. It SHALL be static at toast creation, measured from chain creation to the associated snapshot updatedAt (waiting and paused periods included), never to receipt time. Running, checkpoint and paused toasts SHALL show no elapsed time. Durations SHALL clamp below zero and truncate to seconds below 60 seconds, minutes below 60 minutes, and hours with zero-padded minutes thereafter. No live ticker SHALL be introduced.

#### Scenario: Compact duration boundaries
- **WHEN** elapsed is respectively 45 seconds, 38 minutes, 60 minutes and 125 minutes
- **THEN** the durations are respectively 45s, 38m, 1h 00m and 2h 05m

#### Scenario: Terminal elapsed ignores late receipt
- **WHEN** a chain starts at 10:00, its associated end snapshot says 12:05 and the delivered or completion toast is built at 13:00
- **THEN** its elapsed is 2h 05m and remains unchanged while the toast is visible

#### Scenario: Future start clamps
- **WHEN** the start is later than the associated end timestamp
- **THEN** elapsed renders as 0s rather than a negative value

#### Scenario: In-progress events carry no time
- **WHEN** a running, checkpoint or paused toast is built 48 hours after the chain started
- **THEN** it shows no elapsed time

#### Scenario: Completion uses preceding progress
- **WHEN** a project-scoped progress message includes a chain and is followed by a completion event without a chain
- **THEN** the completion toast uses timing associated with that project's milestone, including when no chain-change message was observed

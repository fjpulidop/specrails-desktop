## ADDED Requirements

### Requirement: The person's instructions reach the mission agent
The app SHALL let the person save free-text instructions for the mission agent (at most 8,000 characters) and SHALL deliver them on every mission turn after the operator core, under a fixed preamble stating that they never relax the core rules, the permission ladder or confirmations.

#### Scenario: Instructions saved
- **WHEN** the person saves instructions in Settings
- **THEN** the next mission turn's operator prompt ends with those instructions under the preamble

#### Scenario: Every provider
- **WHEN** the mission runs on a provider that reads its instructions from the cwd file
- **THEN** that file carries the same prompt, instructions included

#### Scenario: Empty instructions
- **WHEN** the instructions are empty
- **THEN** the operator prompt is byte-identical to the prompt without the setting

#### Scenario: Too long
- **WHEN** the person submits more than 8,000 characters
- **THEN** the setting is rejected and the stored instructions stay unchanged

#### Scenario: Intent sessions
- **WHEN** a turn runs inside an Intent session
- **THEN** the Intent prompt is used unchanged

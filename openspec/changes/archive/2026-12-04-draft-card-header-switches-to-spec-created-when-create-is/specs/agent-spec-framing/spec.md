# Spec Delta

## ADDED Requirements

### Requirement: Draft card header reflects draft or created state
The spec draft card header SHALL show the localized "Spec draft" label while the card has no created ticket, and the localized "Spec #N created" label with the ticket number once it has one. The created state SHALL NOT be repeated in the card footer.

#### Scenario: Card still a draft
- **WHEN** the card has no created ticket
- **THEN** the header SHALL read "Spec draft"

#### Scenario: Created with the Create button
- **WHEN** the card receives a created ticket number after Create succeeds
- **THEN** the header SHALL read "Spec #N created" and no longer "Spec draft"
- **AND** the text "Spec #N created" SHALL appear exactly once on the card
- **AND** the footer and its Create action SHALL NOT be shown

#### Scenario: Created text is localized
- **WHEN** the created header is rendered
- **THEN** its text SHALL come from the localized `specDraft.created` translation with the ticket number, not hardcoded text

#### Scenario: Follow-up card remains
- **WHEN** the card is in the created state
- **THEN** the separate Assign/Discard follow-up card SHALL still be shown and usable

## ADDED Requirements

### Requirement: Intent cards follow the app language
Every mission turn SHALL state the app language: the language the app sends with the turn, else the MCP session language, else the app's `ui_language`. The operator SHALL write intent-draft cards in that language and keep spec content in English.

#### Scenario: Spanish app
- **WHEN** the app's language is Spanish and the person describes work in a mission
- **THEN** the turn says `App language: Spanish (es)`, and the intent card's texts are in Spanish

#### Scenario: Unknown language
- **WHEN** no supported language is sent and the app has none set
- **THEN** the turn states no app language

### Requirement: Specs keep an English intent
A settled intent card in a language other than English SHALL carry an English copy of its title and intent. Only a settled card's copy is kept. The spec committed from it, the Intent session started from it, and its `intent.md` SHALL use the English copy, while the mission card and the Explore confirmation keep the person's language.

#### Scenario: Delegate
- **WHEN** the person settles a Spanish intent card that carries an English copy and the agent commits the spec
- **THEN** the spec's intent is the English copy

#### Scenario: Explore
- **WHEN** the person starts Explore from that card, in the app or through MCP
- **THEN** the confirmation shows the Spanish idea, and the Intent starts with the English title and intent

#### Scenario: No copy
- **WHEN** a settled card carries no English copy
- **THEN** the card's own intent is used, as before

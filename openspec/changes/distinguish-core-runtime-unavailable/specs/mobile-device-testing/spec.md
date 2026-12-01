## ADDED Requirements

### Requirement: Core could not be loaded
When Test in Mobile Device cannot start because Specrails could not load its Core runtime, the refusal SHALL say that Core could not be loaded, SHALL carry the reason, and SHALL NOT ask for a Core update. A Core that loads and cannot run host tasks SHALL keep the refusal that asks for a Core update. This applies to the start form, the start request and the agent's `mobile_test` action.

#### Scenario: Start refused because Core did not load
- **WHEN** a person or an agent starts Test in Mobile Device and the Core runtime cannot be loaded
- **THEN** nothing starts and the refusal has the code `core_unavailable` and a message with the reason, which says that updating Core does not fix it

#### Scenario: Start refused because Core is too old
- **WHEN** a person or an agent starts Test in Mobile Device and the loaded Core does not run host tasks
- **THEN** nothing starts and the refusal has the code `engine_unsupported` and asks for a Core update

#### Scenario: The start form says why before a start
- **WHEN** the start form opens and the Core runtime cannot be loaded
- **THEN** the form shows that Core could not be loaded, with the reason, and Start is disabled

#### Scenario: No offer on a delivery
- **WHEN** a delivery with a mobile app is ready and the Core runtime cannot be loaded
- **THEN** the mission gets no offer to test on a device

#### Scenario: The failure is in the log
- **WHEN** the Core runtime cannot be loaded for the same reason several times in one run of the server
- **THEN** the server log has that reason once

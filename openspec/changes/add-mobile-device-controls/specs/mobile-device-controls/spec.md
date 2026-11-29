## ADDED Requirements

### Requirement: Device controls
Specrails SHALL act on the simulator or emulator of a launched run: set a location, move along a route, clear it
(iOS), open a link in the app, send a push notification (iOS), grant, deny or reset a permission, set the appearance,
answer biometrics (recognized, not recognized; enroll on iOS) and take the device offline (Android). Each request SHALL
be validated before anything runs and every Android shell argument SHALL be quoted. What a platform cannot do SHALL be
refused with a stable code and the reason, never simulated. Each action SHALL be a marker in the device's app log. A
run of another project SHALL not be found.

#### Scenario: Location on iOS
- **WHEN** a location is set on a run's iOS Simulator
- **THEN** `simctl location set` runs with it and the app's log shows the marker

#### Scenario: Undeclared Android permission
- **WHEN** a permission is granted that the app does not declare in its manifest
- **THEN** the result names the permissions it does not declare, and fails when it declares none

#### Scenario: What the platform cannot do
- **WHEN** a push is asked for on Android, or offline on an iOS Simulator
- **THEN** it is refused with its code and the way to do it instead

### Requirement: Device controls dialog
The launched run's card SHALL open a dialog with the controls of its device (per device on a both-platform run),
showing instead of a control the reason it is not available, and the result of each action in the person's language.

#### Scenario: Unsupported control
- **WHEN** the dialog shows an Android device
- **THEN** the push section says why instead of a Send button

### Requirement: Agents control the device
Agents SHALL use the controls through `mobile_device` (in-app and external MCP), and the guides SHALL ask them to use
them to reproduce what the person describes and to check each path of a change.

#### Scenario: Agent reproduces a case
- **WHEN** an agent needs the app in another city or with a permission denied
- **THEN** it sets it with `mobile_device` and checks the screen or the log

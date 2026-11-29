## ADDED Requirements

### Requirement: Live reload
Specrails SHALL follow each app a run launches on a device until another run takes that device, and SHALL apply the
working copy's current code to it on request without a new run: React Native and Expo through Metro (Fast Refresh
applies saved files by itself), Flutter by hot reload through `flutter attach` to the debug app (hot restart on
request), native apps by an incremental build, reinstall and relaunch on the same device. For Flutter, every saved
`.dart` file under `lib/` SHALL be hot reloaded by itself. A reload that fails SHALL say why, with the compile errors
(file:line) when there are any; a Flutter app SHALL keep running its previous code. Each reload SHALL be a marker in
the device's app log. A run of another project SHALL not be found, and a device a newer run took SHALL be refused.

#### Scenario: Flutter save
- **WHEN** a Dart file under `lib/` of the run's working copy is saved while the app runs
- **THEN** the app is hot reloaded and the run's card shows it with its time

#### Scenario: Compile error
- **WHEN** the saved code does not compile
- **THEN** the reload fails with the file:line of each error and the app keeps the previous code

#### Scenario: Native app
- **WHEN** a reload is asked for a native iOS or Android app
- **THEN** it is built incrementally, reinstalled and relaunched on the same device

#### Scenario: Superseded
- **WHEN** a reload names a run whose device a newer run took
- **THEN** it is refused, naming the newer run as the one to reload

### Requirement: Live reload card
The launched run's card SHALL show, per followed device, the reload mode, whether saved files apply by themselves, the
last reload (its time, or its errors) and an action to apply the changes (and, for Flutter, a hot restart), updated
live.

#### Scenario: Failed reload on the card
- **WHEN** a reload fails to compile
- **THEN** the card shows the failure and the compile errors

### Requirement: Agents reload
Agents SHALL apply their edits to the running app with `mobile_reload` (in-app and external MCP), and the guides SHALL
ask them to reload instead of starting a new run while they iterate.

#### Scenario: Agent iterates
- **WHEN** an agent changed the code of an app its run has on a device
- **THEN** it reloads, fixes the errors a failed reload names, and checks the screen or the log

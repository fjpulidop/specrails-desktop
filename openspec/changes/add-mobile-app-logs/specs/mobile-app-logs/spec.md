## ADDED Requirements

### Requirement: App log capture
A Test in Mobile Device run SHALL record the launched app's log from just before launch while the app's device stays up, at most 4 hours, until another run on that device supersedes it. iOS SHALL capture the unified log of the app's executable, leaving out debug messages of Apple's own subsystems; Android SHALL capture `logcat` of the app's uid. Sessions SHALL be kept 7 days and SHALL only be readable through the project that owns them.

#### Scenario: Launch logs
- **WHEN** a run installs and launches the app
- **THEN** the run's device row names a log session whose first entries include the app's launch

#### Scenario: Relaunch
- **WHEN** the app is closed and opened again, by a person or a flow
- **THEN** the same session continues, with markers for the close and the new start

#### Scenario: Another project's session
- **WHEN** a request names a log session of another project
- **THEN** it is refused as not found

### Requirement: Crash records
The capture SHALL follow the app's process. When it ends with a crash, the session SHALL record the crash: on iOS from the simulator's crash report (exception, reason, the crashing thread's frames with the app's own marked), on Android from the `FATAL EXCEPTION` block (exception and stack). A process that ends without a crash SHALL be a "closed" marker.

#### Scenario: Crash after launch
- **WHEN** the app crashes after it was launched
- **THEN** the session shows a crash with its title, reason and frames, and a crash marker in the log

### Requirement: Log explorer
The run's card SHALL open a log explorer per device: a live tail that follows new entries until the person scrolls away, level filters with counts, a scope of the app's own entries or the whole process, text or regular-expression search with highlighted matches, a tag filter, a crash banner that jumps to the crash, expandable entries with copy and "show in context", lifecycle markers, copy of the visible entries and a download of the session. It SHALL stay responsive with 100,000 entries.

#### Scenario: Find an error
- **WHEN** the person selects only errors and types part of a message
- **THEN** only matching error entries show, with the match highlighted, and the counts say how many are hidden

#### Scenario: Context of an entry
- **WHEN** the person asks for the context of a filtered entry
- **THEN** the filters clear and the list shows that entry, highlighted, among its neighbours

### Requirement: Agents read the log
`mobile_logs` SHALL return a session's status, counts per level, its crash and its errors grouped by message by default, and SHALL page through entries filtered by level, scope, text and time. The mission guides SHALL tell the agent to read the log after launching the app and when the person reports a problem.

#### Scenario: Agent checks a launch
- **WHEN** the agent asks for the logs of its last run without arguments
- **THEN** it gets the counts, the crash if any and the grouped errors and warnings, with how to page further

### Requirement: Flow log excerpt
A flow run on a device with a live log session SHALL add start and end markers to it, and a failed flow's result SHALL carry the errors and warnings logged while it ran (at most 20).

#### Scenario: Failed flow
- **WHEN** a flow fails while the app logs an error
- **THEN** the flow's result names that error

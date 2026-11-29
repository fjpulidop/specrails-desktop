## ADDED Requirements

### Requirement: Console capture
For a live iOS app log, Specrails SHALL relaunch the app on request with its stdout and stderr written into the
session, unbuffered, so `print()` output appears live as entries of the app's process. NSLog's stderr echo SHALL be
left out. Relaunches Specrails makes afterwards SHALL keep capturing. Only a live session of the requesting project
SHALL be captured; on Android it SHALL say System.out is already in the log.

#### Scenario: print() appears
- **WHEN** the person captures print() and the app prints a line
- **THEN** the line appears in the app's log as a stdout entry within a second

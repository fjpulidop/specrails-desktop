## ADDED Requirements

### Requirement: Run app tests
Specrails SHALL run a mobile project's own test suites in a mission's working copy: XCTest on an iOS simulator,
Gradle unit tests and, with a device, instrumented tests, `flutter test` and Flutter integration tests on a device,
and Jest when the project uses it. A suite the project does not have SHALL NOT be planned. Scope `unit` SHALL leave out
every suite that needs a device. Each suite SHALL be an observed process of the mission with its live output.

#### Scenario: Native project
- **WHEN** tests run for a project with an Xcode app and a Gradle app with `src/test` and `src/androidTest`
- **THEN** XCTest runs on a simulator, Gradle unit tests run, and instrumented tests run on an emulator

#### Scenario: Unit only
- **WHEN** tests run with scope `unit`
- **THEN** no simulator or emulator is started and only suites without a device run

#### Scenario: Conversation of another project
- **WHEN** a run names a mission that is not pinned to the project
- **THEN** it is refused

### Requirement: Test results
Each suite's result SHALL carry its status, counts (total, passed, failed, skipped), duration and failures with test
name, message and, when the report gives one, the file and line in the project's own code (not a test framework's).
A suite that could not run SHALL be an error with its reason. Runs SHALL be stored per project; a run interrupted by a
restart SHALL settle as error. The mission SHALL show the run as a card updated while it runs, with re-run.

#### Scenario: Failing XCTest
- **WHEN** an XCTest assertion fails
- **THEN** the card shows the suite as failed with the test, its message and `File.swift:line`

#### Scenario: Restart mid-run
- **WHEN** the server restarts while tests run
- **THEN** the run reads as error, not running

### Requirement: Agents run tests
Agents SHALL start a run (`mobile_tests`) and read it (`mobile_status` in-app, `mobile_tests_status` external), with
failures named by file and line. The guides SHALL ask the agent to run the tests after changing a mobile app and fix
what fails.

#### Scenario: Agent reads failures
- **WHEN** an agent reads a finished run with failures
- **THEN** it gets each failing suite with its failures' test, message, file and line

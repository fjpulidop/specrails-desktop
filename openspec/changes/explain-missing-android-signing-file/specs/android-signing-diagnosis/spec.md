## ADDED Requirements

### Requirement: Missing signing file
When an Android build stops because the keystore of a signing config is not found, Specrails SHALL say which properties file the project's build script reads for it, where the file goes, which keys it reads and where the project documents it, and SHALL NOT print any value of that file. When the project names no such file, the general explanation SHALL stay.

#### Scenario: File absent
- **WHEN** the build script reads the debug keystore path from `keystore.properties` and the working copy has no such file
- **THEN** the failure names the file, its place, the keys and the README line that mentions it

#### Scenario: Keystore absent
- **WHEN** the properties file exists and the keystore it points to does not
- **THEN** the failure says that the file points to a keystore that is not on this Mac, without the path's value

#### Scenario: Nothing found
- **WHEN** the build script names no properties file for the signing config
- **THEN** the failure keeps the general explanation and no setup is offered

### Requirement: Guided signing setup
The person SHALL be able to configure the missing signing file from the failed run: Specrails checks the keystore and writes the properties file the build reads, only when git ignores the file and it does not exist. The values SHALL NOT be logged, stored or sent to a model.

#### Scenario: Valid keystore
- **WHEN** the person gives a keystore that opens with the password and has the alias
- **THEN** the properties file is written with mode 0600 in the checkout and in the run's working copy

#### Scenario: Wrong password or alias
- **WHEN** the keystore does not open or lacks the alias
- **THEN** nothing is written and the answer says which, without any value

#### Scenario: File not ignored or present
- **WHEN** git does not ignore the properties file, or it already exists
- **THEN** nothing is written and the answer says why

### Requirement: Temporary signing key
The person SHALL be able to run the debug build signed with a temporary key Specrails makes outside the repository. It SHALL be used only for a run where the person chose it, never by an agent's request, and the run SHALL say that the app is signed with a temporary key.

#### Scenario: Chosen for a run
- **WHEN** the person starts a run with the temporary key
- **THEN** the debug build is signed with a keystore under Specrails' build folder, nothing is written in the working copy, and the run's summary says so

#### Scenario: Not chosen
- **WHEN** a run is started without that choice, or by an agent
- **THEN** the project's own signing is used

### Requirement: Signing in other working copies
A run that builds a working copy other than the checkout SHALL get the checkout's signing file when it lacks it and git ignores it there.

#### Scenario: Worktree without the file
- **WHEN** the checkout has the signing file and the run's worktree does not
- **THEN** the file is copied to the worktree before the build

### Requirement: Choices that can work
The AI analysis of a run stopped by a missing signing file SHALL NOT offer a model change.

#### Scenario: Analysis of a signing failure
- **WHEN** a mobile test run failed on the signing file
- **THEN** its analysis offers no "stronger model" choice

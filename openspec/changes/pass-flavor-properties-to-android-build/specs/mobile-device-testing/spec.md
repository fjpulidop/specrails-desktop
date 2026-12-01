## ADDED Requirements

### Requirement: Flavor properties reach the build
When Test in Mobile Device builds one flavor of an Android Gradle app whose working copy has `properties/<flavor>.properties` tracked by git, Specrails SHALL pass that file's keys to the build as Gradle project properties without changing the project's files, SHALL keep a property the build already defines, and SHALL log the file and the number of keys but no value.

#### Scenario: Tracked file
- **WHEN** the build assembles the `store` variant and `properties/store.properties` is tracked
- **THEN** the build runs with an init script that sets its keys as project properties, and the log names the file

#### Scenario: Not tracked or absent
- **WHEN** the file does not exist or git does not track it
- **THEN** the build runs as before

#### Scenario: Already defined
- **WHEN** a key of the file is already a project property
- **THEN** the build keeps the value it had

### Requirement: Gradle properties setting
A project with a Gradle Android app SHALL offer a setting that chooses the properties file passed to Test in Mobile Device builds: automatic (the flavor's tracked file), a file of the repository the person names, or none. The setting SHALL NOT be offered for a project without a Gradle Android app.

#### Scenario: Gradle project
- **WHEN** the person opens the settings of a project with a Gradle Android app
- **THEN** the setting is shown with what Automatic finds now

#### Scenario: Not a Gradle project
- **WHEN** the project has no Gradle Android app
- **THEN** the setting is not shown

#### Scenario: Named file
- **WHEN** the person names a properties file of the repository
- **THEN** builds pass that file, and a file outside the repository is refused

#### Scenario: None
- **WHEN** the person chooses none
- **THEN** builds pass no properties file

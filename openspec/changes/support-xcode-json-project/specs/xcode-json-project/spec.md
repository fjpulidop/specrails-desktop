## ADDED Requirements

### Requirement: JSON project detection
Specrails SHALL detect an iOS app whose Xcode project is stored as `project.xcproj` (the JSON format of Xcode 27) when the `.xcodeproj` has no `project.pbxproj`: a target of product type `application` whose build settings, the project's, or an `.xcconfig` file of the project say it is built for iOS. A `.xcodeproj` with both files SHALL be read from `project.pbxproj`.

#### Scenario: App stored as JSON
- **WHEN** a repository has `App.xcodeproj/project.xcproj` with an application target and an iOS build setting, and no `project.pbxproj`
- **THEN** the repository has an iOS app to build

#### Scenario: Not an app
- **WHEN** a `project.xcproj` has only frameworks, tests or extensions, or its application builds for macOS
- **THEN** the repository has no iOS app from that project, and the reason says which

#### Scenario: File that cannot be read
- **WHEN** a `project.xcproj` is not the JSON Xcode writes
- **THEN** the reason says that the file could not be read, and does not say that the project has no app

#### Scenario: No project file
- **WHEN** a `.xcodeproj` has neither `project.pbxproj` nor `project.xcproj`
- **THEN** the reason names both files and what the folder has

### Requirement: JSON project build
Specrails SHALL build an iOS app stored as `project.xcproj` with the checks it makes for `project.pbxproj`: the scheme is remembered until the project file changes, the application targets give the scheme when Xcode lists none, and a merge that left conflict markers in the project file stops the build with the lines.

#### Scenario: Scheme from the application target
- **WHEN** Xcode lists no scheme for a project stored as `project.xcproj`
- **THEN** the application target named like the project is built

#### Scenario: Merge conflict in the JSON project
- **WHEN** `project.xcproj` has unresolved merge conflict markers
- **THEN** the build fails before `xcodebuild` runs and says the file and the lines

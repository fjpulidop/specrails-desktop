## ADDED Requirements

### Requirement: iOS detection
Specrails SHALL detect an iOS app in any Xcode project with an application target for iOS, whatever the size of
its project file. Any of these SHALL mark the target as iOS: `SDKROOT = iphoneos`, an iOS deployment target or
device family, or an `.xcconfig` with those settings. When no iOS app is found, the message SHALL name each Xcode
project and what it lacks.

#### Scenario: Large modular project
- **WHEN** a 1.3 MB `project.pbxproj` sets `SDKROOT` in an `.xcconfig`
- **THEN** the app is found and built

#### Scenario: Project file missing
- **WHEN** `Shop.xcodeproj` has no `project.pbxproj`
- **THEN** the message says so, lists what the folder has, and says to restore the file from git

### Requirement: Shell environment for builds
Mobile builds and tests SHALL get the person's shell environment for the variables the server lacks. The
server's own values SHALL win.

#### Scenario: Keystore path in the shell profile
- **WHEN** `~/.zshrc` exports the debug keystore path and Specrails was opened from the Finder
- **THEN** Gradle reads the path and signs the debug build

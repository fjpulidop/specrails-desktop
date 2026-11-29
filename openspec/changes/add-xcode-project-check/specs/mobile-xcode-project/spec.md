## ADDED Requirements

### Requirement: Project file check
Before building an iOS app or running its XCTest, Specrails SHALL check its Xcode project files for unresolved merge
conflicts and, when one has them, stop with the file, the conflict lines and how to resolve them, without running
xcodebuild.

#### Scenario: Conflicted project file
- **WHEN** `Shop.xcodeproj/project.pbxproj` has a `<<<<<<<` line at line 10
- **THEN** the run fails with "Shop.xcodeproj/project.pbxproj has an unresolved merge conflict (line 10)" and xcodebuild does not run

## ADDED Requirements

### Requirement: Lint checks
The app's checks SHALL include, by default and on their own with scope `lint`, the linters the project set up:
SwiftLint when it has a `.swiftlint.yml`, Android Lint for a native Gradle app, detekt, ktlint and Spotless when its
Gradle build or convention plugins use them, the Dart analyzer for a Flutter app and ESLint when a JavaScript app
depends on it. A linter the project does not apply SHALL be skipped, not failed. Each issue SHALL carry its rule,
message, severity and file:line in the project. Errors SHALL fail the suite; warnings SHALL be listed without failing
it. A missing tool SHALL be an error saying how to install it.

#### Scenario: SwiftLint errors
- **WHEN** SwiftLint reports a `force_try` error
- **THEN** the suite fails and lists it with its file and line, warnings after the errors

#### Scenario: Declared but not applied
- **WHEN** the version catalog declares Spotless but no module applies it
- **THEN** the Spotless suite is skipped with that reason

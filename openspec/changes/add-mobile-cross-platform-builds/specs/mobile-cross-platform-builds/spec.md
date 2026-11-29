## ADDED Requirements

### Requirement: Dependencies before the build
Before building a React Native or Expo app, its JavaScript dependencies SHALL be installed with the package manager its lockfile names when `node_modules` is missing or older than the lockfile, without writing a lockfile the project does not have. Before building an iOS app with a Podfile, `pod install` SHALL run when the installed pods differ from `Podfile.lock`.

#### Scenario: Fresh Intent worktree
- **WHEN** a React Native app is built in a worktree without node_modules or Pods
- **THEN** the build installs both and the app launches

#### Scenario: Pods up to date
- **WHEN** `Pods/Manifest.lock` matches `Podfile.lock`
- **THEN** `pod install` does not run

### Requirement: JavaScript apps run on the device
A React Native app's debug build SHALL carry its bundled JavaScript. A React Native or Expo run SHALL have Metro answering on port 8081 for the app's working copy before the app launches, using a Metro already running there.

#### Scenario: Expo on iOS
- **WHEN** a managed Expo app is launched on an iOS simulator
- **THEN** it shows its first screen, not "No script URL provided"

### Requirement: Expo builds leave the working copy alone
A managed Expo app SHALL be prebuilt and built in a copy outside its working copy; prebuild SHALL run again only when the app config changes or the platform's native folder is missing.

#### Scenario: Working copy after a run
- **WHEN** an Expo app was built and launched
- **THEN** git shows no change in its working copy

### Requirement: Flutter failures say what to do
A Flutter build that fails on the Dart SDK version, a pub workspace or a missing path dependency SHALL say which and how to fix it.

#### Scenario: Newer SDK needed
- **WHEN** the app requires a newer Dart SDK than the installed Flutter has
- **THEN** the run fails naming both versions and `flutter upgrade`

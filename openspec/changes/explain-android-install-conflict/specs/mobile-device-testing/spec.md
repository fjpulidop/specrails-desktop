## ADDED Requirements

### Requirement: Installed app in the way
When an Android device refuses the build because of an app it already has (another owner of a declared permission, or the same app signed with another key), Specrails SHALL name that app, say why it is in the way, and offer the person to uninstall it and run again, stating that its data on the device is lost. Specrails SHALL NOT uninstall an app the person did not approve, and an agent SHALL NOT be able to approve it.

#### Scenario: Refused install
- **WHEN** the install fails with `INSTALL_FAILED_DUPLICATE_PERMISSION` naming the owner package
- **THEN** the run fails with the owner package, the permission and the device named, and the card offers to uninstall that package and run again

#### Scenario: Approved removal
- **WHEN** the person presses "Uninstall and run again" and the new run meets the same refusal
- **THEN** that package is uninstalled from the emulator and the install is tried again

#### Scenario: Not approved
- **WHEN** a run meets the refusal for a package the person did not approve
- **THEN** nothing is uninstalled

#### Scenario: Another package
- **WHEN** "Run again" asks to uninstall a package the failed run did not name
- **THEN** the request is refused

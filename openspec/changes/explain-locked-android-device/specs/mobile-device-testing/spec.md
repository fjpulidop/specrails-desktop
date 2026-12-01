## ADDED Requirements

### Requirement: Locked Android device
When launching the app on an Android emulator fails because no launchable activity resolves and the device has not been unlocked since it booted, Specrails SHALL say that the device is locked and that unlocking it and running again resolves it. Specrails SHALL NOT unlock the device or ask for its credential.

#### Scenario: Locked
- **WHEN** the launch answers "No launchable activity found" and adb reports the user as `RUNNING_LOCKED`
- **THEN** the run fails saying the device is locked and to unlock it and run again

#### Scenario: Open and run again
- **WHEN** the person looks at that failed run
- **THEN** it offers to open the device's window and to run again, and the new run keeps the temporary key and the approved removals of the failed one

#### Scenario: Not locked or unknown
- **WHEN** the device is unlocked, or adb cannot tell
- **THEN** the launch failure keeps its own text

#### Scenario: Another launch failure
- **WHEN** the launch fails for another reason
- **THEN** adb is not asked and the failure keeps its own text

### Requirement: Device held by its window
When a delivery finds its device held by another Tapflow session, Specrails SHALL ask the app to close that device's window, wait a bounded time for the device and continue, and SHALL say what can hold the device when it stays busy.

#### Scenario: Window open
- **WHEN** the device's window is open in Specrails and a run starts on that device
- **THEN** the window is closed and the run installs and launches

#### Scenario: Still busy
- **WHEN** the device stays held after the wait
- **THEN** the run fails naming what can hold it (its window, Tapflow's dashboard, another run)

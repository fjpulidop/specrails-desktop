## ADDED Requirements

### Requirement: Mobile app detection
Specrails SHALL detect the iOS and Android apps a repository builds — native Xcode and Gradle apps, Kotlin Multiplatform, Flutter, React Native and Expo — and SHALL report none for a project without a mobile app.

#### Scenario: Native iOS app
- **WHEN** the repository has an Xcode project with an iOS application target
- **THEN** one iOS app is detected, built from its workspace when one exists

#### Scenario: Cross-platform app
- **WHEN** the repository is a Flutter, React Native or Expo app with both platforms
- **THEN** one iOS and one Android app are detected, and their native folders are not reported again as separate native apps

### Requirement: Platform choice
A project with one mobile platform SHALL be tested on it without asking; a multiplatform project SHALL ask iOS, Android or Both, recommending the platform the change touched (both for shared code) or the person's remembered choice for the project.

#### Scenario: Change in shared code
- **WHEN** a Flutter project's change touches only Dart files
- **THEN** the offer asks the platform and recommends Both

#### Scenario: Remembered choice
- **WHEN** the person chose Android last time for the project
- **THEN** the next offer recommends Android

### Requirement: Build for the simulator
The loop SHALL build a Debug, unsigned, arm64 simulator build with the project's own tools in the run's working copy, and install only a simulator `.app` or an arm64/universal `.apk`. Xcode's output (DerivedData, with Swift package checkouts) SHALL be written outside the working copy, under Specrails' data, one directory per working copy (reused for incremental builds, pruned after a week unused), so build output never becomes part of a loop's or an Intent's change set; a leftover `.specrails/mobile-build/` from earlier builds SHALL be removed from the working copy before the run starts. A run whose loop ends before its build or delivery settled it SHALL be failed with the loop's reason, never left running.

#### Scenario: Swift packages
- **WHEN** an iOS app with Swift package dependencies is built in a loop run whose repository does not ignore `.specrails/`
- **THEN** the run's change set contains no build output and the loop goes on to install the app

#### Scenario: Build fails
- **WHEN** the build command exits non-zero
- **THEN** the run ends failed with the command and the tail of its log, and nothing is installed

### Requirement: Run on a Tapflow device
The loop SHALL upload the build to Tapflow, boot or reuse one device of the platform, install and launch the app, and SHALL always end its device session, also on failure. A simulator `.app` SHALL be zipped without macOS metadata (no `._` entries for extended attributes), which a simulator reads as broken app extensions.

#### Scenario: Tapflow off
- **WHEN** the loop reaches delivery and Tapflow is not running
- **THEN** the run ends with "Turn Tapflow on" as the reason and the build kept

#### Scenario: App launched
- **WHEN** install and launch succeed
- **THEN** the run succeeds and reports the device and the build

#### Scenario: Busy Mac
- **WHEN** Tapflow refuses the device because the Mac is over its CPU or memory limit (usual right after a build), another device is booting or every automation device is in use
- **THEN** the run lets the session go, waits (2 s steps for the first half minute, then doubling to 8 s, up to 4 minutes) and retries, logging why; if the Mac stays busy it fails with the reason and what to close

#### Scenario: Device booted during the build
- **WHEN** the run's simulator or emulator is not running when the build starts
- **THEN** it boots while the app builds, and the delivery waits for that boot instead of booting it again

#### Scenario: First install after a boot
- **WHEN** Specrails boots the run's simulator while the app builds
- **THEN** it starts the simulator's installer with a stub install it removes right after, so the delivery's install does not pay that start, and the delivery waits for it before installing

#### Scenario: Device shut down outside Tapflow
- **WHEN** Tapflow still lists a device as booted after it was shut down outside a session (its window, Resources)
- **THEN** the loop checks the simulator (simctl) or emulator (adb) itself and boots it before installing

### Requirement: Offer after delivery
After Implement delivers code for a project with a mobile app, while Tapflow is installed, the mission SHALL show a "Test in Mobile Device" offer; it SHALL not appear otherwise.

#### Scenario: Web project
- **WHEN** a web project's run delivers
- **THEN** no mobile offer appears

### Requirement: Device window
Once the app runs, the offer SHALL open the device in a native Specrails window showing Tapflow's interactive device view, signed in without asking the person; the window SHALL have no host command access, navigate only within loopback HTTP, and closing it SHALL shut the device down after a grace period unless it is reopened. There SHALL be one window per device (opening it again focuses it; a window closed late never unregisters the one that replaced it), and the device SHALL fit the window by page zoom so the pointer and Tapflow's pointer marker coincide.

#### Scenario: Open the device
- **WHEN** the person presses Open <device> on a launched offer
- **THEN** a native window opens on the device, live and interactive, already signed in to Tapflow

#### Scenario: App ready in the window
- **WHEN** the device window opens after Specrails launched the app (Tapflow asks to start the device again, since that session ended)
- **THEN** the window confirms it, launches the app once Tapflow has reinstalled it, shows the whole device fitted to the window and keeps the Comments / Recordings column collapsed with a button to show it

#### Scenario: Close the window
- **WHEN** the person closes the device window and does not reopen it within the grace period
- **THEN** the device is shut down and its screen capture stops

### Requirement: Run from Loops
Test in Mobile Device SHALL be listed in Loops with the built-ins while Core runs host tasks, editable in place and never copied or run as a generic or rail loop. Its card SHALL offer Run on a device: the person picks the project, what to test (the checkout as it is, a delivery on review, or a branch), the platform among those the code builds (remembered per project) and, optionally, the device per platform; the run is followed in the same dialog until the app is open, with a button per device. A branch SHALL be built in a temporary worktree outside the repository, removed when the run ends, so the checkout is never touched. The agents' MCP `mobile_test` SHALL take the same targets and devices. Publishing an edit SHALL keep its contract: a `mobile.build` and a `tapflow.deliver` step, no other host task, and no spec change.

#### Scenario: Test the current code
- **WHEN** the person runs it on the checkout with iOS chosen
- **THEN** the checkout is built as it is, uncommitted changes included, and the app opens on an iOS device

#### Scenario: Test a branch
- **WHEN** the person runs it on a branch
- **THEN** the branch is built in a temporary worktree, the checkout stays on its branch, and the worktree is removed once the run ends

#### Scenario: Choose the device
- **WHEN** the person picks a device that Tapflow lists
- **THEN** the app runs on that device; if it is gone, Tapflow's usual pick applies

#### Scenario: Not runnable
- **WHEN** Tapflow is off or missing, Core cannot run host tasks, the branch does not exist or the code has no app for the platform
- **THEN** nothing starts and the dialog says why

#### Scenario: Gradle build in a worktree
- **WHEN** an Android app is built in a worktree, which has no `local.properties`
- **THEN** the build gets the Android SDK (ANDROID_HOME) and a JDK 17+ (JAVA_HOME, else Android Studio's) unless the person set their own

### Requirement: Agent runs the app
In a mission with an active Intent session, when the person asks to run the app on iOS or Android, the agent SHALL start Test in Mobile Device on the Intent worktree through the Specrails MCP (`mobile_test`, target `mission`) instead of building or booting devices itself, wait for the run and report the device or the failure. The mission SHALL come from the agent's capability, never from arguments, and the call SHALL be admitted at any permission level inside the agent's own active Intent. Without an Intent the agent SHALL build the project as it is (the default when no target is named). Every request to run the app SHALL start the mission's own run, even when another run has the app on a device, so the mission shows its card, opens the device window and lists the run in its Processes.

#### Scenario: Run on iOS
- **WHEN** the person says "run it on the iPhone" in an Intent session
- **THEN** the agent calls `mobile_test` with target `mission` and platform iOS, and the app opens on an iOS simulator inside Specrails

#### Scenario: No Intent
- **WHEN** a mission without an active Intent asks for target `mission`
- **THEN** nothing starts and the agent is told to use checkout or branch

### Requirement: Mission processes
A run started from a mission (its agent, or its delivery card) SHALL appear in the mission's Processes with the run's log (build, upload, boot, install, launch), the lines Tapflow's service writes meanwhile, the PID of the step at work and the outcome, kept in the process history like any other process; it cannot be stopped from the list.

#### Scenario: History
- **WHEN** the run ended and the person reopens the mission's Processes later
- **THEN** the entry is there with its full log and its outcome

### Requirement: Mission resources
A mission's Resources SHALL include the device its mobile tests launched while it runs, the build of a run in progress and the Tapflow service, each with CPU and memory (simulators by physical footprint), and the mission's resource history SHALL be recorded while a run is in progress. A device's memory SHALL count only what is in RAM, with its compressed or swapped part shown apart, so no total exceeds the machine's memory. A device process holding far more memory than it should (2 GB or more out of RAM, or an 8 GB footprint; never an emulator's virtual machine, whose memory is the guest's RAM) SHALL be flagged with its name and sizes, and the app's Resources SHALL offer to shut that device down (it boots again on the next test); the mission's Resources, read-only, shows the warning without that action.

#### Scenario: Leaking simulator process
- **WHEN** a booted simulator's Spotlight holds 28 GB, almost all of it in swap, on a 16 GB Mac
- **THEN** Resources shows the device's RAM in the total and 28 GB in swap apart, flags Spotlight as leaking, and Shut down turns the simulator off

#### Scenario: Device running
- **WHEN** the mission's run launched the app on a simulator that is still booted
- **THEN** the mission's Resources lists that simulator by name and the Tapflow service, and not other simulators

### Requirement: Open any device
Every simulator or emulator Tapflow runs SHALL be openable by the person, whoever launched it (a mission, a loop, an MCP client): the app's Resources and a status-bar chip, shown only while a device runs, SHALL list each device with Open (its window, with the app the latest Test in Mobile Device launched on it) and Shut down; the mission's Resources SHALL offer Open for the mission's device. A device no mobile test of Specrails used SHALL offer Shut down only.

#### Scenario: Run started elsewhere
- **WHEN** an MCP client launched the app on the iPhone 17 Pro and the person has no card for it
- **THEN** the status bar shows one running device, and Open shows that app in its device window

### Requirement: Mission run card
A run a mission's agent started SHALL show in the mission as the same card as the delivery offer (building → running on <device> with Open <device> | failed with the reason, no Retry), and the device window SHALL open by itself once the run the person asked for is running: once per run, and only for a launch that just happened.

#### Scenario: Agent launches on Android
- **WHEN** the agent's run reaches the app running on tapflow-phone
- **THEN** the card says so with Open tapflow-phone, and the device window opens without another click

#### Scenario: Reload later
- **WHEN** the person reopens the mission an hour later
- **THEN** the card is there with Open tapflow-phone, and no window opens by itself

### Requirement: MCP control
Everything a person does with Test in Mobile Device SHALL be possible through the Specrails MCP: the plugin (install, activate, deactivate, uninstall, health), what can be tested and Tapflow's devices (`mobile_options`), starting a run on a delivery, the checkout, a branch or the caller's Intent (`mobile_test`), its state and devices (`mobile_status`, or `specrails_runs` / `specrails_wait` on its ref), opening its device in its Specrails window (`mobile_open_device`), releasing or stopping its device (`mobile_release_device`), the built-in loop in the loop library, and the mission's processes and resources.

#### Scenario: An external client tests the app
- **WHEN** an MCP client calls mobile_options, mobile_test on the checkout, waits on the run and calls mobile_open_device
- **THEN** the app runs on a device and its window opens in Specrails, and mobile_release_device with now shuts the device down

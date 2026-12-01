## ADDED Requirements

### Requirement: Native module built for the Node that runs Tapflow
Specrails SHALL build Tapflow's native modules for the Node that runs Tapflow. Before each start, it SHALL check
that they load with that Node and rebuild them when they do not. If they still do not load, Specrails SHALL NOT
start Tapflow and SHALL show the reason.

#### Scenario: Module built by another Node
- **WHEN** `better-sqlite3` was built for Node 25 and Tapflow runs on Specrails' Node 22
- **THEN** activating Tapflow rebuilds it for Node 22 and starts the service

### Requirement: Xcode license before the setup
When Xcode is selected and its license has not been accepted, the installer SHALL ask before running
`sudo xcodebuild -license accept`. It SHALL NOT accept the license without the person's answer.

#### Scenario: License not accepted
- **WHEN** the installer runs and `xcodebuild -license check` fails
- **THEN** it explains what the license blocks and asks; on "no" it says how to accept it later

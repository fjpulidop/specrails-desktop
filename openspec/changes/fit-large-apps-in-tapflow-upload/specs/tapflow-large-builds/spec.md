## ADDED Requirements

### Requirement: Large app delivery
Specrails SHALL deliver an iOS simulator app too large to upload uncompressed by compressing its zip, and SHALL start the Tapflow service with an upload limit of 2 GiB unless the person set one. An app under the size where compression is needed SHALL be zipped without compression.

#### Scenario: App over the stored size
- **WHEN** a simulator app of 400 MiB or more is delivered
- **THEN** its zip is compressed and the run's log says so

#### Scenario: Small app
- **WHEN** a simulator app under 400 MiB is delivered
- **THEN** its zip is not compressed

#### Scenario: Limit of the service
- **WHEN** Specrails starts the Tapflow service and the person set no upload limit
- **THEN** the service accepts builds up to 2 GiB

#### Scenario: The person's limit
- **WHEN** the person set `TAPFLOW_MAX_BUILD_BYTES` to a positive number
- **THEN** the service starts with that value

### Requirement: Build too large
When Tapflow refuses a build for its size, the run SHALL fail with the file's name and size and with what to do about the limit.

#### Scenario: Refused for size
- **WHEN** Tapflow answers that the file exceeds the upload size limit
- **THEN** the failure says the file, its size, and that restarting Tapflow from Specrails or setting `TAPFLOW_MAX_BUILD_BYTES` raises the limit

#### Scenario: Refused for another reason
- **WHEN** Tapflow refuses a build for a reason that is not its size
- **THEN** the failure says Tapflow's status and reason, as before

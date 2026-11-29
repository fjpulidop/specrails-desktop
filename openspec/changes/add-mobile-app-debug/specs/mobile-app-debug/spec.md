## ADDED Requirements

### Requirement: App performance
Specrails SHALL sample the CPU and memory of each app a run launches, from the app's own process (following
relaunches), every 2 seconds for the last 30 minutes, until another run takes the device. CPU SHALL be the percentage
of one core over the interval; memory SHALL be the footprint on iOS and the total PSS on Android. A summary SHALL give
the current, average and peak CPU, the current and peak memory, the restarts and the memory growth per minute.

#### Scenario: Running app
- **WHEN** the run's app has run for a few seconds
- **THEN** its samples and summary are available for the run, and a newer run on the device makes them unavailable

#### Scenario: Leak hint
- **WHEN** the current process's memory grows steadily for minutes
- **THEN** the summary reports the growth per minute and the Debug dialog says memory keeps growing

### Requirement: Network requests
For an iOS app Specrails SHALL list its HTTP requests from CFNetwork's lines in its log session: URL (marked host only
when the connection was reused), status, duration, bytes, cache, redirect or failure with its error. For an Android
app it SHALL say the requests are not in the log and how to see them.

#### Scenario: Failed request
- **WHEN** a request fails offline
- **THEN** it is listed as a failure with "The Internet connection appears to be offline" and its error domain and code

### Requirement: Debug dialog and agents
The launched run's card SHALL open a Debug dialog with the performance (charts and figures) and the requests (with a
failures filter), refreshed while open. Agents SHALL read the same through MCP, and the guides SHALL ask them to use it
for slowness, memory growth and screens without data.

#### Scenario: Agent reads performance
- **WHEN** an agent reads `mobile_status` with `filter: { view: "perf" }`
- **THEN** it gets the summary and the samples

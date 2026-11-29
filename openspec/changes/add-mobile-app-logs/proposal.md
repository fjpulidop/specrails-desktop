## Why

A mobile developer testing in Specrails sees the app run but not what it says: Tapflow streams the app's log to its
own viewer only while someone watches, keeps nothing, and gives agents no way to read it. A crash right after launch
can even leave the run reported as launched. Diagnosing anything still means leaving Specrails for Xcode, Console or
Android Studio.

## What Changes

- **Capture**: every Test in Mobile Device run records the app's log from just before launch for as long as the app's
  device stays up (superseded by the next run on the device, at most 4 hours): iOS through `log stream` scoped to
  the app's executable (Apple's own debug chatter left out), Android through `logcat` scoped to the app's uid, so
  relaunches stay in one log. Each session is kept on disk for 7 days with its project, run and device.
- **Lifecycle and crashes**: the app's process is followed; start, restart and close are markers in the log, and a
  crash becomes a structured record: the iOS crash report (`.ips`: exception, reason, crashing thread with the app's
  own frames marked) or Android's `FATAL EXCEPTION` block (exception and stack).
- **Explorer**: a log explorer from the run's card (per device): live tail with follow, level chips with counts,
  "your app" or whole process, search (text or regex) with highlights, tag filter, a crash banner that jumps to the
  crash, expandable entries with copy and "show in context", markers, copy and download.
- **Agents**: `mobile_logs` (in-app `specrails_background`, external `specrails_integrations`) returns counts, the
  crash and grouped errors by default, and pages through filtered entries; the guides tell the agent to read the log
  after a launch and when the person reports a bug, and that iOS `print()` never reaches the system log.
- **Flows**: a flow run on a device with a live log session adds start and end markers, and a failed flow's result
  carries the errors logged while it ran.

## Impact

- New: `server/modules/tapflow/app-logs.ts` (pure parsing, crash, query), `adapters/app-log-capture.ts`,
  routes under `/api/projects/:id/mobile-test/logs`, the client explorer (`MobileAppLogsDialog`).
- Changed: delivery (start capture before launch), run view and card rows (log session per device), flows service
  (markers, excerpt), MCP tools and guides, i18n (8 languages).
- No database migration: sessions are files with a `meta.json` naming their project; rows store session ids.

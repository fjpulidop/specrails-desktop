## Why

A developer whose app is slow, grows in memory or shows a screen without data needs more than its log: the app's own
CPU and memory over time, and the requests it made. Specrails measured the whole simulator (Resources), never the
app, and showed no network at all.

## What Changes

- **Performance**: every launched app is sampled every 2 s from the process its log capture follows (relaunches
  included), for 30 minutes: CPU as % of one core from CPU time deltas (`ps` on the Mac for a simulator app,
  `/proc/<pid>/stat` through adb), memory as Xcode and Android Studio count it (`footprint` on iOS, `dumpsys meminfo`
  TOTAL PSS on Android every fifth sample; resident size misses compressed memory: 48 MB against a 214 MB footprint,
  measured). A summary gives now, average, peak, restarts and the memory growth per minute a leak shows.
- **Network (iOS)**: the app's HTTP requests rebuilt from what CFNetwork already writes to its unified log: the
  connection's URL (host only when the connection was reused), status, duration, bytes, cache, redirects and errors,
  with a digest of failures, the slowest and the hosts. Android apps do not log their requests: said, with the way to
  see them.
- **Surfaces**: a Debug dialog from the run card (performance charts and figures, the request list with failures and a
  failures filter), routes, MCP `mobile_status` views `perf` and `network` (in-app) and `mobile_perf` /
  `mobile_network` (external), guide text.

## Impact

- New: `server/modules/tapflow/app-debug.ts` (pure), `adapters/app-perf.ts`, `adapters/app-debug-service.ts`, routes
  `GET /api/projects/:id/mobile-test/runs/:runId/debug/perf|network`, `MobileAppDebugDialog`.
- Changed: the app log capture exposes the followed app (`appOn`), the delivery starts sampling, MCP tools and guides,
  i18n (8 languages). No migration: samples live in memory.

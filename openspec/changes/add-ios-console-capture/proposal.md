## Why

On iOS, `print()` writes to the app's stdout, which a simulator app launched outside Xcode sends nowhere: the most
common debugging line in Swift never reached Specrails' app log, and an agent adding `print()` saw nothing.

## What Changes

- "Capture print()" (in the app log explorer, and the `capture_console` device control for agents) relaunches the
  run's iOS app with `simctl launch --stdout/--stderr` into its log session, unbuffered as Xcode runs it
  (`NSUnbufferedIO=YES`). Lines arrive live as `stdout` / `stderr` entries of the app's process; NSLog's stderr echo is
  left out (it is in the unified log already). Live reload relaunches keep capturing.
- Tapflow's network hook is a simulator-level environment variable, so the relaunch keeps it.
- Android needs nothing: `System.out` goes to logcat.

## Impact

- Changed: app log capture (`captureConsole`, `consoleLaunch`, `consoleSince` in the session), logs service and
  route `POST /mobile-test/logs/:sessionId/console`, device controls, live reload, explorer, MCP texts, i18n.

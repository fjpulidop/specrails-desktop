## Why

A milestone that paused two days ago shows "Paused · 48h 10m total". The time is measured from when the chain started up to now, waiting and paused periods included. People read it as how long the project has been working, or how long the run took, and it is neither. On the events that are still in progress (running, waiting for approval, paused), the number confuses more than it helps.

## What Changes

- Running and checkpoint toasts show their status only, without an elapsed time.
- The paused toast drops its secondary status and time. The title already says it is paused and why, so the second line keeps only the next step ("Next: Resume run #3").
- Delivered and completed toasts keep their duration from chain start to the end snapshot ("Delivered — awaiting review · 2h 05m total", "Completed in 2h 05m"). That is when a total is meaningful.

## Capabilities

### New Capabilities

None.

### Modified Capabilities

- `milestone-launch-chain`: the notification content and elapsed-time requirements.

## Impact

`client/src/features/builder/lib/milestone-toast.ts` and its tests, plus the notification hook tests. No server, translation key or API change.

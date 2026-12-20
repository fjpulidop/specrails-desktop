# desktop-demo scripted tour

Auto-playing visual tour that runs inside the static `desktop-demo` build (loaded
by `demo-entry.tsx`, output to `dist-demo/`). Not compiled into the production
client bundle.

## Architecture

The tour is an **overlay** on top of the real demo app, which runs on the Board
from fixtures (`demo-api.ts`: tickets, Spec records, rails, a chain, the
project's rules, spend). It does not drive production components with
programmatic clicks; it renders its own lightweight fakes (the conversation and
its Spec panel, the card that becomes a rail row) over the live Board and glides
a synthetic cursor between them. The Analytics beat moves the real router.

```
demo-entry.tsx
  └─▶ mount <TourOverlay/> and <TourCursor/> alongside <App/>
  └─▶ startTour() via requestIdleCallback

tour/
  ├─ timeline.ts     — the beats
  ├─ selectors.ts    — DOM selectors for cursor targets (data-tour="…")
  ├─ tour-store.ts   — external store (useSyncExternalStore)
  ├─ orchestrator.ts — async beat runner + infinite loop
  ├─ TourCursor.tsx  — absolute-positioned SVG cursor
  ├─ TourOverlay.tsx — fake conversation + Spec panel, the moving card / rail row
  └─ tour.css        — keyframes (tour-click-ring, tour-fade-in, …)
```

## Beats

```
01 idle
02 the Board's "+" opens a new conversation (mission) in the project
05 the person types what they want and sends it
07 the agent writes the Intent down: problem, outcome, acceptance criteria (Spec panel)
08 "Save as Spec" → saved
09 "Build alone, on a rail"
10 the Spec appears in the Specs column, then takes its place on the rails
   (beside the running chain of the fixtures)
12 the supervisor's lines: criteria proven one by one, then delivered
13 Analytics: what it cost
14 reset, loop
```

`prefers-reduced-motion: reduce` skips `startTour()` entirely.

## Debug hook

`window.__specrailsTour.pause()` / `.resume()` for screenshots.

## Selectors

Selectors live in `selectors.ts`. Every cursor target uses `data-tour="…"`.
Real DOM: the Board's "+" (`data-tour="add-spec-btn"`), the Specs list
(`specs-list`) and the rails section (`spec-rails`). Everything else targets
elements inside `TourOverlay` fakes.

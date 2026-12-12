# onboarding

First run that produces a real result: the **sample project**. The Welcome screen
offers *Try it on a sample project* next to *Add your project*; this capability owns
that flow end to end. The server side is
[server/modules/onboarding](../../../../server/modules/onboarding/README.md).

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/GuidedTour.tsx](components/GuidedTour.tsx)
- [components/SampleGuide.tsx](components/SampleGuide.tsx)
- [components/SampleProjectEntry.tsx](components/SampleProjectEntry.tsx)
- [lib/tour-model.ts](lib/tour-model.ts)

## Feature dependencies

- [jobs](../jobs/README.md)
- [settings](../settings/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## The flow

1. **Entry** ([SampleProjectEntry](components/SampleProjectEntry.tsx)): a button on the
   Welcome screen with the cost said up front: a labelled static estimate
   ("≈ $0.30–$1 · estimate"), or "no API cost" when a local engine is the only
   ready engine. Looking around is free.
2. **Dialog** ([SampleProjectDialog](components/SampleProjectDialog.tsx)): says what is
   created (a tiny tic-tac-toe repo, three specs), shows the **folder** (default
   `~/Specrails Samples/tic-tac-toe`, editable, never overwritten) and the cost of a later
   run ([SampleCostStatement](components/SampleCostStatement.tsx)). Creating spends nothing.
3. **Land on the Board** ([useActivateSample](hooks/useActivateSample.ts)): the sample
   project becomes the active project and the UI switches to Board mode, where the
   specs, rails and Review packet are visible.
4. **Guide** ([SampleGuide](components/SampleGuide.tsx)): exactly three steps, *spec ->
   rail -> review*, a non-modal card that outlines the real board elements
   (`data-tour="specs-list"` / `"rail-1"`). Dismiss or finish collapses it to a pill
   (*Show guide*, *Now add your own project*, *Remove sample*). Progress is per viewer
   (`localStorage`, try/catch, [sample-guide-state](lib/sample-guide-state.ts)).
5. **Run the first spec** ([RunFirstSpec](components/RunFirstSpec.tsx)): one call to
   action on the rail step. It assigns the first sample spec to a free rail and calls the
   ordinary `POST /rails/:n/launch` with the **preset** the server chose: Implement
   (`factory:implement`), the cheapest priced model of the cheapest ready cloud
   provider, and a per-run soft cap (`runCapUsd`, $1: the run pauses and asks, through the
   existing budget gate) - or a configured local engine, which has no cap. Both are offered
   when both exist.
6. **No provider ready?** The readiness is validated before the run is offered. If nothing
   can run (nothing installed, or signed out) the same place offers **Watch a recorded run**
   ([RecordedRunDialog](components/RecordedRunDialog.tsx)): a bundled recording replayed with
   the demo-mode log fixtures (`demo-mode/fixtures/tour-log`), ending at a Review packet and
   labelled a recording throughout. "Check again" re-probes the providers.
7. **Remove** ([RemoveSampleDialog](components/RemoveSampleDialog.tsx)): unregisters the
   project; deleting the folder is a separate, unchecked, irreversible choice.

## The guided tour

[GuidedTour](components/GuidedTour.tsx) shows a newcomer around: a small non-modal card beside
the real part of the app it explains, with a ring around it. The steps, where each one points and
where its card goes are in [tour-model](lib/tour-model.ts).

- **One tour per mode.** Mission is the mode everyone starts in: its tour runs at the first clean
  launch (`lib/startup-queue.ts`) and also covers what both modes share. The Board's runs the first
  time the Board is on screen, and explains only the Board.
- **What Specrails adds** (`beyond`, the stop after the welcome): one centred card with the four
  differentiators for a CLI user (isolated parallel work, overnight autonomy, the phone, delivery as a
  PR). Nothing to do there; Next, Back, Skip and Escape work as on every stop.
- Under the guided interface level the Mission tour ends with Done instead of *Open the Board* until
  the Board is shown, and the side-panel stop says jobs and specs join later (`boardShown`, `guided`).
- **It never gets in the way**: no scrim, the app stays usable, the card steps aside while a dialog
  is open, and *Skip*, the close button or Escape end it for good.
- A step whose target is not on screen is skipped. Progress is per viewer (`localStorage`); whoever
  saw the wizard it replaced is not toured again.
- **Replay**: Docs, the command palette or Settings -> Appearance, through
  `lib/onboarding-events.ts` (`replayTour()`). It restarts both tours.
- The sample project's guide is Board-only and waits while a tour card is on screen.

## Progressive disclosure

A newcomer starts as a chat, as in Claude Code or Codex; the Board, specs, rails, Intent and loops
appear when they become useful. The rule and its storage are server-side
([server/modules/disclosure](../../../../server/modules/disclosure/README.md)); the client reads it
through [`context/InterfaceLevelContext.tsx`](../../context/InterfaceLevelContext.tsx) (main window and
loop window; elsewhere a no-op that shows everything) and the pure model
[`lib/interface-level.ts`](../../lib/interface-level.ts).

| Concept | Surfaces it gates | Shows when |
| --- | --- | --- |
| board | the Mission/Board switch (sidebar), the tour's *Open the Board* | specs or rails show, the Board was opened, or it is on screen |
| specs | the Specs tool of the mission side panel | a spec exists in any project, or the Specs pane was opened |
| rails | the Jobs tool of the mission side panel | a spec sits on a rail or a job exists, or the Jobs pane was opened (`?job=`) |
| loops | Loops in the sidebar (and the tour's Loops stop) | a loop of the person's own exists or a loop ran, or Loops was opened (palette, `?overlay=loops`, `/loops`) |
| intent | nothing (it has no chrome before an Intent exists) | an Intent exists, or the agent offered one (`IntentExploreAction`, `IntentOfferCard` set the flag) |

- **Never hide what is in use**: usage in any project shows a concept everywhere; opening a surface
  sets a first-use flag (`reveal`, in `App.tsx`, `LoopsPage`, the Intent offers); what is on screen
  stays (an open pane, the Board mode, the Loops route). Unknown (loading, unreadable, older server)
  shows everything. An install that was in use before the rule shipped resolves to full.
- **Setting**: `interfaceLevel` `auto` | `full`, Settings ▸ Appearance ▸ Interface
  (`settings/components/InterfaceLevelSection.tsx`, anchor `interfaceLevel`), the quiet *Show
  everything* link at the bottom of the sidebar while something is hidden, and MCP
  `specrails_settings` section `interface` (`level`, `revealed`, `hintsSeen`).
- **Refresh**: the provider re-reads (debounced) on usage events (`ticket_created`, `rail.updated`,
  `job_started`, `flow.state`, `loop.run_started`, project added/removed…) only while something is
  hidden, and applies the `desktop.interface` broadcast. The last answer is cached in `localStorage`
  for the next first paint.

### "Coming from Claude Code / Codex" hints

[`components/ConceptHint.tsx`](../../components/ConceptHint.tsx): one line that maps a concept to the
CLI, a Glossary link (`HELP_TOPICS.glossary*`, the guide's `getting-started/9-glossary.md`) and a close
button. Each hint shows **once**: the first instance to mount claims it and records it as seen
(`PATCH /api/interface {seeHints}`), the note stays until closed or unmounted, and it waits while a tour
card is on screen. An existing install starts with every hint seen; *Show the tips again* (Settings)
clears the list.

| Hint | First contact |
| --- | --- |
| mission | the new-mission screen (`AgentModeSurface`) |
| intent | the Intent entry confirmation (`IntentEntryCard`, every door into Intent) |
| spec | the mission Specs pane, the Board's specs column |
| rail | the Intent hand-off card, the Board's rails column |
| loop | the Loops page (modal, route or window) |

Tests: server rules with the three fixtures (new user, user with specs, existing heavy user) in
`server/modules/disclosure/__tests__`, the MCP section in `server/mcp/v2/tools/settings.test.ts`, the
client fixtures in `src/__tests__/fixtures/interface-states.ts` used by
`context/__tests__/InterfaceLevelContext.test.tsx` (hints shown once, reset, tour wait),
`components/__tests__/ArcSidebarDisclosure.test.tsx` and `AgentWorkspaceSidebar.test.tsx`.

## Invariants

- The sample is **one at a time** and app-wide (`desktop_settings` `onboarding.sample`); a second
  create returns the existing one. The guide only shows while the sample is the active project.
- Cost statements follow the launch-forecast rule: a dollar figure only when the provider is
  positively metered; a plan-billed provider says "no extra charge"; a local engine "no API cost".
  Everything is labelled an estimate. The run is capped, never silently unbounded.
- Nothing here launches a paid run by itself; the person presses *Run the first spec*.
- 8 locales in `locales/*/onboarding.json`; the three sample specs are translated server-side.

Run the adjacent tests with `npm run test --prefix client -- src/features/onboarding`.

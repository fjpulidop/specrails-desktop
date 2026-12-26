# onboarding

First contact with Specrails: the **sample project** (a first result without touching your own
code), the **guided tour**, and the client side of **progressive disclosure**. The server side of
the sample is [server/modules/onboarding](../../../../server/modules/onboarding/README.md); the
disclosure rule is [server/modules/disclosure](../../../../server/modules/disclosure/README.md).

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

- [settings](../settings/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

## The sample project

1. **Entry** ([SampleProjectEntry](components/SampleProjectEntry.tsx)): *Try it on a sample
   project* on the Welcome screen, with the cost said up front (a labelled estimate band, "no API
   cost" for a local engine, or the recorded-only line when nothing is ready).
2. **Dialog** ([SampleProjectDialog](components/SampleProjectDialog.tsx)): says what is created (a
   tiny tic-tac-toe repo with three Specs), shows the editable folder (never overwritten) and the
   cost of building one ([SampleCostStatement](components/SampleCostStatement.tsx)). Creating spends
   nothing. `POST /api/onboarding/sample` ([sample-api](lib/sample-api.ts)).
3. **Land on the Board** ([useActivateSample](hooks/useActivateSample.ts)): the sample becomes the
   active project and the UI switches to the Board.
4. **Guide** ([SampleGuide](components/SampleGuide.tsx)): three steps, *spec -> rail -> review*, a
   non-modal card that rings the real Board elements (`data-tour="specs-list"`, `"spec-rails"`).
   Dismissing or finishing collapses it to a pill (*Show guide*, *Now add your own project*, *Remove
   sample*). Progress is per viewer ([sample-guide-state](lib/sample-guide-state.ts), `localStorage`
   behind try/catch).
5. **Build the first Spec** ([RunFirstSpec](components/RunFirstSpec.tsx)): the single call to
   action on the rail step. It calls the ordinary Spec route
   `POST /api/projects/:id/tickets/:specId/build/start { mode: 'alone', engine }`, with the agent the
   cost statement named; a spent limit answers
   409 `daily_budget_exceeded` and is shown as such.
6. **Nothing ready?** The server reports readiness ([sample-model](lib/sample-model.ts)). With no
   provider (or signed out) the same place offers **Watch a recorded run**
   ([RecordedRunDialog](components/RecordedRunDialog.tsx), [recorded-run](lib/recorded-run.ts)): a
   bundled replay paced like the demo-mode log fixtures, labelled a recording throughout. *Check
   again* re-probes the providers.
7. **Remove** ([RemoveSampleDialog](components/RemoveSampleDialog.tsx)): unregisters the project;
   deleting the folder is a separate, unchecked, irreversible choice.

## The guided tour

[GuidedTour](components/GuidedTour.tsx) is a small non-modal card beside the part of the app it
explains, with a ring around it. Steps, anchors and card placement are in
[tour-model](lib/tour-model.ts).

- **One tour per mode.** Mission starts at the first clean launch (`decideTour` in
  `lib/startup-queue.ts`) and also covers what both modes share; the Board's starts the first time
  the Board is on screen and explains only the Board.
- The `beyond` stop is one centred card with what Specrails adds to a CLI user. Under the guided
  interface the Mission tour ends with *Done* instead of *Open the Board* until the Board is shown.
- **It never gets in the way**: no scrim, the card steps aside while a dialog is open, and *Skip*,
  the close button or Escape end it for good. A step whose target is not on screen is skipped.
- Progress is per viewer (`localStorage`).
- **Replay** from Docs, the command palette or Settings, through `replayTour()` in
  `lib/onboarding-events.ts`; it restarts both tours.
- `tourRunning` is the one-guide-at-a-time signal: the sample guide and the concept hints wait while
  a tour card is on screen.

## Progressive disclosure (client)

A newcomer starts with the chat; the Board, Specs and rails appear when they become useful.
The rule lives on the server; the client reads it through
[`context/InterfaceLevelContext.tsx`](../../context/InterfaceLevelContext.tsx) and the pure model
[`lib/interface-level.ts`](../../lib/interface-level.ts) (`GET`/`PATCH /api/interface`, the
`desktop.interface` broadcast, a `localStorage` cache for the first paint).

| Concept | Surfaces it gates |
| --- | --- |
| board | the Mission/Board switch in the sidebar, the tour's *Open the Board* |
| specs | the Specs tool of the mission side panel |
| rails | the Rails tool of the mission side panel |

- **Never hide what is in use**: what is on screen stays (an open pane, the Board mode), and opening
  a surface records a first use (`reveal`, in `App.tsx`). Unknown (loading, unreadable, older
  server) shows everything.
- **Setting**: `interfaceLevel` `auto` | `full`
  ([InterfaceLevelSection](../settings/components/InterfaceLevelSection.tsx)), and the quiet *Show
  everything* link in the sidebar while something is hidden.
- **Refresh**: the provider re-reads (debounced) on usage events (`ticket_created`,
  `spec_record_updated`, `spec_chain_updated`, project added/removed) only while something is hidden.

**"Coming from Claude Code / Codex" hints**:
[`components/ConceptHint.tsx`](../../components/ConceptHint.tsx) maps a concept to the CLI with a
Glossary link. Each hint shows once (claimed by the first instance to mount, recorded through
`PATCH /api/interface {seeHints}`) and waits while a tour card is on screen. Mounted today: `mission`
(`AgentModeSurface`), `spec` (the mission Specs pane, the Board's specs column), `rail` (the Board's
rails column).

## Invariants

- The sample is **one at a time** and app-wide; a second create returns the existing one. The guide
  only shows while the sample is the active project and the Board is on screen.
- Cost statements follow the launch-forecast rule: a dollar figure only when the provider is
  positively metered; plan-billed says "no extra charge", a local engine "no API cost". Everything is
  labelled an estimate.
- Nothing here starts a paid build by itself; the person presses the call to action.
- 8 locales in `locales/*/onboarding.json`; the three sample Specs are translated server-side.

Tests: `npm run test --prefix client -- src/features/onboarding`, plus
`context/__tests__/InterfaceLevelContext.test.tsx` and
`components/__tests__/ArcSidebarDisclosure.test.tsx` for disclosure.

# Design

## Context

`AgentPrCiOfferCard` (client/src/features/missions/components/AgentPrCiOfferCard.tsx) builds a `logModal` constant (a lazy `JobDetailModal` inside `Suspense`) when `logOpen && row.runId`. `openRun` sets `logOpen` when a run id exists, otherwise calls `focusPrCard`. The constant is rendered only in the compact history branch (`state !== 'offered' && !missionOrigin`). Mission-origin rows use the full `<section>` branch, whose "open run" button flips state with no modal mounted. See proposal.md - Why.

## Goals / Non-Goals

**Goals:**
- Mount `logModal` in the section branch so the click opens the log.
- Keep one mount per render path.

**Non-Goals:**
- Changing the Open PR link, launch flow, or the compact branch.
- Auditing other cards' log buttons (report only).

## Decisions

- Render `{logModal}` as the last child inside the `<section>` element (a sibling after the inner flex `div`). `JobDetailModal` is a modal/portal, so placement does not affect layout, and it matches the compact branch, which renders it inside its root. Alternative: hoist the modal into a fragment wrapping both branches; rejected as a bigger diff for the same effect.
- Test in the existing `__tests__/agent-pr-ci-offer.test.tsx` (the ticket's `AgentPrCiOfferCard.test.tsx` path does not exist). Mock `../../../jobs/components/JobDetailModal` with a stub exposing a test id so the test does not depend on the modal's fetches, and assert the stub is absent before the click and present after. Use the file's `mission()` helper with `state: 'started', runId: 'r1'`. This test fails without the fix because no modal mounts.
- Also cover the rail-origin compact row click and the green/no-ci/needs-attention mission states via `it.each`, plus the no-runId case (row with `runDeliveryId` only) asserting no modal.

## Risks / Trade-offs

- [Lazy import in tests] → `await screen.findByTestId` for the stubbed modal.
- [Mocking the modal hides real modal behaviour] → the modal itself is unchanged and has its own tests.
- [Similar pattern on other cards] → out of scope; implementer reports findings in the final summary.

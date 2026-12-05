# Proposal

## Why

On a mission's CI repair card (for example "CI · specrails-desktop#911") the "View log" button does nothing. `openRun` sets `logOpen`, but the log modal is only rendered in the compact history branch of `AgentPrCiOfferCard`. Mission-originated rows (`prDeliveryId === null`) always use the full `<section>` branch, which never mounts it. The user cannot follow what the repair agent is doing.

## What Changes

- Render the existing job-log modal in the full `<section>` branch of `AgentPrCiOfferCard`, so mission-origin cards open the repair job's log in every state (started, green, no-ci, needs-attention) when a run id exists.
- Keep the compact history branch (rail origin) unchanged; the modal is mounted once per render path.
- Keep the no-run-id behaviour: the button focuses the owning PR card.
- Add a regression test for the mission-origin variant that fails without the fix.
- No change to the "Open PR" link or to the repair launch flow.

## Capabilities

### New Capabilities
- `pr-ci-repair-log-access`: Opening the repair job's log from the PR CI repair card, whatever its origin and state.

### Modified Capabilities

## Impact

- `client/src/features/missions/components/AgentPrCiOfferCard.tsx` (render `logModal` in the section branch).
- `client/src/features/missions/components/__tests__/agent-pr-ci-offer.test.tsx` (new mission-origin click test).
- Out of scope: auditing other "View log" / "Open log" buttons; any similar pattern found is reported, not fixed.

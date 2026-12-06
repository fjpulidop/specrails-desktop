# Tasks

## 1. Fix the mission-origin log button

- [x] 1.1 In `client/src/features/missions/components/AgentPrCiOfferCard.tsx`, render `{logModal}` inside the full `<section>` branch (after the inner flex `div`), leaving the compact branch and the Open PR / launch code untouched; verify with `cd client && npx tsc --noEmit` and that `logModal` appears exactly once per branch.
- [x] 1.2 In `client/src/features/missions/components/__tests__/agent-pr-ci-offer.test.tsx`, mock `JobDetailModal` with a stub (test id `job-detail-modal`) and add tests: mission-origin started row with `runId: 'r1'` mounts the modal after clicking `agent-pr-ci-open-run` (absent before); the same for mission green, no-ci and needs-attention rows; rail-origin compact row mounts it exactly once; a row with no `runId` but `runDeliveryId` set does not mount it. Verify with `npm run test --prefix client -- client/src/features/missions/components/__tests__/agent-pr-ci-offer.test.tsx` passing, and confirm the mission tests fail when 1.1 is reverted.
- [x] 1.3 Run the typecheck and the module/feature checks: `npm run typecheck` and `npm run test --prefix client -- src/features/missions`; verify both pass.
- [x] 1.4 Search other cards for the same pattern (`rg "setLogOpen|JobDetailModal" client/src/features`) and list any card where a modal is rendered in only one branch; report these in the final summary without changing them.

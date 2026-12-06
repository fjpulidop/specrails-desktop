# Proposal

## Why

A merge conflict blocks local integration of a delivery. Before this change, the card's Retry button resumed run settlement instead of retrying the failed integration. The delivery could stay in review even after the conflict was resolved. The person also had no way to resolve the conflict from the delivery review. This change lets them resolve and verify the conflict from review, or retry integration after resolving it elsewhere. Either way, integration stays an explicit, confirmed decision.

## What Changes

- A failed isolated local merge (a conflict, an assembly with no verifiable HEAD, or a failed final advance) now records the stable status `local_integration_failed` with a `blocked` outcome. The delivery stays `on_review`. Conflict details name the conflicting files and say to resolve the conflict and retry local integration.
- The delivery card (mission PR card, rail decision strip and the per-repository rows) tells a local integration failure apart from a settlement failure. On an integration failure it offers **Retry local integration** instead of the settlement Retry. That button goes through the existing local integration confirmation and sends the `merge-local` decision. Older `delivery_failed` rows with merge-failure details are recognised as integration failures too.
- If the person resolved and integrated the conflict outside Specrails, retrying `merge-local` records the delivery as `merged` through the usual decision path. The repository's push setting still applies.
- New project-scoped endpoints `GET` and `POST /api/projects/:projectId/pr-deliveries/:id/conflict-recovery` read and start a **Resolve and verify** attempt. They work only for an eligible delivery: one repository, local, still in review, with no PR. The delivery must have a retained clean isolated worktree and one completed verification run, and the conflict must be confirmed. The `POST` checks the exact delivery and base commits.
- A recovery attempt claims the delivery and merges the integration branch into a detached candidate in the retained worktree. A resolver agent resolves the conflicts. The frozen workflow's final verification then runs again on the candidate through a Core fork, with its log recorded as a job. The review only uses the new commit after verification passes and the delivery and base are unchanged. Otherwise the original delivery is restored and kept, and the attempt records the unresolved paths or the failure reason.
- Attempts are stored durably in a new `delivery_conflict_recoveries` table (migration 105). An interrupted active attempt reads back as failed.
- The review packet's merge preview offers **Resolve and verify** behind a confirmation dialog. It shows the attempt's phase, unresolved files and a link to the verification log, and it refreshes the delivery when the attempt settles. After a verified recovery, or after a local integration failure, review offers the confirmed local integration as its accept action.
- `mergeBaseIntoDelivery` accepts an optional `verifyCandidate` check on the detached candidate (before the feature branch moves), an overlay pathspec, and a worktree revalidation hook. `deliveryBaseResolver` is exported for reuse.
- English and Spanish copy, the delivery READMEs, the source map and the server boundary manifest are updated.

## Capabilities

### New Capabilities
- `local-delivery-conflict-recovery`: Resolving and verifying a conflicted local delivery from review, and retrying its local integration from the delivery card.

### Modified Capabilities

None. The existing specs have no requirement for local integration retry or review-time conflict recovery.

## Impact

- Server: `server/project-delivery-recovery.ts` (new), `server/project-router-loop-runs.ts` (routes), `server/project-delivery-base-refresh.ts`, `server/modules/delivery/{adapters/decisions/merge-local.ts,adapters/decisions/transitions.ts,domain/state.ts,runtime/delivery-base-refresh.ts}`, `server/db/migrations.ts` (migration 105), `server/modules/boundaries.json`.
- Client: delivery review page, merge preview, decision strip, repository rows, mission PR card, the new `useDeliveryRecovery` hook, and the en/es locales.
- API: two new routes under `/api/projects/:projectId/pr-deliveries/:id/conflict-recovery`. The `merge-local` failure response and status code change from the generic failure to `local_integration_failed`.

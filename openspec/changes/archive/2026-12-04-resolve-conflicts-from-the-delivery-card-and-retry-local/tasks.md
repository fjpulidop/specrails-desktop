# Tasks

## 1. Integration failure status and retry

- [x] 1.1 Record failed isolated local merges (conflict, unverifiable assembly, failed advance) as `blocked` / `local_integration_failed` while keeping `on_review`, and verify the rail decision tests pass
  - Evidence: server/modules/delivery/adapters/decisions/merge-local.ts, server/modules/delivery/domain/state.ts, server/modules/delivery/runtime/rail-pr-decision.test.ts "a merge conflict ABORTS…" and "assembles in a detached worktree…", tagged [spec:local-delivery-conflict-recovery/a-failed-local-integration-is-recorded-as-an-integration-failure] (asserts a conflict gives 502 merge_failed, outcome blocked, status local_integration_failed, aborted merge, untouched tickets)
- [x] 1.2 Name the conflicting files in the failure detail and verify the detail test passes
  - Evidence: server/modules/delivery/adapters/decisions/merge-local.ts, server/modules/delivery/adapters/decisions/merge-local-detail.test.ts, both tests tagged [spec:local-delivery-conflict-recovery/a-failed-local-integration-is-recorded-as-an-integration-failure] (asserts "CONFLICT with the base in src/cart.js, test/cart.test.js: resolve the conflict and retry local integration" and the stderr/stdout/exit fallback)
- [x] 1.3 Record a retried `merge-local` as `merged` when the delivery was already integrated externally, and verify the real-Git retry test passes
  - Evidence: server/modules/delivery/runtime/rail-pr-decision.test.ts "assembles in a detached worktree…", tagged [spec:local-delivery-conflict-recovery/retrying-integration-records-an-externally-integrated-delivery] (asserts the retry stays local_integration_failed while conflicted, then returns 200 merged after an external resolution, leaving HEAD at the person's commit)
- [x] 1.4 Offer **Retry local integration** through the existing confirmation on the mission card, rail strip and repository rows instead of the settlement retry, and verify the card test passes
  - Evidence: client/src/features/delivery/lib/pr-delivery.ts, client/src/features/missions/components/pr-decision-card/SettledActionRows.tsx, SettledPrBody.tsx, usePrDecisionActions.ts, usePrDecisionCardModel.tsx, client/src/features/delivery/components/RailPrDecisionStrip.tsx, RepositoryDeliveries.tsx, client/src/features/missions/components/__tests__/agent-pr-decision.test.tsx "retries local integration through confirmation after $statusCode" and "repository rows retry the repository's local integration instead of settlement", tagged [spec:local-delivery-conflict-recovery/the-delivery-card-retries-a-failed-local-integration-not-settlement] (asserts, for local_integration_failed and legacy delivery_failed, that there is no retry-delivery, a merge-local POST only after confirmation, and no /resume call; and that a repository row offers Retry local integration with its repositoryId instead of Retry)
- [x] 1.5 Add en/es copy for the status, the retry and the blocked note
  - Evidence: client/src/locales/{en,es}/{agent,common,dashboard}.json; no dedicated locale-parity test in the change set

## 2. Review-time conflict recovery (server)

- [x] 2.1 Append migration 105 `delivery_conflict_recoveries` for durable attempts
  - Evidence: server/db/migrations.ts, server/project-delivery-recovery.test.ts (runs on initDb(':memory:') and reads attempts back; "reads an active attempt left without its claim as interrupted", tagged [spec:local-delivery-conflict-recovery/recovery-attempts-persist-per-project])
- [x] 2.2 Let `mergeBaseIntoDelivery` verify a detached candidate before moving the branch, with overlay pathspec and revalidation, and export `deliveryBaseResolver`
  - Evidence: server/modules/delivery/runtime/delivery-base-refresh.ts, server/project-delivery-base-refresh.ts, server/modules/delivery/runtime/delivery-base-refresh.test.ts (asserts resolution, exact restore on failure, refusals, rollback)
- [x] 2.3 Prove that a Core fork from the final verification node re-verifies a detached candidate without moving the delivery branch
  - Evidence: server/modules/loops/runtime/loop-base-refresh-paired.test.ts, tagged [spec:local-delivery-conflict-recovery/recovery-verifies-a-resolved-candidate] (asserts succeeded or failed with verified true or false; the branch stays at the original; skipped when the retained Core CLI is missing)
- [x] 2.4 Implement eligibility, exact-commit admission, claim, background resolve and verify, publish and rollback in `project-delivery-recovery.ts`, and verify the real-Git tests pass
  - Evidence: server/project-delivery-recovery.ts, server/modules/delivery/adapters/decisions/transitions.ts, server/modules/boundaries.json, server/project-delivery-recovery.test.ts, tagged with the eligibility, target, exact-commit, claim, verification, publish and preservation requirements of local-delivery-conflict-recovery (asserts: verified candidate in the same delivery, grouped or not; unresolved paths go to manual_intervention_required; failed verification or a moved base restores the original; stale commits or a dirty worktree are refused with no attempt)
- [x] 2.5 Expose `GET` and `POST /:projectId/pr-deliveries/:id/conflict-recovery` with input validation
  - Evidence: server/project-router-loop-runs.ts; no route-level (supertest) test in the change set, only the coordinator tests in server/project-delivery-recovery.test.ts

## 3. Review-time conflict recovery (client)

- [x] 3.1 Add `useDeliveryRecovery` polling and start, keyed by project and delivery, through `getApiBase`
  - Evidence: client/src/features/delivery/hooks/useDeliveryRecovery.ts, client/src/features/delivery/pages/__tests__/ReviewPacketPage.test.tsx (asserts the POST body and the polled phase)
- [x] 3.2 Show **Resolve and verify** with confirmation, phase, unresolved files and the verification log in the merge preview. Disable decisions while active, and prefer the confirmed local integration after a failure or a verified recovery
  - Evidence: client/src/features/delivery/components/review-packet/PacketMergePreview.tsx, client/src/features/delivery/pages/ReviewPacketPage.tsx, client/src/features/delivery/lib/packet-verbs.ts, ReviewPacketPage.test.tsx, tagged [spec:local-delivery-conflict-recovery/review-starts-recovery-after-confirmation-and-shows-progress] and [spec:local-delivery-conflict-recovery/integration-stays-a-separate-confirmed-decision-after-recovery] (asserts the confirmation gate, "Verifying the updated delivery…", the log link to /jobs/verification, accept disabled, no decision sent, the manual outcome listing src/cart.ts, and that after a verified recovery the accept action is merge-local behind the irreversible confirmation)

## 4. Documentation

- [x] 4.1 Document recovery and retry in the delivery READMEs, and regenerate the source map
  - Evidence: server/modules/delivery/README.md, client/src/features/delivery/README.md, docs/internals/source-map.md; no test (documentation)

## 5. Requested manual verification

- [x] 5.1 Test the flow by hand on a throwaway project in a separately started Specrails instance, as asked on 2026-12-04 13:11 UTC
  - Evidence: no file in the change set and no automated test records this run; requested in the Intent session (see design.md Assumptions)

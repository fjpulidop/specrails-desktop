# Design

## Context

See proposal.md (Why). Local integration (`merge-local`) builds the merge in a disposable detached assembly worktree, then fast-forwards the integration branch. Before this change, a failed assembly gave the delivery a generic status. The card then offered the settlement Retry, which resumes run settlement and does not retry integration. Desktop already had an automatic base refresh (`mergeBaseIntoDelivery` + resolver agent) for the milestone chain. That path transfers delivery ownership through a normal Desktop fork.

## Goals / Non-Goals

**Goals:**
- Give a local integration failure a stable status, and retry exactly that action through the existing confirmation.
- Resolve and verify a confirmed conflict for one eligible local delivery from review, without touching the integration branch.
- Keep the original delivery intact unless a verified candidate replaces it.

**Non-Goals:**
- Recovery for multi-repository deliveries, continuations, or deliveries with a PR.
- Integrating automatically after recovery. Integration stays a separate, confirmed decision.
- Changing repository push settings or the local integration confirmation.

## Decisions

- **Stable status `local_integration_failed`.** `merge-local` persists assembly failures, including a failed final advance or a moved checkout, as `blocked` / `local_integration_failed` and keeps `on_review`. The client helper `isLocalIntegrationFailure` also recognises legacy `delivery_failed` rows by their merge detail prefix. This applies the recorded decision (2026-12-04 13:06 UTC): the card distinguishes an integration failure from a settlement failure.
- **Retry uses `merge-local` and the existing confirmation.** No new action type exists. The card, strip and repository rows open the same confirm dialog that **Integrate locally** uses. A retry after external integration goes through the normal decision path, which records `merged` and applies the push setting.
- **Recovery is a project-level coordinator (`server/project-delivery-recovery.ts`).** It reads settlement records, rail worktree ledger, frozen definition run, repositories and Git, and calls the agent runtime bridge. That makes it a composition-level runtime coordinator, so it lives next to `project-delivery-base-refresh.ts`, not inside the delivery module. It claims the delivery with the existing `refresh-on-base` operation token, so other actions are refused while it runs.
- **Verify on a detached candidate before the branch moves.** `mergeBaseIntoDelivery` gained an optional `verifyCandidate(commit)` callback. It runs after the merge commit exists and before `update-ref` moves the feature branch. Recovery forks Core directly (`runAgentRuntimeControl` fork from the verification node) instead of Desktop's normal fork, because the normal fork transfers delivery ownership at once. Overlay entries owned by settlement are excluded from cleanliness checks through `worktreePathspec` / `revalidateWorktree`.
- **Exact-commit admission.** The client sends the repository, delivery commit and base commit it was shown. The server re-checks them, re-checks the conflict with `previewPairMerge`, re-checks the worktree (registered, on branch, at the commit, clean), and re-asserts process admission and the delivery snapshot at each step.
- **Durable attempts.** Migration 105 appends `delivery_conflict_recoveries`. The client polls `GET` (every 1.2 s while active, 6 s otherwise) and reloads the packet when a known active attempt settles.

## Risks / Trade-offs

- [The verification fork can take up to 15 minutes] → The attempt is durable, the review disables decisions while it runs, and an interrupted attempt reads as failed.
- [Rollback of the feature branch can fail after a candidate exists] → The failure reason says the worktree could not be restored automatically.
- [Only one-repository deliveries are eligible] → Other deliveries still get **Retry local integration** after an external resolution.

## Blast radius

- `client/src/features/delivery/components/RailPrDecisionStrip.tsx`: shows **Retry local integration** (the `merge-local` confirmation) for a delivery with no PR and a local integration failure.
- `client/src/features/delivery/components/RepositoryDeliveries.tsx`: per-repository rows offer **Retry local integration** instead of the settlement retry on an integration failure.
- `client/src/features/delivery/components/review-packet/PacketMergePreview.tsx`: **Resolve and verify** button with confirmation, attempt phase, unresolved files, verification log link and error.
- `client/src/features/delivery/hooks/useDeliveryRecovery.ts` (added): polls and starts the conflict-recovery endpoint per project and delivery, and reports settle and busy state.
- `client/src/features/delivery/lib/packet-verbs.ts`: `preferLocalIntegration` input makes review's accept action the confirmed `merge-local`.
- `client/src/features/delivery/lib/pr-delivery.ts`: `local_integration_failed` status code and the `isLocalIntegrationFailure` helper, which also covers legacy rows.
- `client/src/features/delivery/pages/__tests__/ReviewPacketPage.test.tsx`: tests for starting recovery after confirmation, for the manual outcome, and for the confirmed local integration offered after a verified recovery.
- `client/src/features/delivery/pages/ReviewPacketPage.tsx`: wires the recovery hook, disables decisions while recovery runs, shows the failure detail, and prefers local integration after a failure or a verified recovery.
- `client/src/features/delivery/README.md`: documents local conflict recovery and the retry.
- `client/src/features/missions/components/__tests__/agent-pr-decision.test.tsx`: tests that retrying local integration goes through the confirmation for both status forms, and that repository rows retry their own local integration instead of settlement.
- `client/src/features/missions/components/pr-decision-card/SettledActionRows.tsx`: mission card shows **Retry local integration** plus review instead of the settlement retry.
- `client/src/features/missions/components/pr-decision-card/SettledPrBody.tsx`: shows the local integration blocked note.
- `client/src/features/missions/components/pr-decision-card/usePrDecisionActions.ts`: handles the `merge-local` retry outcome on the card (failure copy and the refresh after an accepted decision).
- `client/src/features/missions/components/pr-decision-card/usePrDecisionCardModel.tsx`: exposes the model inputs the integration-failure rows need (confirm setter, repository-delivery flag).
- `client/src/locales/en/agent.json`: English mission card copy (retry local integration, blocked note).
- `client/src/locales/en/common.json`: English label for the `local_integration_failed` status.
- `client/src/locales/en/dashboard.json`: English strip, review and merge-preview recovery copy.
- `client/src/locales/es/agent.json`: Spanish mission card copy.
- `client/src/locales/es/common.json`: Spanish status label.
- `client/src/locales/es/dashboard.json`: Spanish strip, review and recovery copy.
- `docs/internals/source-map.md`: regenerated for the added source and test files.
- `server/db/migrations.ts`: appends migration 105, `delivery_conflict_recoveries` and its index.
- `server/modules/boundaries.json`: declares the delivery and loops subpaths the new coordinator imports.
- `server/modules/delivery/adapters/decisions/merge-local-detail.test.ts`: the conflict detail names the files and asks to retry local integration.
- `server/modules/delivery/adapters/decisions/merge-local.ts`: persists assembly and advance failures as `blocked` / `local_integration_failed`, and adds the conflict-aware failure detail.
- `server/modules/delivery/adapters/decisions/transitions.ts`: `finalizeTransition` accepts a narrow dependency set, so the project context can publish a recovered delivery.
- `server/modules/delivery/domain/state.ts`: adds the `local_integration_failed` status code.
- `server/modules/delivery/README.md`: documents local delivery conflict recovery and the retry.
- `server/modules/delivery/runtime/delivery-base-refresh.test.ts`: covers base refresh under the new optional inputs (resolution, rollback, refusals).
- `server/modules/delivery/runtime/delivery-base-refresh.ts`: optional `verifyCandidate` on the detached candidate, plus `worktreePathspec` and `revalidateWorktree`.
- `server/modules/delivery/runtime/rail-pr-decision.test.ts`: conflict now records `local_integration_failed`; a retry after external resolution records `merged`.
- `server/modules/loops/runtime/loop-base-refresh-paired.test.ts`: a Core fork from the final verification node re-verifies a detached candidate without moving the delivery branch, both pass and fail.
- `server/project-delivery-base-refresh.ts`: exports `deliveryBaseResolver` for reuse by recovery.
- `server/project-delivery-recovery.test.ts` (added): end-to-end tests with real Git for verified, unresolved, failed-verification, moved-base and stale or dirty refusals, plus an interrupted attempt reading as failed.
- `server/project-delivery-recovery.ts` (added): eligibility, status read, admission, the background recovery attempt, verification fork and rollback.
- `server/project-router-loop-runs.ts`: `GET` and `POST /:projectId/pr-deliveries/:id/conflict-recovery` routes.

## Rejected alternatives

- Using Desktop's normal definition-run fork to re-verify. Code comment in `verifyCandidate`: it "transfers delivery ownership immediately, which would replace the original before verification passes."
- Resuming run settlement as the retry for an integration failure. The recorded decision (2026-12-04 13:06 UTC) replaced it with the integration retry.

No other alternatives were recorded.

## Non-Goals

- No recovery for deliveries with more than one repository or run, with a PR, or for continuations.
- No automatic integration after a verified recovery.
- No change to the integration confirmation dialog or repository push settings.
- No change to the existing milestone-chain base refresh behaviour beyond the optional inputs.

## Assumptions

- The exact before and after hunks were not inspected for several modified files: `transitions.ts`, `state.ts`, `usePrDecisionActions.ts`, `usePrDecisionCardModel.tsx`, `SettledPrBody.tsx`, `boundaries.json`, the locale files and the base-refresh tests. Their reasons above come from the current code and how the new code uses it.
- Requests 2 to 4 (2026-12-04 13:11 UTC: "Puedes probar tu con un proyecto de prueba?", "mas que dentro de este worktree", "seria que levantase specrails y ahi creases el proyecto de prueba etc") asked the agent to test the flow by hand: start the modified Specrails and create a throwaway test project outside this worktree. They do not change product behaviour, and no file in the change set records that run. They are treated as requested manual verification, and tasks.md records them without test evidence.
- No intent constraint was superseded. Recovery is limited to one local delivery in one repository with no PR. Integration still goes through the existing confirmation and push settings.

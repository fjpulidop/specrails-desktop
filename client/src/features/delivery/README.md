# delivery

This capability owns its UI, state, feature utilities and adjacent tests.
Shared rendering primitives, API origin/auth and project cache remain outside features.

<!-- audit-client-features:begin (generated: public subpaths and feature dependencies; edit outside this block) -->
## Public subpaths

These are the explicit entry points consumed by application composition or other
features. Keep imports focused on a subpath so importing a model does not eagerly
load every UI component. Changes to this surface require updating the boundary manifest.

- [components/LocalStashNotice.tsx](components/LocalStashNotice.tsx)
- [components/LoopChip.tsx](components/LoopChip.tsx)
- [components/RailPrDecisionStrip.tsx](components/RailPrDecisionStrip.tsx)
- [components/RepositoryDeliveries.tsx](components/RepositoryDeliveries.tsx)
- [components/SafetyArchiveNotice.tsx](components/SafetyArchiveNotice.tsx)
- [components/TargetPrLaunchDialog.tsx](components/TargetPrLaunchDialog.tsx)
- [components/TopRiskLine.tsx](components/TopRiskLine.tsx)
- [context/RailPrDecisionContext.tsx](context/RailPrDecisionContext.tsx)
- [lib/base-moved.ts](lib/base-moved.ts)
- [lib/delivery-run-state.ts](lib/delivery-run-state.ts)
- [lib/pr-ci.ts](lib/pr-ci.ts)
- [lib/pr-delivery.ts](lib/pr-delivery.ts)
- [lib/pr-follow-up-scope.ts](lib/pr-follow-up-scope.ts)
- [lib/safety-archives-api.ts](lib/safety-archives-api.ts)
- [pages/ReviewPacketPage.tsx](pages/ReviewPacketPage.tsx)

## Feature dependencies

- [builder](../builder/README.md)
- [code](../code/README.md)
- [jobs](../jobs/README.md)
- [projects](../projects/README.md)
- [rails](../rails/README.md)
- [recovery](../recovery/README.md)
- [specs](../specs/README.md)

Dependencies record existing collaboration; they do not claim every feature is
independent or that this is a hexagonal frontend. Pure models should not gain
React, network or native-shell dependencies. Bind effects in hooks and adapters.
<!-- audit-client-features:end -->

The review packet's **Changes** tab lives in
[components/review-packet/ChangesTab.tsx](components/review-packet/ChangesTab.tsx) (tree, virtualised
diff, annotations, ask-the-agent addendum, viewed marks, `j k n p v` keys) over the pure
[lib/changes-model.ts](lib/changes-model.ts) and [lib/viewed-files.ts](lib/viewed-files.ts). The editor
URL builder and preference are shared in `client/src/lib/open-in-editor.ts`. See
[the review packet guide](../../../../docs/internals/review-packet.md#changes-tab-in-app-diff-review).

Run the adjacent tests with `npm run test --prefix client -- src/features/delivery`.
For moves, update imports and mocks together, then run client coverage and typecheck.
Validate navigation with `node scripts/audit-client-features.mjs --check`.

**Merge preview.** [`lib/merge-preview-store.ts`](lib/merge-preview-store.ts) keeps one copy of a
project's `GET /rails/merge-preview` for every strip on screen (one request per refresh, keyed by
project id, refetched after 15 s on mount and, debounced 1 s, on `rail.pr_state`, `rail.job_completed`,
`rail.job_stopped` and `rail.merge_preview` of that project). [`useMergePreview`](hooks/useMergePreview.ts)
reads it; [`MergePreviewLine`](components/MergePreviewLine.tsx) draws it on the decision strip (nothing
when the merge is clean and the base did not move) and, detailed, in the packet's
[`PacketMergePreview`](components/review-packet/PacketMergePreview.tsx). Conflicts with the base or a
sibling take the `blocked` look (`mergePreviewRunState` in [`lib/merge-preview.ts`](lib/merge-preview.ts)).

**Local conflict recovery.** Review offers **Resolve and verify** when an
eligible local delivery conflicts with its integration branch. The merge
preview shows the latest recovery attempt and links to the verification log.
After recovery passes, review offers the existing confirmed local integration.
The delivery card also offers **Retry local integration** after a failed merge.

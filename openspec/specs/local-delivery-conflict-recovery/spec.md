# local-delivery-conflict-recovery Specification

## Purpose
Lets a person complete a local delivery that a merge conflict blocked. They can resolve and verify the conflict from delivery review, or retry local integration from the delivery card after resolving it elsewhere. Integration stays an explicit, confirmed decision.

## Requirements

### Requirement: A failed local integration is recorded as an integration failure
When an isolated local merge fails (a merge conflict, an assembly with no verifiable HEAD, or a failed final advance of the integration branch), the system SHALL keep the delivery in review. It SHALL record the stable status `local_integration_failed` with a `blocked` outcome and a readable detail. The integration branch, the person's checkout and the ticket statuses SHALL stay unchanged.

#### Scenario: A merge conflict blocks local integration
- **WHEN** the person confirms local integration and merging the delivery into the integration branch conflicts
- **THEN** the response is `502 merge_failed` with a detail containing `CONFLICT`
- **AND** the delivery stays `on_review` with outcome `blocked` and status `local_integration_failed`
- **AND** the merge is aborted, the integration branch HEAD and working tree are unchanged, and the tickets keep their review status

#### Scenario: The failure detail names the conflicting files
- **WHEN** Git reports content conflicts in `src/cart.js` and `test/cart.test.js`
- **THEN** the recorded detail reads `CONFLICT with the base in src/cart.js, test/cart.test.js: resolve the conflict and retry local integration`

#### Scenario: Other merge failures stay readable
- **WHEN** the merge fails without conflict lines
- **THEN** the detail is the first line of Git's stderr, then the first line of stdout, then `exit <code>`

### Requirement: The delivery card retries a failed local integration, not settlement
For a delivery with no PR and a local integration failure, the delivery card SHALL offer **Retry local integration** in place of the settlement retry. This applies to the mission card, the rail decision strip and the per-repository rows. A local integration failure means status `local_integration_failed`, or a legacy `delivery_failed` whose detail starts with `merging '…': ` or `advancing '…': `, or equals `isolated assembly produced no verifiable HEAD`.

#### Scenario: Retry from the mission card goes through the existing confirmation
- **WHEN** a blocked delivery shows `local_integration_failed` and the person clicks **Retry local integration**
- **THEN** no decision request is sent until the local integration confirmation is accepted
- **AND** accepting sends the `merge-local` decision with the current `on_review` decision
- **AND** the settlement retry is not offered and no run resume request is sent

#### Scenario: Legacy merge failures are recognised
- **WHEN** a blocked delivery has status `delivery_failed` with detail `merging 'abc': CONFLICT in app.ts`
- **THEN** the card offers **Retry local integration** through the same confirmation

#### Scenario: Repository rows retry the repository's integration
- **WHEN** a repository delivery row without a PR has a local integration failure
- **THEN** the row offers **Retry local integration** as its `merge-local` action and does not offer the settlement retry

### Requirement: Retrying integration records an externally integrated delivery
Retrying `merge-local` SHALL re-run the usual local integration decision. When the verified delivery commit is already on the integration branch, for example because the person resolved and integrated the conflict outside Specrails, the retry SHALL record the delivery as `merged` without moving the integration branch. The repository's push setting SHALL still apply.

#### Scenario: Retry after an external resolution
- **WHEN** a local integration failed on a conflict, the person then integrated the delivery commits and resolved the conflict on the integration branch themselves, and retries local integration
- **THEN** the response is `200` with decision `merged`, the delivery is `merged`, and the integration branch HEAD is still the person's resolution commit

#### Scenario: Retry while the conflict remains
- **WHEN** the person retries local integration and the conflict is still present
- **THEN** the response is again `502 merge_failed` and the delivery keeps status `local_integration_failed`

### Requirement: Recovery is limited to eligible local deliveries
A delivery SHALL be eligible for conflict recovery only when all of the following hold:
- one repository, in review, with no PR, not a continuation, and no operation in progress
- one completed verification run with no successor
- a clean retained isolated worktree, separate from the repository checkout, on the delivery branch at the delivery commit

#### Scenario: A dirty worktree is not eligible
- **WHEN** the retained worktree has uncommitted changes
- **THEN** the recovery status has `target: null` and no attempt

#### Scenario: Grouped single-repository delivery
- **WHEN** the delivery is a one-repository group whose member repository conflicts
- **THEN** the target names the member repository and recovery applies to the member delivery

### Requirement: Review reads a confirmed conflict as a recovery target
`GET /api/projects/:projectId/pr-deliveries/:id/conflict-recovery` SHALL return the latest attempt. When the delivery is eligible and a merge preview against the current integration branch confirms conflicts, it SHALL also return a `target`. The target holds the repository id, the exact delivery commit and the exact base commit. The response also includes `conflictFiles` and `baseCommit`.

#### Scenario: An eligible delivery with a confirmed conflict
- **WHEN** an eligible delivery's commit conflicts with the integration branch in `cart.js`
- **THEN** the response contains `target` with the repository id, delivery commit and base commit, and `conflictFiles` `['cart.js']`

### Requirement: Starting a recovery requires exact commits
`POST /api/projects/:projectId/pr-deliveries/:id/conflict-recovery` SHALL require `repositoryId`, `expectedDeliveryCommit` and `expectedBaseCommit`, with both commits as exact 40- or 64-character ids; otherwise it SHALL answer `400`. It SHALL answer `409` and record no attempt when the delivery is ineligible or busy, a commit no longer matches, there is no confirmed conflict, or the worktree is unavailable or dirty.

#### Scenario: Stale commits are refused
- **WHEN** the request's expected base or delivery commit no longer matches
- **THEN** the request is refused (`The integration branch changed…` or `The delivery changed…`), the resolver is not called, and no attempt is recorded

### Requirement: An admitted recovery claims the delivery and runs in the background
On admission the system SHALL claim the delivery so other actions are refused, record a `resolving` attempt, and answer `202` with the attempt id. The recovery SHALL continue in the background.

#### Scenario: A second start while one is active
- **WHEN** an attempt is still verifying and another start is requested
- **THEN** the request is refused as already in progress

### Requirement: Recovery verifies a resolved candidate
A recovery SHALL merge the integration branch commit into a detached candidate in the retained worktree, and a resolver agent SHALL resolve the conflicts. The attempt SHALL record `verifying`, the candidate commit and a verification job. It SHALL then repeat the frozen workflow's final verification on the candidate through a Core fork, logging to that job. The integration branch SHALL NOT be modified.

#### Scenario: The original stays in place during verification
- **WHEN** verification of the candidate is running
- **THEN** the worktree HEAD is the candidate, while the feature branch and the delivery commit are still the original

### Requirement: Only a verified candidate replaces the delivery commit
After verification passes, while the delivery and integration branch still match, the attempt SHALL move the feature branch and update the same delivery to the candidate. The delivery SHALL stay `on_review` and `ready_for_review`, and the attempt SHALL be `verified`.

#### Scenario: Verified candidate becomes reviewable in the same delivery
- **WHEN** the resolver resolves the conflict and verification passes
- **THEN** the attempt is `verified` with its original, base and candidate commits, and the verification job is `completed`
- **AND** the delivery is `on_review` with `delivery_sha` set to the candidate and no operation; for a grouped delivery the member's delivery commit is the candidate too
- **AND** the integration repository HEAD is unchanged and clean

### Requirement: Failed recovery preserves the original delivery
When conflicts stay unresolved or the resolver fails, the attempt SHALL be `manual_intervention_required` with the unresolved paths. Any other failure SHALL make it `failed` with a reason. In every case the delivery commit, the feature branch and the worktree SHALL be restored to the original, and the claim SHALL be released.

#### Scenario: Unresolved paths
- **WHEN** the resolver leaves `cart.js` conflicted
- **THEN** the attempt is `manual_intervention_required` with `unresolvedPaths` `['cart.js']`, verification never runs, and the delivery and worktree stay at the original commit and clean

#### Scenario: Verification fails or the base moves
- **WHEN** verification throws, or the integration branch moves during verification
- **THEN** the attempt is `failed` with the candidate commit and a reason, and the delivery and worktree are back at the original commit and clean

### Requirement: Recovery attempts persist per project
Each attempt SHALL be stored durably in the project database. The stored attempt holds its delivery, repository, original and base commits, phase, candidate commit, verification run id, unresolved paths and failure reason. It SHALL be readable after navigation or a dropped response. An attempt left `resolving` or `verifying` without its claim SHALL read as `failed`, with the reason that it was interrupted.

#### Scenario: Status survives navigation
- **WHEN** the client drops the POST response or leaves the review and returns
- **THEN** `GET …/conflict-recovery` returns the latest attempt with its phase and evidence

### Requirement: Review starts recovery after confirmation and shows progress
The review packet's merge preview SHALL offer **Resolve and verify** when the status has a target. It SHALL start the attempt only after a confirmation dialog. While the attempt is active, review SHALL show its phase and a verification log link, poll, and disable review decisions. A `manual_intervention_required` attempt SHALL list the unresolved files.

#### Scenario: Start after confirmation
- **WHEN** the person clicks **Resolve and verify** and confirms in the dialog
- **THEN** the POST carries the exact target, the page shows `Verifying the updated delivery…` with an **Open verification log** link to the verification job, and the accept action is disabled
- **AND** no decision is sent

#### Scenario: Manual outcome lists files
- **WHEN** the latest attempt is `manual_intervention_required` with `src/cart.ts`
- **THEN** the review shows that some files still need manual attention, lists `src/cart.ts`, and does not offer **Resolve and verify**

### Requirement: Integration stays a separate confirmed decision after recovery
When an attempt settles, review SHALL reload the delivery. After a verified recovery whose candidate is the delivery commit, or after a local integration failure, review's accept action SHALL be the confirmed local integration. Review SHALL never integrate automatically.

#### Scenario: Accept after verification
- **WHEN** the latest attempt is `verified` and its candidate is the delivery commit
- **THEN** review offers local integration as its accept action, which requires the irreversible confirmation

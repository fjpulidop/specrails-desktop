/**
 * `decision` is the user/action lifecycle only. Execution truth and delivery
 * readiness are deliberately orthogonal columns below: a successful agent run
 * can have a blocked commit/ref stage, and an open PR can be unchanged.
 */
export type PrDecision =
  | 'building'
  | 'on_review'
  | 'no_changes'
  | 'pr_draft'
  | 'pr_ready'
  | 'pr_closed'
  | 'completed'
  | 'merged'
  | 'discarded'
  | 'superseded'
  | 'implementation_failed'
  | 'pr_failed'

/** How far a Create-PR attempt got (the pr-publisher degradation ladder), independent of `decision`. */
export type PrDeliveryState = 'none' | 'local-only' | 'pushed' | 'pr-created'

/** Which surface launched the rail; `agent-chat` rows carry an origin_conversation_id. */
export type PrOriginSurface = 'dashboard' | 'agent-chat'

/** The engine's immutable aggregate result — never derived from Git delivery. */
export type PrImplementationOutcome =
  | 'running'
  | 'succeeded'
  | 'partially_succeeded'
  | 'failed'
  | 'unknown'

/** How far the verified result can safely progress through delivery. */
export type PrDeliveryOutcome =
  | 'pending'
  | 'ready'
  | 'delivered'
  | 'partial'
  | 'no_changes'
  | 'retryable_failure'
  | 'blocked'
  | 'not_started'
  | 'unknown'

/** Stable machine reason; clients localize these rather than raw git stderr. */
export type PrDeliveryStatusCode =
  | 'restart_pending'
  | 'implementation_running'
  | 'implementation_failed'
  /** A person stopped the run before it delivered; nothing failed. */
  | 'run_stopped'
  | 'ready_for_review'
  | 'partial_success'
  | 'partial_delivery'
  | 'existing_pr_updated'
  | 'no_changes'
  | 'commit_failed'
  | 'branch_verification_failed'
  | 'push_failed'
  | 'settlement_interrupted'
  | 'recovery_unavailable'
  | 'operation_interrupted'
  | 'delivery_failed'
  | 'local_integration_failed'
  | 'pr_draft_ready'
  | 'pr_ready'
  | 'pr_closed'
  | 'merged'
  | 'discarded'
  | 'superseded'
  | 'cleanup_incomplete'
  /** Intent → Spec ended because the reviewer (or the checks) still requested changes after the bounded repair rounds. */
  | 'review_changes_requested'
  /** The adopted Intent worktree went back to its Intent ("Back to Intent"); this delivery is closed. */
  | 'returned_to_flow'
  /** Integrated locally, but re-applying the person's stashed uncommitted work conflicted; the stash is kept. */
  | 'local_changes_attention'
  /** pr-ci-loop: the CI loop left the attached PR green (or without checks). */
  | 'ci_green'
  /** pr-ci-loop: the CI loop stopped before the checks turned green; the PR is unchanged beyond what it pushed. */
  | 'ci_needs_attention'

/** `refresh-on-base`: the automatic base refresh merges the integrated base into the delivery (and an agent resolves its conflicts). */
export type PrDecisionOperation = 'checkout' | 'create-pr' | 'publish' | 'discard' | 'dismiss' | 'poll-merge' | 'reopen' | 'merge-local' | 'acknowledge-no-changes' | 'recover-and-retry' | 'refresh-on-base'


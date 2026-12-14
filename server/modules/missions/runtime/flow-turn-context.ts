import type { SessionPolicyInput } from '../../agent-sessions'

/**
 * Intent mode as missions see it (arch section 4.5). An injected port: the
 * composition root binds it to the Intent module, so missions never import Intent
 * or delivery and learn nothing about worktrees beyond a cwd.
 */
export interface IntentTurn {
  flowId: string
  /** The Intent worktree: the Core session's cwd. */
  cwd: string
  /** Branch checked out in the worktree (shown to the agent on the user turn). */
  branch: string | null
  /** A Core session distinct from the mission's (`flow:<flowId>[:<generation>]`): cwd is fixed at open. */
  coreSessionId: string
  /** The static Intent persona (byte-stable). */
  systemPrompt: string
  /** Permission/tool fields of the Intent session policy. */
  policy: Required<Pick<SessionPolicyInput, 'permissions' | 'tools'>>
  /** Back to Intent: the review the agent must see on this turn (rides the user
   * turn, never the byte-stable system prompt). Absent once delivered. */
  briefing?: string
  /** A solution across several repositories: every worktree the agent may work
   * in (the cwd's first), all on the same branch. Absent ⇒ only `cwd`. */
  worktrees?: Array<{ name: string; path: string }>
  /** The order the repositories' pull requests can merge in, as text (`A → B & C`). */
  launchOrder?: string
}

/**
 * The plan reminder every Intent turn carries (in the persona alone, agents
 * skipped it for short changes). The persona holds the full rule; this is the
 * per-turn nudge, kept short because it rides every message.
 */
export const INTENT_PLAN_REMINDER = 'Plan: several steps → show it first; parallel steps OK: in_progress as each starts, completed once verified; helpers start with [step N]'

/**
 * The Intent segment of the per-turn header (` | Intent: … | Plan: …`). Only
 * facts that hold for the whole Intent: the worktree(s), branch and launch
 * order; the static rules live in the byte-stable persona. Replaces the long
 * inline note of earlier versions (same facts, ~60% fewer characters). The
 * volatile telemetry line is not part of it: it goes last in Desktop's part of
 * the turn (docs/internals/prompt-caching.md), so this segment repeats the same
 * bytes on every turn of the Intent.
 */
export function intentTurnNote(turn: Pick<IntentTurn, 'cwd' | 'branch' | 'worktrees' | 'launchOrder'>, options: { slots?: string | null; spec?: string | null } = {}): string {
  const where = turn.worktrees?.length
    ? `worktrees=${turn.worktrees.map((worktree) => `${worktree.name}:${JSON.stringify(worktree.path)}`).join(', ')}${turn.branch ? ` branch=${turn.branch} (all)` : ''} (write only inside these; cwd is the first) | Launch order: ${turn.launchOrder ?? 'not set'}`
    : `worktree=${JSON.stringify(turn.cwd)}${turn.branch ? ` branch=${turn.branch}` : ''} (write only inside it)`
  // `slots`: the project's execution slot classes (`Slots: …`), absent when none are declared.
  // `spec`: what the living spec of this Intent still misses (absent when nothing, or when Specrails keeps none).
  return ` | Intent: ${where} | ${INTENT_PLAN_REMINDER}${options.slots ? ` | ${options.slots}` : ''}${options.spec ? ` | Spec still misses: ${options.spec}` : ''}`
}

export interface IntentTurnContext {
  /** The ACTIVE Intent of a conversation, or null (paused, ended or none):
   * the turn then runs exactly like a normal read-only mission turn. */
  forConversation(conversationId: string): IntentTurn | null
  /** Whether the operator may OFFER Intent on this turn (Intent available for the
   * pinned project and no Intent open in this conversation). Optional; a missing
   * or failing check means "not offerable". Rides the user turn, never the
   * byte-stable system prompt. */
  offerable?(conversationId: string): Promise<boolean>
  /** A turn that carried `briefing` completed: the Intent clears it. Optional; never throws into a turn. */
  briefingDelivered?(conversationId: string, flowId: string): Promise<void>
  /** The Intent's Core session cannot serve this turn (closed, or another provider):
   * commit a new session id and return the turn for it (null: no active Intent). */
  renewSession?(conversationId: string, flowId: string): Promise<IntentTurn | null>
  /** What a session renewal hands over besides the plan: the agent's handoff note and the
   * files changed against the Intent's base. Optional; null when unknown. Never throws into a turn. */
  handoff?(conversationId: string, flowId: string): Promise<IntentHandoffFacts | null>
}

/** An Intent's state for a session handoff (automatic renewal at a plan-step boundary). */
export interface IntentHandoffFacts {
  /** `.specrails/intent-handoff.md` in the Intent's working directory, as the agent left it (null: missing). */
  note: string | null
  branch: string | null
  baseSha: string | null
  /** Git status + diffstat against the base, every repository of the Intent. */
  files: Array<{ path: string; status: string; additions: number | null; deletions: number | null }>
  totals: { files: number; additions: number; deletions: number }
  /** Steps the Intent delegated that are still open: Desktop runs them apart and they outlive the session. */
  delegatedSteps?: Array<{ ref: string; step: string; state: string }>
  /** The Intent spec's open questions nobody answered yet (its intent artifact); absent when none. */
  openQuestions?: string[]
}

/**
 * The Intent session boundary, the same one rail write roles run with: no
 * interactive approvals (Claude `--dangerously-skip-permissions`, Codex
 * `danger-full-access`) so the agent can run the typecheck, tests and
 * installs a headless session cannot get approved, default tools. Containment
 * is the same as a rail's, not an OS sandbox: cwd = the Intent worktree, the
 * persona rule never to touch anything outside it, and the worktree's own
 * branch (docs/internals/flow-mode.md#permissions). Normal mission turns keep
 * their read-only boundary (missionSessionBoundary).
 */
export const FLOW_SESSION_BOUNDARY: IntentTurn['policy'] = Object.freeze({
  permissions: 'bypass',
  tools: Object.freeze({ mode: 'default' }),
}) as IntentTurn['policy']

import type { SessionPolicyInput } from '../../agent-sessions'

/**
 * How a conversation's turns run while it builds a Spec, as missions see it. An
 * injected port: the composition root binds it to the harness
 * (`harness/runtime/build-turns.ts`), so missions never import the harness and
 * learn nothing about a checkout beyond a cwd. The names keep the word Intent
 * from the mode this port was made for.
 */
export interface IntentTurn {
  flowId: string
  /** The Intent worktree: the Core session's cwd. */
  cwd: string
  /** Branch checked out in the worktree (shown to the agent on the user turn). */
  branch: string | null
  /** A Core session distinct from the mission's, of this conversation alone (`flow:<flowId>…`, see `build-turns.ts`): cwd is fixed at open. */
  coreSessionId: string
  /** The static Intent persona (byte-stable). */
  systemPrompt: string
  /** Permission/tool fields of the Intent session policy. */
  policy: Required<Pick<SessionPolicyInput, 'permissions' | 'tools'>>
  /** Back to Intent: the review the agent must see on this turn (rides the user
   * turn, never the byte-stable system prompt). Absent once delivered. */
  briefing?: string
  /** What `briefing` covers, handed back with `briefingDelivered`: what came while the turn ran is told with the next one. */
  told?: readonly string[]
  /**
   * The agent of this conversation defined the Spec, and nobody built it yet: it can go on building it in the provider
   * session it already has. What it is told then, in place of `briefing`: with the instructions of a build, because that
   * session may keep the ones it was opened with (`systemPrompt` then counts once it compacts). Absent once delivered, like that one.
   */
  goesOn?: string
  /** A solution across several repositories: every worktree the agent may work
   * in (the cwd's first), all on the same branch. Absent ⇒ only `cwd`. */
  worktrees?: Array<{ name: string; path: string }>
  /** Nobody has answered in its session yet: it has nothing that a new one would lose. */
  isNew?: true
  /** A build turn of a Spec built alone on a rail: the agent runs without the person (no destructive action). */
  alone?: boolean
}

/**
 * The Intent segment of the per-turn header (` | Intent: …`). Only
 * facts that hold for the whole build: the worktree(s) and branch; the static
 * rules live in the byte-stable persona. Replaces the long
 * inline note of earlier versions (same facts, ~60% fewer characters). The
 * volatile telemetry line is not part of it: it goes last in Desktop's part of
 * the turn (docs/internals/prompt-caching.md), so this segment repeats the same
 * bytes on every turn of the Intent.
 */
export function intentTurnNote(turn: Pick<IntentTurn, 'cwd' | 'branch' | 'worktrees'>, options: { slots?: string | null } = {}): string {
  const where = turn.worktrees?.length
    ? `worktrees=${turn.worktrees.map((worktree) => `${worktree.name}:${JSON.stringify(worktree.path)}`).join(', ')}${turn.branch ? ` branch=${turn.branch} (all)` : ''} (write only inside these; cwd is the first)`
    : `worktree=${JSON.stringify(turn.cwd)}${turn.branch ? ` branch=${turn.branch}` : ''} (write only inside it)`
  // `slots`: the project's execution slot classes (`Slots: …`), absent when none are declared.
  return ` | Intent: ${where}${options.slots ? ` | ${options.slots}` : ''}`
}

export interface IntentTurnContext {
  /** Where and how the turns of a conversation that builds a Spec run, or null:
   * the turn then runs exactly like a normal read-only mission turn. */
  forConversation(conversationId: string): IntentTurn | null
  /** Its Spec is built with nobody there: whoever supervises it decides when it goes on. */
  isAlone?(conversationId: string): boolean
  /** A turn that carried `briefing` completed: it is not sent again. Optional; never throws into a turn. */
  briefingDelivered?(conversationId: string, flowId: string, told?: readonly string[]): Promise<void>
  /** The build's Core session cannot serve this turn (closed, or another provider):
   * commit a new session id and return the turn for it (null: nothing is being built). */
  renewSession?(conversationId: string, flowId: string): Promise<IntentTurn | null>
}

/**
 * The Intent session boundary, the same one rail write roles run with: no
 * interactive approvals (Claude `--dangerously-skip-permissions`, Codex
 * `danger-full-access`) so the agent can run the typecheck, tests and
 * installs a headless session cannot get approved, default tools. Containment
 * is not an OS sandbox: cwd = the Spec's checkout, the rule never to touch
 * anything outside it, and the checkout's own branch. Normal mission turns keep
 * their read-only boundary (missionSessionBoundary).
 */
export const FLOW_SESSION_BOUNDARY: IntentTurn['policy'] = Object.freeze({
  permissions: 'bypass',
  tools: Object.freeze({ mode: 'default' }),
}) as IntentTurn['policy']

/**
 * Ports of the delegation use cases: each one is what a use case needs, never a
 * mirror of an adapter. The composition binds them to the project's database,
 * Git, the loop engine and the missions' session state.
 */
import type {
  DelegatedStep, DelegationSettings, IntegrationOutcome, IntegrationStrategy, ParentRef, StepDiffstat, StepFileChange,
} from './domain'

export interface DelegatedStepStore {
  insert(step: DelegatedStep): void
  /** Writes the whole row by id. */
  save(step: DelegatedStep): void
  get(id: string): DelegatedStep | null
  listByParent(parent: ParentRef): DelegatedStep[]
  listByConversation(conversationId: string): DelegatedStep[]
  /** Every step not in a terminal state (startup reconciliation, safe points). */
  listOpen(): DelegatedStep[]
  findByRun(runId: string): DelegatedStep | null
}

/** Where a parent works, and what its steps run on. */
export interface ParentWorkspace {
  parent: ParentRef
  /** The parent still accepts steps (an active Intent, a running run). */
  active: boolean
  /** The parent's working tree: snapshots are taken from it and results land in it. */
  worktreePath: string
  /** Project repository of that working tree (null = the primary). */
  repositoryId: string | null
  /** Naming input for the step worktree mount (the parent's spec), 0 when none. */
  ticketId: number
  /** The orchestrator's mission, when it has one. */
  conversationId: string | null
  /** The engine of the steps' turns: the mission's own (or the run's). */
  provider: string
  model: string | null
  effort: string | null
  /**
   * What a spec sync of this parent derives from (an Intent session): the commit its work is measured
   * against, the change an earlier run derived for it, and when the session started. Absent: the parent
   * has no OpenSpec change of its own to keep, and a spec sync is refused.
   */
  derivation?: { baseSha: string | null; changeId: string | null; since: string }
  /**
   * The other repositories a multi-repository Intent works in, each with its own working tree. Only the
   * steps Specrails runs itself (a pre-hand-off, a spec sync) cover them: an orchestrator's own step
   * works in the parent's working tree alone.
   */
  companions?: Array<{ repositoryId: string; worktreePath: string; baseSha: string | null }>
}

export interface StepParents {
  resolve(parent: ParentRef): ParentWorkspace | null
}

export interface StepGit {
  /**
   * A commit of the working tree as it is now (tracked changes and new
   * non-ignored files, Specrails' overlay left out), parented on HEAD. The
   * worktree's HEAD, branch and index are never touched.
   */
  snapshot(input: { worktreePath: string; provider: string; repositoryId?: string | null }): Promise<{ sha: string }>
  /** Commits the step worktree's result on its branch (parent: the base). */
  commitResult(input: { worktreePath: string; branch: string; baseSha: string; provider: string; repositoryId?: string | null; message: string }): Promise<{ sha: string; files: StepFileChange[]; diffstat: StepDiffstat }>
  /**
   * Three-way integration of base → result into the parent's working tree as it
   * is now; nothing is applied unless the strategy allows it. The index is never
   * touched. Idempotent: an applied result answers `already_merged`.
   */
  integrate(input: { parentWorktree: string; provider: string; repositoryId?: string | null; baseSha: string; resultSha: string; strategy: IntegrationStrategy }): Promise<Omit<IntegrationOutcome, 'at' | 'strategy' | 'requested'>>
}

export interface StepWorktrees {
  /** A worktree on a new step branch cut from `baseSha` (overlay applied, dependencies warmed). */
  create(input: { step: DelegatedStep; parent: ParentWorkspace; baseSha: string }): Promise<{ worktreePath: string; branch: string }>
  /** Removes the step worktree (only a step-owned mount) and, when asked, its branch. Best effort. */
  release(input: { step: DelegatedStep; parent: ParentWorkspace | null; deleteBranch: boolean }): Promise<void>
}

export interface StepRunStatus {
  status: 'running' | 'paused' | 'completed' | 'unknown'
  outcome: string | null
  endNode: string | null
  /** The run's own completion reason (the step's summary). */
  summary: string | null
  costUsd: number | null
  costByRole: Record<string, number | null>
  /** Held on its budget now. */
  budgetHeld: boolean
}

export interface StepRunner {
  /** Whether the selected Core can run delegated steps at all. */
  available(): Promise<{ available: boolean; reason?: string }>
  /** Starts the step's loop run in its worktree; returns once it is launched (never awaits the run). */
  launch(input: { step: DelegatedStep; parent: ParentWorkspace; worktreePath: string; branch: string; runId: string }): Promise<void>
  stop(runId: string): void
  status(runId: string): StepRunStatus | null
  /** Resumes a budget-held run with a raised cap. */
  resumeBudget(runId: string, budgetUsd: number): 'resumed' | 'over_budget' | 'not_held'
}

/** Applying files into the parent is safe only when nothing else writes there. */
export interface SafePoint {
  check(input: { parent: ParentWorkspace; requested: boolean }): { safe: true } | { safe: false; waitingFor: 'subagents' | 'orchestrator' }
}

export interface StepEvents {
  changed(step: DelegatedStep, siblings: readonly DelegatedStep[]): void
  /** The step just reached a terminal state (integrated, conflicts, failed, budget_exhausted, cancelled), once per transition. */
  settled?(step: DelegatedStep): void
}

export interface DelegationPorts {
  store: DelegatedStepStore
  parents: StepParents
  git: StepGit
  worktrees: StepWorktrees
  runner: StepRunner
  safePoint: SafePoint
  events: StepEvents
  settings(): DelegationSettings
  clock: { now(): string; ms(): number }
  ids(): string
  log?: { warn(message: string): void }
}

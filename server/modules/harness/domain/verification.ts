/**
 * What a verification says, as Core reports it (`specrails-core runtime verify`,
 * contract `hostVerification` version 1). Only the fields Desktop reads are typed;
 * the state and the baseline are carried back to Core as they came.
 */

type CheckClass = 'passed' | 'new' | 'preexisting' | 'flaky' | 'environment' | 'not-run'
type CheckKind = 'check' | 'proposed' | 'proof'
type VerificationStatus = 'passed' | 'failed' | 'environment' | 'incomplete' | 'cancelled'

export interface CheckCommand { repositoryId: string; command: string; args: string[]; cwd?: string; env?: Record<string, string>; timeoutMs?: number; key?: string; label?: string }
interface CheckResult { key: string; kind: CheckKind; repositoryId: string; command: string; args: string[]; cwd: string; class: CheckClass; detail?: string; exitCode: number | null; durationMs: number; output: string }
interface EnvironmentReport {
  installs: Array<{ command: string; args: string[]; root: string; ok: boolean; detail: string }>
  blocker?: { kind: string; reason: string; requiredAction: string; command: string; args: string[]; cwd: string }
}
export interface VerificationResult {
  apiVersion: 1
  status: VerificationStatus
  deliverable: boolean
  reused: boolean
  scoped: boolean
  candidateHash: string
  planHash: string
  receiptId: string
  completedAt: string
  checks: CheckResult[]
  counts: Record<CheckClass, number>
  summary: string
  reason?: string
  uncoveredRepositories?: string[]
  environment?: EnvironmentReport
  flaky?: unknown[]
  adoptedOutputs?: Array<{ repositoryId: string; path: string; change: string }>
  fingerprint: string
  repeats: number
}
interface VerificationWorkspace { id: string; stateRoot: string; repositories: Array<{ id: string; name: string; path: string; baseSha?: string; scope?: string[]; /** Paths of the checkout that are not the work: they take no part in the identity of its content. */ exclude?: string[] }> }
export interface VerificationRequest {
  workspace: VerificationWorkspace
  checks?: CheckCommand[]
  proposed?: CheckCommand[]
  proofs?: CheckCommand[]
  setup?: CheckCommand[]
  only?: string[]
  /** Opaque: what `runtime verify --baseline` returned as `facts`. */
  baseline?: unknown
  /** Opaque: the `state` of the previous outcome. */
  state?: unknown
  guardrails?: Record<string, boolean>
  maxConcurrency?: number
  deadline?: number
  flakeHistory?: Record<string, unknown>
}
export interface VerificationOutcome { result: VerificationResult; state: unknown; flakeHistory?: Record<string, unknown> }
export interface BaselineOutcome { facts: unknown; candidateHash: string; planHash: string; environment?: EnvironmentReport; state: unknown }

/** What the gate needs to remember of a verification: which content it was about and whether it lets a delivery through. */
export interface VerificationStanding { candidateHash: string; deliverable: boolean; status: VerificationStatus; at: string; repeats: number; fingerprint: string; summary: string }
export function standingOf(result: VerificationResult): VerificationStanding {
  return { candidateHash: result.candidateHash, deliverable: result.deliverable, status: result.status, at: result.completedAt, repeats: result.repeats, fingerprint: result.fingerprint, summary: result.summary }
}

/** Everything passed at the first try, and nothing was installed or left in the content by it: there is nothing in it that a reader of the work would have to be told. */
export function isSpotless(result: VerificationResult): boolean {
  return result.status === 'passed' && result.deliverable && result.checks.every(check => check.class === 'passed') && !result.flaky?.length && !result.adoptedOutputs?.length && !result.environment?.installs.length
}
/** The unchanged code already fails, or does not always pass: no verification of the work will be spotless. The rest of what the baseline says is Core's. */
export const failedBefore = (baseline: unknown): boolean => ['red', 'flaky'].includes(String((baseline as { status?: unknown } | undefined)?.status))

/** A verification as an agent reads it: the verdict, each command with its class, and the output of what failed. Bounded by Core. */
export function verificationForAgent(result: VerificationResult): Record<string, unknown> {
  return {
    status: result.status, deliverable: result.deliverable, ...(result.reused ? { reused: true } : {}), ...(result.scoped ? { scoped: true } : {}), ...(result.reason ? { reason: result.reason } : {}),
    counts: result.counts, repeats: result.repeats,
    checks: result.checks.map(check => ({ ...(check.kind === 'proof' ? { criterion: check.key } : {}), kind: check.kind, command: [check.command, ...check.args].join(' ').slice(0, 300), repository: check.repositoryId, class: check.class,
      ...(check.detail ? { detail: check.detail } : {}), ...(check.output ? { output: check.output } : {}) })),
    ...(result.environment?.installs.length ? { installed: result.environment.installs.filter(install => install.ok).map(install => [install.command, ...install.args].join(' ')) } : {}),
    ...(result.environment?.blocker ? { missing: `${result.environment.blocker.reason}. ${result.environment.blocker.requiredAction}` } : {}),
    ...(result.uncoveredRepositories?.length ? { uncoveredRepositories: result.uncoveredRepositories } : {}),
  }
}

import { CORE_NODE_KINDS, type CoreNodeKind, type LoopGraph, type LoopNode } from './loop-graph'
import { ADDRESS_EVERY_FINDING_RULE, COMPLETE_FINDINGS_RULE, FAILURE_SET_PARAMS, FAILURE_SET_RULE, FOCUSED_CHECKS_RULE, FOCUSED_FIXER_RULE, FOCUSED_REVIEWER_RULE, insertCompactEvidence, LOOP_EXPERIMENTS, RE_REVIEW_VAR, REVIEW_EVIDENCE_VAR, reReviewNote, type LoopExperiment } from './loop-experiments'
import { archiveReverifyExpr, READ_ROLE_RETRY, supportsWriteTurnRecovery, WRITE_ROLE_RETRY } from './loop-implement-recipe'

/**
 * Intent -> Spec recipe (feedback-2026-10 Intent mode, arch section 4.8). The code
 * already exists — an Intent session worktree the rail adopted — so the run DERIVES the
 * OpenSpec change instead of planning one, then proves it like Implement:
 *
 *   derive-change ─pass→ check (verify) ─pass→ reviewer → review policy ─true→ archive → verify → done
 *        │fail             │fail                               │false
 *        └→ one repair     └──────────→ findings ←─────────────┘
 *           visit                          │
 *                       scope gate ─unrequested change→ scope-decision (the person decides)
 *                                          │
 *                       correction budget (2 rounds) ─exhausted→ changes-requested
 *                                          │
 *                       fixer (developer, fixer stance, WRITE) ─no change→ changes-requested
 *                                          └→ derive again (the change is updated in place)
 *
 * Shape mirrors Core's reference definition
 * (`src/agent-runtime/engine/__fixtures__/flow-spec.json`): strict OpenSpec
 * validation and the archive preflight run INSIDE the `derive-change` piece,
 * so its `fail` outcome is the validation repair loop. Coverage gaps never
 * fail the piece; they reach the reviewer through `derivation.json`. A
 * rejected review or failing check is no longer a dead end: a bounded fixer
 * round repairs the code and tests, and the deriver re-syncs the artifacts
 * with the code. Only when the rounds are exhausted (or a round changes
 * nothing) does the run end at `changes-requested`, which Desktop presents as
 * "the reviewer requested changes" with Back to Intent and Relaunch.
 *
 * Desktop data only: the roles (`deriver`, `developer` in the fixer stance,
 * `reviewer`) and their instructions are Core's. Requires Core capability
 * `deriveChange: 1`.
 *
 * Version skew: Core validates every node against a closed params schema, so one
 * param an installed Core does not know rejects the whole definition and every
 * hand-off fails before its first step. The baseline of this recipe is what the
 * first Core advertising `deriveChange` accepts (the fixer stance, `setup`,
 * `additionalCommandsFrom`, `allowArchived`); every node, param, edge and end
 * newer than that is added only behind the capability that proves the Core
 * accepts it, with a smaller but valid definition otherwise.
 * `loop-recipe-core-compat.test.ts` compiles the recipe for each recorded Core
 * generation and validates it against that generation's own schemas.
 *
 * Loops phase 1 (Core contract 5.21): the drawing above is the graph of every
 * Core before it. A Core that advertises the phase-1 capabilities also gets,
 * each behind its own flag (`flowSpecFeatures`): an environment failure that
 * goes to the person and never to the fixer, one budget for check repairs and
 * one for review rounds with a stop when a check makes no progress, the scope
 * decision and the spent review budget as questions instead of failed ends, a
 * proposed check that cannot launch as the person's to drop, flaky
 * confirmation, the requirement trace (and the tag step only when it is needed
 * on later rounds), the verification receipt carried across the archive, and a
 * retry of the read node. Routes and rules: docs/internals/intent-mode.md,
 * "Loops phase 1 routing".
 */

/** Relative to `.specrails/pipeline/<runId>/`; written by Desktop before launch. */
export const FLOW_SUMMARY_FILE = 'flow-summary.md'
/** Core's bound for the summary file (DERIVE_SUMMARY_LIMIT). */
export const FLOW_SUMMARY_LIMIT_BYTES = 32 * 1024
/** One repair visit of the deriver after a rejected derivation (reset by every correction round). */
export const FLOW_DERIVATION_REPAIRS = 1
/** Fixer rounds after a rejected review or a failing check before the run ends at `changes-requested`. */
export const FLOW_CORRECTION_ROUNDS = 2
/** The terminal of an exhausted (or fruitless) repair loop. */
export const FLOW_CHANGES_REQUESTED_END = 'changes-requested'
/** Its completion reason (Core's reference text; Desktop recognises the end by its node id, not this text). */
export const FLOW_CHANGES_REQUESTED_REASON = 'Intent → Spec: the reviewer requested changes that {{run.correctionRounds}} correction round(s) did not resolve. Latest findings: {{run.latestFindings}}'
/** The terminal of a review that found changes no request or decision of the Intent supports: the PERSON decides (keep as a requirement, or revert), never the fixer. */
export const FLOW_SCOPE_DECISION_END = 'scope-decision'
/** Its completion reason (Core's reference text). */
export const FLOW_SCOPE_DECISION_REASON = 'Intent → Spec: the review found changes that no request or decision of the Intent session supports; the person decides whether to keep them as requirements or revert them. Latest findings: {{run.latestFindings}}'
/** Issue prefix of a change no request or decision supports (the Intent module's `UNREQUESTED_CHANGE_PREFIX`; a test pins the equality). */
export const FLOW_UNREQUESTED_PREFIX = 'Unrequested change:'

/** OpenSpec change names: kebab-case, at most 64 characters (Core's `changeId`). */
export const FLOW_CHANGE_ID_MAX = 64
const FLOW_CHANGE_ID_FALLBACK = 'flow-change'

/** Kebab-case stem of an Intent session spec title (diacritics folded, ≤64, cut at a word boundary). */
export function flowChangeIdStem(title: string | null | undefined): string {
  const kebab = (title ?? '').normalize('NFKD').replace(/[\u0300-\u036f]/g, '').toLowerCase()
    .replace(/[^a-z0-9]+/g, '-').replace(/^-+|-+$/g, '')
  if (!kebab) return FLOW_CHANGE_ID_FALLBACK
  if (kebab.length <= FLOW_CHANGE_ID_MAX) return kebab
  const head = kebab.slice(0, FLOW_CHANGE_ID_MAX)
  if (kebab[FLOW_CHANGE_ID_MAX] === '-') return head
  const cut = head.lastIndexOf('-')
  return (cut >= 24 ? head.slice(0, cut) : head).replace(/-+$/, '')
}

/**
 * Who holds a candidate change name in the Intent worktree: `free`; `own` (an
 * ACTIVE change this Intent's earlier run derived — absent at the Intent base —
 * which a relaunch re-derives in place); `taken` (present at the base, or
 * already archived under that name).
 */
export type IntentChangeIdHolder = 'free' | 'own' | 'taken'

/**
 * The OpenSpec change an Intent session → Spec run derives: named after the spec title,
 * never after addenda or the run id. A name another change already uses gets
 * `-2`, `-3`… (within 64 characters).
 */
export function flowChangeId(title: string | null | undefined, holder: (id: string) => IntentChangeIdHolder): string {
  const stem = flowChangeIdStem(title)
  for (let n = 1; n <= 99; n++) {
    const suffix = n === 1 ? '' : `-${n}`
    const id = `${stem.slice(0, FLOW_CHANGE_ID_MAX - suffix.length).replace(/-+$/, '')}${suffix}`
    if (holder(id) !== 'taken') return id
  }
  throw new Error(`No free OpenSpec change name for "${stem}"`)
}

export const REVIEW_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['approved', 'summary', 'issues', 'score', 'unrequested', 'followUps'],
  properties: {
    approved: { type: 'boolean' },
    summary: { type: 'string' },
    // Blocking only: what must hold before the change can be delivered (see the review prompt).
    issues: { type: 'array', maxItems: 100, items: { type: 'string' } },
    // Non-blocking: hardening, extra edge cases, nicer tests. Reported to the person; never a correction round.
    followUps: { type: 'array', maxItems: 100, items: { type: 'string' } },
    score: { type: 'number', minimum: 0, maximum: 100 },
    // Changes no request or decision of the Intent supports: the person decides, so they end the run without a correction round.
    unrequested: { type: 'array', maxItems: 100, items: { type: 'string' } },
  },
}

const FIX_SCHEMA = {
  type: 'object',
  additionalProperties: false,
  required: ['summary', 'incomplete'],
  properties: {
    summary: { type: 'string' },
    incomplete: { type: 'array', maxItems: 100, items: { type: 'string' } },
  },
}

/** Launch constant set to "1" when the person leaves verification to CI (Hand off / Relaunch option). */
export const FLOW_VERIFY_IN_CI_CONSTANT = 'VERIFY_IN_CI'
/** The success end of a run delivered without local verification. */
export const FLOW_UNVERIFIED_END = 'done-unverified'

/**
 * A Core whose `role-turn` accepts `artifacts: 'test-evidence'` (the tag step may record its tests in
 * tasks.md and design.md). Core advertises no capability of its own for that param: it shipped in the
 * same Core change as `hostTaskInline` (first release 6.12.3), so that capability is the proof. A Core
 * with `deriveChange` but without it (6.7.0 to 6.12.2) rejects the param, and with it the definition.
 */
export const supportsTestEvidenceArtifacts = (capabilities?: Record<string, number>): boolean => capabilities?.hostTaskInline === 1

/** Check repairs (a failing host check sent to the fixer) a run may spend; reviews have their own budget. */
export const FLOW_CHECK_REPAIRS = 2
/** Review rounds (a rejected review sent to the fixer) a run may spend; a failing check never spends one. */
export const FLOW_REVIEW_ROUNDS = 2
/** Extra review rounds the person may grant when the review budget is spent. */
export const FLOW_GRANTED_ROUNDS = 1
/** Hard cap on fixer rounds of one run, whatever the two budgets and the person's grant add up to. A fork carries the counters (`$vars`). */
export const FLOW_TOTAL_ROUNDS = FLOW_CHECK_REPAIRS + FLOW_REVIEW_ROUNDS + FLOW_GRANTED_ROUNDS
/** Times a run asks the person about unrequested changes before it ends at `scope-decision`. */
export const FLOW_SCOPE_QUESTIONS = 3
/** Times the person may ask for the checks to run again after repairing the environment. */
export const FLOW_ENVIRONMENT_RETRIES = 1
/** The end of a check that keeps failing the same way and that the person chose not to correct again. */
export const FLOW_CHECK_STALLED_END = 'check-stalled'
/** The end of a check that cannot run in this environment (never a correction round). */
export const FLOW_ENVIRONMENT_BLOCKED_END = 'environment-blocked'
/** The end of checks that failed twice on the archived candidate, after the review approved it. */
export const FLOW_ARCHIVE_VERIFICATION_FAILED_END = 'archive-verification-failed'
/** The success end of a change the person chose to deliver with review findings still open (one of the run-evidence reader's `ACCEPTED_WITH_FINDINGS_ENDS`, which is what labels the delivery). */
export const FLOW_OPEN_FINDINGS_END = 'done-with-findings'
/** The evidence flag of that delivery: the person's act, never a clean delivery and never an accepted review. */
export const FLOW_OPEN_FINDINGS_FLAG = 'accepted_with_open_findings'
/**
 * How the archive treats the verification receipt (Core `receiptCarry`). `compare`, the default,
 * certifies nothing: the checks still run after the archive and the completion records whether the
 * carried receipt agreed. `trusted` lets an eligible carry stand in for that second run. Which one a
 * launch uses is the launcher's policy per project and plan; it sets it on the built graph (the
 * `archive` node's `carryReceipt`, next to the `archive-carried` route, as in the Implement recipe).
 */
export type FlowCarryMode = 'off' | 'compare' | 'trusted'
export const FLOW_CARRY_DEFAULT: FlowCarryMode = 'compare'
/** Its completion reason: the failure kept its shape after a correction, so more rounds would repeat it. */
export const FLOW_CHECK_STALLED_REASON = 'Intent → Spec: a check keeps failing the same way after the automatic corrections, so the run stopped before spending more rounds on it. Latest findings: {{run.latestFindings}}'
/** Its completion reason: nothing a correction round can repair. */
export const FLOW_ENVIRONMENT_BLOCKED_REASON = 'Intent → Spec: the checks cannot run in this worktree because of its environment (a missing tool or dependency), which no correction round can repair. The Verify derived candidate step shows what is missing: repair it, then hand off again.'
/** Its completion reason: the change was reviewed and approved; only the checks after the archive stand in the way. */
export const FLOW_ARCHIVE_VERIFICATION_FAILED_REASON = 'Intent → Spec: the checks failed on the archived change, also when they were run again, after they had passed and the review had approved it. Nothing is corrected after an approved review, so nothing was delivered. The Verify archived candidate step shows the failing check.'
/** Its completion reason starts with the evidence flag, so a reader of the completion alone sees how it was delivered. */
export const FLOW_OPEN_FINDINGS_REASON = `${FLOW_OPEN_FINDINGS_FLAG}: delivered by the person's decision with review findings still open: {{run.latestFindings}}`
/** Above the sum of every counted loop of the extended recipe (five fixer rounds, three scope questions, their re-derivations). */
export const FLOW_EXTENDED_MAX_TRANSITIONS = 500

/** Question nodes of the recipe and the option ids a person (or an MCP client) answers with. */
export const FLOW_QUESTIONS = Object.freeze({
  scope: { node: 'scope-question', keep: 'keep', revert: 'revert', stop: 'stop' },
  budget: { nodes: ['budget-question', 'budget-question-deliver', 'deliver-question'], more: 'more', deliver: 'deliver', stop: 'stop' },
  environment: { node: 'environment-question', retry: 'retry', fix: 'fix', stop: 'stop' },
  proposal: { node: 'proposal-question', drop: 'drop', fix: 'fix', stop: 'stop' },
  stuck: { node: 'check-stuck-question', again: 'again', stop: 'stop' },
} as const)

/**
 * Read-only AI nodes retry a provider that dropped the turn (Core `nodeRetryCodes`). Core never re-runs
 * a write node this way (`derive`, `tag`, `fix`): a turn that died before any work is re-launched by the
 * executor instead (runtime config `resilience.launchRetry`), for read and write roles alike.
 */
export const FLOW_READ_RETRY = Object.freeze({ ...READ_ROLE_RETRY, retryOn: [...READ_ROLE_RETRY.retryOn] })
/** The step a run takes only after the person dropped a proposed check: a run that stepped through it carries the evidence flag below. */
export const FLOW_DROPPED_CHECK_NODE = 'use-configured'
/** The evidence flag of a delivery verified without a check its own derivation proposed: never a clean delivery. */
export const FLOW_DROPPED_CHECK_FLAG = 'dropped_check'
/** Fresh verifications (check, then review) a run may spend on an archive Core refused because the
 *  candidate it found is not the verified one (`unverified`, `candidate_changed`). */
export const FLOW_ARCHIVE_RETRIES = 2
/** The archive refused a candidate that is not the verified one: worth a fresh check and review, within the budget. */
export const FLOW_ARCHIVE_RETRY_EXPR = `exists($outputs.archive.reason) && ($outputs.archive.reason == "unverified" || $outputs.archive.reason == "candidate_changed") && $vars.archiveRetries < ${FLOW_ARCHIVE_RETRIES}`
/** The `$var` the recipe sets to the red receipt the person sends back after repairing the environment (Core `verificationReverify`). */
export const FLOW_REVERIFY_REQUEST_VAR = 'environmentReverifyRequest'
/** The scope question when no correction round is left for a revert: keep or stop only. */
export const FLOW_SCOPE_QUESTION_NO_ROUND = 'scope-question-final'
/** The environment and proposal questions when no check repair is left: without "It is a defect: correct it". */
export const FLOW_ENVIRONMENT_QUESTION_NO_ROUND = 'environment-question-final'
export const FLOW_PROPOSAL_QUESTION_NO_ROUND = 'proposal-question-final'
/**
 * A question offers a correction round only when the run can carry it out: an option the budgets then
 * refuse would end the run at `changes-requested` with nothing done, after the person chose to go on.
 * These are routing conditions on purpose (two budgets in one expression): the budgets' own checks stay
 * the plain `counter < limit` nodes the lineage reader names.
 */
export const FLOW_CHECK_ROUND_ROOM_EXPR = '$vars.checkRepairs < $vars.checkRepairLimit && $vars.correctionRounds < $vars.totalRoundLimit'
/**
 * The latest check passed on the very candidate the round is about to check: the fixer reported that
 * candidate (it changed no code) and the deriver's turn left it as it was. False on the first round
 * (no check, no fixer yet), after a failed check, and whenever either hash differs or is missing.
 */
/** The derivation adopted the change that already existed, reading nothing again (Core `deriveAdopt`). */
export const FLOW_ADOPTED_EXPR = 'exists($outputs.derive.adopted) && $outputs.derive.adopted == true'
/**
 * The change already existed and no changed file moved since it was last derived: its requirement ids are
 * the ones the session could tag its tests against, whether the change was adopted whole or only brought
 * up to date (a decision stated after the last pre-hand-off). The host's trace then says whether a tag step is needed.
 */
export const FLOW_TAGS_MAY_STAND_EXPR = `(${FLOW_ADOPTED_EXPR}) || (exists($outputs.derive.movedFiles) && $outputs.derive.movedFiles == 0)`
export const FLOW_CHECK_UNCHANGED_EXPR = 'exists($outputs.check.valid) && $outputs.check.valid == true && exists($outputs.check.candidateHash)'
  + ' && exists($outputs.fix.candidateHash) && $outputs.fix.candidateHash == $outputs.check.candidateHash'
  + ' && exists($outputs.derive.candidateHash) && $outputs.derive.candidateHash == $outputs.check.candidateHash'
export const FLOW_GRANT_ROOM_EXPR = `$vars.roundsGranted < ${FLOW_GRANTED_ROUNDS} && $vars.correctionRounds < $vars.totalRoundLimit`

export interface FlowSpecOptions {
  /** Default `compare`. Ignored on a Core without `receiptCarry`; `off` archives exactly as such a Core does. */
  carryReceipt?: FlowCarryMode
  /**
   * Offer "deliver with the open findings" when the review budget is spent. Off by default: the host
   * must first label that delivery (`FLOW_OPEN_FINDINGS_END`, `FLOW_OPEN_FINDINGS_FLAG`) and keep it
   * out of clean deliveries and of review acceptance. Even when on, it is offered only under `FLOW_DELIVER_GUARD_EXPR`.
   */
  openFindingsDelivery?: boolean
  /** Speed rules (`loop-experiments.ts`): none unless the caller passes them. One the Core cannot serve changes nothing. */
  experiments?: readonly LoopExperiment[]
}

/**
 * What of the recipe a Core's capabilities turn on. Each entry is independent of the others unless it
 * says so here, so a Core that lacks any one capability still gets a valid definition.
 *
 * - `typedEnds` (`endStopCode`): the phase-1 routing as a whole. Separate budgets, the no-progress stop
 *   and the new ends exist only when the recipe can say why a run ended. A Core released before
 *   phase 1 (6.13.0 included) therefore keeps exactly the graph it received before.
 * - `decisions` (+ `questionOptions`, `verificationSummary`): the run asks the person instead of ending,
 *   and shows what the check printed.
 * - `environmentBranch` (+ `environmentRepairSignal`): an environment failure never reaches the fixer.
 * - `proposalDrop` (`decisions` + `environmentBranch`): a proposed check that cannot launch is the person's to drop.
 * - `fingerprint` (+ `verificationSummary`): the same failure after a correction stops the check repairs.
 * - `flakyConfirm`, `carry`, `readRetry`: one Core capability each.
 * - `requestedReverify` (`decisions` + `environmentBranch` + `verificationReverify`): the person's "I repaired
 *   it: run the checks again" reaches Core as a requested re-verification of that red result.
 * - `archiveRetry` (`typedEnds`): an archive Core refuses because the candidate is not the verified one
 *   goes back to the check and the review instead of ending the run.
 * - `trace` (`requirementTrace`, and the node kind known to this Desktop's graph model, or publishing
 *   and compiling the recipe would be refused before Core saw it).
 * - `deliver` (`decisions` + `trace` + the option): the guarded delivery with open findings.
 */
const REQUIREMENT_TRACE_KIND = 'requirement-trace'

export function flowSpecFeatures(capabilities?: Record<string, number>, options: FlowSpecOptions = {}) {
  const has = (name: string): boolean => capabilities?.[name] === 1
  const hostBlockers = has('hostBlockers')
  const typedEnds = has('endStopCode')
  const decisions = typedEnds && has('questionOptions') && has('verificationSummary')
  const environmentBranch = typedEnds && has('environmentRepairSignal')
  const trace = has('requirementTrace') && (CORE_NODE_KINDS as readonly string[]).includes(REQUIREMENT_TRACE_KIND)
  return {
    hostBlockers,
    testEvidence: supportsTestEvidenceArtifacts(capabilities),
    typedEnds,
    decisions,
    environmentBranch,
    proposalDrop: decisions && environmentBranch,
    fingerprint: typedEnds && has('verificationSummary'),
    flakyConfirm: has('verificationFlakyConfirm'),
    requestedReverify: decisions && environmentBranch && has('verificationReverify'),
    archiveRetry: typedEnds,
    // Core `deriveAdopt`: a change derived before (a relaunch after Back to Intent, a sync during the
    // session) is read only where the code moved since, and not at all when nothing did.
    adopt: has('deriveAdopt'),
    trace,
    carry: has('receiptCarry') && (options.carryReceipt ?? FLOW_CARRY_DEFAULT) !== 'off',
    readRetry: has('nodeRetryCodes'),
    deliver: decisions && trace && options.openFindingsDelivery === true,
  }
}

const optionIs = (node: string, option: string): string => `exists($outputs.${node}.response.optionId) && $outputs.${node}.response.optionId == "${option}"`

/** Core marked the failing check as the environment's (a missing tool or dependency its own repair did not cure). */
export const flowEnvironmentFailureExpr = (node: string): string => `exists($outputs.${node}.environmentFailure) && $outputs.${node}.environmentFailure == true`

/**
 * The check failed again with nothing gained: the same failure on the unchanged candidate (Core counts
 * it; an intermittent test of the change counts too), or, with `fingerprint`, the failure summary the
 * previous check repair started from.
 */
export const flowCheckStuckExpr = (fingerprint: boolean): string => '(exists($outputs.check.noProgressCount) && $outputs.check.noProgressCount >= 2)'
  + (fingerprint ? ' || ($vars.lastCheckFailure != "" && exists($outputs.check.summary) && $vars.lastCheckFailure == $outputs.check.summary)' : '')

/**
 * When "deliver with the open findings" may be offered at all (the judges' guard for it): the host
 * checks are valid for the very candidate the reviewer judged, the reviewer listed no finding about an
 * acceptance criterion, a requirement or requested behaviour, and the host's requirement trace of that
 * candidate (with its receipt) is clean: with a gap, an incomplete trace, deleted or weakened tests,
 * or no trace at all, the option is not offered.
 */
export const FLOW_DELIVER_GUARD_EXPR = [
  'exists($outputs.check.valid) && $outputs.check.valid == true',
  'exists($outputs.review.candidateHash) && $outputs.review.candidateHash == $outputs.check.candidateHash',
  '!exists($outputs.review.structured.unrequested.0)',
  'exists($outputs.review.structured.requirementIssues) && !exists($outputs.review.structured.requirementIssues.0)',
  'exists($outputs.trace-receipt.status) && $outputs.trace-receipt.status == "clean"',
  'exists($outputs.trace-receipt.candidateHash) && $outputs.trace-receipt.candidateHash == $outputs.check.candidateHash',
].join(' && ')

/**
 * `capabilities`: the installed Core's runtime capabilities. With `hostBlockers` a check
 * that cannot run (a repository with no check at all, a setup command that fails, a
 * missing toolchain) ends the run naming the action to take, instead of a bare
 * validation failure after the derivation was paid for. Without `hostTaskInline` the tag
 * step still tags and adds tests but leaves tasks.md and design.md to the deriver.
 * `flowSpecFeatures` lists what the phase-1 capabilities add; without them the graph is
 * the one every Core since `deriveChange` receives.
 */
export function flowSpecGraph(capabilities?: Record<string, number>, options: FlowSpecOptions = {}): LoopGraph {
  const change = '{{run.changeId}}'
  const features = flowSpecFeatures(capabilities, options)
  const { hostBlockers, testEvidence, typedEnds, decisions, environmentBranch, proposalDrop, fingerprint, flakyConfirm, requestedReverify, archiveRetry, adopt, trace, carry, readRetry, deliver } = features
  // Speed experiments: only the ones this Core can serve, and only those travel with the graph.
  const servable: Record<LoopExperiment, boolean> = {
    // Advice is the review's own `followUps` list here, so the re-review rules need no capability.
    'focused-checks': true, 'complete-findings': true, 'convergent-review': true,
    // This review's own prompt already says it.
    'material-findings': false,
    'failure-set': capabilities?.verificationFailureSet === 1,
    // `counts` is only in the output of a verify node that uses a phase-1 param (`flakyConfirm`).
    'compact-evidence': flakyConfirm && capabilities?.verificationSummary === 1,
  }
  const experiments = LOOP_EXPERIMENTS.filter(name => options.experiments?.includes(name) === true && servable[name])
  const experiment = (name: LoopExperiment): boolean => experiments.includes(name)
  const focused = experiment('focused-checks'), complete = experiment('complete-findings'), convergent = experiment('convergent-review'), failureSet = experiment('failure-set'), compact = experiment('compact-evidence')
  // The verifications a correction follows; the ones after the archive have no fixer behind them.
  const failureSetParams = failureSet ? FAILURE_SET_PARAMS : {}
  const extended = typedEnds || flakyConfirm || trace || carry || readRetry
  const configuredParams = { commands: 'configured', setup: 'configured', ...(hostBlockers ? { hostBlockers: true } : {}), ...(flakyConfirm ? { flakyConfirm: 'auto' } : {}) }
  const verifyParams = { commands: 'configured', additionalCommandsFrom: 'derive', setup: 'configured', ...(hostBlockers ? { hostBlockers: true } : {}), ...(flakyConfirm ? { flakyConfirm: 'auto' } : {}) }
  const nodes: LoopNode[] = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }]
  const edges: LoopGraph['edges'] = []
  const node = (id: string, label: string, kind: CoreNodeKind, params: Record<string, unknown>, outcomes: Record<string, string>, x = 0, retry?: { maxAttempts: number; backoffMs: number; retryOn: string[] }) => {
    nodes.push({ id, type: 'core', position: { x, y: nodes.length * 140 }, data: { kind, label, params, ...(retry ? { retry } : {}) } })
    for (const [outcome, target] of Object.entries(outcomes)) edges.push({ id: `e-${id}-${outcome}`, source: id, target, label: outcome })
  }
  const condition = (id: string, label: string, expr: string, whenTrue: string, whenFalse: string, x = 0) => node(id, label, 'condition', { expr }, { true: whenTrue, false: whenFalse }, x)
  const assign = (id: string, label: string, params: { set?: Record<string, unknown>; increment?: Record<string, number> }, next: string, x = 0) => node(id, label, 'assign', params, { next, failed: 'failed' }, x)
  /** A question with choices; every answer that names none of them (a free answer included) takes the `otherwise` route. */
  const question = (id: string, label: string, params: { text: string; why: string; options: Array<{ id: string; label: string; meaning: string }>; recommended?: string; endsRun: string[] }, routes: Array<[option: string, target: string]>, otherwise: string, x = 1080) => {
    node(id, label, 'question', params, { next: `${id}-${routes[0]![0]}` }, x)
    routes.forEach(([option, target], index) => condition(`${id}-${option}`, `${label}: ${option}`, optionIs(id, option), target, index + 1 < routes.length ? `${id}-${routes[index + 1]![0]}` : otherwise, x))
  }
  const tracePiece = REQUIREMENT_TRACE_KIND as CoreNodeKind
  const traceEnds = (target: string) => ({ clean: target, attention: target, gaps: target, incomplete: target, failed: target })

  // Route names that depend on what the Core supports.
  const afterDerive = trace ? 'tag-gate' : 'tag'
  const afterTag = trace ? 'trace' : 'check'
  const afterCheckPass = trace ? 'trace-receipt' : 'review'
  // A round in which the tag step did not run enters the check through the question whether this candidate was checked already.
  const checkEntry = trace ? 'check-unchanged' : 'check'
  const environmentEnd = FLOW_ENVIRONMENT_BLOCKED_END
  const checkRepairEntry = typedEnds ? 'check-repair-budget' : 'correction-budget'
  const reviewRoundEntry = typedEnds ? 'review-budget' : 'correction-budget'
  const archiveEntry = hostBlockers ? 'archive-gate' : 'archive'
  const verifyEntry = proposalDrop ? 'verify-plan' : 'verify'
  const doneEntry = deliver ? 'done-kind' : 'done'
  // A later round: the correction may have added or changed tests, so the trace decides whether the tag step runs again.
  const laterRound = trace ? { laterRound: 1 } : {}

  // Leaving verification to CI (the launch constant) only skips a check that CANNOT run here: checks that run still gate.
  node('init', 'Initialize repair budgets', 'assign', { set: { derivationRepairs: 0, correctionRounds: 0, correctionLimit: FLOW_CORRECTION_ROUNDS, latestFindings: '', tagReport: '', ...(hostBlockers ? { verifyInCi: `{{const:${FLOW_VERIFY_IN_CI_CONSTANT}}}` } : {}),
    ...(typedEnds ? { checkRepairs: 0, checkRepairLimit: FLOW_CHECK_REPAIRS, reviewRounds: 0, reviewRoundLimit: FLOW_REVIEW_ROUNDS, roundsGranted: 0, totalRoundLimit: FLOW_TOTAL_ROUNDS, lastCheckFailure: '' } : {}),
    ...(decisions ? { scopeQuestions: 0, scopeDecisions: '', environmentRetries: 0 } : {}),
    ...(archiveRetry ? { archiveRetries: 0 } : {}),
    ...(proposalDrop ? { proposalsDropped: 0, droppedChecks: 'none', droppedCheckFailure: '' } : {}),
    ...(trace ? { laterRound: 0 } : {}),
    ...(convergent ? { [RE_REVIEW_VAR]: '' } : {}),
    ...(compact ? { [REVIEW_EVIDENCE_VAR]: '' } : {}),
    ...(deliver ? { openFindings: 0 } : {}),
    ...(typedEnds && flakyConfirm ? { archiveReverified: '' } : {}) } }, { next: 'derive', failed: 'failed' })
  node('derive', 'Derive OpenSpec change', 'derive-change', { change, summaryPath: FLOW_SUMMARY_FILE, feedback: '{{run.latestFindings}}', ...(adopt ? { adopt: true } : {}) }, { pass: afterDerive, fail: 'repair-guard' })
  if (trace) {
    // First round: the tag step runs (the requirement ids only exist since derive wrote them), unless the
    // run ADOPTED a change that already existed (a pre-hand-off or an earlier run wrote it, so the session
    // could tag its tests against those ids): then, as in later rounds, it runs only when the host's own
    // trace cannot show a tagged test for every requirement. A trace that could not be computed proves
    // nothing, so the step runs as before.
    condition('tag-gate', 'Is this a later round?', '$vars.laterRound == 1', 'trace-gate', adopt ? 'tag-adopted' : 'tag', 360)
    if (adopt) condition('tag-adopted', 'Did the change already stand, with no file moved since?', FLOW_TAGS_MAY_STAND_EXPR, 'trace-gate', 'tag', 360)
    node('trace-gate', 'Trace requirements to tests (before tagging)', tracePiece, { change }, { clean: 'tag-skipped', attention: 'tag-skipped', gaps: 'tag', incomplete: 'tag', failed: 'tag' }, 360)
    assign('tag-skipped', 'Record that the tag step was not needed', { set: { tagReport: 'The tag step did not run in this round: the host traced a tagged test to every requirement the change adds or modifies. {{outputs.trace-gate.summary}}' } }, checkEntry, 360)
    // A correction round that only changed the artifacts (the fixer rightly touched no code, the deriver
    // rewrote the specs) leaves the candidate the checks already passed on: its hash leaves the change's
    // own directory out, and Core holds that passing receipt for exactly this candidate. Running the suite
    // again proves nothing new, so the round goes on to the review with that receipt. Any change to the
    // code or its tests gives another hash, and a check that failed is never carried. Only this route asks:
    // when the tag step ran, it may have edited test files after the deriver reported its candidate (a
    // benchmark run reviewed, and then could not archive, a candidate no check had seen).
    condition('check-unchanged', 'Did the checks already pass on this exact candidate?', FLOW_CHECK_UNCHANGED_EXPR, afterCheckPass, 'check', 360)
  }
  // The requirement ids only exist once derive wrote the delta specs, so the Intent's tests cannot carry
  // them yet: without this step every first review failed on missing tags alone and spent a whole
  // correction round (fix, re-derive, re-review) on them (benchmark experiment 3). The rounds left were
  // all a requirement no test demonstrated, so the step also writes that test (experiment 6). The
  // artifacts were derived before those tests existed, and most remaining rounds were the reviewer
  // asking to cite them in tasks.md and design.md, so the step records them there too (experiment 7).
  node('tag', 'Tag tests and demonstrate every requirement', 'role-turn', {
    roleId: 'developer',
    stance: 'fixer',
    // The developer's own OpenSpec access is checkbox-only: on Codex, which writes the artifacts through
    // Core's scoped tools, the evidence edits were refused (benchmark exp. 8, spec #10). A Core without
    // the param keeps that checkbox-only access, so there the step is not asked for those edits: the
    // deriver brings tasks.md and design.md up to date when a correction round re-derives.
    ...(testEvidence ? { artifacts: 'test-evidence' } : {}),
    prompt: [
      `Tag the existing tests of OpenSpec change ${change} with the requirements they demonstrate.`,
      `Read the delta specs under openspec/changes/${change}/specs/. For every ADDED or MODIFIED requirement, find the tests in this worktree that demonstrate it and add its id to their titles as \`[spec:<capability>/<requirement-slug>]\` (or a \`// spec: <capability>/<requirement-slug>\` comment, \`# spec:\` in Python and shell, on the line before the test).`,
      'The slug is the requirement name after `### Requirement:`, lowercased, accents removed, every run of other characters one dash. A test already carrying the right tag stays as it is.',
      // The session often tags as it writes, before the requirement ids exist, and guesses them. The host trace
      // counts such a tag in a changed file as a gap, so the round after a correction ran this whole step again.
      // Sent with the Core generation whose trace reads those tags in any language (`deriveAdopt`): an older Core
      // receives the prompt it always received.
      ...(adopt ? ['A tag in a test file of this change that cites a requirement that does not exist (a guessed capability or slug) is wrong: change it to the id of the ADDED or MODIFIED requirement its test demonstrates, or remove it when the test demonstrates none of them. Leave the tags of unchanged test files alone.'] : []),
      'Then, for every ADDED or MODIFIED requirement no existing test demonstrates, add one focused test that asserts its observable behaviour (its scenarios), tagged with its id, in a test file that already differs from the base (part of this change), reusing that file\'s harness and helpers. Run every test file you touched, in full.',
      ...(testEvidence
        ? [`Then bring openspec/changes/${change}/tasks.md and design.md up to date with the tests: wherever they say a behaviour has no automated test or name the evidence for a task, cite the tests you tagged or added, and add every test file you changed to the files the change touches. Change nothing else there.`]
        : [`Do not edit anything under openspec/changes/${change}/: name every test you tagged or added in your summary instead.`]),
      'Never change production code, existing assertions, the delta specs or the proposal, and never expand scope: a test only demonstrates behaviour the code already has. A requirement only documentation can show needs no test. List under incomplete each requirement you could not demonstrate, with the reason, and every test that fails, with the command you ran and its error: you never fix production code, the review does.',
      'Return summary and incomplete.',
    ].join(' '),
    structuredOutput: FIX_SCHEMA,
    sessionContinuity: 'none',
  }, { next: 'tag-report', invalid: afterTag, failed: 'failed' }, 360)
  // Kept as a run variable: a tag turn that ends invalid has no structured report to interpolate.
  node('tag-report', 'Record the tag step report', 'assign', { set: { tagReport: '{{outputs.tag.structured}}' } }, { next: afterTag, failed: 'failed' }, 360)
  // The trace of the candidate the check and the reviewer will see: Core hands the reviewer the trace
  // whose candidate is the one under review. It reports; no outcome of it fails or repeats anything.
  // After the tag step the candidate is whatever that step left (it edits test files), so the checks always run.
  if (trace) node('trace', 'Trace requirements to tests', tracePiece, { change }, traceEnds('check'), 360)
  node('repair-guard', 'Repair the derivation once', 'condition', { expr: `$vars.derivationRepairs < ${FLOW_DERIVATION_REPAIRS}` }, { true: 'repair-count', false: 'failed' }, 360)
  node('repair-count', 'Count derivation repair', 'assign', { increment: { derivationRepairs: 1 } }, { next: 'derive', failed: 'failed' }, 360)
  // The configured setup runs first (a Python project's venv, for example): the Intent worktree is a
  // fresh checkout without the git-ignored environment its checks need (benchmark case deckdex-3).
  // Core `verificationReverify`: when the person repaired the environment and asked for the checks
  // again, the recipe names the red result it sends back (`count-environment-retry`). The same
  // failure on that visit is then the answer to the request, not one more round without progress.
  // It is sent as the recipe's request (`reverifyVars`), not as one that lifts a rule
  // (`personReverifyVars`): the question promises no mark on the delivery, a pass after a failure of
  // the environment is a repaired environment, and a test this change owns that failed for another
  // reason on this candidate and passes now stays intermittent.
  node('check', 'Verify derived candidate', 'verify', { ...verifyParams, ...failureSetParams, ...(requestedReverify ? { reverifyVars: [FLOW_REVERIFY_REQUEST_VAR] } : {}) }, { pass: afterCheckPass, fail: environmentBranch ? 'check-environment' : 'check-findings', failed: 'failed', ...(hostBlockers ? { blocked: 'check-blocked' } : {}) })
  if (hostBlockers) node('check-blocked', 'Verification left to CI?', 'condition', { expr: '$vars.verifyInCi == "1"' }, { true: 'review', false: 'host-blocked' })
  // With its receipt the trace also says which tagged tests a passing command reached.
  if (trace) node('trace-receipt', 'Trace requirements to the checks that ran', tracePiece, { change, mode: 'receipt' }, traceEnds('review'))
  if (environmentBranch) {
    // Core ran its own repair (an install where the failing command runs) and verified again before
    // it reported this. What still looks like the environment is never a correction round: a fixer
    // cannot repair a missing tool by editing the change, and each attempt costs a derive and a review.
    condition('check-environment', 'Is the failure the environment\'s?', flowEnvironmentFailureExpr('check'), proposalDrop ? 'proposal-gate' : decisions ? 'environment-budget' : environmentEnd, 'check-findings', 1080)
    if (proposalDrop) {
      // A command the deriver proposed can itself be what cannot launch (a `cargo test` in a worktree
      // without that toolchain target). The configured checks alone tell: when they pass, the failure
      // belongs to a proposal. Dropping it is the person's decision, shown with its output, and only
      // ever offered for a failure Core classed as the environment's, never for a failing assertion.
      condition('proposal-gate', 'Did the deriver propose checks?', 'exists($outputs.derive.structured.verification.0)', 'check-configured', 'environment-budget', 1080)
      // `blocked` here means the configured checks alone are no plan at all (the project configures
      // none, or one repository has none): the proposal was the only check, so nothing can tell a
      // broken proposal from a broken environment. That is the environment question, never an end
      // that blames a missing configuration the run did not need until now.
      node('check-configured', 'Verify with the configured checks alone', 'verify', { ...configuredParams, ...failureSetParams }, { pass: 'proposal-decided', fail: 'configured-failed', failed: 'failed', ...(hostBlockers ? { blocked: 'environment-budget' } : {}) }, 1080)
      condition('configured-failed', 'Do the configured checks fail on the environment too?', flowEnvironmentFailureExpr('check-configured'), 'environment-budget', 'configured-findings', 1080)
      assign('configured-findings', 'Capture the failing configured checks', { set: { latestFindings: 'Host verification of the configured checks failed for the current candidate: {{outputs.check-configured}}{{run.scopeDecisions}}' } }, checkRepairEntry, 1080)
      // A drop covers the failure the person saw, not every later one: the deriver proposes again in
      // each round, and a different command, or the same one failing differently (a broken import
      // of the change reads as a missing module too), is asked about again.
      condition('proposal-decided', 'Did the person already drop this very failure?', '$vars.proposalsDropped == 1 && exists($outputs.check.summary) && $vars.droppedCheckFailure == $outputs.check.summary', FLOW_DROPPED_CHECK_NODE, 'proposal-round-room', 1080)
      condition('proposal-round-room', 'Is a check repair left if the person calls it a defect?', FLOW_CHECK_ROUND_ROOM_EXPR, FLOW_QUESTIONS.proposal.node, FLOW_PROPOSAL_QUESTION_NO_ROUND, 1080)
      const proposalText = 'A check the spec derivation proposed cannot run in this worktree, while every configured check passes on the same code. What it printed: {{outputs.check.summary}}'
      const proposalWhy = 'Core read this as an environment failure (a missing tool or dependency), not a failing assertion. Dropping it leaves the configured checks to gate the change; the reviewer is told, the dropped check stays in the run evidence and the delivery is marked as verified without it.'
      const proposalDropOption = { id: FLOW_QUESTIONS.proposal.drop, label: 'Drop that check and continue', meaning: 'The configured checks gate this change. The reviewer sees the dropped check and its output, and the delivery is not counted as a clean one. A different failure of a proposed check is asked about again.' }
      const proposalStopOption = { id: FLOW_QUESTIONS.proposal.stop, label: 'Back to Intent', meaning: 'The run ends here. Nothing is delivered and the work stays in the Intent worktree.' }
      question(FLOW_PROPOSAL_QUESTION_NO_ROUND, 'Drop the proposed check? (no correction round left)', {
        text: proposalText,
        why: proposalWhy + ' The run has no correction round left, so it cannot try to repair it as a defect of the change.',
        options: [proposalDropOption, proposalStopOption],
        endsRun: [FLOW_QUESTIONS.proposal.stop],
      }, [[FLOW_QUESTIONS.proposal.drop, 'drop-proposals']], environmentEnd)
      question(FLOW_QUESTIONS.proposal.node, 'Drop the proposed check?', {
        text: proposalText,
        why: proposalWhy,
        options: [
          proposalDropOption,
          { id: FLOW_QUESTIONS.proposal.fix, label: 'It is a defect: correct it', meaning: 'The failure comes from the change itself. One correction round tries to repair it.' },
          proposalStopOption,
        ],
        endsRun: [FLOW_QUESTIONS.proposal.stop],
      }, [[FLOW_QUESTIONS.proposal.drop, 'drop-proposals'], [FLOW_QUESTIONS.proposal.fix, 'environment-findings']], environmentEnd)
      assign('drop-proposals', 'Record the dropped proposed check', { set: { proposalsDropped: 1, droppedCheckFailure: '{{outputs.check.summary}}' } }, FLOW_DROPPED_CHECK_NODE, 1080)
      assign(FLOW_DROPPED_CHECK_NODE, 'Continue on the configured checks', { set: { droppedChecks: 'The person dropped a check the derivation proposed because it could not launch in this worktree (an environment failure, not a failing assertion); the host verification evidence above is that full plan, with its output. The host then verified the configured checks alone on the same candidate, and THAT verification gates the change: {{outputs.check-configured}}. The dropped check is not a failing check and not an issue for the fixer; when a requirement is demonstrated only by it, raise an issue naming the test to add to a configured check.' } }, afterCheckPass, 1080)
    }
    if (decisions) {
      condition('environment-budget', 'May the person retry after a repair?', '$vars.environmentRetries < ' + FLOW_ENVIRONMENT_RETRIES, 'environment-round-room', environmentEnd, 1080)
      condition('environment-round-room', 'Is a check repair left if the person calls it a defect?', FLOW_CHECK_ROUND_ROOM_EXPR, FLOW_QUESTIONS.environment.node, FLOW_ENVIRONMENT_QUESTION_NO_ROUND, 1080)
      const environmentText = 'The checks cannot run in this worktree: the failure looks like the environment (a missing tool or dependency), not the change. What they printed: {{outputs.check.summary}}'
      const environmentWhy = 'Specrails already tried to install what was missing and verified again. A correction round cannot repair the environment, so none was spent.'
      const environmentRetryOption = { id: FLOW_QUESTIONS.environment.retry, label: 'I repaired it: run the checks again', meaning: 'Use this after installing or fixing what the output names. The derived spec is kept.' }
      const environmentStopOption = { id: FLOW_QUESTIONS.environment.stop, label: 'Back to Intent', meaning: 'The run ends here. Nothing is delivered and the work stays in the Intent worktree.' }
      question(FLOW_ENVIRONMENT_QUESTION_NO_ROUND, 'The checks cannot run here (no correction round left)', {
        text: environmentText,
        why: environmentWhy + ' The run has no correction round left either, so it cannot try to repair it as a defect of the change.',
        options: [environmentRetryOption, environmentStopOption],
        endsRun: [FLOW_QUESTIONS.environment.stop],
      }, [[FLOW_QUESTIONS.environment.retry, 'count-environment-retry']], environmentEnd)
      question(FLOW_QUESTIONS.environment.node, 'The checks cannot run here', {
        text: environmentText,
        why: environmentWhy,
        options: [
          environmentRetryOption,
          { id: FLOW_QUESTIONS.environment.fix, label: 'It is a defect: correct it', meaning: 'The failure comes from the change itself. One correction round tries to repair it.' },
          environmentStopOption,
        ],
        endsRun: [FLOW_QUESTIONS.environment.stop],
      }, [[FLOW_QUESTIONS.environment.retry, 'count-environment-retry'], [FLOW_QUESTIONS.environment.fix, 'environment-findings']], environmentEnd)
      // The environment questions are only reached from a red result of `check` (Core classed it as the environment's), so its receipt is the one to send back.
      assign('count-environment-retry', 'Count the retry after a repair', { increment: { environmentRetries: 1 }, ...(requestedReverify ? { set: { [FLOW_REVERIFY_REQUEST_VAR]: '{{outputs.check.receiptId}}' } } : {}) }, 'check', 1080)
      // The person said it is the change's: a correction round, without the no-progress stop (the retry already repeated the failure).
      assign('environment-findings', 'Capture the failure the person called a defect', { set: { latestFindings: 'Host verification failed for the current candidate, and the person decided the failure is a defect of the change, not of the environment: {{outputs.check}}{{run.scopeDecisions}}' } }, checkRepairEntry, 1080)
    }
  }
  node('check-findings', 'Capture failing verification', 'assign', { set: { latestFindings: 'Host verification failed for the current candidate: {{outputs.check}}' + (decisions ? '{{run.scopeDecisions}}' : '') } }, { next: typedEnds ? 'check-progress' : 'correction-budget', failed: 'failed' }, 720)
  node('review', 'Reviewer', 'role-turn', {
    roleId: 'reviewer',
    prompt: [
      `Review OpenSpec change ${change}, derived from code that already exists in this worktree (an Intent session built it with the user).`,
      'Judge whether the derived proposal, design, delta specs and checked tasks describe the real code faithfully: no invented requirements, nothing material left out.',
      'Derivation coverage measured by Core (every changed file must appear in design.md "## Blast radius"): {{outputs.derive.derivation}}.',
      `Treat EVERY file in unexplainedFiles as an issue. Inspect the real code and the host verification evidence: ${compact ? `{{run.${REVIEW_EVIDENCE_VAR}}}` : '{{outputs.check}}'}.`,
      ...(focused ? [FOCUSED_REVIEWER_RULE.trim()] : []),
      ...(flakyConfirm ? ['When that evidence carries flaky or flakyNote, a check failed once and passed when the host ran it again on the same unchanged candidate: say so in summary for the person; it is a note, never an issue and never a reason to reject.'] : []),
      ...(proposalDrop ? ['When the host verification evidence above is valid, ignore this note; otherwise it says which verification gates the change: {{run.droppedChecks}}'] : []),
      // The host check runs only the configured and proposed commands; the tag step ran every test file it
      // touched, end-to-end suites included. Without this a defect it saw shipped (benchmark arkanoidex-12).
      'The tag step ran the change\'s tests and reported: {{run.tagReport}}. A failing test it lists is a failing check: a blocking issue for the fixer, unless the real code shows it passes.',
      ...(hostBlockers ? ['When the host check reports a blocker (it could not run here) and the person left verification to CI (verifyInCi is "{{run.verifyInCi}}", "1" means yes), judge the code and its tests by reading them: the missing local run is not an issue, CI runs them on the pull request.'] : []),
      'Every issue must be actionable by a fixer (code or tests) or by the deriver (artifacts): name the file and what must change.',
      'Scope: what the person asked for or decided during the Intent session (the accepted scope that comes with the spec, the conversation summary, the `Decision:` lines) IS requested, even where it departs from the intent\'s original constraints: a later request supersedes an earlier constraint it contradicts.',
      'Never ask to revert, remove or restore that behaviour; judge its correctness, tests, accessibility and how faithfully the artifacts describe it. When the artifacts call it out of scope or keep a superseded constraint as a Non-Goal, the issue is for the deriver: describe it as a requirement.',
      `A change that no request or decision supports is not yours to revert: list it in unrequested AND as an issue starting with "${FLOW_UNREQUESTED_PREFIX}", naming the file and the behaviour. The person decides whether to keep it as a requirement or revert it.`,
      ...(decisions ? ['A scope decision the person made during this run settles that change: one they kept is requested scope (never list it in unrequested again and never ask to revert it; judge that the artifacts describe it as a requirement), and one they asked to revert must be gone. Scope decisions so far (empty when none):{{run.scopeDecisions}}'] : []),
      'unrequested is for product behaviour only: tests, test fixtures, mocks and test setup, and the tooling needed to build or verify the change are never unrequested (judge their correctness as issues or followUps instead).',
      // Convergence: one complete pass, then verification. A reviewer that hunts for new edge cases every round never approves.
      'issues are BLOCKING only: an acceptance criterion or requirement the code does not meet, requested behaviour that is broken, a failing check, artifacts that misdescribe the code, an unexplained file, or an ADDED/MODIFIED requirement with no tagged test. Hardening beyond the requirements, extra edge cases, stress experiments and nicer or broader tests are followUps: they never block approval.',
      ...(deliver ? ['requirementIssues repeats, word for word, every issue that is about an acceptance criterion, a requirement of the delta specs or behaviour the person requested that is not met or is broken, a failing check, or a requirement without a test; an issue only about how the artifacts describe correct code stays out of it. When in doubt, include the issue.'] : []),
      ...(complete ? [COMPLETE_FINDINGS_RULE.trim()] : []),
      ...(convergent
        // A round that only repaired a failing check is still followed by a first review: the variable is
        // empty until a review rejected the change, and then carries that review's own findings.
        ? [`Correction round: {{run.correctionRounds}}. Unless this prompt says that this is a re-review, review completely, once: list every blocking issue you can find now, because later rounds start from your findings.{{run.${RE_REVIEW_VAR}}}`]
        : [
          'Correction round: {{run.correctionRounds}}. In round 0 review completely, once: list every blocking issue you can find now, because later rounds only verify.',
          'From round 1 on this is a RE-REVIEW. Your previous verdict (or the failing check) was: {{run.latestFindings}}. Read what the correction changed (the commits since that verdict) before judging.',
          'In a re-review, verify that each previous blocking issue is resolved and that the fix introduced no regression; approve when they are. Raise a new blocking issue only for a defect the fix introduced or one the previous pass could not have seen; anything else is a followUp.',
        ]),
      deliver
        ? 'Return approved, summary, issues (empty when none), requirementIssues (empty when none), score (0-100), unrequested (empty when none) and followUps (empty when none).'
        : 'Return approved, summary, issues (empty when none), score (0-100), unrequested (empty when none) and followUps (empty when none).',
    ].join(' '),
    structuredOutput: deliver ? { ...REVIEW_SCHEMA, required: [...REVIEW_SCHEMA.required, 'requirementIssues'], properties: { ...REVIEW_SCHEMA.properties, requirementIssues: { type: 'array', maxItems: 100, items: { type: 'string' } } } } : REVIEW_SCHEMA,
    // A fresh reviewer each round: convergence comes from the prompt (the previous verdict and the
    // re-review rules), not from the session. Experiment 2 kept the reviewer's session: 15-30 s faster
    // re-reviews on Claude, nothing on Codex, where 2 of 5 resumed re-reviews answered outside the
    // structured schema and failed the run (invalid_role_output even after Core's repair turn).
    sessionContinuity: 'none',
  }, { next: 'review-policy', invalid: 'failed', failed: 'failed' }, 0, readRetry ? { ...FLOW_READ_RETRY, retryOn: [...FLOW_READ_RETRY.retryOn] } : undefined)
  node('review-policy', 'Review acceptance policy', 'condition', { expr: '$outputs.review.structured.approved == true && !exists($outputs.review.structured.unrequested.0)' }, { true: archiveEntry, false: 'review-findings' })
  node('review-findings', 'Capture review findings', 'assign', { set: { latestFindings: '{{outputs.review.structured}}' + (decisions ? '{{run.scopeDecisions}}' : ''), ...(convergent ? { [RE_REVIEW_VAR]: reReviewNote('review', 'list it in followUps') } : {}) } }, { next: 'scope-gate', failed: 'failed' }, 720)
  // A change nobody asked for is the person's call: no fixer round may revert (or bless) it.
  node('scope-gate', 'Ask the person about unrequested changes', 'condition', { expr: 'exists($outputs.review.structured.unrequested.0)' }, { true: decisions ? 'scope-budget' : FLOW_SCOPE_DECISION_END, false: reviewRoundEntry }, 720)
  if (decisions) {
    // The person decides inside the run: the derivation, the tags and the checks already paid for are
    // kept. Keeping re-derives and re-reviews (no fixer round is counted); reverting is one bounded
    // review round. Anything else, or too many such questions, ends where the run ended before.
    condition('scope-budget', 'May the run ask about scope again?', '$vars.scopeQuestions < ' + FLOW_SCOPE_QUESTIONS, 'count-scope-question', FLOW_SCOPE_DECISION_END, 1080)
    assign('count-scope-question', 'Count the scope question', { increment: { scopeQuestions: 1 } }, 'scope-revert-room', 1080)
    const scopeText = 'The review found changes that nothing you asked for or decided in the Intent session supports: {{outputs.review.structured.unrequested}}'
    const scopeKeep = { id: FLOW_QUESTIONS.scope.keep, label: 'Keep them as requirements', meaning: 'The spec is derived again describing them as requested, then checked and reviewed again.' }
    const scopeStop = { id: FLOW_QUESTIONS.scope.stop, label: 'Back to Intent', meaning: 'The run ends here. Nothing is delivered or reverted and you decide in the Intent session.' }
    question(FLOW_QUESTIONS.scope.node, 'Unrequested changes', {
      text: scopeText,
      why: 'Only you can say whether they belong to this change. Nothing was reverted and no correction round was spent on them.',
      options: [
        scopeKeep,
        { id: FLOW_QUESTIONS.scope.revert, label: 'Revert them', meaning: 'One correction round removes exactly these changes; the result is checked and reviewed again.' },
        scopeStop,
      ],
      endsRun: [FLOW_QUESTIONS.scope.stop],
    }, [[FLOW_QUESTIONS.scope.keep, 'scope-keep'], [FLOW_QUESTIONS.scope.revert, 'scope-revert']], FLOW_SCOPE_DECISION_END)
    // A revert is a correction round of its own (the person's decision, so it spends no review
    // round), and it must fit under the run's hard cap. It is offered only when it does: an option
    // that the run then cannot carry out would end at `changes-requested` with nothing reverted.
    condition('scope-revert-room', 'Is a correction round left for a revert?', '$vars.correctionRounds < $vars.totalRoundLimit', FLOW_QUESTIONS.scope.node, FLOW_SCOPE_QUESTION_NO_ROUND, 1080)
    question(FLOW_SCOPE_QUESTION_NO_ROUND, 'Unrequested changes (no correction round left)', {
      text: scopeText,
      why: 'Only you can say whether they belong to this change. The run has no correction round left, so it cannot revert them itself: keep them, or go back to Intent and revert them there.',
      options: [scopeKeep, scopeStop],
      endsRun: [FLOW_QUESTIONS.scope.stop],
    }, [[FLOW_QUESTIONS.scope.keep, 'scope-keep']], FLOW_SCOPE_DECISION_END)
    const kept = ' Scope decision of the person in this run: KEEP as requirements (requested scope from now on; never unrequested, never to be reverted): {{outputs.review.structured.unrequested}}.'
    const reverted = ' Scope decision of the person in this run: REVERT exactly these changes and nothing else: {{outputs.review.structured.unrequested}}.'
    assign('scope-keep', 'Keep the unrequested changes as requirements', { set: { scopeDecisions: '{{run.scopeDecisions}}' + kept, latestFindings: '{{outputs.review.structured}}{{run.scopeDecisions}}' + kept + ' Describe them in proposal, design, delta specs and tasks as requirements.', derivationRepairs: 0, tagReport: '', ...laterRound } }, 'derive', 1080)
    // The revert is its own counted round under the total cap (room was checked before it was offered).
    assign('scope-revert', 'Revert the unrequested changes', { increment: { correctionRounds: 1 }, set: { scopeDecisions: '{{run.scopeDecisions}}' + reverted, latestFindings: '{{outputs.review.structured}}{{run.scopeDecisions}}' + reverted, derivationRepairs: 0, tagReport: '', lastCheckFailure: '', ...laterRound } }, 'fix', 1080)
  }
  if (typedEnds) {
    // Two budgets: a failing check is repaired without spending a review round, and a rejected review
    // cannot be starved by an earlier check failure. The total cap bounds the run whatever they add up to.
    // No progress on a check (the same failure again, or the unchanged candidate failing the same way
    // twice, intermittent tests of the change included) stops the repairs before the budget does.
    condition('check-progress', 'Did the last correction change the failure?', flowCheckStuckExpr(fingerprint), decisions ? 'check-stuck-room' : FLOW_CHECK_STALLED_END, 'check-repair-budget', 720)
    // One more try is the person's call only while a check repair is left. Without one nothing is asked: the
    // budget's own check ends the run as the spent budget it is, so a Continue grants exactly that round.
    if (decisions) condition('check-stuck-room', 'Is a check repair left for one more try?', FLOW_CHECK_ROUND_ROOM_EXPR, FLOW_QUESTIONS.stuck.node, 'check-repair-budget', 720)
    if (decisions) question(FLOW_QUESTIONS.stuck.node, 'The check fails the same way', {
      text: 'A check still fails the same way after a correction: nothing the run tried changed it (a test that passes on one run and fails on the next counts as failing). What it printed: {{outputs.check.summary}}',
      why: 'Another automatic round is likely to repeat. You know whether one more try is worth it.',
      options: [
        { id: FLOW_QUESTIONS.stuck.again, label: 'Try one more correction', meaning: 'One more correction round. The failure and its output go to the fixer.' },
        { id: FLOW_QUESTIONS.stuck.stop, label: 'Back to Intent', meaning: 'The run ends here. Nothing is delivered and the work stays in the Intent worktree.' },
      ],
      endsRun: [FLOW_QUESTIONS.stuck.stop],
    }, [[FLOW_QUESTIONS.stuck.again, 'check-repair-budget']], FLOW_CHECK_STALLED_END, 720)
    // Each budget is one plain `counter < limit` condition, so the lineage reader can name what was spent.
    condition('check-repair-budget', 'Check the check-repair budget', '$vars.checkRepairs < $vars.checkRepairLimit', 'check-total-budget', FLOW_CHANGES_REQUESTED_END, 720)
    condition('check-total-budget', 'Check the total round cap', '$vars.correctionRounds < $vars.totalRoundLimit', 'begin-check-repair', FLOW_CHANGES_REQUESTED_END, 720)
    assign('begin-check-repair', 'Count check repair', { increment: { checkRepairs: 1, correctionRounds: 1 }, set: { derivationRepairs: 0, tagReport: '', ...(fingerprint ? { lastCheckFailure: '{{outputs.check.summary}}' } : {}), ...laterRound } }, 'fix', 720)
    // Reaching the review means the checks passed (or were left to CI): spending this budget with the
    // review still rejecting is a decision for the person, not a failure of the run.
    condition('review-budget', 'Check the review-round budget', '$vars.reviewRounds < $vars.reviewRoundLimit', 'review-total-budget', decisions ? 'budget-grant-left' : FLOW_CHANGES_REQUESTED_END, 720)
    // The total cap is hard: not even the person's grant goes past it.
    condition('review-total-budget', 'Check the total round cap', '$vars.correctionRounds < $vars.totalRoundLimit', 'begin-review-round', FLOW_CHANGES_REQUESTED_END, 720)
    assign('begin-review-round', 'Count review round', { increment: { reviewRounds: 1, correctionRounds: 1 }, set: { derivationRepairs: 0, tagReport: '', lastCheckFailure: '', ...laterRound } }, 'fix', 720)
    if (decisions) {
      const more = { id: FLOW_QUESTIONS.budget.more, label: 'One more correction round', meaning: 'One extra round of fix, derive, check and review. It can be granted once.' }
      const stop = { id: FLOW_QUESTIONS.budget.stop, label: 'Back to Intent', meaning: 'The run ends here. Nothing is delivered; the findings come back to the Intent session.' }
      const deliverOption = { id: FLOW_QUESTIONS.budget.deliver, label: 'Deliver with these findings open', meaning: 'Your decision, recorded as such: the delivery is labelled as accepted with open findings and is not counted as a clean one.' }
      const text = 'The review still requests changes after {{run.reviewRounds}} correction round(s). Its summary: {{outputs.review.structured.summary}} Open findings: {{outputs.review.structured.issues}}'
      const why = 'The automatic rounds are spent. The work is kept: you decide what happens with it.'
      // A round is offered only when the hard cap still has room for it: the grant raises the review budget, never the cap.
      condition('budget-grant-left', 'Can the person still grant a round?', FLOW_GRANT_ROOM_EXPR, deliver ? 'budget-deliverable' : 'budget-question', deliver ? 'budget-deliverable-final' : FLOW_CHANGES_REQUESTED_END, 720)
      question('budget-question', 'Review rounds spent', { text, why, options: [more, stop], endsRun: [stop.id] }, [[more.id, 'grant-round']], FLOW_CHANGES_REQUESTED_END, 720)
      assign('grant-round', 'Grant one more review round', { increment: { roundsGranted: 1, reviewRoundLimit: 1 } }, 'review-total-budget', 720)
      if (deliver) {
        // Offered only under the guard, never because the checks are green alone. The choice is the
        // person's and the delivery says so: its own end, its own flag.
        const guarded = why + ' Delivering with the findings open is offered because the checks pass on this exact candidate, no open finding is about a requirement, and the host traced a test to every requirement.'
        condition('budget-deliverable', 'May the person deliver with open findings?', FLOW_DELIVER_GUARD_EXPR, 'budget-question-deliver', 'budget-question', 720)
        condition('budget-deliverable-final', 'May the person deliver with open findings (no round left)?', FLOW_DELIVER_GUARD_EXPR, 'deliver-question', FLOW_CHANGES_REQUESTED_END, 720)
        question('budget-question-deliver', 'Review rounds spent (delivery possible)', { text, why: guarded, options: [more, deliverOption, stop], endsRun: [stop.id] }, [[more.id, 'grant-round'], [deliverOption.id, 'accept-open-findings']], FLOW_CHANGES_REQUESTED_END, 720)
        question('deliver-question', 'Deliver with open findings?', { text, why: guarded, options: [deliverOption, stop], endsRun: [stop.id] }, [[deliverOption.id, 'accept-open-findings']], FLOW_CHANGES_REQUESTED_END, 720)
        assign('accept-open-findings', 'Record the person\'s decision to deliver with open findings', { set: { openFindings: 1 } }, archiveEntry, 720)
      }
    }
  } else {
    node('correction-budget', 'Check the correction budget', 'condition', { expr: '$vars.correctionRounds < $vars.correctionLimit' }, { true: 'begin-correction', false: FLOW_CHANGES_REQUESTED_END }, 720)
    node('begin-correction', 'Count correction round', 'assign', { increment: { correctionRounds: 1 }, set: { derivationRepairs: 0, tagReport: '', ...laterRound } }, { next: 'fix', failed: 'failed' }, 720)
  }
  node('fix', 'Fixer', 'role-turn', {
    roleId: 'developer',
    stance: 'fixer',
    prompt: [
      `Correct the code an Intent session built for OpenSpec change ${change} so the review can approve it.`,
      'Findings to resolve (the reviewer\'s structured verdict, or the failing host verification): {{run.latestFindings}}.',
      'Resolve every item in issues (they block delivery). followUps are optional and non-blocking: leave them unless one is a one-line fix in code you already touch.',
      'Fix the defects the findings name. Add or extend the tests the findings ask for; creating a test file is allowed for that.',
      ...(flakyConfirm ? ['A check the findings list under intermittent failed and then passed on the same unchanged code: the test is unreliable, and making it deterministic (never deleting or skipping it) is the correction.'] : []),
      'Tag every test that demonstrates an ADDED or MODIFIED requirement of the change\'s delta specs with `[spec:<capability>/<requirement-slug>]` in its title.',
      'Never expand scope: no new features, effects, options or behaviour.',
      'Do not edit anything under openspec/: Core re-derives proposal, design, specs and tasks from the code after your turn, so a finding about the artifacts needs no code change.',
      'Never revert, remove or restore behaviour: what the person asked for or decided in the Intent session is requested scope, and whether to keep a change nobody asked for is the person\'s decision, not yours. List a finding that asks for a revert under incomplete with that reason.',
      ...(decisions ? ['The one exception is a change the person decided to revert during this run: the findings then end with a line "Scope decision of the person in this run: REVERT"; revert exactly what it names and nothing else.'] : []),
      ...(failureSet ? [FAILURE_SET_RULE.trim()] : []),
      ...(complete ? [ADDRESS_EVERY_FINDING_RULE.trim()] : []),
      ...(focused ? [FOCUSED_CHECKS_RULE.trim() + FOCUSED_FIXER_RULE] : []),
      'Return summary and incomplete (each finding you could not resolve, with the reason).',
    ].join(' '),
    structuredOutput: FIX_SCHEMA,
    sessionContinuity: 'none',
  }, { next: 'fix-progress', invalid: 'failed', failed: 'failed' }, 720)
  // A fixer that changed no code is not a dead end: a finding about the artifacts is the deriver's (the
  // fixer may not edit openspec/), so it re-derives either way; the correction budget still bounds the
  // rounds (benchmark case arkanoidex-12 ended at changes-requested over a stale baseline requirement).
  node('fix-progress', 'Check the correction changed the candidate', 'condition', { expr: 'exists($outputs.fix.candidateHash) && $outputs.fix.candidateHash != null && $outputs.fix.candidateHash != $outputs.check.candidateHash' }, { true: 'derive', false: 'derive' }, 720)
  if (hostBlockers) {
    // Unverified only when the person left verification to CI AND the latest check could not run: a check that ran still decides.
    node('archive-gate', 'Delivering without local verification?', 'condition', { expr: '$vars.verifyInCi == "1" && exists($outputs.check.blocker)' }, { true: 'archive-unverified', false: 'archive' })
    node('archive-unverified', 'Archive OpenSpec (verification left to CI)', 'openspec-archive', { change, allowArchived: true }, { next: FLOW_UNVERIFIED_END, failed: 'failed' })
  }
  // `allowArchived`: an archive that already happened (the step is retried or resumed after the move)
  // is its own success instead of a failure on a change that is no longer active. The change name is
  // this run's own (`flowChangeId` never reuses an archived name). The param is as old as the piece,
  // so it needs no capability. On THIS node the guarantee is not complete yet: Core checks
  // `requiresVerified` and the verified candidate before `allowArchived`, so a retry after the move
  // can still fail as `unverified` (a Core-side change); it is effective on `archive-unverified`.
  // A Core with `archiveAlreadyDoneFirst` answers "already archived" first, on this node too.
  //
  // `carryReceipt` (Core `receiptCarry`): the archive only moves the change inside the artifact root,
  // so the checks that passed before it would pass again. `compare` (the default) proves that per
  // project: it certifies nothing, the checks still run, and the completion records whether the
  // carried receipt agreed. Only `trusted` may skip the second run, and only when Core itself found
  // the carry eligible (`carried == true`); anything else runs the checks as before.
  //
  // An archive Core refuses because the candidate it finds is not the verified one (`unverified`,
  // `candidate_changed`) is not the end of the run. It happens when the step is entered again after
  // the move and Core cannot prove that nothing outside the artifact tree changed (another run, a
  // fork, an edit during the pause): the candidate is then checked and reviewed again, exactly like a
  // new one, and archived on that fresh evidence. Bounded (`FLOW_ARCHIVE_RETRIES`); any other archive
  // failure (an OpenSpec rejection repeats identically) still ends the run.
  node('archive', 'Archive OpenSpec', 'openspec-archive', { change, allowArchived: true, requiresVerified: true, ...(carry ? { carryReceipt: options.carryReceipt ?? FLOW_CARRY_DEFAULT } : {}) }, { next: carry ? 'archive-carried' : verifyEntry, failed: archiveRetry ? 'archive-retry' : 'failed' })
  if (archiveRetry) {
    condition('archive-retry', 'Archive needs a fresh verification', FLOW_ARCHIVE_RETRY_EXPR, 'count-archive-retry', 'failed')
    assign('count-archive-retry', 'Count archive re-verification', { increment: { archiveRetries: 1 } }, 'check')
  }
  if (carry) condition('archive-carried', 'The verification receipt covers the archived candidate', 'exists($outputs.archive.carried) && $outputs.archive.carried == true', doneEntry, verifyEntry)
  // A dropped proposed check stays dropped: the archived candidate is verified with the configured checks, as the derived one was.
  // The archive changes nothing a check reads, so a red result here on a candidate whose checks just
  // passed is most often a check that does not always pass. With `flakyConfirm` Core can tell: the
  // archived candidate is verified once more, and a pass then is recorded by Core as a flaky pass
  // (never for a test this change added, modified or tagged, which stays a failure). Red again ends
  // the run: nothing is corrected after the review approved.
  const archiveReverify = typedEnds && flakyConfirm
  const archiveFail = (id: string): string => archiveReverify ? `${id}-again` : 'failed'
  const verifyArchived = (id: string, label: string, params: Record<string, unknown>, blockedEnd: string) => {
    node(id, label, 'verify', params, { pass: doneEntry, fail: archiveFail(id), failed: 'failed', ...(hostBlockers ? { blocked: blockedEnd } : {}) })
    if (!archiveReverify) return
    condition(`${id}-again`, 'Is one more verification of the archived candidate worth running?', archiveReverifyExpr(id, 'archiveReverified'), `${id}-mark`, FLOW_ARCHIVE_VERIFICATION_FAILED_END)
    assign(`${id}-mark`, 'Verify the archived candidate once more', { set: { archiveReverified: `{{outputs.${id}.candidateHash}}` } }, id)
  }
  if (proposalDrop) {
    condition('verify-plan', 'Was a proposed check dropped?', '$vars.proposalsDropped == 1', 'verify-configured', 'verify')
    verifyArchived('verify-configured', 'Verify archived candidate (configured checks)', configuredParams, 'host-blocked-archive-configured')
  }
  verifyArchived('verify', 'Verify archived candidate', verifyParams, 'host-blocked-archive')
  if (deliver) condition('done-kind', 'Delivered with open findings?', '$vars.openFindings == 1', FLOW_OPEN_FINDINGS_END, 'done')
  // An end that says why it exists (Core `endStopCode`) is a Core `end` piece with its params; without
  // the capability it is the plain end node, and Core derives the code from the node id as before.
  const end = (id: string, x: number, data: { outcome: 'success' | 'failure'; reason?: string; requiresVerified?: boolean; blockerFrom?: string }, stopCode: string): LoopNode => typedEnds
    ? { id, type: 'core', position: { x, y: nodes.length * 140 }, data: { kind: 'end', params: { ...data, stopCode } } }
    : { id, type: 'end', position: { x, y: nodes.length * 140 }, data }
  nodes.push(
    { id: 'done', type: 'end', position: { x: 0, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: true } },
    ...(hostBlockers ? [{ id: FLOW_UNVERIFIED_END, type: 'end' as const, position: { x: 1800, y: nodes.length * 140 }, data: { outcome: 'success' as const, requiresVerified: false, reason: 'Delivered without local verification, left to CI: {{outputs.check.blocker.reason}}' } }] : []),
    { id: 'failed', type: 'end', position: { x: 360, y: nodes.length * 140 }, data: { outcome: 'failure' } },
    end(FLOW_CHANGES_REQUESTED_END, 720, { outcome: 'failure', reason: FLOW_CHANGES_REQUESTED_REASON }, 'budget_stop'),
    end(FLOW_SCOPE_DECISION_END, 1080, { outcome: 'failure', reason: FLOW_SCOPE_DECISION_REASON }, 'scope_decision'),
  )
  if (typedEnds) nodes.push(end(FLOW_CHECK_STALLED_END, 720, { outcome: 'failure', reason: FLOW_CHECK_STALLED_REASON }, 'verification_failed'))
  if (archiveReverify) nodes.push(end(FLOW_ARCHIVE_VERIFICATION_FAILED_END, 360, { outcome: 'failure', reason: FLOW_ARCHIVE_VERIFICATION_FAILED_REASON }, 'verification_failed'))
  if (environmentBranch) nodes.push(end(FLOW_ENVIRONMENT_BLOCKED_END, 1080, { outcome: 'failure', reason: FLOW_ENVIRONMENT_BLOCKED_REASON }, 'host_blocker'))
  // The person's own delivery: a success with its own end and its reason, never the plain `done`.
  if (deliver) nodes.push({ id: FLOW_OPEN_FINDINGS_END, type: 'end', position: { x: 0, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: true, reason: FLOW_OPEN_FINDINGS_REASON } })
  if (hostBlockers) {
    const hostBlocked = (id: string, source: string) => end(id, 1440, { outcome: 'failure', blockerFrom: source, reason: `Host blocker ({{outputs.${source}.blocker.kind}}): {{outputs.${source}.blocker.reason}}. Required action: {{outputs.${source}.blocker.requiredAction}}` }, 'host_blocker')
    nodes.push(hostBlocked('host-blocked', 'check'), hostBlocked('host-blocked-archive', 'verify'))
    if (proposalDrop) nodes.push(hostBlocked('host-blocked-archive-configured', 'verify-configured'))
  }
  // A write turn the provider cut mid-work goes on once on what it left (Core `writeTurnRecovery`).
  if (supportsWriteTurnRecovery(capabilities)) for (const id of ['tag', 'fix']) nodes.find(item => item.id === id)!.data!.retry = { ...WRITE_ROLE_RETRY }
  if (compact) insertCompactEvidence({ nodes, edges }, 'review', 'check')
  edges.unshift({ id: 'e-start', source: 'start', target: 'init' })
  return {
    nodes,
    edges,
    config: {
      maxIterations: 12,
      // Every loop of the recipe has its own counter; this only has to be above their sum.
      maxTransitions: extended ? FLOW_EXTENDED_MAX_TRANSITIONS : 100,
      timeoutMinutes: 0,
      aiStepTimeoutMinutes: 0,
      change: 'new',
      journal: 'ledger-only',
      reviewerStepId: 'review',
      // The one unverified success end is explicit; `done` still requires verification.
      ...(hostBlockers ? { deliveryRequiresVerified: false } : {}),
      ...(experiments.length ? { experiments } : {}),
    },
  }
}

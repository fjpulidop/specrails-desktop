import { inheritedRolePrompt } from '../../agent-runtime/runtime/agent-runtime-settings'
import { defaultLoopAgents } from './loop-agents'
import { ADDRESS_EVERY_FINDING_RULE, COMPLETE_FINDINGS_RULE, MATERIAL_FINDINGS_RULE, FAILURE_SET_PARAMS, FAILURE_SET_RULE, FOCUSED_CHECKS_RULE, FOCUSED_FIXER_RULE, FOCUSED_REVIEWER_RULE, insertCompactEvidence, LOOP_EXPERIMENTS, RE_REVIEW_VAR, REVIEW_EVIDENCE_VAR, reReviewNote, type LoopExperiment } from './loop-experiments'
import { HOST_BROWSER_PLAN_TOKEN, HOST_BROWSER_REVIEW_TOKEN } from './loop-host-facts'
import { CORE_NODE_KINDS, type LoopGraph, type LoopNode, type CoreNodeKind } from './loop-graph'

const objectSchema = (properties: Record<string, unknown>, required = Object.keys(properties)) => ({ type: 'object', properties, required, additionalProperties: false })
const string = { type: 'string' }
const strings = { type: 'array', items: string, maxItems: 100 }
const score = { type: 'number', minimum: 0, maximum: 100 }
const aspects = { type_correctness: 60, pattern_adherence: 60, test_coverage: 60, security: 75, architectural_alignment: 60 }
const reviewPolicy = 'approved == true; issues must be empty; score >= 70; ' + Object.entries(aspects).map(([aspect, threshold]) => `${aspect} >= ${threshold}`).join('; ')

export const HOST_BLOCKER_KINDS = ['network', 'credential', 'environment-variable', 'toolchain', 'setup', 'environment', 'scope'] as const
/** Fixer/developer structured `blocker`: the host ends the run on it instead of counting a correction round. */
/** Write roles of a large spec routinely exceed older Cores' default of 100 turns (one cross-repo Developer used 113,
 *  a 28-task Developer more than 300). A Core advertising `unlimitedTurns` gets no ceiling at all. */
export const IMPLEMENT_WRITE_ROLE_MAX_TURNS = 300
/** `maxTurns` for an Implement/PR-CI write role: none when Core runs unset roles without a turn limit. */
export const writeRoleTurnLimit = (capabilities?: Record<string, number>): { maxTurns?: number } =>
  capabilities?.unlimitedTurns === 1 ? {} : { maxTurns: IMPLEMENT_WRITE_ROLE_MAX_TURNS }
/** A Core whose artifact contract understands `- [ ] N.M [human] …` (contract 5.15): such a task is a
 *  person's check, never required, and reaches the reviewer as a human check. */
export const supportsHumanTasks = (capabilities?: Record<string, number>): boolean => capabilities?.humanTasks === 1
/** A Core whose questions carry choices (`--option`) and whose approvals can be rejected with a reason
 *  (capability `questionOptions`, contract 5.17): the person answers by clicking, not by writing prose. */
export const supportsQuestionOptions = (capabilities?: Record<string, number>): boolean => capabilities?.questionOptions === 1
/** A Core whose review triage honours findings the reviewer marks `[advice]` / `[out-of-scope]` (capability `reviewTriage: 2`). */
export const supportsReviewerMarks = (capabilities?: Record<string, number>): boolean => (capabilities?.reviewTriage ?? 0) >= 2
/** The planner choice that means "not in this repository": choosing it ends the run (`declined`). */
export const PLANNER_DECLINE_OPTION = 'not-here'
/** Unblock turns after the developer stalled with tasks unticked, before the run may end failed. */
export const UNBLOCK_LIMIT = 2
/** How a run checks UI or visual behaviour itself, and what to do when a tool is missing. Shared by every write role. */
export const RUN_TOOLS_RULE = 'To check UI or visual behaviour, use the headless browser tool when $SPECRAILS_BROWSE is set: open a static page with `$SPECRAILS_BROWSE --url file://$PWD/<page>.html`, or start the app on its leased port with `$SPECRAILS_BROWSE --start "<command that serves on $PORT>" --url http://127.0.0.1:$PORT/`; add `--viewport 1440x900 --viewport 390x844` and actions such as `--wait <selector>`, `--click <selector>`, `--press <key>`, `--eval "<js>"`, `--sleep <ms>` (see `$SPECRAILS_BROWSE --help`). It prints the PNG screenshots, page text and console errors it wrote: Read the screenshots and judge them yourself. A canvas or WebGL scene is pixels, not DOM: page text never contains what it draws (a score, a sprite), so check it with screenshots you judge and with --eval of state the code exposes for tests (for example window.__game.score), never with a page-text match. Every capture stays under .specrails/browser-evidence/ in the checkout for the reviewer: never copy screenshots or logs into the repository. If a tool you need is missing, install it (with `npx --yes`, or in a temporary directory outside the repository; never add it to the repository manifests). Never leave a task undone because a tool, browser or server is missing, and never report that no browser is available while $SPECRAILS_BROWSE is set.'
/** The developer's last step before reporting: the reviewer rejects a first candidate mostly for an untested
 *  scenario, example or error case the plan named, and each rejection costs a fixer, verify and review round. */
const SELF_REVIEW = 'Before you report, review your work the way the reviewer will: for every scenario in the delta specs and every explicit example, input or error case named in tasks.md, find the test that asserts it (a rule that names several functions or methods is tested on each of them), add any test that is missing, and '
export const DEVELOPER_SELF_REVIEW = `${SELF_REVIEW}run the configured checks again.`
/** The same review under the `focused-checks` experiment: the host runs the configured checks right after. */
export const DEVELOPER_FOCUSED_SELF_REVIEW = `${SELF_REVIEW}run those tests again.`
/** Host verification already runs every configured check: an architect proposal that repeats one
 *  (often under another spelling) only makes each verification visit run the same suite twice. */
export const VERIFICATION_PROPOSAL_RULE = 'Never propose a command the host verification already runs: a configured check runs from the configuration on every verification, so do not repeat it, whole or as the same command under another spelling (a package script and the command it wraps, the same test runner with equivalent arguments); propose only what the configured checks do not cover.'
/** Architect repairs after a failed OpenSpec validation (so at most three validations per plan). */
export const PLAN_REPAIR_LIMIT = 2
const blockerFields = { kind: { enum: [...HOST_BLOCKER_KINDS] }, command: string, cwd: string, evidence: string, requiredAction: string }
/** With Core `machineInstalls` the blocker names the exact machine-wide install the host may ask the person for. */
const blockerSchema = (machineInstalls: boolean) => objectSchema(machineInstalls ? { ...blockerFields, install: string } : blockerFields, ['kind', 'requiredAction'])
/** A Core that asks the person once for a machine-wide install (contract 5.17 `machineInstalls`). */
export const supportsMachineInstalls = (capabilities?: Record<string, number>): boolean => capabilities?.machineInstalls === 1
/** The one exception to "install it yourself", for every write role of a Core with `machineInstalls`. */
export const MACHINE_INSTALL_RULE = ' The one exception to installing a missing tool yourself is a machine-wide install (brew, apt, port, npm/pnpm/bun -g, yarn global, cargo install, go install, gem install into the system gems, pipx, pip --user, rustup target/component/toolchain, dotnet tool -g, sdkmanager): never run it, because every other project on this machine shares it. Keep the work done, leave the affected task unticked and return the structured blocker with kind toolchain, the failing command, the exact install command as install (for example `brew install terraform`) and the same command in requiredAction. The host asks the person once, installs it and this step continues.'

/** The unchanged fixer candidate earns one more host verification: verification failed, the failure was
 *  environmental (Core `environmentRepairSignal`) or the fixer reported an environment repair, and this
 *  candidate was not already verified again for that reason. Exported for the recipe tests. */
export const ENVIRONMENT_REPAIR_EXPR = '$outputs.verify.valid == false'
  + ' && ((exists($outputs.verify.environmentFailure) && $outputs.verify.environmentFailure == true)'
  + ' || (exists($outputs.fixer.structured.environmentRepair) && matches($outputs.fixer.structured.environmentRepair, /\\S/)))'
  + ' && (!exists($vars.environmentReverified) || $vars.environmentReverified != $outputs.verify.candidateHash)'

/** Host-owned environment repair and structured blockers need the paired Core generation. */
export const supportsHostBlockers = (capabilities?: Record<string, number>): boolean => capabilities?.hostBlockers === 1
/** A baseline verification before the developer needs Core's bounded `verify` summary (and host blockers for its setup). */
export const supportsBaselineVerification = (capabilities?: Record<string, number>): boolean => supportsHostBlockers(capabilities) && capabilities?.verificationSummary === 1

/**
 * Loops phase 1: each block below is one Core capability the recipe opts into. A Core that does
 * not advertise it rejects the param, the node kind or the enum value, so without the flag the
 * recipe compiles exactly the graph it compiled before (the fallback is always today's graph).
 */
const has = (capabilities: Record<string, number> | undefined, name: string): boolean => capabilities?.[name] === 1
/** Core's `verify` baseline mode (`baseline: true`): configured checks only, classified, cached, a clean skip
 *  without checks. With it the baseline runs BEFORE the architect; without it, after the plan as before. */
export const supportsBaselineFirst = (capabilities?: Record<string, number>): boolean => supportsBaselineVerification(capabilities) && has(capabilities, 'verificationBaseline')
/** Core can state a baseline it already has and otherwise run none (`baselineRun: 'cached'`). In a clean run the
 *  suite on the unchanged code says nothing the verification of the change does not, and it was a third of the
 *  time of the run; a baseline waives nothing, so without one a failure is simply the run's to repair. */
export const supportsCachedBaseline = (capabilities?: Record<string, number>): boolean => supportsBaselineFirst(capabilities) && has(capabilities, 'verificationBaselineCached')
/** Core confirms a red check once on the unchanged candidate and records a pass on re-run as a flaky pass. */
export const supportsFlakyConfirmation = (capabilities?: Record<string, number>): boolean => has(capabilities, 'verificationFlakyConfirm')
const REQUIREMENT_TRACE_KIND = 'requirement-trace'
/** The deterministic trace piece: Core must advertise it AND this Desktop's graph model must know the kind
 *  (`CORE_NODE_KINDS`), or publishing and launching the recipe would be refused before Core ever saw it. */
export const supportsRequirementTrace = (capabilities?: Record<string, number>): boolean => has(capabilities, 'requirementTrace') && (CORE_NODE_KINDS as readonly string[]).includes(REQUIREMENT_TRACE_KIND)
/** The trace reads the developer's own `untestable` declarations (`untestableFrom`): a requirement no automated
 *  test can demonstrate is listed for the reviewer as the author's claim (`attention`), never a gap and never clean. */
export const supportsDeclaredUntestable = (capabilities?: Record<string, number>): boolean => supportsRequirementTrace(capabilities) && has(capabilities, 'requirementTraceUntestable')
/** Core honours a re-verification the recipe asked for (`reverifyVars`): an identical failure on that visit is
 *  not counted toward its no-progress stop, and a pass is recorded as a pass on a re-run that was asked for.
 *  Its own capability: a Core that only announces `verificationFlakyConfirm` may reject the param. */
export const supportsRequestedReverify = (capabilities?: Record<string, number>): boolean => has(capabilities, 'verificationReverify')
/** The `$vars` the recipe sets to the receipt id of the red result it sends back on purpose: the person asked
 *  for the checks again, or the environment was repaired outside the candidate. Core honours a value once. */
export const REVERIFY_REQUEST_VARS = ['personReverifyRequest', 'environmentReverifyRequest'] as const
/** The one request variable only a person's own answer sets (`request-person-reverify`). Core is told so
 *  (`personReverifyVars`): only that request lifts the rule that a test this change owns which fails and then
 *  passes is intermittent. The environment request is the recipe's (`reverifyVars`): it may rest on nothing but
 *  the fixer's word that it repaired something, so it keeps an identical failure out of the no-progress count
 *  and waives nothing. */
export const PERSON_REVERIFY_VARS = [REVERIFY_REQUEST_VARS[0]] as const
export const RECIPE_REVERIFY_VARS = [REVERIFY_REQUEST_VARS[1]] as const
/** The checks ran again because the person asked, on this same candidate, and Core says the failure is the one
 *  that request sent back (`reverify`): the answer to the person's request goes back to the person, never to a
 *  correction round nobody asked for. */
export const PERSON_REVERIFY_RED_EXPR = 'exists($vars.personReverifyCandidate) && $vars.personReverifyCandidate == $outputs.verify.candidateHash && exists($outputs.verify.reverify)'
/**
 * Node visits a run may make. Core counts every visit and a fork or a Continue inherits the count of the run
 * it starts from. The graph a Core without the phase-1 questions compiles keeps its ceiling of 200 (its longest
 * route is far below it). The phase-1 graph has more bounded budgets (trace returns, the person's extra
 * rounds, the questions about a check) and routes each of them through more nodes: every budget spent in one
 * run is some 260 visits and a granted round up to its delivery about 30 (the recipe test walks both), so its
 * ceiling leaves room for that run and for a dozen Continues after it.
 */
export const IMPLEMENT_MAX_TRANSITIONS = 200
export const IMPLEMENT_EXTENDED_MAX_TRANSITIONS = 800
/** `openspec-archive` can carry the verification receipt across the archive (`carryReceipt`). */
export const supportsReceiptCarry = (capabilities?: Record<string, number>): boolean => has(capabilities, 'receiptCarry')
/** An `end` node may name its typed stop code (`stopCode`). */
export const supportsEndStopCodes = (capabilities?: Record<string, number>): boolean => has(capabilities, 'endStopCode')
/** Node retry accepts the provider CLI codes (`provider_unavailable`, `provider_execution_error`, `incomplete_response`). */
export const supportsNodeRetryCodes = (capabilities?: Record<string, number>): boolean => has(capabilities, 'nodeRetryCodes')
/** A stop the run can put to the person instead of ending failed: needs clickable options (`questionOptions`),
 *  for the text Core's bounded verification summary, and the typed end a person's "stop" reaches (`endStopCode`,
 *  which also keeps a Core released before phase 1 on exactly today's graph). */
export const supportsPersonDecisions = (capabilities?: Record<string, number>): boolean => supportsQuestionOptions(capabilities) && has(capabilities, 'verificationSummary') && supportsEndStopCodes(capabilities)

/** How the archive treats the verification receipt. `compare` certifies nothing: the verification after the
 *  archive still runs and Core reports whether the carried receipt would have agreed. `trusted` skips that
 *  verification when Core says the carry is eligible. Promotion per project is the launcher's policy. */
export type ReceiptCarryMode = 'off' | 'compare' | 'trusted'
export const RECEIPT_CARRY_DEFAULT: ReceiptCarryMode = 'compare'
export interface ImplementRecipeOptions {
  /** Default `compare`. Ignored (as `off`) on a Core without `receiptCarry`. */
  carryReceipt?: ReceiptCarryMode
  /**
   * Offer "deliver with the open findings listed" at the review decision. Off by default: the
   * option must not exist before the delivery shows the `accepted_with_open_findings` label
   * (settlement reads the `IMPLEMENT_OPEN_FINDINGS_END` end) and counts the run outside clean
   * deliveries and review acceptance. Even when on, the graph offers it only under `OPEN_FINDINGS_ELIGIBLE_EXPR`.
   */
  openFindingsDelivery?: boolean
  /** Speed rules (`loop-experiments.ts`): none unless the caller passes them. One the Core cannot serve changes nothing. */
  experiments?: readonly LoopExperiment[]
}

/** Engine retry of the READ role turns (architect, reviewer, the Intent → Spec review): a fresh full turn
 *  with the same inputs. `idle_timeout` and `provider_request_error` are Core's own defaults (API
 *  executors); the two added codes are a provider that failed mid-turn and a reply cut short.
 *  `provider_unavailable` is NOT listed: Core's CLI executor already waits out an outage (15 s, then
 *  45 s) and is the only layer that owns that retry, so a node retry on top multiplied the wait by
 *  the attempts. The attempts stay at Core's default of two, so a silent turn is not waited for a third time. */
export const READ_ROLE_RETRY = { maxAttempts: 2, backoffMs: 5000, retryOn: ['idle_timeout', 'provider_request_error', 'provider_execution_error', 'incomplete_response'] } as const
/** Core goes on with a write turn the provider cut mid-work (`retry.writes`): a second attempt of the same turn is
 *  told its earlier one was interrupted and what it left in the worktree. Every gate after the turn is unchanged. */
export const supportsWriteTurnRecovery = (capabilities?: Record<string, number>): boolean => has(capabilities, 'writeTurnRecovery')
export const WRITE_ROLE_RETRY = { writes: 'continue', maxAttempts: 2, backoffMs: 5000 } as const
/** Returns to the developer for requirement-trace gaps, per ticket lineage. A budget of its own: a trace return
 *  never spends an implementation attempt (that budget counts unfinished tasks, and its ends say so). */
export const TRACE_REPAIR_LIMIT = 2
/** Questions one ticket lineage may put to the person about a stopped correction, across forks and continues. */
export const PERSON_DECISION_LIMIT = 3
/** The two questions about a failing check nobody can settle: the same failure again, and an intermittent test of the change. */
export const CHECKS_DECISION_NODES = ['checks-decision', 'checks-decision-intermittent'] as const
/** Ends a person's own "stop" reaches, and the end of a check that stays red after every decision. */
export const IMPLEMENT_PERSON_STOP_END = 'stopped-by-person'
export const IMPLEMENT_CHECKS_STOP_ENDS = ['stopped-on-checks', 'checks-unresolved'] as const
/** Option ids of the two decision questions. */
export const DECISION_OPTIONS = { round: 'one-more-round', deliver: 'deliver-open-findings', correct: 'correct-again', verify: 'verify-again', stop: 'stop' } as const
/** Success end of a delivery the person accepted with reviewer findings still open: never a clean delivery.
 *  A run that ended through this node carries the evidence flag `accepted_with_open_findings`. */
export const IMPLEMENT_OPEN_FINDINGS_END = 'done-open-findings'
export const OPEN_FINDINGS_EVIDENCE_FLAG = 'accepted_with_open_findings'
/** Assign nodes a run passes through only when a host check passed on a re-run of the unchanged candidate:
 *  a run that stepped through one of them carries the evidence flag `flaky_pass`. */
export const IMPLEMENT_FLAKY_PASS_NODES = ['record-flaky-pass', 'record-flaky-pass-archive'] as const

/** The reviewer judged exactly the candidate host verification passed: its findings are current and the checks are green. */
export const REVIEWED_GREEN_EXPR = '$outputs.verify.valid == true && exists($outputs.reviewer.candidateHash) && $outputs.reviewer.candidateHash == $outputs.verify.candidateHash'
/**
 * When "deliver with the open findings listed" may be OFFERED (the person still has to choose it):
 * the reviewer named no finding that a task, requirement, scenario, criterion or failing check needs
 * (a missing list is not an empty one), security met its threshold, and the receipt-mode requirement
 * trace of this same candidate is clean (gaps, attention, incomplete or no trace: never offered).
 * Evaluated only after `REVIEWED_GREEN_EXPR` held.
 */
export const OPEN_FINDINGS_ELIGIBLE_EXPR = 'exists($outputs.reviewer.structured.requirementIssues) && $outputs.reviewer.structured.requirementIssues.length == 0'
  + ` && $outputs.reviewer.structured.aspects.security >= ${aspects.security}`
  + ' && exists($outputs.trace-receipt.status) && $outputs.trace-receipt.status == "clean" && exists($outputs.trace-receipt.candidateHash) && $outputs.trace-receipt.candidateHash == $outputs.verify.candidateHash'
/** The fixer changed nothing after a red verification, and this candidate was not yet verified again for
 *  that reason nor for an environment repair: one more host verification (Core stops a third identical red itself). */
export const UNREPRODUCED_REVERIFY_EXPR = '$outputs.verify.valid == false && (!exists($vars.unreproducedReverified) || $vars.unreproducedReverified != $outputs.verify.candidateHash)'
  + ' && (!exists($vars.environmentReverified) || $vars.environmentReverified != $outputs.verify.candidateHash)'
/** A red verification the fixer cannot settle: a test of this change that failed and then passed on the same
 *  code (`intermittent`), or the same failure again after the one re-verification of this unchanged candidate. */
export const UNSETTLED_RED_EXPR = '(exists($outputs.verify.intermittent) && exists($vars.intermittentCorrected) && $vars.intermittentCorrected == $outputs.verify.candidateHash)'
  + ' || (!exists($outputs.verify.intermittent) && exists($vars.unreproducedReverified) && $vars.unreproducedReverified == $outputs.verify.candidateHash && exists($outputs.verify.noProgressCount) && $outputs.verify.noProgressCount >= 2)'
/** An intermittent test of the change the fixer has not been given yet on this candidate: it goes to the
 *  fixer first, inside the correction budget, with both executions; the person is asked only when the
 *  fixer could not make it deterministic. */
export const INTERMITTENT_FIRST_EXPR = 'exists($outputs.verify.intermittent) && (!exists($vars.intermittentCorrected) || $vars.intermittentCorrected != $outputs.verify.candidateHash)'
/**
 * A red verification of the ARCHIVED candidate is worth one more verification unless Core already
 * settled it inside the visit: it ran the plan again and the failure reproduced (`confirmed`), or it
 * refused because the failing test is this change's (a later pass would be `intermittent`, still a
 * failure). In those cases a second suite run cannot change the result.
 */
export const archiveReverifyExpr = (node: string, marker: string): string => `(!exists($vars.${marker}) || $vars.${marker} != $outputs.${node}.candidateHash)`
  + ` && !(exists($outputs.${node}.flakyConfirmation.status) && ($outputs.${node}.flakyConfirmation.status == "confirmed"`
  + ` || ($outputs.${node}.flakyConfirmation.status == "not-eligible" && exists($outputs.${node}.flakyConfirmation.reason) && ($outputs.${node}.flakyConfirmation.reason == "change-owned-test" || $outputs.${node}.flakyConfirmation.reason == "ownership-unknown"))))`
/** The plan is checked before the developer only where the project configures no check at all: then nothing
 *  has shown that anything can be verified, and what runs is the plan's own few commands. Where checks are
 *  configured, a plan that also proposes a command used to run the whole suite once more on unchanged code
 *  (measured: a fourth suite run in a clean run); what it could find, the verification finds, with the work kept. */
export const PREFLIGHT_NEEDED_EXPR = 'exists($outputs.baseline.skipped) && $outputs.baseline.skipped == true && !exists($outputs.baseline.notMeasured)'
/** A trace gap the developer has not been sent back for on this candidate (a return that changed nothing is not repeated). */
export const traceReturnExpr = (node: string): string => `$outputs.${node}.status == "gaps" && (!exists($vars.lastTraceHash) || $vars.lastTraceHash != $outputs.${node}.candidateHash)`
/** The trace-return budget, as one plain `counter < limit` condition so the lineage reader names it as a budget of its own. */
export const TRACE_BUDGET_EXPR = '$vars.traceRepairs < $vars.traceRepairLimit'

/**
 * The archive param of an already built (or stored) Implement graph, for the launch that decides the
 * project's carry mode. Only a graph built for a Core with `receiptCarry` has the param and the
 * `archive-carried` route, so any other graph is returned unchanged.
 */
export function withReceiptCarryMode(graph: LoopGraph, mode: ReceiptCarryMode): LoopGraph {
  const routed = graph.nodes.some(node => node.id === 'archive-carried')
  const nodes = graph.nodes.map(node => {
    const params = node.data?.params
    if (!routed || node.id !== 'archive' || node.data?.kind !== 'openspec-archive' || !params || typeof params.carryReceipt !== 'string') return node
    return { ...node, data: { ...node.data, params: { ...params, carryReceipt: mode } } }
  })
  return { ...graph, nodes }
}

const NO_CURRENT_REVIEW = 'No reviewer findings for the current verified candidate. Diagnose the current host verification failure first.'
/** What a red check after a rejection leaves open (`lastFindings` is `none` until a review rejects). */
export const EARLIER_FINDINGS = ' Findings of the last review, made on an earlier candidate (none when no review rejected one): {{run.lastFindings}} Once the failing check is repaired, confirm in the code that each of them is resolved and resolve any that is not.'
/** Hard cap of decision questions per ticket lineage: the counter lives in run variables, which forks and continues keep.
 *  The cap is a literal on purpose: `counter < $vars.limit` is how a recipe declares a budget of ROUNDS
 *  (lineage-budget.ts reads that shape), and a question is not a round a Continue may grant. */
export const PERSON_DECISION_EXPR = `$vars.personDecisions < ${PERSON_DECISION_LIMIT}`
/** The person picked this option of a decision question (a free-text answer picks none). */
export const pickedOption = (question: string, option: string): string => `exists($outputs.${question}.response.optionId) && $outputs.${question}.response.optionId == "${option}"`
/** The reviewer's trace text when no requirement trace exists for the candidate it reviews. */
export const TRACE_NOT_COMPUTED = 'not computed for this candidate: check the requirement tags and their tests yourself.'

/** The recipe, roles, schemas and decisions are Desktop data, never Core phases.
 *  `capabilities` are the installed Core's advertised runtime capabilities: without `hostBlockers`
 *  the verify nodes compile exactly as before (no `setup`, no `blocked` edge, no `blockerFrom`).
 *  Every phase-1 behaviour is gated the same way on its own capability (see the gates above). */
export function configurableImplementGraph(capabilities?: Record<string, number>, options: ImplementRecipeOptions = {}): LoopGraph {
  const hostBlockers = supportsHostBlockers(capabilities)
  const installs = hostBlockers && supportsMachineInstalls(capabilities)
  const blocker = blockerSchema(installs)
  const installRule = installs ? MACHINE_INSTALL_RULE : ''
  const humanTasks = supportsHumanTasks(capabilities)
  const questionOptions = supportsQuestionOptions(capabilities)
  const choiceRule = questionOptions
    ? ` When you ask (confidence low), also return questionOptions: two to four choices the person clicks, each {id, label, meaning} (a short kebab-case id, a label of at most six words, one plain sentence on what it means for the change), the last one always {id: "${PLANNER_DECLINE_OPTION}", label: "Don't do it here", meaning: "This ticket does not belong in this repository; the run ends without changes."}; put the id you recommend in recommendedOption and one sentence on why the answer matters in questionWhy. Keep question itself one or two plain sentences without the choices. With no question, return questionOptions empty.`
    : ''
  const plannerChoices = questionOptions
    ? { questionOptions: { type: 'array', maxItems: 5, items: objectSchema({ id: string, label: string, meaning: string }) }, recommendedOption: string, questionWhy: string }
    : {}
  // Where a check only a person can make goes: a tagged task (Core 5.15) or, on an older Core whose
  // contract would count such a task as unfinished work, a design.md section the reviewer hands on.
  const humanCheckRule = humanTasks
    ? 'A check only a person can make (taste, a real device, real credentials) is never an ordinary task: write it as `- [ ] N.M [human] <the check>`; it is never required to be ticked and reaches the reviewer and the person as a human check.'
    : 'A check only a person can make (taste, a real device, real credentials) is never a task: list it in design.md under `## Human checks`, one line each; the reviewer hands it to the person.'
  const humanTaskTick = humanTasks ? ' A task tagged [human] is the person\'s check: never tick it.' : ''
  // Core `reviewTriage: 2`: findings the reviewer marks reach the person as notes, never a correction round.
  const reviewerMarks = supportsReviewerMarks(capabilities)
    ? ' Advice the change is acceptable without (a nicer name, an optional extra test, a style preference) and a suggestion outside this change\'s approved scope are not rejections: write each as an issue starting with `[advice] ` or `[out-of-scope] ` and judge approved, score and aspects without them; the person reads them as notes and no correction round runs for them. Never mark a finding that an approved task, requirement or acceptance criterion needs: that is an ordinary issue.'
    : ''
  const baseline = supportsBaselineVerification(capabilities)
  const baselineFirst = supportsBaselineFirst(capabilities)
  const flaky = supportsFlakyConfirmation(capabilities)
  const trace = supportsRequirementTrace(capabilities)
  const untestable = supportsDeclaredUntestable(capabilities)
  // A re-verification the recipe asks for on purpose (Core `verificationReverify`), see the `verify` node.
  const requested = supportsRequestedReverify(capabilities)
  const carry = supportsReceiptCarry(capabilities)
  const carryMode: ReceiptCarryMode = options.carryReceipt ?? RECEIPT_CARRY_DEFAULT
  const stopCodes = supportsEndStopCodes(capabilities)
  // A decision question replaces a failure end only when the person can answer by clicking.
  const decisions = supportsPersonDecisions(capabilities)
  // The unreproduced re-verification relies on Core recording a later pass as a flaky pass (or as an
  // intermittent test of the change): without that record a second verification would certify silently.
  const reverify = flaky
  const checksDecision = decisions && flaky && hostBlockers
  // Speed experiments: only the ones this Core can serve, and only those travel with the graph.
  const servable: Record<LoopExperiment, boolean> = {
    'focused-checks': true, 'complete-findings': true,
    // Advice needs a Core whose triage keeps it out of the rejection.
    'material-findings': supportsReviewerMarks(capabilities),
    'convergent-review': supportsReviewerMarks(capabilities),
    'failure-set': has(capabilities, 'verificationFailureSet'),
    // `counts` is only in the output of a verify node that uses a phase-1 param (`flakyConfirm`).
    'compact-evidence': flaky && has(capabilities, 'verificationSummary'),
  }
  const experiments = LOOP_EXPERIMENTS.filter(name => options.experiments?.includes(name) === true && servable[name])
  const experiment = (name: LoopExperiment): boolean => experiments.includes(name)
  const focused = experiment('focused-checks'), complete = experiment('complete-findings'), material = experiment('material-findings'), convergent = experiment('convergent-review'), failureSet = experiment('failure-set'), compact = experiment('compact-evidence')
  const focusedRule = focused ? FOCUSED_CHECKS_RULE : ''
  // Any phase-1 route makes the graph longer than the one a Core released before phase 1 compiles.
  const extended = baselineFirst || flaky || trace || carry || decisions
  // Offered only with every guard computable: the receipt trace, and the reviewer's own typed list.
  const openFindings = decisions && trace && options.openFindingsDelivery === true
  // What the unchanged checkout already fails: the developer, fixer and reviewer read it, so a
  // pre-existing failure is neither blamed on the change nor treated as an unrelated edit.
  // With Core's baseline mode the text is Core's own classification (red twice = pre-existing, red
  // then green = an unreliable check), and it is context only: it never waives a failure.
  const baselineNote = baselineFirst
    ? ' Baseline of the configured checks on the unchanged code, measured by the host before any change (context only, it waives nothing): {{run.baselineSummary}} The run still needs every check green. A failure is pre-existing only when the baseline shows that same check failing in the same way; repairing it is in scope, and your summary says it was pre-existing. Leaving a check red is never a choice to put to the person, whatever made it red: nothing is delivered with a failing check. Anything else a check fails, also inside a check that was already red, is this change\'s to fix. A check the baseline calls unreliable is not a pre-existing failure.'
    : baseline ? ' Baseline host verification before any change (unchanged code): {{run.baselineSummary}} A check that already failed there predates this change; the run still needs every check green, so repairing it is in scope: say in your summary that it was pre-existing.' : ''
  const agents = defaultLoopAgents()
  agents.roles = {
    plan: { ...agents.agents.architect, access: 'read', artifacts: 'all', openspecSkill: 'openspec-ff-change', prompt: inheritedRolePrompt(agents.rolePrompts, 'architect') },
    build: { ...agents.agents.developer, ...writeRoleTurnLimit(capabilities), access: 'write', artifacts: 'tasks-checkboxes', openspecSkill: 'openspec-apply-change', prompt: inheritedRolePrompt(agents.rolePrompts, 'developer') },
    assess: { ...agents.agents.reviewer, access: 'read', artifacts: 'none', openspecSkill: 'openspec-verify-change', prompt: inheritedRolePrompt(agents.rolePrompts, 'reviewer') },
    correct: { ...agents.fixer!, ...writeRoleTurnLimit(capabilities), access: 'write', artifacts: 'tasks-checkboxes', openspecSkill: 'openspec-apply-change', prompt: inheritedRolePrompt(agents.rolePrompts, 'fixer') },
  }
  const nodes: LoopNode[] = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }], edges: LoopGraph['edges'] = []
  const node = (id: string, label: string, kind: CoreNodeKind, params: Record<string, unknown>, outcomes: Record<string, string>) => {
    nodes.push({ id, type: 'core', position: { x: 0, y: nodes.length * 140 }, data: { kind, label, params } })
    for (const [outcome, target] of Object.entries(outcomes)) edges.push({ id: `e-${id}-${outcome}`, source: id, target, label: outcome })
  }
  const turn = (id: string, label: string, roleId: string, prompt: string, schema: Record<string, unknown>, next: string, extra: Record<string, unknown> = {}) => node(id, label, 'role-turn', { roleId, prompt, structuredOutput: schema, sessionContinuity: 'none', ...extra }, { next, invalid: 'failed', failed: 'failed' })
  // Core `nodeRetryCodes`: a read role turn that a provider outage or a cut-off reply ended runs
  // again as a fresh full turn (never a lenient re-ask). A write turn is never re-run from scratch: Core
  // `writeTurnRecovery` continues it once on what it left (set on every write turn below), and a start that
  // failed before any work is the executor's retry (runtime config `resilience.launchRetry`).
  const retryRead = (id: string) => { if (supportsNodeRetryCodes(capabilities)) nodes.find(item => item.id === id)!.data!.retry = { ...READ_ROLE_RETRY, retryOn: [...READ_ROLE_RETRY.retryOn] } }
  const verifySetup = { ...(hostBlockers ? { setup: 'configured', hostBlockers: true } : {}), ...(installs ? { machineInstalls: 'ask' } : {}) }
  // The certifying verifications. `flakyConfirm`: Core runs the plan once more when a red result has
  // a port, launch or timing signature (never for a test this change owns) and records a pass as a
  // flaky pass. `baselineFrom`: each failed command is placed against the baseline (context only).
  const verifyParams = { commands: 'configured', additionalCommandsFrom: 'architect', ...verifySetup, ...(flaky ? { flakyConfirm: 'auto' } : {}), ...(baselineFirst ? { baselineFrom: 'baseline' } : {}) }
  const verifyEnds = (passed: string, failed: string, blockedEnd: string) => ({ pass: passed, fail: failed, failed: 'failed', ...(hostBlockers ? { blocked: blockedEnd } : {}) })
  // Same Core generation as host blockers: older role-turn schemas reject unknown params.
  // A Core with `roleDecisions` lets a write role ask the person a genuine decision (contradicting
  // artifacts or requirements) as an ordinary question instead of stopping on unticked tasks.
  const writes = { ...(hostBlockers ? { verificationProposalsFrom: 'architect' } : {}), ...(capabilities?.roleDecisions === 1 ? { decisions: 'ask' } : {}), ...(installs ? { machineInstalls: 'ask' } : {}) }
  // A blocker only the person can clear: a credential, network or variable, or (Core `machineInstalls`) a
  // machine-wide install they were asked for and did not let the host run.
  const personBlocker = (role: string): string => [...['credential', 'network', 'environment-variable'].map(kind => `$outputs.${role}.structured.blocker.kind == "${kind}"`),
    ...(installs ? [`(exists($outputs.${role}.structured.blocker.install) && matches($outputs.${role}.structured.blocker.install, /\\S/))`] : [])].join(' || ')
  const change = '{{run.changeId}}'
  // Whether this run has the browser tool is a launch fact, not a recipe fact: the architect and
  // reviewer name it with host tokens that the definition compiler resolves per run. Without the
  // tool a visual check is planned as a human check (the rule right after the token), never as a
  // task no agent can perform.
  turn('architect', 'Architect', 'plan', `Plan the frozen ticket requirements for OpenSpec change ${change}. Use the bound official fast-forward skill. Author complete proposal, design, delta specs and actionable tasks. Propose existing repository verification commands for repositories with no configured checks; when a repository has no test or check command at all, propose at least one minimal command that exercises the changed code with tools already installed (for example node --check <file>, python -m py_compile <file> or a short script that asserts the new behaviour), because host verification needs a command to run. ${VERIFICATION_PROPOSAL_RULE} Return confidence, question (empty when none), and verification [{repositoryId,command,args,cwd?}]. When revisiting low confidence, investigate the missing repository evidence before asking again. Main specs under openspec/specs are read-only to you: when OpenSpec reports that a main spec lacks its ## Purpose or ## Requirements sections or is structurally invalid (requirement or delta headers outside ## Requirements), do not target that capability or plan to edit it; put these requirements in a delta for a new capability with only ## ADDED Requirements, and delete the delta that targeted it. Every task is the developer's work on repository files: proposal, design and specs freeze before implementation and the developer may only tick tasks, so never write a task that edits or records evidence in them. Do not invent prerequisites or gates the workflow does not run: Validate OpenSpec already checks this change against the main specs, and host verification runs the configured and proposed commands. A need only the person can meet (access, credentials, a decision) is a question with low confidence, not a task or a gate. ${HOST_BROWSER_PLAN_TOKEN} ${humanCheckRule} Tie every acceptance criterion to the check that proves it: a configured check, or a verification command you propose. Host verification runs proposals outside your sandbox, so when the environment facts say Docker is reachable it can build and run containers (for example a script that starts the services under its own Compose project name and probes them); never plan to record that evidence by hand. A criterion that only a person can check by hand (a physical device, taste, a real account) follows the human-check rule above and is never a question; only a criterion that neither a command nor a person's check can settle is a question with low confidence. Publishing or deploying (package registries, app stores, docker push, pushing branches) is never run work: leave it out of the tasks and name it in your summary as the person's step. An external service the change must call whose contract (endpoint, request and response shape, auth scheme) is in neither the repository nor the ticket is a question with low confidence: never invent it. A plan that needs a toolchain the environment facts do not show installed (for example rewriting the repository in another language) cannot be verified here: ask with low confidence instead of planning it. When the human answers say this ticket must not be implemented in this repository (wrong repository, cancelled, out of scope, stop), do not ask again: return confidence declined and put their reason in question.${choiceRule} Context and human answers: {{history.text}}`, objectSchema({ confidence: { enum: ['high', 'medium', 'low', 'declined'] }, question: string, verification: { type: 'array', maxItems: 20, items: objectSchema({ repositoryId: string, command: string, args: strings, cwd: string }, ['repositoryId', 'command', 'args']) }, ...plannerChoices }, ['confidence', 'question', 'verification']), 'plan-declined')
  retryRead('architect')
  // A person who answers "not here" ends the run; re-asking would loop on the same question.
  node('plan-declined', 'Declined by the person', 'condition', { expr: '$outputs.architect.structured.confidence == "declined"' }, { true: 'declined', false: 'confidence' })
  node('confidence', 'Planning confidence', 'condition', { expr: '$outputs.architect.structured.confidence != "low"' }, { true: 'validate', false: 'investigate' })
  node('investigate', 'Investigate low confidence once', 'condition', { expr: '!exists($vars.planInvestigated) || $vars.planInvestigated == false' }, { true: 'mark-investigated', false: 'clarify' })
  node('mark-investigated', 'Mark confidence investigation', 'assign', { set: { planInvestigated: true } }, { next: 'architect', failed: 'failed' })
  node('clarify', 'Clarify plan', 'question', { text: '{{outputs.architect.structured.question}}', ...(questionOptions ? { asker: 'architect', optionsFrom: 'architect', endsRun: [PLANNER_DECLINE_OPTION] } : {}) }, { next: 'reset-confidence' })
  node('reset-confidence', 'Reset confidence after answer', 'assign', { set: { planInvestigated: false } }, { next: 'architect', failed: 'failed' })
  node('initialize-plan', 'Initialize plan repair budget', 'assign', { set: { planRepairs: 0, planRepairLimit: PLAN_REPAIR_LIMIT } }, { next: baselineFirst ? 'baseline' : 'architect', failed: 'failed' })
  // An OpenSpec failure sends the architect back to repair the plan, within a
  // budget: a failure it cannot repair (for example a main spec it may not edit)
  // repeats identically and must end the run instead of re-planning until the
  // iteration budget runs out.
  node('validate', 'Validate OpenSpec', 'openspec-validate', { change }, { pass: 'freeze', fail: 'plan-repair-budget', failed: 'failed' })
  node('plan-repair-budget', 'Check plan repair budget', 'condition', { expr: '$vars.planRepairs < $vars.planRepairLimit' }, { true: 'count-plan-repair', false: 'plan-invalid' })
  node('count-plan-repair', 'Count plan repair', 'assign', { increment: { planRepairs: 1 } }, { next: 'architect', failed: 'failed' })
  // A plan the contract refuses (for example tasks that edit frozen artifacts) is repaired within the same budget.
  node('freeze', 'Freeze approved artifacts', 'artifact-contract', { change, contractId: 'plan', action: 'freeze' }, { pass: 'initialize-corrections', fail: 'plan-repair-budget', failed: 'failed' })
  node('initialize-corrections', 'Initialize automatic correction budget', 'assign', { set: { correctionAttempts: 0, correctionLimit: 3, implementationAttempts: 0, implementationLimit: 3, archiveRetries: 0, unblockAttempts: 0, unblockLimit: UNBLOCK_LIMIT, humanChecks: 'none recorded by the run',
    // Phase-1 run variables. Every one a prompt, a question or an end interpolates has a value from here on:
    // a missing run variable or output fails the node that names it.
    ...(trace ? { traceRepairs: 0, traceRepairLimit: TRACE_REPAIR_LIMIT, traceGaps: 'none', traceSummary: TRACE_NOT_COMPUTED } : {}),
    ...(flaky ? { flakyNote: 'none' } : {}),
    ...(decisions ? { personDecisions: 0, latestReview: 'none yet' } : {}),
    ...(checksDecision ? { unreproducedReceipt: 'none' } : {}),
    ...(convergent ? { [RE_REVIEW_VAR]: '' } : {}),
    ...(extended ? { lastFindings: 'none' } : {}),
    ...(requested ? { redReceipt: 'none', redChecks: 'none before this line' } : {}) } }, { next: baselineFirst ? 'preflight-gate' : baseline ? 'baseline' : 'developer', failed: 'failed' })
  // The host runs its checks on the unchanged code before any write role spends a turn; failures
  // only inform the roles below and never waive one.
  // - Core `verificationBaseline` (baseline first): the node is the FIRST step of the run, before
  //   the architect, so a broken setup or a host precondition ends the run before any model spend.
  //   It runs the configured checks only (Core ignores proposals in baseline mode: a proposal is
  //   expected to fail on the unchanged code), skips cleanly when the project configures none, and
  //   returns Core's classification (red twice = pre-existing, red then green = unreliable), cached
  //   per unchanged tree.
  // - Older Core: the baseline runs after the plan and before the developer, with the architect's
  //   proposals in its plan, exactly as before; a blocker still ends before a WRITE role runs.
  // The roles read the baseline through a run variable: a baseline that could not execute
  // (`failed`) has no output, and interpolating its missing summary crashed the developer turn.
  if (baseline) {
    const afterBaseline = baselineFirst ? 'architect' : 'developer'
    node('baseline', 'Baseline verification (before changes)', 'verify', baselineFirst ? { commands: 'configured', ...verifySetup, baseline: true, ...(supportsCachedBaseline(capabilities) ? { baselineRun: 'cached' } : {}) } : verifyParams, { pass: 'record-baseline', fail: 'record-baseline', failed: 'baseline-unavailable', blocked: 'host-blocked-baseline' })
    node('record-baseline', 'Record baseline verification', 'assign', { set: { baselineSummary: baselineFirst ? '{{outputs.baseline.baselineNote}}' : '{{outputs.baseline.summary}}' } }, { next: afterBaseline, failed: 'failed' })
    node('baseline-unavailable', 'Baseline verification unavailable', 'assign', { set: { baselineSummary: 'unavailable: the baseline verification could not run on the unchanged code, so no failure is known to predate this change.' } }, { next: afterBaseline, failed: 'failed' })
  }
  // Baseline first runs before the plan exists, and cleanly skips a project with no configured check. Only
  // there is the plan's own verification tried on the unchanged code before the developer spends a turn: a
  // proposed command whose toolchain is missing, or no check at all, ends the run on that host blocker.
  if (baselineFirst) {
    node('preflight-gate', 'The plan needs a check the baseline did not run', 'condition', { expr: PREFLIGHT_NEEDED_EXPR }, { true: 'preflight', false: 'developer' })
    node('preflight', 'Preflight of the verification plan (before changes)', 'verify', { commands: 'configured', additionalCommandsFrom: 'architect', ...verifySetup }, { pass: 'developer', fail: 'developer', failed: 'developer', blocked: 'host-blocked-preflight' })
  }
  // Core `requirementTraceUntestable`: the developer may declare a touched requirement that no automated test
  // can demonstrate, with its reason. Optional in the schema; the trace lists each one for the reviewer as the
  // author's claim (`attention`), so it is neither a gap that sends the developer back nor ever read as clean.
  const implementation = objectSchema({ summary: string, incomplete: strings, blocker,
    ...(untestable ? { untestable: { type: 'array', maxItems: 50, items: objectSchema({ requirement: string, reason: string }) } } : {}) }, ['summary', 'incomplete'])
  const traceParams = { change, ...(untestable ? { untestableFrom: 'developer' } : {}) }
  // Core `requirementTrace`: a deterministic, read-only report of what the change's tests claim. It
  // runs after the tasks check and BEFORE verification: a requirement without a tagged test, a
  // hollow test or an unknown tag goes back to the developer with the exact list, so no
  // verification and no review is spent on it. Bounded twice: a budget of its own (`TRACE_REPAIR_LIMIT`
  // returns per lineage, one plain `traceRepairs < traceRepairLimit` condition; a return never spends
  // an implementation attempt, so the ends of that budget keep meaning "tasks left unticked"), and
  // only when the candidate moved since the last return. When the budget is spent the run goes on to
  // verification and review and never fails on a trace: the correction rounds can still close a gap,
  // and the reviewer reads the list. A requirement no automated test can demonstrate (it only governs
  // documentation) is declared by the developer with its reason where Core reads that declaration
  // (`requirementTraceUntestable`), and is then the reviewer's to judge, not a gap. Deleted or weakened tests
  // and files outside the declared scope (`attention`) and an `incomplete` trace are the
  // reviewer's and the person's to judge: never sent back to the author, never read as clean.
  const traceGapsNote = trace ? ' Host requirement trace of your last candidate, gaps to close before anything else (it says none when there are none): {{run.traceGaps}} Close each listed gap with a test that demonstrates the requirement, tagged the way the trace names it; never an empty or skipped test. ' + (untestable
    ? 'A requirement that no automated test can demonstrate (it only governs documentation, for example) has no test to tag: declare it in untestable as {requirement: "<capability>/<requirement-slug>", reason} instead of inventing a test. The reviewer judges every reason, and a requirement a test can demonstrate is never declared there.'
    : 'A requirement that only governs documentation has no test to tag: say so in your summary instead of inventing one.') : ''
  const afterTasks = trace ? 'trace' : 'verify'
  // The fixer may repair the environment instead of the code (a missing dev tool installed into the
  // ignored node_modules, a gitignored env file written from its example): that changes no candidate
  // file, so it says what it repaired and the host verifies again instead of ending a stalled correction.
  const correction = objectSchema({ summary: string, incomplete: strings, blocker, environmentRepair: string }, ['summary', 'incomplete'])
  turn('developer', 'Developer', 'build', `Implement every approved task for change ${change} using the bound official apply skill. Preserve proposal, design and specs; only tick tasks you completed. ${focused ? DEVELOPER_FOCUSED_SELF_REVIEW : DEVELOPER_SELF_REVIEW}${focusedRule} Report summary and incomplete task descriptions. If a task cannot be finished because of a host precondition or environment blocker outside this change (for example the sandbox forbids starting a local server, or a credential is missing), keep the work done, leave that task unchecked and return the structured blocker (kind, command, cwd, evidence, requiredAction). A failing test, a test you cannot make pass, a missing tool or browser, or unexpected browser or tool behaviour is NOT a host blocker: change the test or the implementation, or install the tool, instead. ${RUN_TOOLS_RULE}${installRule}${humanTaskTick} The host confirms a blocker by running its own verification before ending the run; a failure it reproduces comes back as a correction. Report only a blocker you reproduced in this turn, never one copied from planning notes, design.md or an earlier step.${baselineNote}${traceGapsNote} Prior execution evidence and human answers: {{history.text}}`, implementation, 'developer-blocker', writes)
  node('developer-blocker', 'Developer reported a host blocker', 'condition', { expr: 'exists($outputs.developer.structured.blocker) && $outputs.developer.structured.blocker != null' }, { true: 'developer-blocker-kind', false: 'tasks' })
  // Credentials, network and variables are the person's to provide. Any other
  // blocker is confirmed by the host's own verification: a host precondition
  // ends at host-blocked, a reproduced failure becomes a correction, and
  // passing checks reach the reviewer, whose rejection of unfinished tasks is
  // corrected within the same budget.
  node('developer-blocker-kind', 'Blocker needs the person', 'condition', { expr: personBlocker('developer') }, { true: 'developer-blocked', false: 'verify' })
  node('tasks', 'Check artifacts and completed tasks', 'artifact-contract', { change, contractId: 'plan', action: 'check', requireCompletedTasks: true }, { pass: afterTasks, fail: 'implementation-budget', failed: 'failed' })
  if (trace) {
    node('trace', 'Requirement trace (before verification)', REQUIREMENT_TRACE_KIND as CoreNodeKind, traceParams, { clean: 'verify', attention: 'verify', incomplete: 'verify', gaps: 'trace-gaps', failed: 'verify' })
    node('trace-gaps', 'Trace gaps the developer was not yet sent back for', 'condition', { expr: traceReturnExpr('trace') }, { true: 'trace-budget', false: 'verify' })
    node('trace-budget', 'Check the trace repair budget', 'condition', { expr: TRACE_BUDGET_EXPR }, { true: 'begin-trace-repair', false: 'verify' })
    node('begin-trace-repair', 'Count trace repair', 'assign', { increment: { traceRepairs: 1 }, set: { lastTraceHash: '{{outputs.trace.candidateHash}}', traceGaps: '{{outputs.trace.summary}}' } }, { next: 'developer', failed: 'failed' })
  }
  // Incomplete tasks send the developer back, but only while each attempt changes the candidate and within budget.
  node('implementation-budget', 'Check implementation attempt budget', 'condition', { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, { true: 'implementation-progress', false: 'unblock-budget' })
  node('implementation-progress', 'Check implementation progress', 'condition', { expr: '!exists($vars.lastImplementationHash) || $outputs.developer.candidateHash != $vars.lastImplementationHash' }, { true: 'begin-implementation', false: 'unblock-budget' })
  node('begin-implementation', 'Count implementation attempt', 'assign', { increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}', ...(trace ? { traceGaps: 'none' } : {}) } }, { next: 'developer', failed: 'failed' })
  // A stall is not a failure yet: an unblock turn gets the unticked tasks and the developer's own
  // reason, with the tools to resolve it (browser tool, installs, the app on $PORT). What truly
  // needs a person becomes a visible human check; only a stall the unblock turns cannot move ends failed.
  node('unblock-budget', 'Check unblock attempt budget', 'condition', { expr: '$vars.unblockAttempts < $vars.unblockLimit' }, { true: 'count-unblock', false: 'stall-kind' })
  node('count-unblock', 'Count unblock attempt', 'assign', { increment: { unblockAttempts: 1 } }, { next: 'unblock', failed: 'failed' })
  const humanCheckAction = humanTasks
    ? 'add the [human] tag right after its task number in tasks.md (`- [ ] 4.1 [human] …`) and change nothing else in its text, then list it under humanChecks'
    : 'tick it in tasks.md and list it under humanChecks with exactly what the person must check (the review packet shows it as a check by hand)'
  turn('unblock', 'Unblock incomplete tasks', 'build', `The developer stopped on change ${change} with approved tasks still unticked and no new changes. Developer incomplete list: {{outputs.developer.structured.incomplete}}. Developer summary: {{outputs.developer.structured.summary}}. Open tasks.md and finish every unticked task now, using the bound apply skill and preserving proposal, design and specs.${focusedRule} ${RUN_TOOLS_RULE}${installRule} Do the work a task asks for (code, tests, documentation, a note written from the evidence you gathered with the browser tool). Only an item a person must judge (taste, a real device, real credentials) may remain undone by you: ${humanCheckAction}; never use that for work you can do or check yourself. Report summary, incomplete (anything still unfinished, with the exact reason) and humanChecks (one concrete line per check a person must still make; empty when none). A missing credential, network access or environment variable is the structured blocker (kind, command, cwd, evidence, requiredAction); report only one you reproduced in this turn.${baselineNote} Prior execution evidence and human answers: {{history.text}}`, objectSchema({ summary: string, incomplete: strings, humanChecks: strings, blocker }, ['summary', 'incomplete', 'humanChecks']), 'unblock-blocker', writes)
  node('unblock-blocker', 'Unblock reported a blocker the person must clear', 'condition', { expr: 'exists($outputs.unblock.structured.blocker) && $outputs.unblock.structured.blocker != null && (' + personBlocker('unblock') + ')' }, { true: 'unblock-blocked', false: 'unblock-tasks' })
  node('unblock-tasks', 'Check tasks after unblocking', 'artifact-contract', { change, contractId: 'plan', action: 'check', requireCompletedTasks: true }, { pass: 'capture-human-checks', fail: 'unblock-budget', failed: 'failed' })
  node('capture-human-checks', 'Record human checks', 'assign', { set: { humanChecks: '{{outputs.unblock.structured.humanChecks}}' } }, { next: afterTasks, failed: 'failed' })
  node('stall-kind', 'Implementation stopped', 'condition', { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, { true: 'implementation-exhausted', false: 'implementation-stalled' })
  // What the reviewer reads beside the verification evidence. A flaky pass is a note for the
  // person, never a defect; the trace is a host fact about tags, never proof of a requirement.
  const reviewerFlakyNote = flaky ? ' Host checks that passed only on a re-run of the same unchanged code during this run (a note for the person; never an issue to fix and never a reason to reject): {{run.flakyNote}}' : ''
  // A check can be red for a reason the change did not cause, and nothing is delivered with it red: without this
  // the reviewer rejected the repair as unrequested work, and no round could satisfy both.
  const reviewerRedNote = requested ? ' Host checks that failed on earlier candidates of this run, in order: {{run.redChecks}} Nothing is delivered with a failing check, so the repair such a failure needed is in scope wherever the code is, also when the change did not cause it: never reject it as unrequested; judge whether it is a correct and minimal repair.' : ''
  const reviewerTraceNote = trace ? ' Requirement trace computed by the host for this candidate against the verification receipt: {{run.traceSummary}} A tag proves that a test claims a requirement, never that it demonstrates it: judge that yourself. Give a verdict in summary on every hollow, deleted, renamed or weakened test and every untested or undemonstrated requirement it lists. When it is incomplete, truncated, not analysed or not computed, check the tags and their tests yourself and never read it as clean.' : ''
  // The typed half of the open-findings guard: only the reviewer knows which of its findings an
  // approved obligation needs. Optional in the schema; a reply without it is never read as "none".
  const requirementIssuesRule = openFindings ? ' In requirementIssues repeat, word for word, every entry of issues that an approved task, a requirement, a scenario, an acceptance criterion or a failing check needs resolved (anything unmet, untested or incorrect against them); it is empty only when no issue is of that kind. Never leave one out to make it empty: the host reads it to decide what the person may be offered.' : ''
  // After a passing verification: a pass on re-run is recorded (never silent), then the requirement
  // trace runs again against the receipt (a tagged test no passing command reached, or one that
  // failed, is `undemonstrated`), and the reviewer reads that trace as a host fact.
  const afterVerified = trace ? 'trace-receipt' : 'reviewer'
  // A red verification the fixer cannot settle goes to the person instead of another blind round.
  // Core `verificationReverify`: the recipe names the run variables it sets to the receipt id of the red
  // result it sends back on purpose. On such a visit an identical failure is the answer to the request
  // and is not counted toward Core's no-progress stop (at most three requests of one failure).
  // What a PASS means depends on who asked. `personReverifyVars` (the person chose "Run the checks
  // again"): the pass is delivered marked as a pass on a re-run that was asked for (`flaky_pass`, never
  // silent), also for a test this change owns and after a failure of the environment. `reverifyVars`
  // (the recipe verified again after an environment repair, which may be only the fixer's word): the
  // rule stands, so a test this change owns that failed and then passes is still `intermittent`.
  // Core keeps the id of its last RED result across an intermittent visit (whose own receipt is green),
  // so the recipe records the same id (`redReceipt`) on every red result and requests with that.
  const afterRed = checksDecision ? 'verify-unsettled' : 'correction-context'
  node('verify', 'Verify candidate', 'verify', { ...verifyParams, ...(failureSet ? FAILURE_SET_PARAMS : {}), ...(requested ? { reverifyVars: [...RECIPE_REVERIFY_VARS], personReverifyVars: [...PERSON_REVERIFY_VARS] } : {}) }, verifyEnds(flaky ? 'verify-flaky' : afterVerified, requested ? 'verify-red' : afterRed, 'host-blocked'))
  if (requested) {
    node('verify-red', 'Is this visit an intermittent result (no new red receipt)?', 'condition', { expr: 'exists($outputs.verify.intermittent)' }, { true: afterRed, false: 'record-red-receipt' })
    node('record-red-receipt', 'Record the red verification receipt', 'assign', { set: { redReceipt: '{{outputs.verify.receiptId}}', redChecks: '{{run.redChecks}}; {{outputs.verify.summary}}' } }, { next: afterRed, failed: 'failed' })
  }
  if (flaky) {
    node('verify-flaky', 'A check passed only on a re-run', 'condition', { expr: 'exists($outputs.verify.flaky)' }, { true: IMPLEMENT_FLAKY_PASS_NODES[0], false: afterVerified })
    node(IMPLEMENT_FLAKY_PASS_NODES[0], 'Record the flaky pass', 'assign', { set: { flakyNote: '{{outputs.verify.flakyNote}}' } }, { next: afterVerified, failed: 'failed' })
  }
  if (trace) {
    // Against the receipt the trace adds one thing the static one cannot know: a tagged test that no
    // passing command reached (`not-executed`). The developer is told once per candidate, inside the
    // same trace budget (wiring the test into a check the host runs is its work); a return that
    // changes nothing is not repeated, and with the budget spent the reviewer judges the list.
    node('trace-receipt', 'Requirement trace (against the verification receipt)', REQUIREMENT_TRACE_KIND as CoreNodeKind, { ...traceParams, mode: 'receipt' }, { clean: 'record-trace', attention: 'record-trace', incomplete: 'record-trace', gaps: 'record-trace', failed: 'trace-unavailable' })
    node('record-trace', 'Record the requirement trace', 'assign', { set: { traceSummary: '{{outputs.trace-receipt.summary}}' } }, { next: 'trace-receipt-gaps', failed: 'failed' })
    node('trace-unavailable', 'Requirement trace unavailable', 'assign', { set: { traceSummary: TRACE_NOT_COMPUTED } }, { next: 'reviewer', failed: 'failed' })
    node('trace-receipt-gaps', 'Undemonstrated requirements not yet returned to the developer', 'condition', { expr: traceReturnExpr('trace-receipt') }, { true: 'trace-receipt-budget', false: 'reviewer' })
    node('trace-receipt-budget', 'Check the trace repair budget after verification', 'condition', { expr: TRACE_BUDGET_EXPR }, { true: 'begin-receipt-trace-repair', false: 'reviewer' })
    node('begin-receipt-trace-repair', 'Count trace repair after verification', 'assign', { increment: { traceRepairs: 1 }, set: { lastTraceHash: '{{outputs.trace-receipt.candidateHash}}', traceGaps: '{{outputs.trace-receipt.summary}}' } }, { next: 'developer', failed: 'failed' })
  }
  if (checksDecision) {
    node('verify-unsettled', 'The failure is one automatic correction cannot settle', 'condition', { expr: requested ? `(${UNSETTLED_RED_EXPR}) || (${PERSON_REVERIFY_RED_EXPR})` : UNSETTLED_RED_EXPR }, { true: 'checks-decision-budget', false: 'verify-intermittent' })
    // A test of this change that failed and then passed on the same code is the fixer's to make
    // deterministic: one round inside the budget with both executions, before anyone is asked.
    node('verify-intermittent', 'An intermittent test of this change the fixer has not seen', 'condition', { expr: INTERMITTENT_FIRST_EXPR }, { true: 'mark-intermittent-correction', false: 'correction-context' })
    node('mark-intermittent-correction', 'Send the intermittent test to the fixer', 'assign', { set: { intermittentCorrected: '{{outputs.verify.candidateHash}}' } }, { next: 'correction-context', failed: 'failed' })
  }
  turn('reviewer', 'Reviewer', 'assess', `Review change ${change} read-only against all approved artifacts and frozen ticket acceptance criteria. Inspect real code and the host verification evidence: ${compact ? `{{run.${REVIEW_EVIDENCE_VAR}}}` : '{{outputs.verify}}'}. Return approved, summary, issues, score (0-100), and aspects. Acceptance policy: ${reviewPolicy}. For any rejection or below-threshold score, explain the concrete unmet requirement and actionable repair in summary and issues; passing commands do not prove every acceptance obligation. Judge each acceptance criterion by the host verification that covers it; do not reject for evidence a sandboxed role cannot produce when host verification covers it, and when no check covers a criterion, name in issues the test the developer must add to a check the host already runs (the configured suite, or a package or repository script the plan proposed). A command outside the host plan (a device or simulator session, a running stack, a manual UI pass) is never an issue the developer can close: when the code and tests prove the criterion, list that command under brief.humanChecks; when they do not, explain it in summary. A lockfile the toolchain regenerated while the checks ran (Cargo.lock, package-lock.json, go.sum) is not out-of-scope churn: never ask to delete or revert it, and never ask the developer to edit proposal, design or specs, which are frozen. Human checks: ${humanTasks ? 'every task tagged [human] in tasks.md' : 'every line under design.md `## Human checks`'} and those the run recorded ({{run.humanChecks}}) are the person's to make after delivery, never a reason to reject; list each in brief.humanChecks (one concrete line, what to look at and where), plus any acceptance obligation you could not confirm read-only, and raise an issue only when one hides work the run could have done or checked itself (code, tests, documentation, a browser-tool screenshot).${HOST_BROWSER_REVIEW_TOKEN} brief.humanChecks is empty when none.${reviewerMarks}${baseline ? ' A repair to a check that already failed in the baseline is in scope, not an unrelated edit: {{run.baselineSummary}}' : ''}${baselineFirst ? ' The baseline is context only: it never excuses a failing check or an unmet requirement.' : ''}${reviewerFlakyNote}${reviewerRedNote}${reviewerTraceNote}${requirementIssuesRule}${focused ? FOCUSED_REVIEWER_RULE : ''}${complete ? COMPLETE_FINDINGS_RULE : ''}${material ? MATERIAL_FINDINGS_RULE : ''}${convergent ? `{{run.${RE_REVIEW_VAR}}}` : ''} Prior execution: {{history.text}}`, objectSchema({ approved: { type: 'boolean' }, summary: string, issues: strings, score, aspects: objectSchema(Object.fromEntries(Object.keys(aspects).map(aspect => [aspect, score]))), brief: objectSchema({ humanChecks: strings }), ...(openFindings ? { requirementIssues: strings } : {}) }, ['approved', 'summary', 'issues', 'score', 'aspects']), openFindings ? 'open-findings-standing' : 'review-policy')
  retryRead('reviewer')
  // The person's acceptance of open findings belongs to the candidate they saw. When the archive sends the run
  // back through verification and review (`archive-retry`), the same verified candidate goes on to the
  // archive without another round on the findings the person already accepted; a candidate that changed
  // since is judged from scratch, and its delivery is labelled by what happens to it, not by the old answer.
  if (openFindings) {
    node('open-findings-standing', 'The person already accepted open findings in this run', 'condition', { expr: 'exists($vars.openFindingsAccepted) && $vars.openFindingsAccepted == true' }, { true: 'open-findings-same-candidate', false: 'review-policy' })
    node('open-findings-same-candidate', 'The accepted candidate is the one verified and reviewed now', 'condition', { expr: `${REVIEWED_GREEN_EXPR} && exists($vars.openFindingsCandidate) && $vars.openFindingsCandidate == $outputs.verify.candidateHash` }, { true: 'approve', false: 'clear-open-findings' })
    node('clear-open-findings', 'The candidate changed: the acceptance no longer stands', 'assign', { set: { openFindingsAccepted: false } }, { next: 'review-policy', failed: 'failed' })
  }
  node('review-policy', 'Review acceptance policy', 'condition', { expr: ['$outputs.reviewer.structured.approved == true', '$outputs.reviewer.structured.issues.length == 0', '$outputs.reviewer.structured.score >= 70', ...Object.entries(aspects).map(([aspect, threshold]) => `$outputs.reviewer.structured.aspects.${aspect} >= ${threshold}`)].join(' && ') }, { true: 'approve', false: 'correction-context' })
  node('correction-context', 'Select current review findings', 'condition', { expr: REVIEWED_GREEN_EXPR }, { true: 'capture-review', false: 'clear-review' })
  node('capture-review', 'Capture current review findings', 'assign', { set: { latestReview: '{{outputs.reviewer.structured}}', ...(extended ? { lastFindings: '{{outputs.reviewer.structured}}' } : {}), ...(convergent ? { [RE_REVIEW_VAR]: reReviewNote('reviewer', 'write it as an issue starting with `[advice] `') } : {}) } }, { next: 'correction-budget', failed: 'failed' })
  // A correction that turned a check red does not settle what the review before it found: the fixer keeps reading
  // those findings, as findings of an earlier candidate, or the next review finds them again a round later.
  node('clear-review', 'Clear outdated review findings', 'assign', { set: { latestReview: extended ? NO_CURRENT_REVIEW + EARLIER_FINDINGS : NO_CURRENT_REVIEW, ...(trace ? { traceSummary: TRACE_NOT_COMPUTED } : {}) } }, { next: 'correction-budget', failed: 'failed' })
  // The budget is spent. With RED checks that stays a failure end (`correction-exhausted`): the change
  // does not pass. With every check GREEN on the candidate the reviewer judged, the verified work is
  // not thrown away: the person decides (a question that waits for them; nothing is chosen for them).
  node('correction-budget', 'Check automatic correction budget', 'condition', { expr: '$vars.correctionAttempts < $vars.correctionLimit' }, { true: 'begin-correction', false: decisions ? 'budget-reviewed-green' : 'correction-exhausted' })
  if (decisions) {
    node('budget-reviewed-green', 'Budget spent with every check green', 'condition', { expr: REVIEWED_GREEN_EXPR }, { true: 'review-decision-budget', false: 'correction-exhausted' })
    node('review-decision-budget', 'The person can still be asked', 'condition', { expr: PERSON_DECISION_EXPR }, { true: 'count-review-decision', false: 'correction-exhausted' })
  }
  node('begin-correction', 'Count automatic correction attempt', 'assign', { increment: { correctionAttempts: 1 }, ...(openFindings ? { set: { openFindingsAccepted: false } } : {}) }, { next: 'fixer', failed: 'failed' })
  // What Core's phase-1 verification adds to the evidence the fixer already receives whole.
  const fixerEvidenceNote = (flaky ? ' Where Host verification carries flakyConfirmation or intermittent it holds both executions: a test this change added, modified or tagged that failed and then passed on the same code is intermittent and yours to make deterministic (find the race or the shared state; never add retries, sleeps or longer timeouts).' : '')
    + (baselineFirst ? ' Where it carries baselineComparison, a failure classified new is this change\'s; preexisting means the identical failure on the unchanged code, which is still in scope to repair.' : '')
  turn('fixer', 'Fixer', 'correct', `Correct the reported implementation, test or review failure for change ${change} using the bound apply skill and preserving approved artifacts. Read failureSummary, command, cwd, exitCode and evidenceId first; use read_verification_evidence for truncated evidence. If Host verification is valid, repair the concrete rejected review obligation or below-threshold aspect instead of only rerunning green commands. Acceptance policy: ${reviewPolicy}. Reproduce the exact focused failure, inspect the assertion and tested code, then apply the smallest repair that preserves the required behavior. An unchanged filename does not prove an unrelated failure. A mandatory test inside the admitted workspace may receive a proven formatting/compatibility repair while retaining every required guard. Report diagnosis, focused commands with original exit codes, repair and unresolved failures in summary and incomplete. If the cause is a host precondition or environment blocker outside this change, make no edits and return the structured blocker (kind, command, cwd, evidence, requiredAction). Report only a blocker you reproduced in this turn, never one copied from planning notes, design.md or an earlier step. A missing credential, network access or environment variable ends the run with your required action; the host confirms any other blocker by running its own verification, and a failure it reproduces comes back as a correction. When the failure is the verification environment itself and you can repair it inside this worktree without touching tracked files (install a missing dev tool or dependency into the ignored node_modules or a virtual environment, rebuild a broken install, write a gitignored env file from its committed example), repair it, rerun the failing command to prove it, and describe what you repaired in environmentRepair; the host then verifies again. Leave environmentRepair empty when you repaired nothing in the environment. ${reverify ? 'A reported failure you cannot reproduce is not yours to guess at: change nothing and say exactly what you ran; the host verifies the unchanged candidate once more. Any other unchanged correction stops automatic correction even when host checks pass.' : 'Any other unchanged correction stops this run even when host checks pass.'} Do not make unrelated edits merely to change the candidate hash.${fixerEvidenceNote}${failureSet ? FAILURE_SET_RULE : ''}${complete ? ADDRESS_EVERY_FINDING_RULE : ''}${focused ? focusedRule + FOCUSED_FIXER_RULE : ''} ${RUN_TOOLS_RULE}${installRule}${humanTaskTick}${baselineNote} Host verification: {{outputs.verify}}. Latest review findings for this candidate: {{run.latestReview}}. Prior execution: {{history.text}}`, correction, 'correction-blocker', writes)
  if (supportsWriteTurnRecovery(capabilities)) for (const id of ['developer', 'unblock', 'fixer']) nodes.find(item => item.id === id)!.data!.retry = { ...WRITE_ROLE_RETRY }
  node('correction-blocker', 'Fixer reported a host blocker', 'condition', { expr: 'exists($outputs.fixer.structured.blocker) && $outputs.fixer.structured.blocker != null' }, { true: 'fixer-blocker-kind', false: 'correction-progress' })
  // Same rule as the developer: only what the person must provide ends the run
  // at once. Any other fixer blocker (a stale or unreproduced one included) is
  // confirmed by the host's own verification, within the correction budget.
  node('fixer-blocker-kind', 'Fixer blocker needs the person', 'condition', { expr: personBlocker('fixer') }, { true: 'fixer-blocked', false: 'verify' })
  node('correction-progress', 'Check correction progress', 'condition', { expr: 'exists($outputs.fixer.candidateHash) && $outputs.fixer.candidateHash != null && $outputs.fixer.candidateHash != $outputs.verify.candidateHash' }, { true: 'tasks', false: 'correction-environment' })
  // An unchanged candidate after a failed verification is not yet a stall when the failure was the
  // environment's (Core `environmentRepairSignal`) or the fixer says it repaired the environment: the
  // host verifies again, once per candidate. The fixer turn already spent its correction attempt, so
  // the budget still bounds the loop; a second unchanged correction on the same candidate stalls.
  // Where an unchanged correction goes once neither an environment repair nor a settled decision explains it.
  const settled = decisions ? 'stall-reviewed-green' : 'correction-stalled'
  const unchanged = reverify ? 'correction-unreproduced' : settled
  node('correction-environment', 'Fixer repaired the environment', 'condition', { expr: ENVIRONMENT_REPAIR_EXPR }, { true: 'mark-environment-reverify', false: capabilities?.roleDecisions === 1 ? 'correction-decided' : unchanged })
  // The question a later identical failure reaches names the receipt from before this re-verification, as the unreproduced route does.
  node('mark-environment-reverify', 'Verify again after the environment repair', 'assign', { set: { environmentReverified: '{{outputs.verify.candidateHash}}', ...(checksDecision ? { unreproducedReceipt: '{{outputs.verify.receiptId}}' } : {}), ...(requested ? { [REVERIFY_REQUEST_VARS[1]]: '{{run.redReceipt}}' } : {}) } }, { next: 'verify', failed: 'failed' })
  // The fixer asked the person and their answer needs no code change ("keep it, amend the
  // ticket"): the unchanged candidate goes back to review with that answer instead of ending as
  // a stalled correction. The correction budget still bounds the loop.
  if (capabilities?.roleDecisions === 1) node('correction-decided', 'Fixer settled a decision', 'condition', { expr: 'exists($outputs.fixer.decisions) && $outputs.fixer.decisions.length > 0' }, { true: 'reviewer', false: unchanged })
  // Core `verificationFlakyConfirm`: a failure the fixer did not reproduce earns ONE more host
  // verification of the unchanged candidate (once per candidate, the same shape as the environment
  // repair above). Core settles what a pass then means: a flaky pass on record, or, for a test this
  // change owns, `intermittent` (still a failure). The same failure again goes to the person.
  if (reverify) {
    node('correction-unreproduced', 'The fixer did not reproduce the failure', 'condition', { expr: UNREPRODUCED_REVERIFY_EXPR }, { true: 'mark-unreproduced-reverify', false: settled })
    node('mark-unreproduced-reverify', 'Verify the unchanged candidate once more', 'assign', { set: { unreproducedReverified: '{{outputs.verify.candidateHash}}', ...(checksDecision ? { unreproducedReceipt: '{{outputs.verify.receiptId}}' } : {}) } }, { next: 'verify', failed: 'failed' })
  }
  // An unchanged correction is a question when there is verified work to keep (green checks and
  // open findings) or a red result nobody can reproduce; `correction-stalled` remains the end once
  // the decision budget is spent, and on a Core without clickable options.
  if (decisions) {
    node('stall-reviewed-green', 'Unchanged correction with every check green', 'condition', { expr: REVIEWED_GREEN_EXPR }, { true: 'stall-decision-budget', false: checksDecision ? 'checks-decision-budget' : 'correction-stalled' })
    node('stall-decision-budget', 'The person can still be asked about the findings', 'condition', { expr: PERSON_DECISION_EXPR }, { true: 'count-review-decision', false: 'correction-stalled' })
    node('count-review-decision', 'Count the review decision', 'assign', { increment: { personDecisions: 1 } }, { next: openFindings ? 'open-findings-eligible' : 'review-decision', failed: 'failed' })
    // One more round is granted by raising the limit: the next spent budget asks again, up to the decision cap.
    node('grant-correction', 'Grant one more correction round', 'assign', { increment: { correctionLimit: 1 } }, { next: 'begin-correction', failed: 'failed' })
    const round = { id: DECISION_OPTIONS.round, label: 'One more correction round', meaning: 'The fixer gets one more round on the open findings; what you write here reaches it.' }
    const stop = { id: DECISION_OPTIONS.stop, label: 'Stop here', meaning: 'The run ends without a delivery. The worktree keeps the verified work.' }
    const deliver = { id: DECISION_OPTIONS.deliver, label: 'Deliver with findings listed', meaning: 'You receive the change for your own review, marked as accepted with open findings; it is not counted as a clean delivery.' }
    const reviewDecision = (id: string, deliverable: boolean) => {
      node(id, deliverable ? 'Ask the person: corrections stopped, delivery possible' : 'Ask the person: corrections stopped with green checks', 'question', {
        text: `Automatic correction of change ${change} stopped after {{run.correctionAttempts}} round(s): every host check passes on the current candidate and the reviewer still has open findings. Reviewer: {{outputs.reviewer.structured.summary}} Open findings: {{outputs.reviewer.structured.issues}}`,
        why: 'The checks are green, so the work is kept: nothing is delivered or discarded until you choose.' + (deliverable ? ' The reviewer named no finding that a requirement, an acceptance criterion or a failing check needs, and the requirement trace is clean.' : ''),
        options: deliverable ? [round, deliver, stop] : [round, stop], recommended: DECISION_OPTIONS.round, endsRun: [DECISION_OPTIONS.stop] }, { next: `${id}-stop` })
      node(`${id}-stop`, 'The person stopped the run', 'condition', { expr: pickedOption(id, DECISION_OPTIONS.stop) }, { true: 'stopped-by-person', false: deliverable ? `${id}-deliver` : 'grant-correction' })
      // Only the explicit choice delivers: free text and every other answer mean one more round.
      if (deliverable) node(`${id}-deliver`, 'The person accepted the open findings', 'condition', { expr: pickedOption(id, DECISION_OPTIONS.deliver) }, { true: 'accept-open-findings', false: 'grant-correction' })
    }
    reviewDecision('review-decision', false)
    if (openFindings) {
      node('open-findings-eligible', 'Delivery with open findings may be offered', 'condition', { expr: OPEN_FINDINGS_ELIGIBLE_EXPR }, { true: 'review-decision-deliverable', false: 'review-decision' })
      reviewDecision('review-decision-deliverable', true)
      node('accept-open-findings', 'Record the accepted open findings', 'assign', { set: { openFindingsAccepted: true, openFindingsCandidate: '{{outputs.verify.candidateHash}}', openFindings: '{{outputs.reviewer.structured.issues}}' } }, { next: 'approve', failed: 'failed' })
    }
  }
  if (checksDecision) {
    node('checks-decision-budget', 'The person can still be asked about the checks', 'condition', { expr: PERSON_DECISION_EXPR }, { true: 'count-checks-decision', false: 'checks-unresolved' })
    node('count-checks-decision', 'Count the checks decision', 'assign', { increment: { personDecisions: 1 } }, { next: 'checks-decision-kind', failed: 'failed' })
    // Two questions. Without Core `verificationReverify`, "run the checks again" is only honest for a
    // failure that came back the same, and even there Core ends a third identical red on unchanged
    // code itself (`verification_no_progress`); for an intermittent test of the change a third
    // verification fails whatever it prints (a pass is `intermittent` again), so that question offers
    // a correction or a stop only. With the capability the person's request reaches Core
    // (`request-person-reverify`): the same failure comes back to the question instead of ending the
    // run, and a pass is delivered marked as passed on a re-run the person asked for, so the option
    // is offered in both questions. The decision budget bounds either way.
    node('checks-decision-kind', 'Is the failure an intermittent test of this change?', 'condition', { expr: 'exists($outputs.verify.intermittent)' }, { true: CHECKS_DECISION_NODES[1], false: CHECKS_DECISION_NODES[0] })
    const correctOption = { id: DECISION_OPTIONS.correct, label: 'Correct once more', meaning: 'The fixer gets one more round on this failure; what you write here reaches it.' }
    const stopOption = { id: DECISION_OPTIONS.stop, label: 'Stop here', meaning: 'The run ends as failed verification. The worktree keeps the work.' }
    const verifyOption = { id: DECISION_OPTIONS.verify, label: 'Run the checks again', meaning: requested
      ? 'You changed something outside the run (a port, a service, the machine): host verification runs once more on the same code. A pass is delivered marked as passed on a re-run you asked for; the same failure brings this question back.'
      : 'You changed something outside the run (a port, a service, the machine): host verification runs once more on the same code. If it fails the same way again, the run ends as failed verification.' }
    const personReverify = requested ? 'request-person-reverify' : 'verify'
    if (requested) node('request-person-reverify', 'The person asked for the checks again', 'assign', { set: { [REVERIFY_REQUEST_VARS[0]]: '{{run.redReceipt}}', personReverifyCandidate: '{{outputs.verify.candidateHash}}' } }, { next: 'verify', failed: 'failed' })
    node(CHECKS_DECISION_NODES[0], 'Ask the person: a failing check nobody can settle', 'question', {
      text: `Host verification of change ${change} keeps failing and automatic correction cannot settle it: the same failure came back on unchanged code. Latest verification (receipt {{outputs.verify.receiptId}}): {{outputs.verify.summary}} Verification before the re-run: receipt {{run.unreproducedReceipt}}.`,
      why: 'Nothing is delivered while a host check fails. Both verification receipts are in the run.',
      options: [
        correctOption,
        verifyOption,
        stopOption],
      endsRun: [DECISION_OPTIONS.stop] }, { next: 'checks-decision-stop' })
    node('checks-decision-stop', 'The person stopped the run on the checks', 'condition', { expr: pickedOption(CHECKS_DECISION_NODES[0], DECISION_OPTIONS.stop) }, { true: 'stopped-on-checks', false: 'checks-decision-verify' })
    node('checks-decision-verify', 'The person asked for the checks again', 'condition', { expr: pickedOption(CHECKS_DECISION_NODES[0], DECISION_OPTIONS.verify) }, { true: personReverify, false: 'grant-checks-correction' })
    node(CHECKS_DECISION_NODES[1], 'Ask the person: an intermittent test the fixer could not settle', 'question', {
      text: `A test that change ${change} added, modified or tagged failed and then passed on the same unchanged code, and a correction round did not make it deterministic. Latest verification (receipt {{outputs.verify.receiptId}}): {{outputs.verify.summary}} Verification before the re-run: receipt {{run.unreproducedReceipt}}.`,
      why: requested
        ? 'A test that sometimes fails is a failing check: nothing is delivered on it as it stands. Run the checks again only after changing something outside the run; a pass is then delivered marked as passed on a re-run you asked for. Both verification receipts are in the run.'
        : 'A test that sometimes fails is a failing check: nothing is delivered on it. Running the checks again cannot settle it, so that is not offered. Both verification receipts are in the run.',
      options: requested ? [correctOption, verifyOption, stopOption] : [correctOption, stopOption],
      endsRun: [DECISION_OPTIONS.stop] }, { next: 'checks-decision-intermittent-stop' })
    node('checks-decision-intermittent-stop', 'The person stopped the run on the intermittent test', 'condition', { expr: pickedOption(CHECKS_DECISION_NODES[1], DECISION_OPTIONS.stop) }, { true: 'stopped-on-checks', false: requested ? 'checks-decision-intermittent-verify' : 'grant-checks-correction' })
    if (requested) node('checks-decision-intermittent-verify', 'The person asked for the checks again on the intermittent test', 'condition', { expr: pickedOption(CHECKS_DECISION_NODES[1], DECISION_OPTIONS.verify) }, { true: personReverify, false: 'grant-checks-correction' })
    node('grant-checks-correction', 'Grant one more correction round on the failing check', 'assign', { increment: { correctionLimit: 1 }, set: { latestReview: NO_CURRENT_REVIEW } }, { next: 'begin-correction', failed: 'failed' })
  }
  node('approve', 'Approve archive', 'approval', { reason: `Approve archiving the reviewed and verified candidate for change ${change}.`, bindCandidate: true, enabled: agents.approvalBeforeArchive === true }, { next: 'approval-policy' })
  // A Core with questionOptions lets the person reject with a reason: the run ends saying so.
  node('approval-policy', 'Approval decision', 'condition', { expr: '$outputs.approve.response.approved == true' }, { true: 'archive', false: questionOptions ? 'rejected' : 'failed' })
  node('archive', 'Archive OpenSpec', 'openspec-archive', { change, allowArchived: true, requiresVerified: true, reviewedCandidate: '{{outputs.reviewer.candidateHash}}', approvedCandidate: '{{outputs.approve.candidateHash}}', ...(carry ? { carryReceipt: carryMode } : {}) }, { next: carry ? 'archive-carried' : 'verify-archive', failed: 'archive-retry' })
  // Core `receiptCarry`. The archive only moves OpenSpec artifacts, so the receipt that covered the
  // reviewed candidate may still cover the archived one. `compare` (the default) certifies nothing:
  // `carried` is never true, the verification below runs as before, and the completion reports
  // whether the carried receipt agreed. Only `trusted` with an eligible carry skips that
  // verification (`done` then stands on the carried receipt and the completion says so).
  // No correction exists after the archive: a red verification of the archived candidate is verified
  // once more and otherwise ends the run, so nothing changed after the review can be delivered.
  const delivered = openFindings ? 'delivery-kind' : 'done'
  if (carry) node('archive-carried', 'The verification receipt covers the archived candidate', 'condition', { expr: 'exists($outputs.archive.carried) && $outputs.archive.carried == true' }, { true: delivered, false: 'verify-archive' })
  // Only a stale or unverified candidate is worth re-verifying before another archive attempt.
  // An OpenSpec rejection (e.g. a requirement without SHALL/MUST) repeats identically, so it ends the run
  // instead of cycling verify → review → archive until the transition budget runs out.
  node('archive-retry', 'Archive needs a fresh verification', 'condition', { expr: 'exists($outputs.archive.reason) && ($outputs.archive.reason == "unverified" || $outputs.archive.reason == "candidate_changed") && $vars.archiveRetries < 2' }, { true: 'count-archive-retry', false: 'archive-failed' })
  node('count-archive-retry', 'Count archive re-verification', 'assign', { increment: { archiveRetries: 1 } }, { next: 'verify', failed: 'failed' })
  node('verify-archive', 'Verify archived candidate', 'verify', verifyParams, verifyEnds(flaky ? 'archive-flaky' : delivered, flaky ? 'archive-reverify' : 'failed', 'host-blocked-archive'))
  if (flaky) {
    node('archive-flaky', 'A check of the archived candidate passed only on a re-run', 'condition', { expr: 'exists($outputs.verify-archive.flaky)' }, { true: IMPLEMENT_FLAKY_PASS_NODES[1], false: delivered })
    node(IMPLEMENT_FLAKY_PASS_NODES[1], 'Record the flaky pass after the archive', 'assign', { set: { flakyNote: '{{outputs.verify-archive.flakyNote}}' } }, { next: delivered, failed: 'failed' })
    // The same code passed every check before the archive: a red result here is verified once more
    // (Core records a pass as a flaky pass, and refuses one for a test this change owns).
    node('archive-reverify', 'Verify the archived candidate once more', 'condition', { expr: archiveReverifyExpr('verify-archive', 'archiveReverified') }, { true: 'mark-archive-reverify', false: 'archive-verification-failed' })
    node('mark-archive-reverify', 'Mark the second verification of the archived candidate', 'assign', { set: { archiveReverified: '{{outputs.verify-archive.candidateHash}}' } }, { next: 'verify-archive', failed: 'failed' })
  }
  if (openFindings) node('delivery-kind', 'Delivery accepted with open findings', 'condition', { expr: 'exists($vars.openFindingsAccepted) && $vars.openFindingsAccepted == true' }, { true: IMPLEMENT_OPEN_FINDINGS_END, false: 'done' })
  // A typed end names its stop code (Core `endStopCode`) as a Core `end` piece; without the
  // capability it is the plain end node, and Core derives the code from the node id as before.
  const typedEnd = (id: string, x: number, data: { outcome: 'success' | 'failure'; reason: string; requiresVerified?: boolean }, stopCode: string): LoopNode => stopCodes
    ? { id, type: 'core', position: { x, y: nodes.length * 140 }, data: { kind: 'end', params: { ...data, stopCode } } }
    : { id, type: 'end', position: { x, y: nodes.length * 140 }, data }
  nodes.push({ id: 'done', type: 'end', position: { x: 0, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: true } }, { id: 'failed', type: 'end', position: { x: 360, y: nodes.length * 140 }, data: { outcome: 'failure' } },
    ...(questionOptions ? [{ id: 'rejected', type: 'end' as const, position: { x: 360, y: (nodes.length + 4) * 140 }, data: { outcome: 'failure' as const, reason: 'Not archived: you rejected the change. Your reason: {{outputs.approve.response.reason}}' } }] : []),
    { id: 'declined', type: 'end', position: { x: 360, y: (nodes.length + 3) * 140 }, data: { outcome: 'failure', reason: 'Not implemented: the person declined this ticket for this repository. Reason: {{outputs.architect.structured.question}}' } },
    { id: 'plan-invalid', type: 'end', position: { x: 360, y: (nodes.length + 2) * 140 }, data: { outcome: 'failure', reason: `The plan for change ${change} still fails OpenSpec validation or the plan contract after {{run.planRepairs}} repair(s), so it was not implemented. The Validate OpenSpec or Freeze step in the run log shows the reason. A malformed main spec (missing ## Purpose or ## Requirements, or with delta headers such as ## REMOVED Requirements) cannot be repaired by planning: add those sections to the main spec, or relaunch so the plan targets a new capability.` } },
    { id: 'archive-failed', type: 'end', position: { x: 360, y: (nodes.length + 1) * 140 }, data: { outcome: 'failure', reason: `OpenSpec could not archive change ${change}. The implementation was verified and reviewed; the archive step in the run log shows OpenSpec's reason (for example a requirement whose first body line has no SHALL or MUST). Fix the spec in the original worktree, then archive it there or relaunch.` } },
    { id: 'correction-stalled', type: 'end', position: { x: 720, y: nodes.length * 140 }, data: { outcome: 'failure', reason: `Automatic correction made no candidate changes. Host verification is valid: {{outputs.verify.valid}}. Acceptance policy: ${reviewPolicy}. Latest review findings: {{run.latestReview}}. Fixer diagnosis: {{outputs.fixer.structured.summary}}` } },
    { id: 'correction-exhausted', type: 'end', position: { x: 1080, y: nodes.length * 140 }, data: { outcome: 'failure', reason: `Automatic correction limit reached ({{run.correctionAttempts}}/{{run.correctionLimit}}). Acceptance policy: ${reviewPolicy}. Latest review findings: {{run.latestReview}}. Fixer diagnosis: {{outputs.fixer.structured.summary}}. Host verification: {{outputs.verify}}` } },
    { id: 'implementation-stalled', type: 'end', position: { x: 720, y: nodes.length * 140 }, data: { outcome: 'failure', reason: 'The developer made no changes while approved tasks are still incomplete, and {{run.unblockAttempts}} unblock attempt(s) could not finish them. Incomplete: {{outputs.unblock.structured.incomplete}}. Unblock summary: {{outputs.unblock.structured.summary}} Developer summary: {{outputs.developer.structured.summary}}' } },
    { id: 'implementation-exhausted', type: 'end', position: { x: 1080, y: nodes.length * 140 }, data: { outcome: 'failure', reason: 'Implementation attempt limit reached ({{run.implementationAttempts}}/{{run.implementationLimit}}) with approved tasks still incomplete after {{run.unblockAttempts}} unblock attempt(s). Incomplete: {{outputs.unblock.structured.incomplete}}. Unblock summary: {{outputs.unblock.structured.summary}} Developer summary: {{outputs.developer.structured.summary}}' } },
    { id: 'unblock-blocked', type: 'end', position: { x: 1440, y: (nodes.length + 1) * 140 }, data: { outcome: 'failure', reason: 'Unblock reported a host blocker ({{outputs.unblock.structured.blocker.kind}}): {{outputs.unblock.structured.blocker.requiredAction}} Evidence: {{outputs.unblock.structured.blocker.evidence}}', ...(hostBlockers ? { blockerFrom: 'unblock' } : {}) } },
    { id: 'developer-blocked', type: 'end', position: { x: 1440, y: nodes.length * 140 }, data: { outcome: 'failure', reason: 'Developer reported a host blocker ({{outputs.developer.structured.blocker.kind}}): {{outputs.developer.structured.blocker.requiredAction}} Evidence: {{outputs.developer.structured.blocker.evidence}}', ...(hostBlockers ? { blockerFrom: 'developer' } : {}) } },
    { id: 'fixer-blocked', type: 'end', position: { x: 1440, y: nodes.length * 140 }, data: { outcome: 'failure', reason: 'Fixer reported a host blocker ({{outputs.fixer.structured.blocker.kind}}): {{outputs.fixer.structured.blocker.requiredAction}} Evidence: {{outputs.fixer.structured.blocker.evidence}}', ...(hostBlockers ? { blockerFrom: 'fixer' } : {}) } })
  if (decisions) nodes.push(typedEnd('stopped-by-person', 2160, { outcome: 'failure', reason: `Stopped by the person: every host check passed on change ${change} and the reviewer still had open findings after {{run.correctionAttempts}} correction round(s). Acceptance policy: ${reviewPolicy}. Latest review findings: {{run.latestReview}}` }, 'policy_end'))
  if (checksDecision) nodes.push(
    typedEnd('stopped-on-checks', 2160, { outcome: 'failure', reason: `Stopped by the person: host verification of change ${change} kept failing and automatic correction could not settle it. Latest verification: {{outputs.verify.summary}}` }, 'verification_failed'),
    typedEnd('checks-unresolved', 2160, { outcome: 'failure', reason: `Host verification of change ${change} still fails after {{run.personDecisions}} decision(s) by the person and {{run.correctionAttempts}} correction round(s). Latest verification: {{outputs.verify.summary}}` }, 'verification_failed'))
  if (flaky) nodes.push(typedEnd('archive-verification-failed', 2160, { outcome: 'failure', reason: `Change ${change} was archived, and host verification of the archived candidate failed on the same unchanged code, also when it was run again. The Verify archived candidate step in the run log shows the failing check. The candidate was verified and reviewed before the archive; nothing is delivered until this verification passes.` }, 'verification_failed'))
  // The person's explicit choice at the review decision, never a default: a success that is not a clean delivery.
  if (openFindings) nodes.push({ id: IMPLEMENT_OPEN_FINDINGS_END, type: 'end', position: { x: 2160, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: true, reason: `${OPEN_FINDINGS_EVIDENCE_FLAG}: the person chose to receive change ${change} with the reviewer's findings open. Open findings: {{run.openFindings}}` } })
  if (hostBlockers) {
    const hostBlocked = (id: string, source: string) => ({ id, type: 'end' as const, position: { x: 1800, y: nodes.length * 140 }, data: { outcome: 'failure' as const, blockerFrom: source, reason: `Host blocker ({{outputs.${source}.blocker.kind}}): {{outputs.${source}.blocker.reason}}. Required action: {{outputs.${source}.blocker.requiredAction}}` } })
    nodes.push(hostBlocked('host-blocked', 'verify'), hostBlocked('host-blocked-archive', 'verify-archive'))
    if (baseline) nodes.push(hostBlocked('host-blocked-baseline', 'baseline'))
    if (baselineFirst) nodes.push(hostBlocked('host-blocked-preflight', 'preflight'))
  }
  if (compact) insertCompactEvidence({ nodes, edges }, 'reviewer', 'verify')
  edges.unshift({ id: 'e-start', source: 'start', target: 'initialize-plan' })
  return { nodes, edges, config: { maxIterations: 12, maxTransitions: extended ? IMPLEMENT_EXTENDED_MAX_TRANSITIONS : IMPLEMENT_MAX_TRANSITIONS, timeoutMinutes: 0, aiStepTimeoutMinutes: 0, change: 'new', journal: 'ledger-only', ticketScope: 'all', agents, reviewerStepId: 'reviewer', ...(experiments.length ? { experiments } : {}) } }
}

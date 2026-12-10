import type { CoreNodeKind, LoopGraph, LoopNode } from './loop-graph'

/**
 * Speed rules of the Implement and Intent → Spec recipes, each one switchable on its own so it can be
 * measured against a run without it. The measured ones (`DEFAULT_LOOP_EXPERIMENTS`) are ON with a Core
 * that advertises `writeTurnRecovery`, the generation they were measured on; an older Core compiles
 * exactly the graph it compiled before. `SPECRAILS_LOOP_EXPERIMENTS` (a comma list) replaces the
 * default on any Core: it names the rules to run with, and empty or `none` runs without any.
 *
 * None of them relaxes a gate: the complete host verification and a fresh independent review run on
 * every candidate, and the host never drops or downgrades a finding.
 *
 * - `focused-checks`: roles run only the tests that cover what they changed; the host runs the suite.
 * - `complete-findings`: a review reports every blocking finding at once, a fixer answers each one.
 * - `material-findings`: the Implement review blocks on what ordinary use or a requirement reaches, as the
 *   Intent → Spec review already does; hardening nobody asked for is advice.
 * - `convergent-review`: from the second review on, the reviewer reads the earlier findings and
 *   verifies them first; new findings that are no obligation, on untouched code, are advice.
 * - `failure-set`: a red verification reports every failing command (Core `verificationFailureSet`).
 * - `compact-evidence`: the reviewer reads a summary of a plain green verification.
 *
 * The names that really changed a graph travel in it (`config.experiments`), so the run freezes them
 * with its request: the run log states them and the scorecard reports them per attempt.
 */
export const LOOP_EXPERIMENTS_ENV = 'SPECRAILS_LOOP_EXPERIMENTS'
export const LOOP_EXPERIMENTS = ['focused-checks', 'complete-findings', 'material-findings', 'convergent-review', 'failure-set', 'compact-evidence'] as const
export type LoopExperiment = typeof LOOP_EXPERIMENTS[number]
/** On by default. `compact-evidence` is not measured yet. */
export const DEFAULT_LOOP_EXPERIMENTS: readonly LoopExperiment[] = ['focused-checks', 'complete-findings', 'material-findings', 'convergent-review', 'failure-set']

/** The known names of a comma list, in the canonical order, and the ones nobody knows. */
export function parseLoopExperiments(raw: string | null | undefined): { experiments: LoopExperiment[]; unknown: string[] } {
  const names = [...new Set((raw ?? '').split(',').map(name => name.trim()).filter(name => name && name !== 'none'))]
  return {
    experiments: LOOP_EXPERIMENTS.filter(name => names.includes(name)),
    unknown: names.filter(name => !(LOOP_EXPERIMENTS as readonly string[]).includes(name)),
  }
}

const reported = new Set<string>()
/** The rules a launch with this Core runs with: the ones this process was started with, else the default. Factory graphs are built often: an unknown name is said once per value. */
export function loopExperiments(capabilities: Record<string, number> | undefined, env: NodeJS.ProcessEnv = process.env, warn: (line: string) => void = line => console.warn(line)): LoopExperiment[] {
  const raw = env[LOOP_EXPERIMENTS_ENV]
  if (raw === undefined) return capabilities?.writeTurnRecovery === 1 ? [...DEFAULT_LOOP_EXPERIMENTS] : []
  const { experiments, unknown } = parseLoopExperiments(raw)
  if (unknown.length && !reported.has(raw!)) {
    reported.add(raw!)
    warn(`[loops] ${LOOP_EXPERIMENTS_ENV}: ignoring unknown experiment(s) ${unknown.join(', ')} (known: ${LOOP_EXPERIMENTS.join(', ')})`)
  }
  return experiments
}

/** The line a run's log states its experiments with; null for a run without any. */
export function loopExperimentsLine(graph: LoopGraph): string | null {
  const names = graph.config.experiments
  return names?.length ? `[speed rules] This run uses: ${names.join(', ')}` : null
}

// ─── focused-checks ─────────────────────────────────────────────────────────────────────────────
// The precedence is stated because other instructions of the same turn may ask for the suite: the
// person's own role definitions, the repository's guides and tasks an architect wrote. (Core's
// built-in developer and fixer definitions already ask for focused tests.)
const FOCUSED_PRECEDENCE = 'This takes precedence over any role definition, skill, repository guide or task text that asks for the whole suite'
/** For every write role. */
export const FOCUSED_CHECKS_RULE = ` Checks in this turn: run only the test files or cases that cover what you changed, plus a fast type check or lint when the repository has one. Never run the whole configured test suite: the host runs every configured check right after your turn and returns each failure. When the test runner cannot select tests, leave the run to the host. ${FOCUSED_PRECEDENCE}; a task whose only remaining work is to run it is complete once your focused tests pass. Name the tests you ran in summary and never report the suite as passed.`
/** What the fixer's own instructions leave open under the rule. */
export const FOCUSED_FIXER_RULE = ' Prove a repair, one of the environment included, with the narrowest form of the failing command. When a failure does not reproduce in its own test file, run that file together with the files the failing output names before you call it unreproduced.'
export const FOCUSED_REVIEWER_RULE = ` Checks in this turn: the host already ran the complete verification plan, and its evidence in this prompt is the result. Do not run the suite, or any check that evidence covers, again; run at most one focused command, only to settle a specific doubt the code and the evidence leave open. ${FOCUSED_PRECEDENCE}.`

// ─── complete-findings ──────────────────────────────────────────────────────────────────────────
export const COMPLETE_FINDINGS_RULE = ' Before you decide, inspect every changed file and check every requirement, scenario, task and acceptance criterion; then report ALL blocking findings at once, one entry of issues each, never only the first ones: each finding left for a later review costs a whole correction round. Complete does not mean padded: list only what must be resolved before delivery.'
export const ADDRESS_EVERY_FINDING_RULE = ' Address every finding in this turn, not only the first: each reviewer issue and each failing check you were given. In summary write one line per finding: the finding, then `fixed` with the file that resolves it, or `not fixed` with the reason; repeat each one not fixed in incomplete.'

// ─── material-findings ──────────────────────────────────────────────────────────────────────────
/** Implement only (the Intent → Spec reviewer already reads such a rule). Needs the reviewer's `[advice]` mark. */
export const MATERIAL_FINDINGS_RULE = ' What blocks: an entry of issues names the approved task, requirement, scenario or acceptance criterion the change breaks, the failing check, or a defect in correctness, security or data safety that inputs and uses the product really meets can reach; say which ones reach it. A real defect in ordinary use always blocks, however small, and so does a requirement no test exercises, or one whose test would pass with that behaviour missing. Once a test really exercises the behaviour, that it would also pass with some other implementation, one this change does not contain, is `[advice] `. Hardening nobody asked for does not: one more boundary or invalid value for a behaviour a real test already covers and the code handles correctly, values at the limits of the language itself, sizes no caller produces, extra edge cases, stress experiments, and a limit the surrounding code already has and this change only shares are `[advice] `, unless the ticket is about them. When you cannot tell whether ordinary use reaches a defect in the code, it is an issue.'

// ─── convergent-review ──────────────────────────────────────────────────────────────────────────
/** Run variable: empty until a review rejected a candidate, so the first review reads exactly what it read before. */
export const RE_REVIEW_VAR = 'reReview'
/**
 * What the next reviewer is told about the review that just ended, set by the node that captures its
 * findings. `reviewer` is the review node: that node only runs after it, and its structured output
 * requires `issues` and `summary`, so every path named here exists.
 */
export const reReviewNote = (reviewer: string, advice: string): string => ` This is a re-review. An earlier review rejected candidate {{outputs.${reviewer}.candidateHash}}; its findings were: {{outputs.${reviewer}.structured.issues}} Its summary: {{outputs.${reviewer}.structured.summary}} Judge the current code, in this order. First verify each earlier finding and say in summary which are resolved; one that is not is an issue again. Then review the files the correction changed and what depends on them (when you cannot tell what it changed, review the whole change). In every round, a finding tied to an acceptance criterion, a requirement, a scenario, a task or a failing check blocks wherever it is, and so does a defect in correctness, security or data safety. Only a NEW finding that is none of those (style, an optional test, taste), on code the correction did not touch, is advice: ${advice}, never a reason to reject. What an earlier finding asked for is never an unrequested change: when the correction went further than asked, name exactly what to undo.`

// ─── failure-set ────────────────────────────────────────────────────────────────────────────────
export const FAILURE_SET_PARAMS = { failureSet: 'complete' } as const
export const FAILURE_SET_RULE = ' Where the host verification carries additionalChecks, the plan stopped at its first failure and the host then ran the checks that were left: repair every failure in commands and in additionalChecks in this turn.'

// ─── compact-evidence ───────────────────────────────────────────────────────────────────────────
export const REVIEW_EVIDENCE_VAR = 'reviewEvidence'
export const REVIEW_EVIDENCE_NODE = 'review-evidence'
/** Core output fields that make a passing verification more than a plain pass: the reviewer then reads all of it. */
const NOTABLE_EVIDENCE = ['flaky', 'flakyConfirmation', 'adoptedOutputs', 'environmentRepair', 'reverify', 'blocker'] as const
export const compactEvidenceExpr = (verify: string): string => [
  `exists($outputs.${verify}.valid)`, `$outputs.${verify}.valid == true`,
  ...['receiptId', 'summary', 'counts'].map(field => `exists($outputs.${verify}.${field})`),
  ...NOTABLE_EVIDENCE.map(field => `!exists($outputs.${verify}.${field})`),
].join(' && ')

/**
 * Puts the choice of evidence in front of the review: every edge that entered it now enters a
 * condition first. Only a plain green verification is summarised (Core's `summary`, one line per
 * command, and `counts`); a red, blocked, flaky or repaired one is handed over whole, as before.
 */
export function insertCompactEvidence(graph: { nodes: LoopNode[]; edges: LoopGraph['edges'] }, review: string, verify: string): void {
  const compact = `${REVIEW_EVIDENCE_NODE}-compact`, full = `${REVIEW_EVIDENCE_NODE}-full`
  for (const edge of graph.edges) if (edge.target === review) edge.target = REVIEW_EVIDENCE_NODE
  const node = (id: string, label: string, kind: CoreNodeKind, params: Record<string, unknown>, outcomes: Record<string, string>) => {
    graph.nodes.push({ id, type: 'core', position: { x: 360, y: graph.nodes.length * 140 }, data: { kind, label, params } })
    for (const [outcome, target] of Object.entries(outcomes)) graph.edges.push({ id: `e-${id}-${outcome}`, source: id, target, label: outcome })
  }
  node(REVIEW_EVIDENCE_NODE, 'The verification is a plain pass', 'condition', { expr: compactEvidenceExpr(verify) }, { true: compact, false: full })
  node(compact, 'Summarise the verification for the reviewer', 'assign', { set: { [REVIEW_EVIDENCE_VAR]: `every check of the host plan passed on candidate {{outputs.${verify}.candidateHash}} (receipt {{outputs.${verify}.receiptId}}; commands: {{outputs.${verify}.counts}}; the output of passing checks is left out): {{outputs.${verify}.summary}}` } }, { next: review, failed: 'failed' })
  node(full, 'Hand the whole verification to the reviewer', 'assign', { set: { [REVIEW_EVIDENCE_VAR]: `{{outputs.${verify}}}` } }, { next: review, failed: 'failed' })
}

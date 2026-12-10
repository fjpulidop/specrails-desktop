import type { CoreNodeKind, LoopGraph, LoopNode } from './loop-graph'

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

const REVIEW_SCHEMA = {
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

/**
 * `capabilities`: the installed Core's runtime capabilities. With `hostBlockers` a check
 * that cannot run (a repository with no check at all, a setup command that fails, a
 * missing toolchain) ends the run naming the action to take, instead of a bare
 * validation failure after the derivation was paid for. Without `hostTaskInline` the tag
 * step still tags and adds tests but leaves tasks.md and design.md to the deriver.
 */
export function flowSpecGraph(capabilities?: Record<string, number>): LoopGraph {
  const change = '{{run.changeId}}'
  const hostBlockers = capabilities?.hostBlockers === 1
  const testEvidence = supportsTestEvidenceArtifacts(capabilities)
  const verifyParams = { commands: 'configured', additionalCommandsFrom: 'derive', setup: 'configured', ...(hostBlockers ? { hostBlockers: true } : {}) }
  const nodes: LoopNode[] = [{ id: 'start', type: 'start', position: { x: 0, y: 0 } }]
  const edges: LoopGraph['edges'] = []
  const node = (id: string, label: string, kind: CoreNodeKind, params: Record<string, unknown>, outcomes: Record<string, string>, x = 0) => {
    nodes.push({ id, type: 'core', position: { x, y: nodes.length * 140 }, data: { kind, label, params } })
    for (const [outcome, target] of Object.entries(outcomes)) edges.push({ id: `e-${id}-${outcome}`, source: id, target, label: outcome })
  }
  // Leaving verification to CI (the launch constant) only skips a check that CANNOT run here: checks that run still gate.
  node('init', 'Initialize repair budgets', 'assign', { set: { derivationRepairs: 0, correctionRounds: 0, correctionLimit: FLOW_CORRECTION_ROUNDS, latestFindings: '', tagReport: '', ...(hostBlockers ? { verifyInCi: `{{const:${FLOW_VERIFY_IN_CI_CONSTANT}}}` } : {}) } }, { next: 'derive', failed: 'failed' })
  node('derive', 'Derive OpenSpec change', 'derive-change', { change, summaryPath: FLOW_SUMMARY_FILE, feedback: '{{run.latestFindings}}' }, { pass: 'tag', fail: 'repair-guard' })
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
      'Then, for every ADDED or MODIFIED requirement no existing test demonstrates, add one focused test that asserts its observable behaviour (its scenarios), tagged with its id, in a test file that already differs from the base (part of this change), reusing that file\'s harness and helpers. Run every test file you touched, in full.',
      ...(testEvidence
        ? [`Then bring openspec/changes/${change}/tasks.md and design.md up to date with the tests: wherever they say a behaviour has no automated test or name the evidence for a task, cite the tests you tagged or added, and add every test file you changed to the files the change touches. Change nothing else there.`]
        : [`Do not edit anything under openspec/changes/${change}/: name every test you tagged or added in your summary instead.`]),
      'Never change production code, existing assertions, the delta specs or the proposal, and never expand scope: a test only demonstrates behaviour the code already has. A requirement only documentation can show needs no test. List under incomplete each requirement you could not demonstrate, with the reason, and every test that fails, with the command you ran and its error: you never fix production code, the review does.',
      'Return summary and incomplete.',
    ].join(' '),
    structuredOutput: FIX_SCHEMA,
    sessionContinuity: 'none',
  }, { next: 'tag-report', invalid: 'check', failed: 'failed' }, 360)
  // Kept as a run variable: a tag turn that ends invalid has no structured report to interpolate.
  node('tag-report', 'Record the tag step report', 'assign', { set: { tagReport: '{{outputs.tag.structured}}' } }, { next: 'check', failed: 'failed' }, 360)
  node('repair-guard', 'Repair the derivation once', 'condition', { expr: `$vars.derivationRepairs < ${FLOW_DERIVATION_REPAIRS}` }, { true: 'repair-count', false: 'failed' }, 360)
  node('repair-count', 'Count derivation repair', 'assign', { increment: { derivationRepairs: 1 } }, { next: 'derive', failed: 'failed' }, 360)
  // The configured setup runs first (a Python project's venv, for example): the Intent worktree is a
  // fresh checkout without the git-ignored environment its checks need (benchmark case deckdex-3).
  node('check', 'Verify derived candidate', 'verify', verifyParams, { pass: 'review', fail: 'check-findings', failed: 'failed', ...(hostBlockers ? { blocked: 'check-blocked' } : {}) })
  if (hostBlockers) node('check-blocked', 'Verification left to CI?', 'condition', { expr: '$vars.verifyInCi == "1"' }, { true: 'review', false: 'host-blocked' })
  node('check-findings', 'Capture failing verification', 'assign', { set: { latestFindings: 'Host verification failed for the current candidate: {{outputs.check}}' } }, { next: 'correction-budget', failed: 'failed' }, 720)
  node('review', 'Reviewer', 'role-turn', {
    roleId: 'reviewer',
    prompt: [
      `Review OpenSpec change ${change}, derived from code that already exists in this worktree (an Intent session built it with the user).`,
      'Judge whether the derived proposal, design, delta specs and checked tasks describe the real code faithfully: no invented requirements, nothing material left out.',
      'Derivation coverage measured by Core (every changed file must appear in design.md "## Blast radius"): {{outputs.derive.derivation}}.',
      'Treat EVERY file in unexplainedFiles as an issue. Inspect the real code and the host verification evidence: {{outputs.check}}.',
      // The host check runs only the configured and proposed commands; the tag step ran every test file it
      // touched, end-to-end suites included. Without this a defect it saw shipped (benchmark arkanoidex-12).
      'The tag step ran the change\'s tests and reported: {{run.tagReport}}. A failing test it lists is a failing check: a blocking issue for the fixer, unless the real code shows it passes.',
      ...(hostBlockers ? ['When the host check reports a blocker (it could not run here) and the person left verification to CI (verifyInCi is "{{run.verifyInCi}}", "1" means yes), judge the code and its tests by reading them: the missing local run is not an issue, CI runs them on the pull request.'] : []),
      'Every issue must be actionable by a fixer (code or tests) or by the deriver (artifacts): name the file and what must change.',
      'Scope: what the person asked for or decided during the Intent session (the accepted scope that comes with the spec, the conversation summary, the `Decision:` lines) IS requested, even where it departs from the intent\'s original constraints: a later request supersedes an earlier constraint it contradicts.',
      'Never ask to revert, remove or restore that behaviour; judge its correctness, tests, accessibility and how faithfully the artifacts describe it. When the artifacts call it out of scope or keep a superseded constraint as a Non-Goal, the issue is for the deriver: describe it as a requirement.',
      `A change that no request or decision supports is not yours to revert: list it in unrequested AND as an issue starting with "${FLOW_UNREQUESTED_PREFIX}", naming the file and the behaviour. The person decides whether to keep it as a requirement or revert it.`,
      'unrequested is for product behaviour only: tests, test fixtures, mocks and test setup, and the tooling needed to build or verify the change are never unrequested (judge their correctness as issues or followUps instead).',
      // Convergence: one complete pass, then verification. A reviewer that hunts for new edge cases every round never approves.
      'issues are BLOCKING only: an acceptance criterion or requirement the code does not meet, requested behaviour that is broken, a failing check, artifacts that misdescribe the code, an unexplained file, or an ADDED/MODIFIED requirement with no tagged test. Hardening beyond the requirements, extra edge cases, stress experiments and nicer or broader tests are followUps: they never block approval.',
      'Correction round: {{run.correctionRounds}}. In round 0 review completely, once: list every blocking issue you can find now, because later rounds only verify.',
      'From round 1 on this is a RE-REVIEW. Your previous verdict (or the failing check) was: {{run.latestFindings}}. Read what the correction changed (the commits since that verdict) before judging.',
      'In a re-review, verify that each previous blocking issue is resolved and that the fix introduced no regression; approve when they are. Raise a new blocking issue only for a defect the fix introduced or one the previous pass could not have seen; anything else is a followUp.',
      'Return approved, summary, issues (empty when none), score (0-100), unrequested (empty when none) and followUps (empty when none).',
    ].join(' '),
    structuredOutput: REVIEW_SCHEMA,
    // A fresh reviewer each round: convergence comes from the prompt (the previous verdict and the
    // re-review rules), not from the session. Experiment 2 kept the reviewer's session: 15-30 s faster
    // re-reviews on Claude, nothing on Codex, where 2 of 5 resumed re-reviews answered outside the
    // structured schema and failed the run (invalid_role_output even after Core's repair turn).
    sessionContinuity: 'none',
  }, { next: 'review-policy', invalid: 'failed', failed: 'failed' })
  node('review-policy', 'Review acceptance policy', 'condition', { expr: '$outputs.review.structured.approved == true && !exists($outputs.review.structured.unrequested.0)' }, { true: hostBlockers ? 'archive-gate' : 'archive', false: 'review-findings' })
  node('review-findings', 'Capture review findings', 'assign', { set: { latestFindings: '{{outputs.review.structured}}' } }, { next: 'scope-gate', failed: 'failed' }, 720)
  // A change nobody asked for is the person's call: no fixer round may revert (or bless) it.
  node('scope-gate', 'Ask the person about unrequested changes', 'condition', { expr: 'exists($outputs.review.structured.unrequested.0)' }, { true: FLOW_SCOPE_DECISION_END, false: 'correction-budget' }, 720)
  node('correction-budget', 'Check the correction budget', 'condition', { expr: '$vars.correctionRounds < $vars.correctionLimit' }, { true: 'begin-correction', false: FLOW_CHANGES_REQUESTED_END }, 720)
  node('begin-correction', 'Count correction round', 'assign', { increment: { correctionRounds: 1 }, set: { derivationRepairs: 0, tagReport: '' } }, { next: 'fix', failed: 'failed' }, 720)
  node('fix', 'Fixer', 'role-turn', {
    roleId: 'developer',
    stance: 'fixer',
    prompt: [
      `Correct the code an Intent session built for OpenSpec change ${change} so the review can approve it.`,
      'Findings to resolve (the reviewer\'s structured verdict, or the failing host verification): {{run.latestFindings}}.',
      'Resolve every item in issues (they block delivery). followUps are optional and non-blocking: leave them unless one is a one-line fix in code you already touch.',
      'Fix the defects the findings name. Add or extend the tests the findings ask for; creating a test file is allowed for that.',
      'Tag every test that demonstrates an ADDED or MODIFIED requirement of the change\'s delta specs with `[spec:<capability>/<requirement-slug>]` in its title.',
      'Never expand scope: no new features, effects, options or behaviour.',
      'Do not edit anything under openspec/: Core re-derives proposal, design, specs and tasks from the code after your turn, so a finding about the artifacts needs no code change.',
      'Never revert, remove or restore behaviour: what the person asked for or decided in the Intent session is requested scope, and whether to keep a change nobody asked for is the person\'s decision, not yours. List a finding that asks for a revert under incomplete with that reason.',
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
  node('archive', 'Archive OpenSpec', 'openspec-archive', { change, allowArchived: true, requiresVerified: true }, { next: 'verify', failed: 'failed' })
  node('verify', 'Verify archived candidate', 'verify', verifyParams, { pass: 'done', fail: 'failed', failed: 'failed', ...(hostBlockers ? { blocked: 'host-blocked-archive' } : {}) })
  nodes.push(
    { id: 'done', type: 'end', position: { x: 0, y: nodes.length * 140 }, data: { outcome: 'success', requiresVerified: true } },
    ...(hostBlockers ? [{ id: FLOW_UNVERIFIED_END, type: 'end' as const, position: { x: 1800, y: nodes.length * 140 }, data: { outcome: 'success' as const, requiresVerified: false, reason: 'Delivered without local verification, left to CI: {{outputs.check.blocker.reason}}' } }] : []),
    { id: 'failed', type: 'end', position: { x: 360, y: nodes.length * 140 }, data: { outcome: 'failure' } },
    { id: FLOW_CHANGES_REQUESTED_END, type: 'end', position: { x: 720, y: nodes.length * 140 }, data: { outcome: 'failure', reason: FLOW_CHANGES_REQUESTED_REASON } },
    { id: FLOW_SCOPE_DECISION_END, type: 'end', position: { x: 1080, y: nodes.length * 140 }, data: { outcome: 'failure', reason: FLOW_SCOPE_DECISION_REASON } },
  )
  if (hostBlockers) {
    const hostBlocked = (id: string, source: string) => ({ id, type: 'end' as const, position: { x: 1440, y: nodes.length * 140 }, data: { outcome: 'failure' as const, blockerFrom: source, reason: `Host blocker ({{outputs.${source}.blocker.kind}}): {{outputs.${source}.blocker.reason}}. Required action: {{outputs.${source}.blocker.requiredAction}}` } })
    nodes.push(hostBlocked('host-blocked', 'check'), hostBlocked('host-blocked-archive', 'verify'))
  }
  edges.unshift({ id: 'e-start', source: 'start', target: 'init' })
  return {
    nodes,
    edges,
    config: {
      maxIterations: 12,
      maxTransitions: 100,
      timeoutMinutes: 0,
      aiStepTimeoutMinutes: 0,
      change: 'new',
      journal: 'ledger-only',
      reviewerStepId: 'review',
      // The one unverified success end is explicit; `done` still requires verification.
      ...(hostBlockers ? { deliveryRequiresVerified: false } : {}),
    },
  }
}

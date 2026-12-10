import { inheritedRolePrompt } from '../../agent-runtime/runtime/agent-runtime-settings'
import { defaultLoopAgents } from './loop-agents'
import { HOST_BROWSER_PLAN_TOKEN, HOST_BROWSER_REVIEW_TOKEN } from './loop-host-facts'
import type { LoopGraph, LoopNode, CoreNodeKind } from './loop-graph'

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
export const DEVELOPER_SELF_REVIEW = 'Before you report, review your work the way the reviewer will: for every scenario in the delta specs and every explicit example, input or error case named in tasks.md, find the test that asserts it (a rule that names several functions or methods is tested on each of them), add any test that is missing, and run the configured checks again.'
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

/** The recipe, roles, schemas and decisions are Desktop data, never Core phases.
 *  `capabilities` are the installed Core's advertised runtime capabilities: without `hostBlockers`
 *  the verify nodes compile exactly as before (no `setup`, no `blocked` edge, no `blockerFrom`). */
export function configurableImplementGraph(capabilities?: Record<string, number>): LoopGraph {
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
  // What the unchanged checkout already fails: the developer, fixer and reviewer read it, so a
  // pre-existing failure is neither blamed on the change nor treated as an unrelated edit.
  const baselineNote = baseline ? ' Baseline host verification before any change (unchanged code): {{run.baselineSummary}} A check that already failed there predates this change; the run still needs every check green, so repairing it is in scope: say in your summary that it was pre-existing.' : ''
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
  const verifyParams = { commands: 'configured', additionalCommandsFrom: 'architect', ...(hostBlockers ? { setup: 'configured', hostBlockers: true } : {}), ...(installs ? { machineInstalls: 'ask' } : {}) }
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
  // A person who answers "not here" ends the run; re-asking would loop on the same question.
  node('plan-declined', 'Declined by the person', 'condition', { expr: '$outputs.architect.structured.confidence == "declined"' }, { true: 'declined', false: 'confidence' })
  node('confidence', 'Planning confidence', 'condition', { expr: '$outputs.architect.structured.confidence != "low"' }, { true: 'validate', false: 'investigate' })
  node('investigate', 'Investigate low confidence once', 'condition', { expr: '!exists($vars.planInvestigated) || $vars.planInvestigated == false' }, { true: 'mark-investigated', false: 'clarify' })
  node('mark-investigated', 'Mark confidence investigation', 'assign', { set: { planInvestigated: true } }, { next: 'architect', failed: 'failed' })
  node('clarify', 'Clarify plan', 'question', { text: '{{outputs.architect.structured.question}}', ...(questionOptions ? { asker: 'architect', optionsFrom: 'architect', endsRun: [PLANNER_DECLINE_OPTION] } : {}) }, { next: 'reset-confidence' })
  node('reset-confidence', 'Reset confidence after answer', 'assign', { set: { planInvestigated: false } }, { next: 'architect', failed: 'failed' })
  node('initialize-plan', 'Initialize plan repair budget', 'assign', { set: { planRepairs: 0, planRepairLimit: PLAN_REPAIR_LIMIT } }, { next: 'architect', failed: 'failed' })
  // An OpenSpec failure sends the architect back to repair the plan, within a
  // budget: a failure it cannot repair (for example a main spec it may not edit)
  // repeats identically and must end the run instead of re-planning until the
  // iteration budget runs out.
  node('validate', 'Validate OpenSpec', 'openspec-validate', { change }, { pass: 'freeze', fail: 'plan-repair-budget', failed: 'failed' })
  node('plan-repair-budget', 'Check plan repair budget', 'condition', { expr: '$vars.planRepairs < $vars.planRepairLimit' }, { true: 'count-plan-repair', false: 'plan-invalid' })
  node('count-plan-repair', 'Count plan repair', 'assign', { increment: { planRepairs: 1 } }, { next: 'architect', failed: 'failed' })
  // A plan the contract refuses (for example tasks that edit frozen artifacts) is repaired within the same budget.
  node('freeze', 'Freeze approved artifacts', 'artifact-contract', { change, contractId: 'plan', action: 'freeze' }, { pass: 'initialize-corrections', fail: 'plan-repair-budget', failed: 'failed' })
  node('initialize-corrections', 'Initialize automatic correction budget', 'assign', { set: { correctionAttempts: 0, correctionLimit: 3, implementationAttempts: 0, implementationLimit: 3, archiveRetries: 0, unblockAttempts: 0, unblockLimit: UNBLOCK_LIMIT, humanChecks: 'none recorded by the run' } }, { next: baseline ? 'baseline' : 'developer', failed: 'failed' })
  // Before the developer: the host runs its checks on the unchanged code. A broken setup or host
  // precondition ends here, before any write role spends a turn (the architect has already
  // planned: the baseline runs after it, and its proposed commands are part of the baseline);
  // failures only inform the roles below.
  // The roles read the baseline through a run variable: a baseline that could not execute
  // (`failed`) has no output, and interpolating its missing summary crashed the developer turn.
  if (baseline) {
    node('baseline', 'Baseline verification (before changes)', 'verify', verifyParams, { pass: 'record-baseline', fail: 'record-baseline', failed: 'baseline-unavailable', blocked: 'host-blocked-baseline' })
    node('record-baseline', 'Record baseline verification', 'assign', { set: { baselineSummary: '{{outputs.baseline.summary}}' } }, { next: 'developer', failed: 'failed' })
    node('baseline-unavailable', 'Baseline verification unavailable', 'assign', { set: { baselineSummary: 'unavailable: the baseline verification could not run on the unchanged code, so no failure is known to predate this change.' } }, { next: 'developer', failed: 'failed' })
  }
  const implementation = objectSchema({ summary: string, incomplete: strings, blocker }, ['summary', 'incomplete'])
  // The fixer may repair the environment instead of the code (a missing dev tool installed into the
  // ignored node_modules, a gitignored env file written from its example): that changes no candidate
  // file, so it says what it repaired and the host verifies again instead of ending a stalled correction.
  const correction = objectSchema({ summary: string, incomplete: strings, blocker, environmentRepair: string }, ['summary', 'incomplete'])
  turn('developer', 'Developer', 'build', `Implement every approved task for change ${change} using the bound official apply skill. Preserve proposal, design and specs; only tick tasks you completed. ${DEVELOPER_SELF_REVIEW} Report summary and incomplete task descriptions. If a task cannot be finished because of a host precondition or environment blocker outside this change (for example the sandbox forbids starting a local server, or a credential is missing), keep the work done, leave that task unchecked and return the structured blocker (kind, command, cwd, evidence, requiredAction). A failing test, a test you cannot make pass, a missing tool or browser, or unexpected browser or tool behaviour is NOT a host blocker: change the test or the implementation, or install the tool, instead. ${RUN_TOOLS_RULE}${installRule}${humanTaskTick} The host confirms a blocker by running its own verification before ending the run; a failure it reproduces comes back as a correction. Report only a blocker you reproduced in this turn, never one copied from planning notes, design.md or an earlier step.${baselineNote} Prior execution evidence and human answers: {{history.text}}`, implementation, 'developer-blocker', writes)
  node('developer-blocker', 'Developer reported a host blocker', 'condition', { expr: 'exists($outputs.developer.structured.blocker) && $outputs.developer.structured.blocker != null' }, { true: 'developer-blocker-kind', false: 'tasks' })
  // Credentials, network and variables are the person's to provide. Any other
  // blocker is confirmed by the host's own verification: a host precondition
  // ends at host-blocked, a reproduced failure becomes a correction, and
  // passing checks reach the reviewer, whose rejection of unfinished tasks is
  // corrected within the same budget.
  node('developer-blocker-kind', 'Blocker needs the person', 'condition', { expr: personBlocker('developer') }, { true: 'developer-blocked', false: 'verify' })
  node('tasks', 'Check artifacts and completed tasks', 'artifact-contract', { change, contractId: 'plan', action: 'check', requireCompletedTasks: true }, { pass: 'verify', fail: 'implementation-budget', failed: 'failed' })
  // Incomplete tasks send the developer back, but only while each attempt changes the candidate and within budget.
  node('implementation-budget', 'Check implementation attempt budget', 'condition', { expr: '$vars.implementationAttempts < $vars.implementationLimit' }, { true: 'implementation-progress', false: 'unblock-budget' })
  node('implementation-progress', 'Check implementation progress', 'condition', { expr: '!exists($vars.lastImplementationHash) || $outputs.developer.candidateHash != $vars.lastImplementationHash' }, { true: 'begin-implementation', false: 'unblock-budget' })
  node('begin-implementation', 'Count implementation attempt', 'assign', { increment: { implementationAttempts: 1 }, set: { lastImplementationHash: '{{outputs.developer.candidateHash}}' } }, { next: 'developer', failed: 'failed' })
  // A stall is not a failure yet: an unblock turn gets the unticked tasks and the developer's own
  // reason, with the tools to resolve it (browser tool, installs, the app on $PORT). What truly
  // needs a person becomes a visible human check; only a stall the unblock turns cannot move ends failed.
  node('unblock-budget', 'Check unblock attempt budget', 'condition', { expr: '$vars.unblockAttempts < $vars.unblockLimit' }, { true: 'count-unblock', false: 'stall-kind' })
  node('count-unblock', 'Count unblock attempt', 'assign', { increment: { unblockAttempts: 1 } }, { next: 'unblock', failed: 'failed' })
  const humanCheckAction = humanTasks
    ? 'add the [human] tag right after its task number in tasks.md (`- [ ] 4.1 [human] …`) and change nothing else in its text, then list it under humanChecks'
    : 'tick it in tasks.md and list it under humanChecks with exactly what the person must check (the review packet shows it as a check by hand)'
  turn('unblock', 'Unblock incomplete tasks', 'build', `The developer stopped on change ${change} with approved tasks still unticked and no new changes. Developer incomplete list: {{outputs.developer.structured.incomplete}}. Developer summary: {{outputs.developer.structured.summary}}. Open tasks.md and finish every unticked task now, using the bound apply skill and preserving proposal, design and specs. ${RUN_TOOLS_RULE}${installRule} Do the work a task asks for (code, tests, documentation, a note written from the evidence you gathered with the browser tool). Only an item a person must judge (taste, a real device, real credentials) may remain undone by you: ${humanCheckAction}; never use that for work you can do or check yourself. Report summary, incomplete (anything still unfinished, with the exact reason) and humanChecks (one concrete line per check a person must still make; empty when none). A missing credential, network access or environment variable is the structured blocker (kind, command, cwd, evidence, requiredAction); report only one you reproduced in this turn.${baselineNote} Prior execution evidence and human answers: {{history.text}}`, objectSchema({ summary: string, incomplete: strings, humanChecks: strings, blocker }, ['summary', 'incomplete', 'humanChecks']), 'unblock-blocker', writes)
  node('unblock-blocker', 'Unblock reported a blocker the person must clear', 'condition', { expr: 'exists($outputs.unblock.structured.blocker) && $outputs.unblock.structured.blocker != null && (' + personBlocker('unblock') + ')' }, { true: 'unblock-blocked', false: 'unblock-tasks' })
  node('unblock-tasks', 'Check tasks after unblocking', 'artifact-contract', { change, contractId: 'plan', action: 'check', requireCompletedTasks: true }, { pass: 'capture-human-checks', fail: 'unblock-budget', failed: 'failed' })
  node('capture-human-checks', 'Record human checks', 'assign', { set: { humanChecks: '{{outputs.unblock.structured.humanChecks}}' } }, { next: 'verify', failed: 'failed' })
  node('stall-kind', 'Implementation stopped', 'condition', { expr: '$vars.implementationAttempts >= $vars.implementationLimit' }, { true: 'implementation-exhausted', false: 'implementation-stalled' })
  node('verify', 'Verify candidate', 'verify', verifyParams, verifyEnds('reviewer', 'correction-context', 'host-blocked'))
  turn('reviewer', 'Reviewer', 'assess', `Review change ${change} read-only against all approved artifacts and frozen ticket acceptance criteria. Inspect real code and the host verification evidence: {{outputs.verify}}. Return approved, summary, issues, score (0-100), and aspects. Acceptance policy: ${reviewPolicy}. For any rejection or below-threshold score, explain the concrete unmet requirement and actionable repair in summary and issues; passing commands do not prove every acceptance obligation. Judge each acceptance criterion by the host verification that covers it; do not reject for evidence a sandboxed role cannot produce when host verification covers it, and when no check covers a criterion, name in issues the test the developer must add to a check the host already runs (the configured suite, or a package or repository script the plan proposed). A command outside the host plan (a device or simulator session, a running stack, a manual UI pass) is never an issue the developer can close: when the code and tests prove the criterion, list that command under brief.humanChecks; when they do not, explain it in summary. A lockfile the toolchain regenerated while the checks ran (Cargo.lock, package-lock.json, go.sum) is not out-of-scope churn: never ask to delete or revert it, and never ask the developer to edit proposal, design or specs, which are frozen. Human checks: ${humanTasks ? 'every task tagged [human] in tasks.md' : 'every line under design.md `## Human checks`'} and those the run recorded ({{run.humanChecks}}) are the person's to make after delivery, never a reason to reject; list each in brief.humanChecks (one concrete line, what to look at and where), plus any acceptance obligation you could not confirm read-only, and raise an issue only when one hides work the run could have done or checked itself (code, tests, documentation, a browser-tool screenshot).${HOST_BROWSER_REVIEW_TOKEN} brief.humanChecks is empty when none.${reviewerMarks}${baseline ? ' A repair to a check that already failed in the baseline is in scope, not an unrelated edit: {{run.baselineSummary}}' : ''} Prior execution: {{history.text}}`, objectSchema({ approved: { type: 'boolean' }, summary: string, issues: strings, score, aspects: objectSchema(Object.fromEntries(Object.keys(aspects).map(aspect => [aspect, score]))), brief: objectSchema({ humanChecks: strings }) }, ['approved', 'summary', 'issues', 'score', 'aspects']), 'review-policy')
  node('review-policy', 'Review acceptance policy', 'condition', { expr: ['$outputs.reviewer.structured.approved == true', '$outputs.reviewer.structured.issues.length == 0', '$outputs.reviewer.structured.score >= 70', ...Object.entries(aspects).map(([aspect, threshold]) => `$outputs.reviewer.structured.aspects.${aspect} >= ${threshold}`)].join(' && ') }, { true: 'approve', false: 'correction-context' })
  node('correction-context', 'Select current review findings', 'condition', { expr: '$outputs.verify.valid == true && exists($outputs.reviewer.candidateHash) && $outputs.reviewer.candidateHash == $outputs.verify.candidateHash' }, { true: 'capture-review', false: 'clear-review' })
  node('capture-review', 'Capture current review findings', 'assign', { set: { latestReview: '{{outputs.reviewer.structured}}' } }, { next: 'correction-budget', failed: 'failed' })
  node('clear-review', 'Clear outdated review findings', 'assign', { set: { latestReview: 'No reviewer findings for the current verified candidate. Diagnose the current host verification failure first.' } }, { next: 'correction-budget', failed: 'failed' })
  node('correction-budget', 'Check automatic correction budget', 'condition', { expr: '$vars.correctionAttempts < $vars.correctionLimit' }, { true: 'begin-correction', false: 'correction-exhausted' })
  node('begin-correction', 'Count automatic correction attempt', 'assign', { increment: { correctionAttempts: 1 } }, { next: 'fixer', failed: 'failed' })
  turn('fixer', 'Fixer', 'correct', `Correct the reported implementation, test or review failure for change ${change} using the bound apply skill and preserving approved artifacts. Read failureSummary, command, cwd, exitCode and evidenceId first; use read_verification_evidence for truncated evidence. If Host verification is valid, repair the concrete rejected review obligation or below-threshold aspect instead of only rerunning green commands. Acceptance policy: ${reviewPolicy}. Reproduce the exact focused failure, inspect the assertion and tested code, then apply the smallest repair that preserves the required behavior. An unchanged filename does not prove an unrelated failure. A mandatory test inside the admitted workspace may receive a proven formatting/compatibility repair while retaining every required guard. Report diagnosis, focused commands with original exit codes, repair and unresolved failures in summary and incomplete. If the cause is a host precondition or environment blocker outside this change, make no edits and return the structured blocker (kind, command, cwd, evidence, requiredAction). Report only a blocker you reproduced in this turn, never one copied from planning notes, design.md or an earlier step. A missing credential, network access or environment variable ends the run with your required action; the host confirms any other blocker by running its own verification, and a failure it reproduces comes back as a correction. When the failure is the verification environment itself and you can repair it inside this worktree without touching tracked files (install a missing dev tool or dependency into the ignored node_modules or a virtual environment, rebuild a broken install, write a gitignored env file from its committed example), repair it, rerun the failing command to prove it, and describe what you repaired in environmentRepair; the host then verifies again. Leave environmentRepair empty when you repaired nothing in the environment. Any other unchanged correction stops this run even when host checks pass. Do not make unrelated edits merely to change the candidate hash. ${RUN_TOOLS_RULE}${installRule}${humanTaskTick}${baselineNote} Host verification: {{outputs.verify}}. Latest review findings for this candidate: {{run.latestReview}}. Prior execution: {{history.text}}`, correction, 'correction-blocker', writes)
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
  node('correction-environment', 'Fixer repaired the environment', 'condition', { expr: ENVIRONMENT_REPAIR_EXPR }, { true: 'mark-environment-reverify', false: capabilities?.roleDecisions === 1 ? 'correction-decided' : 'correction-stalled' })
  node('mark-environment-reverify', 'Verify again after the environment repair', 'assign', { set: { environmentReverified: '{{outputs.verify.candidateHash}}' } }, { next: 'verify', failed: 'failed' })
  // The fixer asked the person and their answer needs no code change ("keep it, amend the
  // ticket"): the unchanged candidate goes back to review with that answer instead of ending as
  // a stalled correction. The correction budget still bounds the loop.
  if (capabilities?.roleDecisions === 1) node('correction-decided', 'Fixer settled a decision', 'condition', { expr: 'exists($outputs.fixer.decisions) && $outputs.fixer.decisions.length > 0' }, { true: 'reviewer', false: 'correction-stalled' })
  node('approve', 'Approve archive', 'approval', { reason: `Approve archiving the reviewed and verified candidate for change ${change}.`, bindCandidate: true, enabled: agents.approvalBeforeArchive === true }, { next: 'approval-policy' })
  // A Core with questionOptions lets the person reject with a reason: the run ends saying so.
  node('approval-policy', 'Approval decision', 'condition', { expr: '$outputs.approve.response.approved == true' }, { true: 'archive', false: questionOptions ? 'rejected' : 'failed' })
  node('archive', 'Archive OpenSpec', 'openspec-archive', { change, allowArchived: true, requiresVerified: true, reviewedCandidate: '{{outputs.reviewer.candidateHash}}', approvedCandidate: '{{outputs.approve.candidateHash}}' }, { next: 'verify-archive', failed: 'archive-retry' })
  // Only a stale or unverified candidate is worth re-verifying before another archive attempt.
  // An OpenSpec rejection (e.g. a requirement without SHALL/MUST) repeats identically, so it ends the run
  // instead of cycling verify → review → archive until the transition budget runs out.
  node('archive-retry', 'Archive needs a fresh verification', 'condition', { expr: 'exists($outputs.archive.reason) && ($outputs.archive.reason == "unverified" || $outputs.archive.reason == "candidate_changed") && $vars.archiveRetries < 2' }, { true: 'count-archive-retry', false: 'archive-failed' })
  node('count-archive-retry', 'Count archive re-verification', 'assign', { increment: { archiveRetries: 1 } }, { next: 'verify', failed: 'failed' })
  node('verify-archive', 'Verify archived candidate', 'verify', verifyParams, verifyEnds('done', 'failed', 'host-blocked-archive'))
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
  if (hostBlockers) {
    const hostBlocked = (id: string, source: string) => ({ id, type: 'end' as const, position: { x: 1800, y: nodes.length * 140 }, data: { outcome: 'failure' as const, blockerFrom: source, reason: `Host blocker ({{outputs.${source}.blocker.kind}}): {{outputs.${source}.blocker.reason}}. Required action: {{outputs.${source}.blocker.requiredAction}}` } })
    nodes.push(hostBlocked('host-blocked', 'verify'), hostBlocked('host-blocked-archive', 'verify-archive'))
    if (baseline) nodes.push(hostBlocked('host-blocked-baseline', 'baseline'))
  }
  edges.unshift({ id: 'e-start', source: 'start', target: 'initialize-plan' })
  return { nodes, edges, config: { maxIterations: 12, maxTransitions: 200, timeoutMinutes: 0, aiStepTimeoutMinutes: 0, change: 'new', journal: 'ledger-only', ticketScope: 'all', agents, reviewerStepId: 'reviewer' } }
}

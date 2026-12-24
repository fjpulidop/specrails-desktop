import path from 'path'
import { z } from 'zod'
import { McpApiError, apiCall, requireProject, type McpToolContext } from '../../tools/types'
import { refusedCommand } from '../../../modules/agent-policy'
import { McpToolError, toolResponse } from '../../tools/envelope'
import { inLine } from '../core/cloud'
import { withPlanNudge } from './plan-nudge'

/**
 * The harness tools of the first-party `specrails_mission`: what the agent of a
 * mission asks Specrails for while it defines a Spec and while it builds it. Every
 * action acts on the calling mission's own Spec (the conversation comes from the
 * agent's capability), and every answer is one of three:
 *
 * - done;
 * - rejected: something the agent can put right, named exactly;
 * - a failure of Specrails: not the work's fault. Retry once, then say so and stop.
 *
 * An agent must never have to fight the form of a call. What it sends is read
 * generously (a command as a line, as a list or as an object; the repository left
 * out when the Spec has one), and a rejection for the form says exactly how to
 * send it, with what was received.
 */

export const SPEC_ACTIONS = ['intent', 'spec', 'decide', 'amend', 'prove', 'verify', 'deliver', 'stop'] as const

/**
 * One field carries what an action needs: the catalog every turn resends stays small,
 * and the domain validates every value (server/modules/specs/domain/spec-record.ts).
 */
export const SPEC_FIELDS = {
  input: z.record(z.string(), z.unknown()).optional().describe('intent, decide, amend, prove, verify, stop: what the action needs'),
}

export const SPEC_DESCRIPTION = 'Defining a Spec: intent (input: {title, problem, outcome, criteria [{id?, text, kind: checkable | judgement, answers?}], constraints, outOfScope, openQuestions [{question, answer?, delegated?}], repositories, check}) presents the Intent to the person, or corrects it: send only what changes, and criteria always as the whole list (an id keeps that criterion); input.spec takes up an existing spec (its id) as this mission\'s Intent. In a project with several repositories, input.repositories names the ones the work changes (the answer lists them). Work too big for one Spec is a plan of steps built in order: input.step (1, 2…) says which step this Intent is, input.plan names the plan. It says what and why, never how. A criterion is something one can look at and answer yes or no; kind judgement is one only the person can judge. Your wording of a criterion waits for the person to accept it. The answer lists what is still missing; with check true a fresh reader, who sees nothing but the Intent, marks what cannot be observed, what no criterion covers and what it would have to guess. A criterion you add or reword for a mark names it in answers (answers: [\'M4\']): the mark is settled, and your wording waits for the person like any other; a mark you leave is the person\'s to dismiss. Saving the Intent as a Spec is the person\'s act, not yours. '
  + 'Building a Spec: spec shows the Spec and exactly what stands between it and a delivery; look at it whenever you are not sure what is left. decide (input: {text, reason, criteria?, outsideSpec?}) records a decision the moment you take it; outsideSpec true marks a repair outside what the Spec asked for, done because it stood in the way. amend (input: {change: added | changed | retired, criterion?, text?, kind?, reason}) changes a criterion: with the person present it waits for their answer, alone it applies at once. prove (input: {criterion, kind: test | evidence | note, command?: {repositoryId, command, args, cwd?}, note?, artifact?}) says how a criterion is shown to be met: Specrails runs the command first and refuses a proof that does not pass; a criterion for the person to judge takes a note saying where to look. verify (input: {only?: [criterion or check key]}) has Specrails run the project\'s checks and the proofs on the content as it is; every failure comes classified as new (yours), preexisting (it already failed), flaky or environment. Content that already passed is not verified again. Run single tests in your own shell; verify is for before delivering. A long verification answers running: call verify again to get its result. '
  + 'deliver asks for the delivery: Specrails checks, in order, that every criterion has its proof, that the content passes verification, and that an independent reviewer who reads the work against the Spec approves it; then it commits, pushes and opens the pull request itself. It stops at the first thing that is missing and tells you exactly what: put it right and call deliver again. The Spec is done when deliver says so, not before. You never commit to deliver, push or open a pull request yourself. stop (input: {reason, rule?}) is for when you work alone and need something only a person has: it ends the work without a delivery and says why. rule: machine or keepTheBar when going on would break that rule, else personOnly. '

const SPECRAILS_FAILURE = 'This is a failure of Specrails, not of your work. Try once more; if it fails again, tell the person and stop. Do not work around it.'

function scope(ctx: McpToolContext): { projectId: string; conversationId: string } {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new McpToolError('unauthorized', 'This action is for the agent of a mission, in its own turn.')
  return { projectId: requireProject(ctx, undefined).project.id, conversationId: ctx.originConversationId }
}

/** What an agent does about a refusal that another computer of the person explains: nothing it can put right by itself. */
const ELSEWHERE: Record<string, string> = {
  'built-elsewhere': ' Only one computer builds it at a time. Stop here, change nothing more, and tell the person.',
  'cloud-offline': ' This needs the connection of the person\'s cloud profile. Go on with what does not, and try it again later; there is no way around it.',
  'cloud-not-ready': ' Tell the person, and try it again once it is up to date.',
  'cloud-slow-down': ' Nothing is wrong with your work: go on with what does not need the cloud, and make the same call again in a moment.',
}

/** A refusal the route gave becomes the agent's reason; anything else from Specrails is labelled as its own failure. */
async function ask(ctx: McpToolContext, method: 'POST' | 'PUT', path: string, body: unknown, options: { timeoutMs?: number } = {}): Promise<Record<string, unknown>> {
  try {
    return (await apiCall(ctx, method, path, body, options)) as Record<string, unknown>
  } catch (error) {
    if (!(error instanceof McpApiError)) throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`)
    const data = (error.data ?? {}) as { error?: unknown; detail?: unknown; details?: unknown }
    const detail = typeof data.detail === 'string' ? data.detail : typeof data.error === 'string' ? data.error : error.message
    if (error.status >= 500) throw new McpToolError('provider_unavailable', `${detail} ${SPECRAILS_FAILURE}`)
    // It carries the name the person gave that computer: said on one line, as everything from elsewhere.
    const elsewhere = typeof data.error === 'string' && Object.hasOwn(ELSEWHERE, data.error) ? ELSEWHERE[data.error] : null
    const details = Array.isArray(data.details) ? ' ' + data.details.filter((item): item is string => typeof item === 'string').join(' ') : ''
    throw new McpToolError(error.status === 404 ? 'not_found' : 'conflict', elsewhere ? `Rejected: ${inLine(detail, 300)}${elsewhere}` : `Rejected: ${detail}${details}`)
  }
}

interface Standing {
  record: { id: number; state: string; title: string; criteria: Array<{ id: string; text: string; kind: string; accepted: boolean; retiredBy?: string }> }
  missing?: string[]
  marks?: Array<{ id: string; about: string; criterionId?: string; text: string; suggestion?: string }>
  read?: boolean
  /** The plan this Intent is a step of, when the conversation split the work. */
  plan?: { id: string; name: string; members: Array<{ id: number; title: string; state: string }> }
}

function intentAnswer(standing: Standing, created: boolean, checked: boolean) {
  const { record } = standing
  const missing = standing.missing ?? [], marks = standing.marks ?? []
  const data = {
    spec: record.id, state: record.state,
    criteria: record.criteria.filter(item => !item.retiredBy).map(item => ({ id: item.id, text: item.text, kind: item.kind, accepted: item.accepted })),
    missing, marks: marks.map(mark => ({ id: mark.id, about: mark.about, ...(mark.criterionId ? { criterion: mark.criterionId } : {}), text: mark.text, ...(mark.suggestion ? { suggestion: mark.suggestion } : {}) })),
  }
  const plan = standing.plan
  const steps = plan?.members.map((member, index) => ({ step: index + 1, spec: member.id, title: member.title, state: member.state })) ?? []
  const step = steps.find(item => item.spec === record.id)?.step
  if (plan) Object.assign(data, { plan: { name: plan.name, steps } })
  const parts = [created ? `The Intent is in front of the person as Spec ${record.id}, not saved yet.` : `The Intent (Spec ${record.id}) was corrected.`]
  if (plan && step) parts.push(`It is step ${step} of ${steps.length} of the plan "${plan.name}". The steps are built in this order, each when the one before it is delivered; launching the plan is the person's act.`)
  if (missing.length) parts.push(`Still missing: ${missing.join(' ')}`)
  if (marks.length) parts.push(`The reader marked ${marks.map(mark => mark.id).join(', ')}: help the person resolve each one (a criterion you add or reword for a mark names it in answers), or the person can dismiss it.`)
  else if (checked && standing.read) parts.push('The reader left no mark.')
  if (!missing.length && !marks.length) parts.push('Nothing is missing. Saving it as a Spec is the person\'s act.')
  return toolResponse(data, { summary: parts.join(' ') })
}

function field(args: Record<string, unknown>): Record<string, unknown> {
  return args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input as Record<string, unknown> : {}
}

/** How each action is sent: shown whenever a call cannot be read. */
const HOW: Record<string, string> = {
  decide: "specrails_mission({ action: 'decide', input: { text: 'what you decided', reason: 'why', criteria: ['C1'] } }) (criteria and outsideSpec: true are optional)",
  amend: "specrails_mission({ action: 'amend', input: { change: 'changed', criterion: 'C2', text: 'the new wording', reason: 'why' } }) (change: added | changed | retired; added needs text and no criterion; retired needs no text)",
  prove: "specrails_mission({ action: 'prove', input: { criterion: 'C1', kind: 'test', command: 'the command line that runs that test' } }); for a file that shows it: { criterion, kind: 'evidence', artifact: 'path/to/file', note }; for a criterion the person judges: { criterion, kind: 'note', note: 'where to look and what should be seen' }",
  stop: "specrails_mission({ action: 'stop', input: { reason: 'what only a person can give, and why nothing else is left to do' } })",
}
/** The form of a call could not be read: the agent's to put right, never a failure of Specrails. */
function badForm(action: string, problem: string, input: Record<string, unknown>): never {
  const sent = Object.keys(input)
  throw new McpToolError('invalid_input', `Rejected: ${problem} Send it like this: ${HOW[action]}. ${sent.length ? `You sent input with: ${sent.join(', ')}.` : 'You sent no input: what the action needs goes inside the field input.'} This is about the form of your call, not a failure of Specrails: correct it and call again.`)
}
const str = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const first = (input: Record<string, unknown>, keys: readonly string[]): string => { for (const key of keys) { const value = str(input[key]); if (value) return value } return '' }

/** A command line as its words: quotes group, a backslash keeps the next character. */
export function commandWords(line: string): string[] {
  const words: string[] = []
  let word = '', quote: string | null = null, open = false
  for (let index = 0; index < line.length; index++) {
    const char = line[index]!
    if (quote) {
      if (char === quote) quote = null
      else if (char === '\\' && quote === '"' && index + 1 < line.length && '"\\$`'.includes(line[index + 1]!)) word += line[++index]
      else word += char
    } else if (char === '"' || char === "'") { quote = char; open = true }
    else if (char === '\\' && index + 1 < line.length) { word += line[++index]; open = true }
    else if (/\s/.test(char)) { if (open || word) { words.push(word); word = ''; open = false } }
    else { word += char; open = true }
  }
  if (open || word) words.push(word)
  return words
}
/** What only a shell gives a line: pipes, sequences, redirections, substitutions, variables. */
const NEEDS_SHELL = /[|&;<>`]|\$[({A-Za-z_]/

interface Checkout { id: string; name: string; path?: string }
/** The command of a proof, however the agent wrote it, as the executable and its arguments in one repository of the Spec. */
export function proofCommand(given: unknown, input: Record<string, unknown>, repositories: readonly Checkout[]): { repositoryId: string; command: string; args: string[]; cwd?: string } | undefined {
  if (given === undefined || given === null || given === '') return undefined
  const object = typeof given === 'object' && !Array.isArray(given) ? given as Record<string, unknown> : {}
  let words: string[]
  if (typeof given === 'string') words = NEEDS_SHELL.test(given) ? (process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', given] : ['sh', '-c', given]) : commandWords(given)
  else if (Array.isArray(given)) words = given.map(item => String(item))
  else {
    const head = str(object.command) || str(object.cmd) || str(object.executable)
    const args = Array.isArray(object.args) ? object.args.map(item => String(item)) : typeof object.args === 'string' ? commandWords(object.args) : []
    // An executable written with its arguments in one piece.
    words = args.length || !/\s/.test(head) ? [head, ...args] : NEEDS_SHELL.test(head) ? (process.platform === 'win32' ? ['cmd', '/d', '/s', '/c', head] : ['sh', '-c', head]) : commandWords(head)
  }
  words = words.filter((word, index) => index > 0 || word)
  if (!words.length || !words[0]) badForm('prove', 'The command of the proof is empty.', input)
  const named = str(object.repositoryId) || str(object.repository) || str(object.repo) || first(input, ['repository', 'repositoryId', 'repo'])
  let repository: Checkout | undefined
  if (named) {
    repository = repositories.find(item => item.id === named) ?? repositories.find(item => item.name.toLowerCase() === named.toLowerCase())
    if (!repository && repositories.length === 1) repository = repositories[0]
    if (!repository) badForm('prove', `This Spec has no repository "${named}". Its repositories: ${repositories.map(item => item.name).join(', ')}. Name one of them in input.repository.`, input)
  } else {
    repository = repositories[0]
    if (repositories.length > 1) badForm('prove', `This Spec works in several repositories (${repositories.map(item => item.name).join(', ')}): say in input.repository which one the command runs in.`, input)
  }
  if (!repository) throw new McpToolError('provider_unavailable', `This Spec has no checkout to run a proof in. ${SPECRAILS_FAILURE}`)
  const cwd = str(object.cwd) || str(input.cwd)
  return { repositoryId: repository.id, command: words[0]!, args: words.slice(1), ...(cwd ? { cwd } : {}) }
}

/** The Spec the calling mission is building. */
async function ownSpec(ctx: McpToolContext, base: string, conversationId: string): Promise<number> {
  try {
    const found = await apiCall(ctx, 'GET', `${base}/conversations/${encodeURIComponent(conversationId)}/spec`) as { id?: unknown; state?: unknown }
    if (typeof found.id !== 'number') throw new Error('no id')
    if (found.state === 'intent') throw new McpToolError('conflict', 'Rejected: this mission\'s Spec is still an Intent. It is built once the person saves it and starts the build.')
    return found.id
  } catch (error) {
    if (error instanceof McpToolError) throw error
    if (error instanceof McpApiError && error.status === 404) throw new McpToolError('not_found', 'Rejected: this mission is not building a Spec.')
    throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`)
  }
}

const STILL_RUNNING = (what: string, body: Record<string, unknown>): unknown => toolResponse({ running: true, elapsedSeconds: Math.round(Number(body.elapsedMs ?? 0) / 1000), ...(body.lastLine ? { lastLine: body.lastLine } : {}) },
  { summary: `${what} is still running. Call the same action again to get its result; do not change files meanwhile, or the result will not describe them.` })

interface StateBody {
  record: { id: number; state: string; mode?: string; title: string; problem: string; outcome: string; constraints: string[]; outOfScope: string[]; criteria: Array<{ id: string; text: string; kind: string; retiredBy?: string }>; openQuestions: Array<{ question: string; answer?: string; delegated?: boolean }>;
    proofs: Array<{ criterionId: string; kind: string; passedOn?: string }>; decisions: Array<{ id: string; text: string }>; amendments: Array<{ id: string; state: string; change: string; criterionId: string }>; findings: Array<{ id: string; blocking: boolean; state: string; text: string; ref?: string; file?: string; line?: number }>; stop?: unknown }
  rules: Record<string, unknown>
  candidateHash?: string
  verification?: { candidateHash: string; deliverable: boolean; status: string; summary: string }
  gaps: Array<{ kind: string; text: string; refs?: string[] }>
}

function stateAnswer(body: StateBody) {
  const { record } = body
  const data = {
    spec: record.id, state: record.state, ...(record.mode ? { mode: record.mode } : {}), title: record.title, problem: record.problem, outcome: record.outcome, constraints: record.constraints, outOfScope: record.outOfScope,
    criteria: record.criteria.filter(item => !item.retiredBy).map(item => { const proof = record.proofs.find(entry => entry.criterionId === item.id); return { id: item.id, text: item.text, kind: item.kind, proof: proof ? proof.kind + (proof.passedOn && proof.passedOn === body.candidateHash ? ', passed on this content' : proof.passedOn ? ', passed earlier' : '') : 'none' } }),
    leftToYou: record.openQuestions.filter(item => item.delegated).map(item => item.question),
    decisions: record.decisions.map(item => `${item.id}: ${item.text}`),
    pendingAmendments: record.amendments.filter(item => item.state === 'pending').map(item => item.id),
    findings: record.findings.filter(item => item.state === 'open').map(item => ({ id: item.id, blocks: item.blocking, text: item.text, ...(item.ref ? { about: item.ref } : {}), ...(item.file ? { file: item.file + (item.line ? ':' + item.line : '') } : {}) })),
    verification: body.verification ? { status: body.verification.status, onThisContent: body.verification.candidateHash === body.candidateHash, deliverable: body.verification.deliverable } : 'none yet',
    rules: body.rules, missingForDelivery: body.gaps.map(gap => gap.text),
  }
  return toolResponse(data, { summary: body.gaps.length ? `Before this Spec can be delivered: ${body.gaps.map(gap => gap.text).join(' ')}` : 'Nothing stands between this Spec and a delivery.' })
}

export async function specAction(ctx: McpToolContext, args: Record<string, unknown>): Promise<unknown> {
  const { projectId, conversationId } = scope(ctx)
  const base = `/projects/${encodeURIComponent(projectId)}`
  const input = field(args)
  if (args.action === 'intent') return intentAction(ctx, base, conversationId, args)
  const id = await ownSpec(ctx, base, conversationId)
  const build = `${base}/tickets/${id}/build`
  switch (args.action) {
    case 'spec': {
      try { return stateAnswer(await apiCall(ctx, 'GET', `${build}/state`) as StateBody) } catch (error) { throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`) }
    }
    case 'decide': {
      const text = first(input, ['text', 'decision', 'what']), reason = first(input, ['reason', 'why'])
      if (!text || !reason) badForm('decide', !text ? 'A decision needs its text.' : 'A decision needs its reason.', input)
      const criteria = Array.isArray(input.criteria) ? input.criteria.map(item => String(item)) : str(input.criteria) ? [str(input.criteria)] : undefined
      const body = await ask(ctx, 'POST', `${build}/decisions`, { text, reason, ...(criteria ? { criteria } : {}), outsideSpec: input.outsideSpec === true }) as { decision: { id: string } }
      return toolResponse({ decision: body.decision.id }, { summary: withPlanNudge(conversationId, 'discovery', `Recorded as ${body.decision.id}.`) })
    }
    case 'amend': {
      const change = str(input.change).toLowerCase()
      if (change !== 'added' && change !== 'changed' && change !== 'retired') badForm('amend', 'An amendment says what it does: added, changed or retired.', input)
      const reason = first(input, ['reason', 'why'])
      if (!reason) badForm('amend', 'An amendment needs its reason.', input)
      const body = await ask(ctx, 'POST', `${build}/amendments`, { change, criterionId: first(input, ['criterion', 'criterionId']) || undefined, text: input.text, kind: input.kind, reason }) as { amendment: { id: string; state: string; criterionId: string }; criteria: unknown }
      const pending = body.amendment.state === 'pending'
      return toolResponse({ amendment: body.amendment.id, state: body.amendment.state, criterion: body.amendment.criterionId, criteria: body.criteria },
        { summary: withPlanNudge(conversationId, 'discovery', pending ? `${body.amendment.id} waits for the person's answer; the criteria stand as they were until then. Go on with what does not depend on it.` : `${body.amendment.id} is applied and written in the Spec with its reason.`) })
    }
    case 'prove': {
      const criterion = first(input, ['criterion', 'criterionId', 'id'])
      if (!criterion) badForm('prove', 'A proof says which criterion it proves.', input)
      const given = input.command ?? input.test ?? input.run
      const artifact = first(input, ['artifact', 'file', 'path']), note = str(input.note)
      const stated = str(input.kind).toLowerCase()
      const kind = stated === 'test' || stated === 'evidence' || stated === 'note' ? stated : given ? 'test' : artifact ? 'evidence' : note ? 'note' : ''
      if (!kind) badForm('prove', 'A proof is a test (a command that must pass), an evidence (a file that shows it) or a note for the person.', input)
      let command: ReturnType<typeof proofCommand>
      if (given !== undefined && given !== null && given !== '') {
        let state: { workspace?: { repositories?: Checkout[] } }
        try { state = await apiCall(ctx, 'GET', `${build}/state`) as typeof state } catch (error) { throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`) }
        command = proofCommand(given, input, state.workspace?.repositories ?? [])
        // It is run by the app, where no hook reads it.
        const folder = state.workspace?.repositories?.find(item => item.id === command?.repositoryId)?.path
        const refused = command && refusedCommand([command.command, ...command.args], folder ? path.resolve(folder, command.cwd ?? '.') : null)
        if (refused) throw new McpToolError('unauthorized', `Rejected: ${refused}`)
      }
      if (kind === 'test' && !command) badForm('prove', 'A test proof needs the command that runs it.', input)
      const body = await ask(ctx, 'POST', `${build}/proofs`, { criterionId: criterion, kind, ...(command ? { command } : {}), ...(artifact ? { artifact } : {}), ...(note ? { note } : {}) }, { timeoutMs: 120_000 })
      if (body.running === true) return STILL_RUNNING('The proof', body)
      return toolResponse({ criterion, proof: body.proof, ...(body.verification ? { verification: body.verification } : {}) }, { summary: withPlanNudge(conversationId, 'progress', `${criterion} has its proof.`) })
    }
    case 'verify': {
      const only = Array.isArray(input.only) ? input.only.map(item => String(item)) : str(input.only) ? [str(input.only)] : undefined
      const body = await ask(ctx, 'POST', `${build}/verify`, { ...(only ? { only } : {}) }, { timeoutMs: 120_000 })
      if (body.running === true) return STILL_RUNNING('The verification', body)
      const verification = body.verification as { status: string; deliverable: boolean; reused?: boolean; scoped?: boolean; counts: Record<string, number>; reason?: string }
      const tail = verification.status === 'passed' ? (verification.scoped ? 'What you asked for passes; a partial run never certifies the whole.' : verification.reused ? 'Nothing changed since it last passed.' : 'It passes on this content.')
        : verification.status === 'failed' ? `${verification.counts.new} ${verification.counts.new === 1 ? 'failure is' : 'failures are'} new: yours to fix.`
        : verification.status === 'environment' ? 'Something is missing on this machine and Specrails could not install it: yours to put right, within your rules.'
        : verification.reason ?? 'It did not complete.'
      const others = [verification.counts.preexisting ? `${verification.counts.preexisting} already failed before your change` : '', verification.counts.flaky ? `${verification.counts.flaky} passed on a re-run` : ''].filter(Boolean)
      const said = `Verification ${verification.status}. ${tail}${others.length ? ` Not yours: ${others.join('; ')}.` : ''}`
      return toolResponse(verification, { summary: verification.status === 'passed' ? withPlanNudge(conversationId, 'progress', said) : verification.status === 'failed' ? withPlanNudge(conversationId, 'discovery', said) : said })
    }
    case 'deliver': {
      const body = await ask(ctx, 'POST', `${build}/deliver`, input.confirmed === true ? { personSaidYes: true } : {}, { timeoutMs: 120_000 })
      if (body.running === true) return STILL_RUNNING('The delivery', body)
      if (body.delivered === true) {
        const published = body.pullRequests as Array<{ prUrl?: string; branch?: string; local?: boolean }> | undefined ?? []
        const urls = published.map(item => item.prUrl).filter(Boolean)
        const local = published.filter(item => item.local).map(item => item.branch)
        // Pushed, but no pull request was opened (the remote does not take them, or its command line tool is missing).
        const pushedOnly = published.filter(item => !item.prUrl && !item.local).map(item => item.branch)
        return toolResponse({ delivered: true, pullRequests: body.pullRequests, ...(body.withOpenFindings ? { withOpenFindings: true } : {}), ...(body.unreviewedChanges ? { unreviewedChanges: true } : {}) },
          { summary: `Delivered${urls.length ? `: ${urls.join(', ')}` : ''}.${local.length ? ` No remote to publish to: the work is committed on ${local.join(', ')}.` : ''}${pushedOnly.length ? ` ${pushedOnly.join(', ')} was pushed, but no pull request was opened: tell the person the branch is ready for one, never that one was opened.` : ''}${body.withOpenFindings ? ' It went out with review findings that still block, in sight of the person.' : ''} If its checks fail later you will be told.` })
      }
      const step = String(body.step)
      const next = step === 'confirmation' ? 'Tell the person it is ready and ask whether to deliver. When they say yes, call deliver again with input { confirmed: true }; they can also deliver it themselves.'
        : body.forPerson === true && step === 'review' ? 'Only the person can let it go out with findings that still block, and not through you: tell them what is still open, and that they either deliver it with the findings in sight from the Spec (in the app or on the phone) or ask you to keep working on it. A yes written here does not deliver it. Then wait.'
        : body.forPerson === true ? 'This one is the person\'s to decide: tell them and wait.'
        : step === 'amendments' ? 'Wait for the person\'s answer; go on with what does not depend on it.'
        : step === 'proofs' ? 'Use prove for each, then call deliver again.'
        : 'Put it right and call deliver again.'
      return toolResponse({ delivered: false, step, reason: body.reason, ...(body.refs ? { refs: body.refs } : {}), ...(body.verification ? { verification: body.verification } : {}), ...(body.findings ? { findings: body.findings } : {}) },
        { summary: step === 'review' || step === 'verification' ? withPlanNudge(conversationId, 'discovery', `Not delivered. Stopped at ${step}: ${String(body.reason)} ${next}`) : `Not delivered. Stopped at ${step}: ${String(body.reason)} ${next}` })
    }
    case 'stop': {
      const reason = first(input, ['reason', 'why', 'text'])
      if (!reason) badForm('stop', 'Stopping needs its reason.', input)
      const rule = first(input, ['rule'])
      const body = await ask(ctx, 'POST', `${build}/stop`, { reason, ...(rule === 'machine' || rule === 'keepTheBar' || rule === 'personOnly' ? { rule } : {}) })
      return toolResponse({ stopped: true, stop: body.stop }, { summary: 'Stopped, with your reason written in the Spec. The work stays in its checkout for the person to take up. End your turn.' })
    }
  }
  throw new Error(`Unknown action: ${String(args.action)}`)
}

async function intentAction(ctx: McpToolContext, base: string, conversationId: string, args: Record<string, unknown>): Promise<unknown> {
  const given = args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input as Record<string, unknown> : undefined
  if (!given) throw new McpToolError('invalid_input', 'intent needs input: { title, problem, outcome, criteria, constraints, outOfScope, openQuestions, repositories, check, step, plan }.')
  const input: Record<string, unknown> = {}
  for (const key of ['title', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions', 'repositories'] as const) if (given[key] !== undefined) input[key] = given[key]
  // `step` makes this Intent one step of the conversation's plan; `plan` names the plan.
  const planned = { ...(given.step !== undefined ? { step: given.step } : {}), ...(given.plan !== undefined ? { plan: given.plan } : {}) }
  const presented = await ask(ctx, 'POST', `${base}/spec-intents`, { ...input, ...(Number.isSafeInteger(given.spec) ? { spec: given.spec } : {}), ...planned, conversationId, by: 'agent' }) as unknown as Standing & { created?: boolean }
  if (given.check !== true) return intentAnswer(presented, presented.created === true, false)
  // The reader is a model call: it gets the time one needs.
  const checked = await ask(ctx, 'POST', `${base}/tickets/${presented.record.id}/record/check`, {}, { timeoutMs: 300_000 }) as unknown as Standing
  return intentAnswer({ ...checked, ...(presented.plan ? { plan: presented.plan } : {}) }, presented.created === true, true)
}

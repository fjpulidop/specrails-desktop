import path from 'path'
import { z } from 'zod'
import { McpApiError, apiCall, requireProject, type McpToolContext } from '../../tools/types'
import { refusedCommand } from '../../../modules/agent-policy'
import { McpToolError, toolResponse } from '../../tools/envelope'
import type { DeliveryAnswer } from '../../../modules/harness/domain/delivery-answer'
import type { ProofInput } from '../../../modules/harness/runtime/build-service'
import { inLine } from '../core/cloud'
import { HOW_TO_BUILD, WORK_WAIT, decided, decisionsOf, deliveryAnswered, deliveryOf, proofsOf, proven, refusalText, stillRunning, verified, type Checkout, type ProvenAnswer, type VerifiedAnswer } from './mission-build'
import { AGREE_DESCRIPTION, HOW_TO_AGREE, agreeAction, specIdOf } from './mission-agree'
import { INTENT_DESCRIPTION, intentAction } from './mission-intent'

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

export const SPEC_ACTIONS = ['intent', 'agree', 'undo', 'spec', 'decide', 'amend', 'prove', 'verify', 'deliver', 'stop'] as const

/**
 * One field carries what an action needs: the catalog every turn resends stays small,
 * and the domain validates every value (server/modules/specs/domain/spec-record.ts).
 */
export const SPEC_FIELDS = {
  input: z.record(z.string(), z.unknown()).optional().describe('intent, agree, undo, deliver, prove, decide, amend, verify, stop: what the action needs'),
}

export const SPEC_DESCRIPTION = INTENT_DESCRIPTION + AGREE_DESCRIPTION
  + 'Building a Spec: it comes whole in the first turn of its build; spec shows it again, with what stands between it and a delivery. '
  + 'deliver ends the work in one call (input: {proofs: [{command, shows: {C1: the name of the test that shows it}}, {criterion, artifact, note?}, {criterion, note}], decisions: [{text, reason, criteria?, outsideSpec?}]}, with only what you have not sent yet). Specrails writes the decisions, runs every proof and the project\'s checks once on the content as it is, has an independent reviewer read that same content against the Spec, and then commits, pushes and opens the pull request itself. A proof that does not pass is not registered: it is kept and runs again with the next deliver, so it is sent again only to change it. It stops at the first thing that is missing and tells you exactly what: put it right and call it again. With the person present it stops before publishing: once they say yes, input: {confirmed: true, words: what they wrote} publishes what they were shown. What the review left without blocking comes in the answer. The Spec is done when deliver says so, not before. You never commit to deliver, push or open a pull request yourself. '
  + 'prove (input: {proofs}, or one alone: {criterion, command? | artifact?, note?}) registers proofs before the end. The command is a line, a list or {command, args, cwd?}, with repository beside it when the Spec works in several; it runs first, and one that does not pass is refused. A criterion for the person to judge takes a note saying where to look. '
  + 'decide (input: {text, reason, criteria?, outsideSpec?}, or {decisions: [...]}) records what you settled and the Spec did not say; outsideSpec true marks a repair outside what the Spec asked for, done because it stood in the way. '
  + 'amend (input: {change: added | changed | retired, criterion?, text?, kind?, shown?, reason, words?}) changes a criterion: with the person present it waits for their answer, and applies at once when words is all they wrote asking for it, copied; alone it applies at once. '
  + 'verify (input: {only?: [criterion or check key]}) runs the checks and the proofs without delivering; deliver does not need it. Every failure comes classified as new (yours), preexisting (it already failed), flaky or environment, and content that already passed is not verified again. Run single tests in your own shell. '
  + 'stop (input: {reason, rule?}) is for when you work alone and need something only a person has: it ends the work without a delivery and says why. rule: machine or keepTheBar when going on would break that rule, else personOnly. '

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

function field(args: Record<string, unknown>): Record<string, unknown> {
  return args.input && typeof args.input === 'object' && !Array.isArray(args.input) ? args.input as Record<string, unknown> : {}
}

/** How each action is sent: shown whenever a call cannot be read. */
const HOW: Record<string, string> = {
  ...HOW_TO_AGREE, ...HOW_TO_BUILD,
  amend: "specrails_mission({ action: 'amend', input: { change: 'changed', criterion: 'C2', text: 'the new wording', reason: 'why' } }) (change: added | changed | retired; added needs text and no criterion; retired needs no text; words: what the person wrote, copied, when they asked for it; spec: its id, when it is not the one you build)",
  stop: "specrails_mission({ action: 'stop', input: { reason: 'what only a person can give, and why nothing else is left to do' } })",
}
/** The form of a call could not be read: the agent's to put right, never a failure of Specrails. */
function badForm(action: string, problem: string, input: Record<string, unknown>): never {
  const sent = Object.keys(input)
  throw new McpToolError('invalid_input', `Rejected: ${problem} Send it like this: ${HOW[action]}. ${sent.length ? `You sent input with: ${sent.join(', ')}.` : 'You sent no input: what the action needs goes inside the field input.'} This is about the form of your call, not a failure of Specrails: correct it and call again.`)
}
const str = (value: unknown): string => typeof value === 'string' ? value.trim() : ''
const first = (input: Record<string, unknown>, keys: readonly string[]): string => { for (const key of keys) { const value = str(input[key]); if (value) return value } return '' }

/** The Spec the calling mission is building, and its checkouts. `orItsOwn`: also one that it defined and that is built by itself. */
async function ownSpec(ctx: McpToolContext, base: string, conversationId: string, orItsOwn: boolean): Promise<{ id: number; repositories: Checkout[] }> {
  try {
    const found = await apiCall(ctx, 'GET', `${base}/conversations/${encodeURIComponent(conversationId)}/spec`) as { id?: unknown; state?: unknown; summary?: { conversationId?: string }; repositories?: Checkout[] }
    if (typeof found.id !== 'number') throw new Error('no id')
    if (found.state === 'intent') throw new McpToolError('conflict', 'Rejected: this mission\'s Spec is still an Intent. It is built once the person agrees to it: when they say so, agree, with their words.')
    if (!orItsOwn && found.summary?.conversationId && found.summary.conversationId !== conversationId) throw new McpToolError('conflict', `Rejected: Spec ${found.id} is built by itself, in a conversation of its own, and not by you. What they ask for of it goes into it with amend, with their words.`)
    return { id: found.id, repositories: found.repositories ?? [] }
  } catch (error) {
    if (error instanceof McpToolError) throw error
    if (error instanceof McpApiError && error.status === 404) throw new McpToolError('not_found', 'Rejected: this mission is not building a Spec.')
    throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`)
  }
}

/** Specrails runs a proof itself, where no hook reads it: what is off limits to the agent is so here. */
function admitProofs(proofs: readonly ProofInput[], repositories: readonly Checkout[]): void {
  for (const { command } of proofs) {
    const folder = command && repositories.find(item => item.id === command.repositoryId)?.path
    const refused = command && refusedCommand([command.command, ...command.args], folder ? path.resolve(folder, command.cwd ?? '.') : null)
    if (refused) throw new McpToolError('unauthorized', `Rejected: ${refused}`)
  }
}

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
  if (args.action === 'intent') return intentAction(ctx, base, conversationId, input, ask)
  if (args.action === 'agree' || args.action === 'undo') return agreeAction(ctx, base, conversationId, args.action, input, ask, problem => badForm(String(args.action), problem, input))
  const theirs = args.action === 'amend' && !!str(input.words), named = theirs ? specIdOf(input.spec) : undefined
  const { id, repositories } = named === undefined ? await ownSpec(ctx, base, conversationId, theirs || args.action === 'spec') : { id: named, repositories: [] }
  const build = `${base}/tickets/${id}/build`
  const refuse = (problem: string): never => badForm(String(args.action), problem, input)
  switch (args.action) {
    case 'spec': {
      try { return stateAnswer(await apiCall(ctx, 'GET', `${build}/state`) as StateBody) } catch (error) { throw new McpToolError('provider_unavailable', `${error instanceof Error ? error.message : String(error)} ${SPECRAILS_FAILURE}`) }
    }
    case 'decide': {
      const decisions = decisionsOf(input, refuse)
      return decided(await ask(ctx, 'POST', `${build}/decisions`, { decisions }) as { decisions: Array<{ id: string }> })
    }
    case 'amend': {
      const change = str(input.change).toLowerCase()
      if (change !== 'added' && change !== 'changed' && change !== 'retired') badForm('amend', 'An amendment says what it does: added, changed or retired.', input)
      const reason = first(input, ['reason', 'why'])
      if (!reason) badForm('amend', 'An amendment needs its reason.', input)
      const words = str(input.words), shown = str(input.shown)
      const body = await ask(ctx, 'POST', `${build}/amendments`, { change, criterionId: first(input, ['criterion', 'criterionId']) || undefined, text: input.text, kind: input.kind, ...(shown ? { shown } : {}), reason, ...(words ? { words } : {}) }) as { amendment: { id: string; state: string; criterionId: string }; criteria: unknown; spec: { state: string; conversationId?: string } }
      const pending = body.amendment.state === 'pending', isElsewhere = !!body.spec.conversationId && body.spec.conversationId !== conversationId
      const next = !isElsewhere ? '' : body.spec.state === 'building' ? ` Spec ${id} is built by itself: it is not delivered without it.` : body.spec.state === 'delivered' ? ` Nobody is at Spec ${id} now. Tell the one who built it what changed, with specrails_missions(send) to mission:${body.spec.conversationId}: it does it and delivers it again.` : ` Nobody builds Spec ${id} now: they start it again from its card.`
      return toolResponse({ amendment: body.amendment.id, state: body.amendment.state, criterion: body.amendment.criterionId, criteria: body.criteria },
        { summary: pending ? `${body.amendment.id} waits for the person's answer; the criteria stand as they were until then. Go on with what does not depend on it.` : `${body.amendment.id} is applied and written in the Spec with its reason.${next}` })
    }
    case 'prove': {
      const proofs = proofsOf(input, repositories, refuse)
      admitProofs(proofs, repositories)
      const body = await ask(ctx, 'POST', `${build}/proofs`, { proofs, waitMs: WORK_WAIT.waitMs }, WORK_WAIT)
      if (body.running === true) return stillRunning(proofs.length === 1 ? 'The proof' : 'The run of the proofs', body)
      const answer = body as unknown as ProvenAnswer
      if (!answer.proven.length) throw new McpToolError('conflict', `Rejected: ${refusalText(answer)}`)
      return proven(answer)
    }
    case 'verify': {
      const only = Array.isArray(input.only) ? input.only.map(item => String(item)) : str(input.only) ? [str(input.only)] : undefined
      const body = await ask(ctx, 'POST', `${build}/verify`, { ...(only ? { only } : {}), waitMs: WORK_WAIT.waitMs }, WORK_WAIT)
      return body.running === true ? stillRunning('The verification', body) : verified(body.verification as VerifiedAnswer)
    }
    case 'deliver': {
      const asked = deliveryOf(input, repositories, refuse)
      admitProofs(asked.proofs ?? [], repositories)
      const body = await ask(ctx, 'POST', `${build}/deliver`, { ...asked, waitMs: WORK_WAIT.waitMs }, WORK_WAIT)
      return body.running === true ? stillRunning('The delivery', body) : deliveryAnswered(body as unknown as DeliveryAnswer)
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

import { z } from 'zod'
import { McpApiError, apiCall, requireProject, type McpToolContext } from '../../tools/types'
import { McpToolError, toolResponse } from '../../tools/envelope'

/**
 * Not registered on the mission tool yet: the catalog an agent is sent every turn is at
 * its size limit. These actions take the place of the delegated-step actions when the
 * conversation moves to the new way of building; until then they are reached only by tests.
 *
 * The harness tools of the first-party `specrails_mission`: what the agent of a
 * mission asks Specrails for while it defines a Spec and while it builds it. Every
 * action acts on the calling mission's own Spec (the conversation comes from the
 * agent's capability), and every answer is one of three:
 *
 * - done;
 * - rejected: something the agent can put right, named exactly;
 * - a failure of Specrails: not the work's fault. Retry once, then say so and stop.
 */

export const SPEC_ACTIONS = ['intent'] as const

/**
 * One field carries the whole Intent: the catalog every turn resends stays small, and
 * the domain validates every value (server/modules/specs/domain/spec-record.ts).
 */
export const SPEC_FIELDS = {
  intent: z.record(z.string(), z.unknown()).optional().describe('intent: title, problem, outcome, criteria [{id?, text, kind}], constraints, outOfScope, openQuestions [{question, answer?, delegated?}], check'),
}

export const SPEC_DESCRIPTION = 'Defining a Spec: intent (intent: {title, problem, outcome, criteria [{id?, text, kind: checkable | judgement}], constraints, outOfScope, openQuestions [{question, answer?, delegated?}], check}) presents the Intent to the person, or corrects it: send only what changes, and criteria always as the whole list (an id keeps that criterion). It says what and why, never how. A criterion is something one can look at and answer yes or no; kind judgement is one only the person can judge. Your wording of a criterion waits for the person to accept it. The answer lists what is still missing; with check true a fresh reader, who sees nothing but the Intent, marks what cannot be observed, what no criterion covers and what it would have to guess. Saving the Intent as a Spec is the person\'s act, not yours. '

const SPECRAILS_FAILURE = 'This is a failure of Specrails, not of your work. Try once more; if it fails again, tell the person and stop. Do not work around it.'

function scope(ctx: McpToolContext): { projectId: string; conversationId: string } {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new McpToolError('unauthorized', 'This action is for the agent of a mission, in its own turn.')
  return { projectId: requireProject(ctx, undefined).project.id, conversationId: ctx.originConversationId }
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
    const details = Array.isArray(data.details) ? ' ' + data.details.filter((item): item is string => typeof item === 'string').join(' ') : ''
    throw new McpToolError(error.status === 404 ? 'not_found' : 'conflict', `Rejected: ${detail}${details}`)
  }
}

interface Standing {
  record: { id: number; state: string; title: string; criteria: Array<{ id: string; text: string; kind: string; accepted: boolean; retiredBy?: string }> }
  missing?: string[]
  marks?: Array<{ id: string; about: string; criterionId?: string; text: string; suggestion?: string }>
  read?: boolean
}

function intentAnswer(standing: Standing, created: boolean, checked: boolean) {
  const { record } = standing
  const missing = standing.missing ?? [], marks = standing.marks ?? []
  const data = {
    spec: record.id, state: record.state,
    criteria: record.criteria.filter(item => !item.retiredBy).map(item => ({ id: item.id, text: item.text, kind: item.kind, accepted: item.accepted })),
    missing, marks: marks.map(mark => ({ id: mark.id, about: mark.about, ...(mark.criterionId ? { criterion: mark.criterionId } : {}), text: mark.text, ...(mark.suggestion ? { suggestion: mark.suggestion } : {}) })),
  }
  const parts = [created ? `The Intent is in front of the person as Spec ${record.id}, not saved yet.` : `The Intent (Spec ${record.id}) was corrected.`]
  if (missing.length) parts.push(`Still missing: ${missing.join(' ')}`)
  if (marks.length) parts.push(`The reader marked ${marks.map(mark => mark.id).join(', ')}: help the person resolve each one, or the person can dismiss it.`)
  else if (checked && standing.read) parts.push('The reader left no mark.')
  if (!missing.length && !marks.length) parts.push('Nothing is missing. Saving it as a Spec is the person\'s act.')
  return toolResponse(data, { summary: parts.join(' ') })
}

export async function specAction(ctx: McpToolContext, args: Record<string, unknown>): Promise<unknown> {
  const { projectId, conversationId } = scope(ctx)
  const base = `/projects/${encodeURIComponent(projectId)}`
  if (args.action !== 'intent') throw new Error(`Unknown action: ${String(args.action)}`)
  const given = args.intent && typeof args.intent === 'object' && !Array.isArray(args.intent) ? args.intent as Record<string, unknown> : undefined
  if (!given) throw new McpToolError('invalid_input', 'intent needs the Intent: { title, problem, outcome, criteria, constraints, outOfScope, openQuestions, check }.')
  const input: Record<string, unknown> = {}
  for (const key of ['title', 'problem', 'outcome', 'criteria', 'constraints', 'outOfScope', 'openQuestions'] as const) if (given[key] !== undefined) input[key] = given[key]
  const presented = await ask(ctx, 'POST', `${base}/spec-intents`, { ...input, conversationId, by: 'agent' }) as unknown as Standing & { created?: boolean }
  if (given.check !== true) return intentAnswer(presented, presented.created === true, false)
  // The reader is a model call: it gets the time one needs.
  const checked = await ask(ctx, 'POST', `${base}/tickets/${presented.record.id}/record/check`, {}, { timeoutMs: 300_000 }) as unknown as Standing
  return intentAnswer(checked, presented.created === true, true)
}

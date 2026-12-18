import { z } from 'zod'
import type { McpToolContext } from '../../tools/types'
import { requireProject } from '../../tools/types'
import { McpToolError, toolResponse } from '../../tools/envelope'
import { activeFlowWorkspace } from '../../tools/background'
import { DelegationError, HOST_STEP_ROLES, PRE_HAND_OFF_ROLE, SPEC_SYNC_ROLE, parseStrategy, type DelegatedStep, type DelegationService } from '../../../modules/delegation'
import { formatRef, parseRef } from '../core/refs'

/**
 * Delegated plan steps on the first-party `specrails_mission` tool
 * (server/modules/delegation): the in-app orchestrator hands a step of its plan
 * to Specrails, which runs it in its own worktree, verifies it and integrates it
 * back into the Intent's working tree. Every action acts on the calling mission's
 * own steps (the conversation comes from the agent's capability).
 */

export const STEP_ACTIONS = ['step_delegate', 'step_get', 'step_integrate', 'step_retry', 'step_stop'] as const

/**
 * The essentials are top-level; the rest rides `options` (the v2 convention for
 * rare fields), which keeps the catalog every turn resends small. The domain
 * validates every value (server/modules/delegation/domain.ts).
 */
export const STEP_FIELDS = {
  step: z.string().optional().describe('step_delegate: the plan step it carries out (as your plan names it)'),
  brief: z.string().optional().describe('step_delegate: the complete, self-contained task: goal, constraints, the checks to run, what to return'),
  ref: z.string().optional().describe('step_get / step_integrate / step_retry / step_stop: the step ref (step:<project>/<id>); step_get without ref lists this mission\'s steps'),
  options: z.record(z.string(), z.unknown()).optional().describe(
    'step_delegate: role (builder default | verifier | runner: never edit | preflight: the hand-off checks on your work as it is, no step or brief), files (relative paths it owns), verify ("verifier" default | "configured" | [commands]), budgetUsd (default: the project run cap), needs ([step refs] integrated first), integrate (auto default | manual). ' +
    'step_integrate: strategy (auto default: clean only | theirs | markers). step_retry: budgetUsd (continues a step held on its budget).'),
}

export const STEP_DESCRIPTION = 'Delegated steps (inside your active Intent): step_delegate (step, brief, options: role, files, verify, budgetUsd, needs, integrate) runs one self-contained step of your plan in its own worktree, verifies it and integrates it back into your worktree; it returns step:<project>/<id>, which you wait on with specrails_wait (settled when integrated, in conflicts, failed, stopped or held on its budget). step_get (ref; none lists your steps), step_integrate (ref, options.strategy), step_retry (ref, options.budgetUsd), step_stop (ref). '

interface Scope { service: DelegationService; slug: string; conversationId: string; projectId: string }

function scope(ctx: McpToolContext): Scope {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new McpToolError('unauthorized', 'Delegated steps are for an in-app mission turn (its own Intent).')
  const project = requireProject(ctx, undefined)
  if (!project.delegation) throw new McpToolError('provider_unavailable', 'Delegated steps are not available in this project.')
  return { service: project.delegation, slug: project.project.slug, conversationId: ctx.originConversationId, projectId: project.project.id }
}

function stepIdOf(raw: unknown, slug: string): string {
  if (typeof raw !== 'string' || !raw.trim()) throw new McpToolError('invalid_input', 'ref is required: the step ref step:<project>/<id>.')
  const parsed = parseRef(raw)
  if (parsed && parsed.kind !== 'step') throw new McpToolError('invalid_input', `${raw} is not a step ref (step:<project>/<id>).`)
  if (parsed?.project && parsed.project !== slug) throw new McpToolError('invalid_input', `${raw} belongs to another project.`)
  return parsed?.id ?? raw.trim()
}

/** The calling mission's own step (another mission's is not found). */
function ownStep(s: Scope, raw: unknown): DelegatedStep {
  const step = s.service.find(stepIdOf(raw, s.slug))
  if (!step || step.conversationId !== s.conversationId) throw new McpToolError('not_found', `No delegated step ${String(raw)} in this mission.`)
  return step
}

function shape(s: Scope, step: DelegatedStep) {
  const view = s.service.view(step)
  const { id: _id, parent: _parent, needs, runId, ...rest } = view
  return {
    ref: formatRef('step', step.id, s.slug),
    ...rest,
    needs: needs.map((need) => formatRef('step', need, s.slug)),
    ...(runId ? { run: formatRef('run', runId, s.slug) } : {}),
  }
}

function summaryOf(s: Scope, step: DelegatedStep): string {
  const view = s.service.view(step)
  const ref = formatRef('step', step.id, s.slug)
  const what = `Step ${ref} "${step.planStep}" is ${step.state.replace('_', ' ')}`
  if (step.state === 'conflicts') return `${what}: ${view.integration?.conflicts?.join(', ') ?? 'overlapping changes'} conflict with your worktree; nothing was applied. step_integrate with strategy theirs or markers, or step_retry on your current work.`
  if (step.state === 'integrated') return `${what} (${view.integration?.outcome ?? 'clean'}; ${view.integration?.files.length ?? 0} file(s) changed in your worktree).`
  if (step.state === 'failed') return `${what}: ${view.error?.message ?? 'see the run'}${view.error && !view.error.spent ? ' Nothing was spent.' : ''}${step.branch ? ` The branch ${step.branch} keeps its work.` : ''} step_retry when the cause is fixed.`
  if (step.state === 'budget_exhausted') return `${what}: its run holds. step_retry with a larger budgetUsd continues it, or step_stop.`
  return view.next ? `${what}; it ${view.next}. Wait on it with specrails_wait(refs: ["${ref}"]).` : `${what}.`
}

function fail(error: unknown): never {
  if (error instanceof DelegationError) {
    const code = error.status === 404 ? 'not_found' : error.status === 400 ? 'invalid_input' : 'conflict'
    throw new McpToolError(code, `${error.code}: ${error.message}`)
  }
  throw error
}

const needIds = (raw: unknown, slug: string): string[] | undefined => Array.isArray(raw) ? raw.map((need) => stepIdOf(need, slug)) : undefined

export async function stepAction(ctx: McpToolContext, raw: Record<string, unknown>): Promise<unknown> {
  const s = scope(ctx)
  const options = raw.options && typeof raw.options === 'object' && !Array.isArray(raw.options) ? raw.options as Record<string, unknown> : {}
  const args = { ...options, ...raw }
  try {
    switch (args.action) {
      case 'step_delegate': {
        const workspace = activeFlowWorkspace(requireProject(ctx, undefined), s.conversationId)
        if (!workspace) throw new McpToolError('conflict', 'parent_not_active: delegated steps run from your active Intent session; this mission has none.')
        // Roles Specrails runs itself: "preflight" (the checks the hand-off runs, on the work as it is) and
        // "scribe" (a spec sync). One at a time; the answer carries what it found, so the agent can act on it.
        if (args.role === PRE_HAND_OFF_ROLE || args.role === SPEC_SYNC_ROLE) {
          const sync = requireProject(ctx, undefined).specSync
          if (!sync) throw new McpToolError('conflict', 'feature_unavailable: this project cannot run a pre-hand-off or keep a spec in sync.')
          const answer = args.role === PRE_HAND_OFF_ROLE ? await sync.check(workspace.flowId) : await sync.sync(workspace.flowId)
          const id = answer.step ? answer.step.split('/').pop()! : null
          const open = id ? s.service.list({ conversationId: s.conversationId }).find((candidate) => candidate.id === id) : undefined
          if (!open) throw new McpToolError('conflict', `not_started: ${answer.started ? 'unknown' : answer.reason}`)
          return toolResponse(shape(s, open), { summary: answer.started ? `${summaryOf(s, open)}` : `One is already open: ${summaryOf(s, open)}` })
        }
        const step = await s.service.delegate({ kind: 'intent', flowId: workspace.flowId }, {
          step: args.step, brief: args.brief, role: args.role, files: args.files, verify: args.verify, budgetUsd: args.budgetUsd,
          needs: needIds(args.needs, s.slug), integrate: args.integrate,
        })
        return toolResponse(shape(s, step), { summary: `${summaryOf(s, step)}` })
      }
      case 'step_get': {
        if (args.ref === undefined) {
          const steps = s.service.list({ conversationId: s.conversationId })
          const open = steps.filter((step) => !s.service.view(step).settled).length
          return toolResponse({ steps: steps.map((step) => shape(s, step)) }, { summary: `${steps.length} delegated step(s) in this mission, ${open} still open.` })
        }
        const step = ownStep(s, args.ref)
        // A settled pre-hand-off or spec sync: what it found (failing checks, what the spec still misses), to act on.
        if (HOST_STEP_ROLES.has(step.role) && s.service.view(step).settled && step.parent.kind === 'intent') {
          const notes = await requireProject(ctx, undefined).specSync?.notes(step.parent.flowId).catch(() => null) ?? null
          if (notes) return toolResponse({ ...shape(s, step), notes }, { summary: `${summaryOf(s, step)} ${notes}` })
        }
        return toolResponse(shape(s, step), { summary: summaryOf(s, step) })
      }
      case 'step_integrate': {
        const step = await s.service.integrate(ownStep(s, args.ref).id, parseStrategy(args.strategy))
        return toolResponse(shape(s, step), { summary: summaryOf(s, step) })
      }
      case 'step_retry': {
        const step = await s.service.retry(ownStep(s, args.ref).id, { budgetUsd: typeof args.budgetUsd === 'number' ? args.budgetUsd : null })
        return toolResponse(shape(s, step), { summary: summaryOf(s, step) })
      }
      case 'step_stop': {
        const step = await s.service.stop(ownStep(s, args.ref).id)
        return toolResponse(shape(s, step), { summary: summaryOf(s, step) })
      }
    }
  } catch (error) {
    fail(error)
  }
  throw new McpToolError('invalid_input', `Unknown action: ${String(args.action)}`)
}

/** Acting on its own Intent's steps (integrate into its worktree, stop them) is the grant entering Intent gave. */
export function stepTierException(ctx: McpToolContext, args: Record<string, unknown>): boolean {
  if (args.action !== 'step_integrate' && args.action !== 'step_stop') return false
  try { return activeFlowWorkspace(requireProject(ctx, undefined), ctx.originConversationId) !== null } catch { return false }
}

import { z } from 'zod'
import type { McpToolContext, McpToolSpec } from '../../tools/types'
import { getAgentChatManager } from '../../../modules/missions/runtime/agent-chat-registry'
import { donePlanSteps, ownMissionPlan, planOfAction, publishMissionPlan } from '../../../modules/missions/runtime/mission-plan'
import { toolResponse, type EnvelopeMeta } from '../../tools/envelope'
import { SPEC_ACTIONS, SPEC_DESCRIPTION, SPEC_FIELDS, specAction } from './mission-spec'

/** What only a mission whose sub-agents Specrails launches can do; the agent of any other has a tool of its own for them. */
const SUBAGENTS = {
  actions: ['subagent_start', 'subagent_wait', 'subagent_list', 'subagent_stop'] as const,
  description: 'Specrails launches your sub-agents: subagent_start (description, instructions, optional contextTurns) delegates a task to a sub-agent on the configured provider; subagent_wait returns finished results (results you never wait for arrive later as a message); subagent_list shows them; subagent_stop stops them.',
  brief: 'Your sub-agents, that Specrails launches: subagent_start (ai-spawn), subagent_wait, subagent_list, subagent_stop. ',
  fields: {
    description: z.string().min(1).max(200).optional().describe('subagent_start: a short name for the task, shown to the user'),
    instructions: z.string().min(1).max(64 * 1024).optional().describe('subagent_start: the complete, self-contained task for the sub-agent'),
    agentType: z.string().min(1).max(100).optional().describe('subagent_start: optional label for the kind of work (e.g. "review")'),
    contextTurns: z.number().int().min(0).max(10).optional().describe('subagent_start: how many recent turns of this conversation to hand over'),
    subagentIds: z.array(z.string().min(1).max(200)).max(50).optional().describe('subagent_wait / subagent_stop: limit to these sub-agents (default: all of this mission)'),
    timeoutSeconds: z.number().int().min(0).max(300).optional().describe('subagent_wait: how long to wait (default 60, max 300); call again to keep waiting'),
  },
  briefFields: {
    description: 'subagent_start: task name shown to the user',
    instructions: 'subagent_start: the self-contained task',
    agentType: 'subagent_start: kind of work',
    contextTurns: 'subagent_start: recent turns to hand over',
    subagentIds: 'subagent_wait/stop: these sub-agents (default all)',
    timeoutSeconds: 'subagent_wait: default 60, max 300',
  },
}

/** `delegates`: Specrails launches the sub-agents of this mission. Anywhere else what is for them is refused, so it is not offered. */
export function missionTools({ delegates = false }: { delegates?: boolean } = {}): McpToolSpec[] {
  return [{
    name: 'specrails_mission',
    title: 'Your mission',
    description: 'First-party mission only. plan shows your plan in your mission: its steps once, short (steps: ["...", "..."]), and then only where you are (now: 3, the ones before it are done; one past the last, all are), beside another call. For several at once, or one that is blocked, send the steps with their status ([{content, status: pending | in_progress | completed | blocked}]). Prefix each helper\'s description with its step marker ([step N] or [<id>]). ' +
      'Acknowledge authenticated user updates received during the current running turn. For MCP mission_user_updates, read every block, replan, and acknowledge_updates with the exact latest revision in a separate call before invoking other tools. For native user messages carrying queueId, acknowledge_inputs with those inputIds after reading them (idempotent; the turn\'s own input is marked read automatically); this records a read receipt and does not release the MCP revision gate. Does not execute, retry or undo any action and cannot change permissions, provider or project pin. ' +
      SPEC_DESCRIPTION +
      (delegates ? SUBAGENTS.description : ''),
    brief: {
      description: 'First-party mission only. While you build: plan(steps) once, then plan(now), where you are in it. acknowledge_updates(revision): after reading mission_user_updates, alone, first. acknowledge_inputs(inputIds): read receipt for queueId messages. ' + (delegates ? SUBAGENTS.brief : '') + 'Your Spec, all with input: intent (define it: its fields are in your instructions), agree and undo (their yes, with their words), spec (what is left), review (somebody reads the work while you try it: its proofs and decisions), deliver (ends the work: what is new of those), prove, decide, amend, verify, stop.',
      fields: {
        steps: 'plan: its steps, once',
        now: 'the step of your plan you are at: with plan, or beside any other action',
        input: 'intent: as in your instructions. The others: specrails_system(help, options.describe:"specrails_mission")',
        title: 'plan: name',
        ...(delegates ? SUBAGENTS.briefFields : {}),
        revision: 'acknowledge_updates: exact latest delivered revision; never guess',
        inputIds: 'acknowledge_inputs: queueId values you have read',
      },
    },
    summarize: (action, _args, data) => action === 'subagent_wait' ? subagentWaitSummary(data) : action === 'subagent_list' ? subagentListSummary(data) : undefined,
    // Delegation is gated by the project's "Allow sub-agents" / "Run sub-agents with" settings, like native sub-agents.
    // Starting a sub-agent spawns a paid provider run, so it needs the AI-spawn tier;
    // acknowledging, waiting, listing and stopping its own sub-agents stay read.
    // The harness actions (intent, agree, undo, spec, decide, amend, prove, review, verify, deliver, stop) act only on the
    // mission's own Spec and carry their own rules: what each refuses does not depend on live or alone, and what is the
    // person's to say needs the words they wrote, which its route looks for.
    tier: (args) => args.action === 'subagent_start' ? 'ai-spawn' : 'read',
    inputSchema: {
      action: z.enum(['plan', 'acknowledge_updates', 'acknowledge_inputs', ...(delegates ? SUBAGENTS.actions : []), ...SPEC_ACTIONS]),
      title: z.string().max(200).optional().describe('plan: a short name for the plan'),
      steps: z.array(z.union([z.string().min(1).max(400), z.object({
        id: z.string().min(1).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}_.:-]*$/u).optional(),
        content: z.string().min(1).max(400),
        status: z.enum(['pending', 'in_progress', 'completed', 'blocked']).optional(),
      })])).max(40).optional().describe('plan: every step, in order'),
      now: z.number().int().min(1).max(41).optional().describe('the step of your plan you are at, with plan or beside any other action; the ones before it are done, and one past the last says that all are'),
      ...(delegates ? SUBAGENTS.fields : {}),
      revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional().describe('Required for acknowledge_updates: exact latest revision delivered in mission_user_updates. Never guess; an older acknowledgement cannot release newer messages.'),
      inputIds: z.array(z.string().min(1).max(200)).min(1).max(50).optional().describe('Required for acknowledge_inputs: exact queueId values of native user messages you have read in this invocation.'),
      ...SPEC_FIELDS,
    },
    handler: (ctx, args) => {
      if (args.action !== 'plan' && typeof args.now === 'number') movePlan(ctx, args.now)
      // Delegation actions are async; the acknowledge actions stay synchronous (callers rely on sync throws).
      if (typeof args.action === 'string' && args.action.startsWith('subagent_')) return delegationAction(ctx, args)
      if ((SPEC_ACTIONS as readonly string[]).includes(String(args.action))) return specAction(ctx, args)
      if (args.action === 'plan') return Promise.resolve().then(() => {
        const published = publishOwnMissionPlan(ctx, args)
        return toolResponse(published.data, { summary: published.summary })
      })
      if (args.action === 'acknowledge_inputs') {
        if (!ctx.firstPartyAgent || !ctx.acknowledgeAgentInputsRead) throw new Error('This action requires an active first-party mission turn.')
        return ctx.acknowledgeAgentInputsRead(args.inputIds as string[])
      }
      if (args.action !== 'acknowledge_updates') throw new Error(`Unknown action: ${String(args.action)}`)
      if (!ctx.firstPartyAgent || !ctx.acknowledgeAgentUpdates) throw new Error('This action requires an active first-party mission turn.')
      return ctx.acknowledgeAgentUpdates(args.revision as number)
    },
  }]
}

async function delegationAction(ctx: McpToolContext, args: Record<string, unknown>): Promise<unknown> {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new Error('This action requires an active first-party mission turn.')
  const manager = getAgentChatManager()
  if (!manager) throw new Error('Missions are not available.')
  const conversationId = ctx.originConversationId
  const ids = Array.isArray(args.subagentIds) ? args.subagentIds as string[] : undefined
  switch (args.action) {
    case 'subagent_start': {
      if (typeof args.description !== 'string' || typeof args.instructions !== 'string') throw new Error('subagent_start needs a description and instructions.')
      return manager.delegateSubagent(conversationId, {
        description: args.description, prompt: args.instructions,
        ...(typeof args.agentType === 'string' ? { agentType: args.agentType } : {}),
        ...(typeof args.contextTurns === 'number' ? { contextTurns: args.contextTurns } : {}),
      })
    }
    case 'subagent_wait':
      return manager.waitSubagents(conversationId, ids, (typeof args.timeoutSeconds === 'number' ? args.timeoutSeconds : 60) * 1000)
    case 'subagent_stop':
      return { stopped: await manager.stopSubagents(conversationId, ids) }
    case 'subagent_list':
      return {
        subagents: (manager.sessionState(conversationId)?.subagents ?? [])
          .filter((node) => node.delegated)
          .map((node) => ({ subagentId: node.subagentId, description: node.description, phase: node.phase, provider: node.delegated!.driver, model: node.delegated!.model, result: node.resultSummary })),
      }
  }
  throw new Error(`Unknown action: ${String(args.action)}`)
}

/** The calling mission's own plan, shown in the mission (the conversation comes from the agent's capability). */
function publishOwnMissionPlan(ctx: McpToolContext, args: Record<string, unknown>): { data: { ok: true; step: number | null; of: number; renewalPending?: true }; summary: string } {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new Error('plan is for an in-app agent: it shows the plan in its own mission.')
  const open = ownMissionPlan(ctx.originConversationId), plan = planOfAction(args, open)
  // A delivery ends the plan: who then says that all is done is told so, and has nothing to send again.
  const done = plan || open || args.steps !== undefined ? 0 : donePlanSteps(ctx.originConversationId)
  if (done && Number(args.now) > done) return { data: { ok: true, step: null, of: done }, summary: 'Shown: every step is done.' }
  if (!plan) throw new Error(open && args.steps === undefined ? `now says which step you are at: 1 to ${open.steps.length}, or ${open.steps.length + 1} when all are done.` : 'plan needs its steps first, in order: steps: ["...", "..."].')
  if (!publishMissionPlan(ctx.originConversationId, plan, 'agent')) throw new Error('The plan could not be shown in the mission.')
  const of = plan.steps.length, at = plan.steps.findIndex((step) => step.status === 'in_progress') + 1
  // A session renewal pending at this step boundary: the agent writes its handoff and ends the turn instead.
  const renewal = getAgentChatManager()?.sessionRenewal?.()?.pendingNote(ctx.originConversationId) ?? null
  return { data: { ok: true, step: at || null, of, ...(renewal ? { renewalPending: true as const } : {}) }, summary: `Shown${at ? `: step ${at} of ${of}` : ''}.${renewal ? ` ${renewal}` : ''}` }
}

/** Where the agent is in its plan, said beside another action: that one is what counts, so a step there is not is passed over. */
function movePlan(ctx: McpToolContext, now: number): void {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) return
  const plan = planOfAction({ now }, ownMissionPlan(ctx.originConversationId))
  if (plan) publishMissionPlan(ctx.originConversationId, plan, 'agent')
}

// ── What a sub-agent answer says at a glance ────────────────────────────────

type Row = Record<string, unknown>
const record = (value: unknown): Row => value && typeof value === 'object' && !Array.isArray(value) ? value as Row : {}
const text = (value: unknown): string | null => typeof value === 'string' && value.trim() ? value.trim() : null
const clip = (value: string, max: number): string => value.length > max ? `${value.slice(0, max - 1)}…` : value
const listAt = (data: unknown, key: string): Row[] | null => Array.isArray(data) ? data.map(record) : Array.isArray(record(data)[key]) ? (record(data)[key] as unknown[]).map(record) : null
function namesOf(items: Row[]): string {
  const list = items.map((item) => `${clip(text(item.description) ?? String(item.subagentId ?? 'subagent'), 40)} (${text(item.phase) ?? text(item.status) ?? 'unknown'})`)
  const shown = list.slice(0, 4).join(', ')
  return list.length > 4 ? `${shown} (+${list.length - 4} more)` : shown
}
const counted = (count: number): string => `${count} sub-agent${count === 1 ? '' : 's'}`

function subagentWaitSummary(data: unknown): EnvelopeMeta | undefined {
  const items = listAt(data, 'subagents') ?? listAt(data, 'results')
  if (!items) return undefined
  const pending = items.filter((item) => !['done', 'completed', 'failed', 'stopped', 'canceled'].includes(text(item.phase) ?? text(item.status) ?? '')).length
  return {
    status: record(data).timedOut === true || pending ? 'waiting' : 'settled',
    summary: `${counted(items.length)}${items.length ? `: ${namesOf(items)}` : ''}.${pending ? ` ${pending} still running; wait again.` : ''}`,
  }
}

function subagentListSummary(data: unknown): EnvelopeMeta | undefined {
  const items = listAt(data, 'subagents')
  if (!items) return undefined
  return { summary: items.length ? `${counted(items.length)}: ${namesOf(items)}.` : 'No sub-agents were delegated in this mission.' }
}

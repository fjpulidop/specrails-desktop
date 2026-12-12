import { z } from 'zod'
import type { McpToolContext, McpToolSpec } from '../../tools/types'
import { getAgentChatManager } from '../../../modules/missions/runtime/agent-chat-registry'
import { currentMissionPlan, normalizePlan, publishMissionPlan } from '../../../modules/missions/runtime/mission-plan'
import { toolResponse } from '../../tools/envelope'
import { STEP_ACTIONS, STEP_DESCRIPTION, STEP_FIELDS, stepAction, stepTierException } from './mission-steps'

export function missionTools(): McpToolSpec[] {
  return [{
    name: 'specrails_mission',
    title: 'Your mission',
    description: 'First-party mission only. plan (title, steps [{id?, content, status: pending | in_progress | completed | blocked}]) shows your plan in your own mission: send every step each time; several steps may be in_progress at once; mark a step completed once verified. Start each helper\'s description with its step marker ([step N] or [<id>]) so Specrails shows it on that step. ' +
      'Acknowledge authenticated user updates received during the current running turn. For MCP mission_user_updates, read every block, replan, and acknowledge_updates with the exact latest revision in a separate call before invoking other tools. For native user messages carrying queueId, acknowledge_inputs with those inputIds after reading them (idempotent; the turn\'s own input is marked read automatically); this records a read receipt and does not release the MCP revision gate. Does not execute, retry or undo any action and cannot change permissions, provider or project pin. ' +
      STEP_DESCRIPTION +
      'When the mission says Specrails launches its sub-agents: subagent_start (description, instructions, optional contextTurns) delegates a task to a sub-agent on the configured provider; subagent_wait returns finished results (results you never wait for arrive later as a message); subagent_list shows them; subagent_stop stops them. These actions are refused in missions whose agent launches its own sub-agents.',
    // Delegation is gated by the project's "Allow sub-agents" / "Run sub-agents with" settings, like native sub-agents.
    // Starting a sub-agent spawns a paid provider run, so it needs the AI-spawn tier;
    // acknowledging, waiting, listing and stopping its own sub-agents stay read.
    hintTier: 'read',
    // Delegated steps: delegating or retrying spawns a paid run (AI-spawn); integrating or stopping writes.
    tier: (args) => args.action === 'subagent_start' || args.action === 'step_delegate' || args.action === 'step_retry' ? 'ai-spawn'
      : args.action === 'step_integrate' || args.action === 'step_stop' ? 'write' : 'read',
    tierException: stepTierException,
    inputSchema: {
      action: z.enum(['plan', 'acknowledge_updates', 'acknowledge_inputs', 'subagent_start', 'subagent_wait', 'subagent_list', 'subagent_stop', ...STEP_ACTIONS]),
      title: z.string().max(200).optional().describe('plan: a short name for the plan'),
      steps: z.array(z.object({
        id: z.string().min(1).max(64).regex(/^[\p{L}\p{N}][\p{L}\p{N}_.:-]*$/u).optional().describe('optional stable id (Specrails derives one and keeps it when a step is reworded)'),
        content: z.string().min(1).max(400),
        status: z.enum(['pending', 'in_progress', 'completed', 'blocked']),
      })).max(40).optional().describe('plan: every step, in order, with its status'),
      description: z.string().min(1).max(200).optional().describe('subagent_start: a short name for the task, shown to the user'),
      instructions: z.string().min(1).max(64 * 1024).optional().describe('subagent_start: the complete, self-contained task for the sub-agent'),
      agentType: z.string().min(1).max(100).optional().describe('subagent_start: optional label for the kind of work (e.g. "review")'),
      contextTurns: z.number().int().min(0).max(10).optional().describe('subagent_start: how many recent turns of this conversation to hand over'),
      subagentIds: z.array(z.string().min(1).max(200)).max(50).optional().describe('subagent_wait / subagent_stop: limit to these sub-agents (default: all of this mission)'),
      timeoutSeconds: z.number().int().min(0).max(300).optional().describe('subagent_wait: how long to wait (default 60, max 300); call again to keep waiting'),
      revision: z.number().int().positive().max(Number.MAX_SAFE_INTEGER).optional().describe('Required for acknowledge_updates: exact latest revision delivered in mission_user_updates. Never guess; an older acknowledgement cannot release newer messages.'),
      inputIds: z.array(z.string().min(1).max(200)).min(1).max(50).optional().describe('Required for acknowledge_inputs: exact queueId values of native user messages you have read in this invocation.'),
      ...STEP_FIELDS,
    },
    handler: (ctx, args) => {
      // Delegation actions are async; the acknowledge actions stay synchronous (callers rely on sync throws).
      if (typeof args.action === 'string' && args.action.startsWith('subagent_')) return delegationAction(ctx, args)
      if (typeof args.action === 'string' && args.action.startsWith('step_')) return stepAction(ctx, args)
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

/**
 * The calling mission's own plan, shown in the mission (the conversation comes
 * from the agent's capability).
 */
export function publishOwnMissionPlan(ctx: McpToolContext, args: Record<string, unknown>): { data: { ok: true; steps: number; completed: number; renewalPending?: true }; summary: string } {
  if (!ctx.firstPartyAgent || !ctx.originConversationId) throw new Error('plan is for an in-app agent: it shows the plan in its own mission.')
  const plan = normalizePlan({ title: args.title, steps: args.steps })
  if (!plan) throw new Error('plan needs steps: [{ id?, content, status: pending | in_progress | completed | blocked }].')
  // Before publishing: how many steps this call closes at once (the person saw them jump).
  const before = currentMissionPlan(ctx.originConversationId)
  const closedAtOnce = before
    ? plan.steps.filter((step) => step.status === 'completed' && before.steps.some((prior) => prior.content.toLowerCase() === step.content.toLowerCase() && prior.status !== 'completed')).length
    : 0
  if (!publishMissionPlan(ctx.originConversationId, plan, 'agent')) throw new Error('The plan could not be shown in the mission.')
  const doneCount = plan.steps.filter((step) => step.status === 'completed').length
  const active = plan.steps.filter((step) => step.status === 'in_progress')
  const next = plan.steps.find((step) => step.status === 'pending')
  const pace = closedAtOnce > 1
    ? ` ${closedAtOnce} steps closed in one call: the person saw them jump. Call plan as each step starts (in_progress) and as soon as it is verified (completed), even for quick steps.`
    : ''
  const quote = (text: string) => `"${text}"`
  const nextHint = active.length
    ? ` In progress: ${active.slice(0, 4).map((step) => quote(step.content)).join(', ')}: mark each completed once verified; mark the last step completed before your final reply.`
    : next
      ? ` Next: mark ${quote(next.content)} in_progress right before its first tool call, and completed once verified; mark the last step completed before your final reply.`
      : ''
  // A session renewal pending at this step boundary: the agent writes its handoff and ends the turn instead.
  const renewal = getAgentChatManager()?.sessionRenewal?.()?.pendingNote(ctx.originConversationId) ?? null
  if (renewal) return { data: { ok: true, steps: plan.steps.length, completed: doneCount, renewalPending: true }, summary: `Plan shown in the mission: ${doneCount}/${plan.steps.length} done. ${renewal}` }
  return { data: { ok: true, steps: plan.steps.length, completed: doneCount }, summary: `Plan shown in the mission: ${doneCount}/${plan.steps.length} done.${pace}${nextHint}` }
}

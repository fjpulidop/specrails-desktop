/**
 * `specrails_mission(intent)`: the agent of a mission presents what it is defining with the person, one Intent or the
 * steps of a plan, and is told how it stands. What it may send and what it is told are the harness's
 * (`harness/domain/intent-input.ts`, `harness/domain/intent-answer.ts`): here both are only carried.
 */
import { intentAnswer, type AnsweredIntent, type AnsweredRefusal, type AnsweredRest, type NotBuildable } from '../../../modules/harness/domain/intent-answer'
import { INTENT_FORM } from '../../../modules/missions/runtime/agent-operator-prompt'
import { McpToolError, toolResponse } from '../../tools/envelope'
import type { McpToolContext } from '../../tools/types'

/** Asks Specrails. What it refuses comes back as a reason the agent can put right. */
export type AskSpecrails = (ctx: McpToolContext, method: 'POST' | 'PUT', path: string, body: unknown, options?: { timeoutMs?: number }) => Promise<Record<string, unknown>>

export const INTENT_DESCRIPTION = `Defining a Spec: intent presents the Intent to the person, or corrects it, and has it read. ${INTENT_FORM}\n`

/** It is read inside the call for as long as `CALL_WAITS_MS`, and storing it comes on top. */
const WAITS_MS = 90_000

interface Presented {
  intents: AnsweredIntent[]
  refused: AnsweredRefusal[]
  rest?: AnsweredRest
  plan?: { name: string; members: unknown[] }
  notBuildable?: NotBuildable
}

export async function intentAction(ctx: McpToolContext, base: string, conversationId: string, input: Record<string, unknown>, ask: AskSpecrails): Promise<unknown> {
  if (!Object.keys(input).length) throw new McpToolError('invalid_input', `The Intent goes inside the field input. ${INTENT_FORM}`)
  const { intents, refused, plan, notBuildable, rest } = await ask(ctx, 'POST', `${base}/spec-intents`, { ...input, conversationId, by: 'agent' }, { timeoutMs: WAITS_MS }) as unknown as Presented
  return toolResponse({ specs: intents.map(({ id, step }) => ({ spec: id, ...(step ? { step } : {}) })) }, { summary: intentAnswer(intents, plan && { name: plan.name, steps: plan.members.length }, refused, notBuildable, rest) })
}

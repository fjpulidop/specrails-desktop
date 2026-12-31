/** What only the person does to a Spec, and what the agent of their mission does instead when they told it so. */
import { V2ToolError } from './envelope'
import type { V2CallContext } from './registry'

/** By operation of `specrails_specs(record)`: the action of `specrails_mission` that passes on what they wrote. Agreeing also reads first what nobody could read. */
const IN_THEIR_WORDS: Readonly<Record<string, string>> = {
  agree: 'agree', agree_chain: 'agree', save: 'agree', accept: 'agree', check: 'agree', auto_check: 'agree', start: 'agree', launch_chain: 'agree',
  undo: 'undo', undo_chain: 'undo', edit: 'intent', item: 'intent', answer_mark: 'intent', dismiss: 'intent', decide: 'decide', filled_in: 'decide', amend: 'amend', answer: 'amend', deliver: 'deliver',
}

export function personOnly(ctx: V2CallContext, operation = ''): void {
  if (ctx.firstPartyAgent !== true) return
  const action = Object.hasOwn(IN_THEIR_WORDS, operation) ? IN_THEIR_WORDS[operation] : undefined
  throw new V2ToolError('unauthorized', [ctx.v2.t('specs.error.person_only'), ...(action ? [ctx.v2.t('specs.error.in_their_words', { action: `specrails_mission(${action})` })] : [])].join(' '))
}

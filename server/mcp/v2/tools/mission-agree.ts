/**
 * `specrails_mission(agree)` and `(undo)`: the person said yes to what their mission defined, or takes it back, and its
 * agent passes that on with the words they wrote. Whether they are theirs, and about this, is for Specrails to find out
 * (`server/person-words.ts`): here the call is read, and what came of it is put in words for the agent.
 */
import type { AgreeOutcome } from '../../../modules/harness/runtime/agree-service'
import type { Agreeable } from '../../../modules/harness/runtime/agreements-of-mission'
import type { SpecRecord } from '../../../modules/specs/domain/spec-record'
import { apiCall, type McpToolContext } from '../../tools/types'
import { McpToolError, toolResponse } from '../../tools/envelope'
import type { Refuse } from './mission-build'
import type { AskSpecrails } from './mission-intent'

export const HOW_TO_AGREE = {
  agree: "specrails_mission({ action: 'agree', input: { words: 'all they wrote, copied', then: 'live' } }) (then: live builds it here with them, alone leaves it to be built by itself, save only saves it; spec: its id, when there are several)",
  undo: "specrails_mission({ action: 'undo', input: { words: 'all they wrote, copied' } }) (spec: its id, when it is not the last thing they agreed to)",
} as const
export const AGREE_DESCRIPTION = 'agree (input: {words, then: live | alone | save, spec?}) passes on that the person said yes to the Intent, or to the whole plan, with all they wrote, copied: it is saved as it is and, with live or alone, its building starts (of a plan, live starts the first Spec here and the others follow by themselves). undo (input: {words, spec?}) takes that back while nothing was built, when they say so. '

/** What is left to be read of it is read inside the call, and a checkout is cut for each repository. */
const WAITS = { timeoutMs: 300_000 }
type Item = { spec: number } | { chain: string }
const pathOf = (item: Item): string => 'spec' in item ? `tickets/${item.spec}/record` : `spec-chains/${encodeURIComponent(item.chain)}`
const named = (item: Item & { title?: string }): string => 'spec' in item ? `Spec ${item.spec}` : `the plan${item.title ? ` "${item.title}"` : ''}`
export const specIdOf = (value: unknown): number | undefined => { const id = typeof value === 'string' ? Number(value.replace(/^#/, '')) : value; return Number.isSafeInteger(id) && Number(id) > 0 ? Number(id) : undefined }

export async function agreeAction(ctx: McpToolContext, base: string, conversationId: string, action: 'agree' | 'undo', input: Record<string, unknown>, ask: AskSpecrails, refuse: Refuse): Promise<unknown> {
  const words = typeof input.words === 'string' ? input.words.trim() : '', then = typeof input.then === 'string' ? input.then.trim().toLowerCase() : ''
  if (!words) refuse('It takes the words of the person, copied: Specrails looks for them in this mission.')
  if (action === 'agree' && !['live', 'alone', 'save'].includes(then)) refuse('then says what they asked for: live, alone or save.')
  const spec = specIdOf(input.spec)
  let about: (Item & { title?: string }) | undefined = spec === undefined ? undefined : { spec }
  if (!about) {
    const { yes, undo } = await apiCall(ctx, 'GET', `${base}/conversations/${encodeURIComponent(conversationId)}/agreements`) as { yes: Agreeable[]; undo?: Agreeable }
    if (action === 'undo') about = undo
    else if (yes.length > 1) throw new McpToolError('conflict', `Rejected: nobody agreed yet to ${yes.map(item => `${named(item)}${'spec' in item ? `, "${item.title}"` : ''}`).join('; ')}. Say in spec which one their words are about, and ask them when it is not plain.`)
    else about = yes[0]
    if (!about) throw new McpToolError('conflict', action === 'undo' ? 'Rejected: they have agreed to nothing here, so there is nothing to take back.' : 'Rejected: there is no Intent in this mission for them to agree to. Present it first, with intent.')
  }
  if (action === 'undo') {
    const { record, chain, keptIn, held } = await ask(ctx, 'POST', `${base}/${pathOf(about)}/undo`, { words }, WAITS) as { record?: { state: string }; chain?: { members: Array<{ state: string }> }; keptIn?: string[]; held?: string }
    // A start that came apart from their yes is taken back by itself.
    const isOpen = record ? record.state === 'intent' : !!chain?.members.some(({ state }) => state === 'intent')
    return toolResponse(about, { summary: [
      isOpen ? `Taken back: ${named(about)} is as it was before they agreed, and nothing of it is built. Go on defining it with them.` : `Taken back: nobody builds ${named(about)}. It stays saved.`,
      ...(keptIn?.length ? [`Something had already been written in its checkout. It is kept in ${keptIn.join(', ')}: tell them.`] : []),
      ...(held ? [`The plan "${held}" waits: nothing of it starts until they launch it again. Tell them.`] : []),
    ].join('\n') })
  }
  const body = await ask(ctx, 'POST', `${base}/${pathOf(about)}/agree`, { words, then, ...(spec === undefined ? {} : { named: true }) }, WAITS)
  return toolResponse(about, { summary: agreedAnswer(about, body as unknown as Agreed, words) })
}

type Agreed = Pick<AgreeOutcome, 'started' | 'queued' | 'notStarted' | 'kept' | 'asks' | 'took' | 'careful' | 'setAside'> & { message?: string; record?: Pick<SpecRecord, 'reading'> }
/** What came of their yes, what went with it, and what is next. They may not have the card in front: the agent tells them. */
function agreedAnswer(item: Item, { started, queued, notStarted, kept, asks, took, careful, setAside, message, record }: Agreed, words: string): string {
  const what = named(item), it = what[0]!.toUpperCase() + what.slice(1)
  const stands = kept && record?.reading?.state === 'settling' && record.reading.theirs ? `What they decided on the card of ${what} is not written in it yet, and their yes waits for that. Write it in now, with intent: it is agreed by itself as soon as that is read.`
    : kept ? `${it} is still being read: it is agreed as soon as that ends, unless something is theirs to answer.`
    : notStarted ? `${it} is saved, but its building could not start: ${notStarted.reason} Tell them.`
      : started?.mode === 'live' ? `${it} is agreed to, and ${'chain' in item ? 'the building of its first Spec' : 'its building'} starts here in a turn of its own.${'chain' in item ? ' The others follow by themselves, in order, once it is delivered.' : ''}`
        : started ? `${it} is agreed to, and builds by itself${queued ? ' as soon as there is room for it' : ''}: not here, and not by you.`
          : `${it} is saved. Nothing builds it until they say so.`
  const went = [
    ...(took.length ? [`these recommended answers: ${took.map(({ question, answer }) => `"${question}": ${answer}`).join('; ')}`] : []),
    ...(careful.length ? [`what to be careful with: ${careful.join('; ')}`] : []), ...(setAside.length ? [`these remarks of the reader, set aside: ${setAside.join('; ')}`] : []),
  ]
  return [
    stands,
    ...(asks?.length ? [`Before their turn, these still need an answer of theirs: ${asks.map(({ spec, question }) => `Spec ${spec}, "${question}"`).join('; ')}. Tell them. Their yes covers these too: once answered, each is saved and built in its turn.`] : []),
    ...(message && message.trim() !== words ? [`All they wrote: "${message.trim()}"`] : []),
    ...(kept || notStarted ? [] : ['If they asked for something in it that the Intent does not say, amend it now, with the same words.']),
    ...(went.length ? [`Their yes took this with it: tell them, in a line each. ${went.join('. ')}.`] : []),
    'If they take it back, undo, with what they write.',
    ...(started?.mode === 'live' ? ['End your turn now.'] : ['End your reply.']),
  ].join('\n')
}

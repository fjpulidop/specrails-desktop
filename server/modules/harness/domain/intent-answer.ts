/**
 * What the agent that defines an Intent is told of it: how it stands, what the reader marked, what is missing, and the
 * one thing that is next. In the answer of its own call, or in a turn of its own when it comes after it.
 */
import { activeCriteria, type ReaderMark, type SpecRecord } from '../../specs/domain/spec-record'
import { maybeSaidTwice, restStillLeft, type LineLeft } from './rest-of-plan'

/** What presenting it led to. `settle`: it has marks for the agent. `late`: the reader is still at it. */
export type NextStep = 'incomplete' | 'waits' | 'not-looked' | 'settle' | 'late' | 'failed' | 'asks' | 'done'
export type AnsweredMark = Pick<ReaderMark, 'id' | 'about' | 'criterionId' | 'text' | 'suggestion' | 'who' | 'options'>
export interface AnsweredIntent {
  id: number
  /** Its place in a plan, from 1. */
  step?: number
  created?: boolean
  /** It has a sketch of how it will look. */
  drawn?: boolean
  next: NextStep
  marks?: readonly AnsweredMark[]
  /** What code alone says is missing of it. */
  missing?: readonly string[]
  /** What was not kept of what was sent, and what else has to be put right. */
  left?: readonly string[]
  /** What the person did on the card since the agent was last told. */
  meanwhile?: string
  /** They wrote on it something that has to be written into the Intent. */
  hasWritten?: boolean
  /** What they ask for from the card, in their words. */
  asked?: readonly string[]
  /** The numbers given to what came without one. */
  numbers?: string
  /** It was changed in the person's own words, and a yes given with them would cover it as it stands. */
  said?: boolean
  /** Why it could not be read. */
  detail?: string
  /** Something comes after it that is still to be said to them. */
  leavesMore?: boolean
}
/** A step that could not be taken, and why. `stays`: what it is about is as it has to be. */
export interface AnsweredRefusal { step?: number; reason: string; stays?: true }
/** The lines of what comes after an Intent that have no step yet. Its agent was asked to write them, or added steps that may be of them and do not say it (`isUntold`). */
export interface AnsweredRest { id: number; left: readonly LineLeft[]; isUntold?: true }

const WHOSE = { project: 'the project answers it', person: 'only the user can answer it', builder: 'there is a sensible answer' } as const
const markLine = (mark: AnsweredMark): string => {
  const about = mark.about === 'criterion' ? mark.criterionId : mark.about === 'coverage' ? 'missing' : `a question${mark.who ? `, ${WHOSE[mark.who]}` : ''}`
  // The answers the reader sees to it: whoever asks the user with them need not make them up.
  const answers = mark.options?.length ? ` Answers to give them: ${mark.options.map(option => `"${option}"`).join(' / ')}.` : ''
  return `- ${mark.id} (${about}): ${mark.text}${mark.suggestion ? ` ${mark.about === 'criterion' ? 'Instead' : 'Add'}: "${mark.suggestion}"` : ''}${answers}`
}
const HOW_TO_SETTLE = 'A criterion, decision or question that settles a mark names it (answers: ["M1"]); what is already answered goes in marks: [{ id, answer, where }].'
const WRITE_IT_IN = 'What the user decided on the card, as said above, is not whole in it yet. Write in all that it changes: criteria that go or come, the outcome, other decisions, how they will see it, the sketch, what you found, and the other steps of a plan. What they decided stays as they have it.'
const askedLines = (asked: readonly string[] = []): string[] => asked.map(text => `The user asks, from the card: "${text}"`)
const NEXT: Record<'settle' | 'waits' | 'not-looked', string> = {
  settle: `A reader who was not here marked this. Settle all of it in one more call, saying nothing of it: it is not for the user. ${HOW_TO_SETTLE}`,
  waits: 'It is read when what was left out comes.',
  'not-looked': 'Nothing was looked at: open the project, then send found with what you saw. It is not read or ready until then.',
}
/** One that announces what it is about to say may end there: whoever runs it can ask for a word on what it is doing. */
const LAST = 'your next message is the last of this turn: say in it what you found, in two or three lines, and announce nothing.'
/** Its card is up, so a drawing takes no time from anybody now. Only the agent knows whether there is something to draw. */
const DRAW = 'If it changes the shape of a screen, or the way through several, send its sketch now, with keep: true and saying nothing before it. '
/** It can be left as it is: how it stands, and what the agent does then. */
const STANDS: Record<'late' | 'failed' | 'asks' | 'done', readonly [string, string]> = {
  late: ['It is still being read.', `${LAST} The marks will reach you.`],
  failed: ['It is stored, but it could not be read.', `${LAST} The user can have it read again from the card.`],
  asks: ['Read. The user has its questions in front.', `${LAST} Do not ask them again.`],
  // The card opens over the conversation: what is asked only there is not seen.
  done: ['Read and ready.', `${LAST} The card is open over it, so what you would still ask the user goes on the card first, with keep: true.`],
}
/** What they named and is not in this one is said with it: in what they are told already, never in a line more. */
const LEAVES_MORE = 'Half of one of those lines says what is defined now, and that the rest, which the card lists, is one press or one word away.'
/** Only the agent knows whether they were. */
const THEIR_YES = 'If what they wrote was their yes too,'
/** The first that applies speaks for all the steps of a plan. */
const ORDER: readonly NextStep[] = ['incomplete', 'waits', 'not-looked', 'settle', 'late', 'failed', 'asks', 'done']

function nextLine(intents: readonly AnsweredIntent[]): string {
  const next = ORDER.find(step => intents.some(intent => intent.next === step))!, those = intents.filter(intent => intent.next === next)
  const named = those.length < intents.length && next !== 'settle' ? `Step ${those.map(intent => intent.step).join(', ')}: ` : ''
  if (next === 'settle' && !those.some(intent => intent.marks?.length)) return 'Do it in one more call, with keep: true.'
  if (next === 'incomplete') return `${named}Send what is missing with keep: true.`
  const isTheirs = intents.some(({ said }) => said)
  if (next === 'settle') return NEXT.settle + (isTheirs ? ` ${THEIR_YES} decide what has a usual answer instead of asking them again, and then call agree with all they wrote.` : '')
  if (next === 'waits' || next === 'not-looked') return named + NEXT[next]
  const [stands, last] = STANDS[next], then = those.some(({ created, drawn }) => created && !drawn) ? `${DRAW}Then ${last}` : last, why = next === 'failed' && those[0]!.detail ? ` (${those[0]!.detail})` : ''
  const more = intents.some(({ leavesMore }) => leavesMore) ? ` ${LEAVES_MORE}` : ''
  return `${named}${why ? stands.replace(/\.$/, `${why}.`) : stands} ${isTheirs ? `${THEIR_YES} call agree now with all they wrote, and tell them what you decided since. If not, ${then[0]!.toLowerCase()}${then.slice(1)}` : then[0]!.toUpperCase() + then.slice(1)}${more}`
}

/** Why nothing can be built in the project yet, which is the person's to put right. Their card says it. */
export type NotBuildable = 'no-git' | 'no-commits'
const NOT_BUILDABLE: Record<NotBuildable, string> = {
  'no-git': 'the project has no Git repository, and their card says so',
  'no-commits': 'nobody has committed anything in the repository, and their card has the button that does it',
}

/**
 * The answer to `intent`. `plan`: its name and how many steps it has, when the work is split. `refused`: the steps that could
 * not be taken. `rest`: what is still to be written of what comes after one of them.
 */
export function intentAnswer(intents: readonly AnsweredIntent[], plan?: { name: string; steps: number }, refused: readonly AnsweredRefusal[] = [], notBuildable?: NotBuildable, rest?: AnsweredRest): string {
  const each = intents.map(intent => [
    `${plan && intent.step ? `Step ${intent.step}, Spec ${intent.id}` : `Spec ${intent.id}`}: ${intent.created ? 'the user has its card.' : 'corrected.'}${intent.numbers ? ` ${intent.numbers}` : ''}`,
    ...(intent.meanwhile ? [`On the card meanwhile: ${intent.meanwhile} That stays as they have it.`] : []),
    ...(intent.left ?? []), ...(intent.hasWritten ? [WRITE_IT_IN] : []), ...askedLines(intent.asked),
    ...(intent.marks?.length ? ['Marks:', ...intent.marks.map(markLine)] : []),
    ...(intent.missing?.length ? [`Missing: ${intent.missing.join(' ')}`] : []),
  ].join('\n'))
  return [
    ...(plan ? [`The plan "${plan.name}" has ${plan.steps} ${plan.steps === 1 ? 'step' : 'steps'}, built in this order.`] : []), ...each,
    ...refused.map(({ step, reason, stays }) => stays ? reason : `${step ? `Step ${step}` : 'One of them'} was not taken: ${reason}${intents.length ? ' The others are stored: send only this one again, with its step.' : ''}`),
    // Its turn is not over while something they asked for has no step.
    ...(rest?.left.length && !rest.isUntold ? [...(intents.some(({ next }) => !(next in STANDS)) ? [nextLine(intents)] : []), restStillLeft(rest.id, rest.left)] : [...(rest?.left.length ? [maybeSaidTwice(rest.id, rest.left)] : []), ...(intents.length ? [nextLine(intents)] : [])]),
    // They may agree to it, and would be told only after pressing.
    ...(notBuildable && intents.length && intents.every(({ next }) => next in STANDS) ? [`It cannot be built yet: ${NOT_BUILDABLE[notBuildable]}. Say that too, and do not ask them to go ahead.`] : []),
  ].join('\n')
}

const spanOf = (ids: readonly string[]): string => {
  const inARow = ids.length > 2 && ids.every((id, index) => index === 0 || Number(id.slice(1)) === Number(ids[index - 1]!.slice(1)) + 1)
  return inARow ? `${ids[0]}–${ids.at(-1)}` : ids.join(', ')
}
/** The numbers its criteria and decisions were given: whoever sent them without one needs them to correct it. */
export function numbersOf(before: SpecRecord | undefined, after: SpecRecord): string {
  const criteria = spanOf(activeCriteria(after).map(item => item.id).filter(id => !before?.criteria.some(item => item.id === id)))
  const decisions = spanOf(after.decisions.filter(item => item.defining && !before?.decisions.some(each => each.id === item.id)).map(item => item.id))
  if (!criteria && !decisions) return ''
  if (before) return `New in it: ${[criteria, decisions].filter(Boolean).join(' and ')}, in the order you sent them.`
  return `${[...(criteria ? [`Its criteria are ${criteria}`] : []), ...(decisions ? [`${criteria ? 'its' : 'Its'} decisions ${decisions}`] : [])].join(' and ')}, in the order you sent them.`
}

/** Something about an Intent that has to reach its agent outside a call of its own. */
export interface ToTell {
  id: number
  title: string
  /** What the reader marked after its turn, or what the person left to it. */
  marks: readonly AnsweredMark[]
  /** The person wrote on the card something that has to be written into the Intent. */
  hasWritten: boolean
  /** What they ask for from the card, in their words. */
  asked: readonly string[]
}
/** The message of a turn that Specrails starts for it. What they did on the card comes with every turn (`newsOf`). */
export function toldApart(intents: readonly ToTell[]): string {
  const about = intents.map(({ id, title, marks, hasWritten, asked }) => [
    `Spec ${id}, "${title}":`,
    ...(hasWritten ? [WRITE_IT_IN] : []), ...askedLines(asked),
    ...(marks.length ? ['A reader who was not here marked this. Settle it: it is not for the user.', ...marks.map(markLine)] : []),
  ].join('\n'))
  return [...about, `All of it in one specrails_mission(intent) call, with keep: true.${intents.some(intent => intent.marks.length) ? ` ${HOW_TO_SETTLE}` : ''} Then one line to the user, only if something they had read is different now.`].join('\n')
}

/**
 * What is said of a delivery to the agent that asked for it: in the answer to its call or,
 * when that call ended before the delivery did, in a turn of its own. Pure.
 */
type Finding = { id: string; text: string; file?: string; line?: number; harm?: string; left?: string }
type Published = { prUrl?: string; branch?: string; local?: boolean }

/** Why the gate did not let it through. Whoever shows it to the person says it in their language: `reason` is written for its agent. */
export type NotDelivered = 'amendments' | 'no-proof' | 'not-accepted' | 'asked-since' | 'not-shown' | 'checks-fail' | 'cannot-run' | 'not-finished' | 'changed-meanwhile' | 'findings' | 'remarks' | 'no-reviews-left' | 'not-a-yes'

/** How a delivery ended, as the build route answers it. */
export type DeliveryAnswer = {
  /** What the review left open that does not block. */
  remarks?: Finding[]
  /** What stays empty until the person fills it in. */
  toFillIn?: Array<{ id: string; text: string }>
  /** Written in the checkout by nobody who builds it, and left out of the work. */
  apart?: string[]
} & ({
  delivered: true
  pullRequests?: Published[]
  /** Pushed, and why no pull request was opened. */
  notOpened?: Array<{ branch: string; why: 'no-tool' | 'signed-out' | 'refused'; detail?: string }>
  summary?: string
  withOpenFindings?: boolean
  unreviewedChanges?: boolean
  /** Steps of the agent's plan that it never said it was at. */
  planLeft?: string[]
  /** What the person left for after this Spec, in order. */
  later?: string[]
} | {
  delivered: false
  step: string
  reason: string
  why?: NotDelivered
  refs?: string[]
  /** The proofs that came with the call and were not registered, and why. */
  refused?: Array<{ criterionId: string; detail: string; details?: string[] }>
  verification?: unknown
  findings?: Finding[]
  /** What the reviewer said, when something it had already asked for is still open. */
  stillOpen?: string
  /** It is the person's to decide. */
  forPerson?: boolean
})

const NOT_OPENED = { 'no-tool': 'The GitHub CLI (gh) is not installed on this computer', 'signed-out': 'Nobody is signed in to the GitHub CLI on this computer (gh auth login)', refused: 'GitHub said' } as const
const wasDelivered = (answer: Extract<DeliveryAnswer, { delivered: true }>): string => {
  const { pullRequests = [], remarks = [], planLeft = [], toFillIn = [], later = [] } = answer
  const urls = pullRequests.map(item => item.prUrl).filter(Boolean), local = pullRequests.filter(item => item.local).map(item => item.branch)
  // Pushed, but no pull request was opened (the remote does not take them, or its command line tool is missing).
  const pushedOnly = pullRequests.filter(item => !item.prUrl && !item.local).map(item => item.branch)
  return [
    `Delivered${urls.length ? `: ${urls.join(', ')}` : ''}.`,
    local.length ? `No remote to publish to: the work is committed on ${local.join(', ')}.` : '',
    pushedOnly.length ? `${pushedOnly.join(', ')} was pushed, but no pull request was opened: tell the person the branch is ready for one, never that one was opened.${(answer.notOpened ?? []).map(({ why, detail }) => ` ${NOT_OPENED[why]}${detail ? `: ${detail}` : '.'}`).join('')} They have it opened from the Spec, without delivering again.` : '',
    answer.withOpenFindings ? 'It went out with review findings that still block, in sight of the person.' : '',
    remarks.length ? 'The review left remarks that do not block: say each to the person in one line.' : '',
    toFillIn.length ? 'What only they can give is still empty (toFillIn): say it to them, with where it goes. It has to be there before anybody else sees this.' : '',
    planLeft.length ? `You never said you were at these steps of your plan: ${planLeft.map(step => `"${step}"`).join(', ')}. Say whether they are done.` : '',
    'If its checks fail later you will be told.',
    later.length ? `What the person left for after it: ${later.map((part, at) => `${at + 1}. ${part}`).join(' ')} Offer to define the first one now${later.length > 1 ? ', with the rest written again in its later' : ''}.` : '',
  ].filter(Boolean).join(' ')
}

const KEPT = 'How you showed each criterion is kept: send only what changes.'
const whatNext = ({ step, why, forPerson, remarks, findings, refs, refused, toFillIn }: Extract<DeliveryAnswer, { delivered: false }>): string =>
  // Why their words are not a yes says what to do about it.
  why === 'not-a-yes' ? 'Nothing was run again, and they can also deliver it themselves.'
    : step === 'confirmation' ? `Tell the person it is ready and how to see it${remarks?.length ? ', say in one line each what the review left (remarks; what takes a minute, put right before you ask, and call deliver again)' : ''}${toFillIn?.length ? ', ask them for what is still empty (toFillIn: it has to be there before anybody else sees it, and you write it if they give it now)' : ''}, and ask whether to deliver. When they say yes, call deliver again with input { confirmed: true, words: what they wrote, copied }; they can also deliver it themselves.`
    : forPerson && step === 'review' ? 'Only the person can let it go out with findings that still block, and not through you: tell them what is still open, and that they either deliver it with the findings in sight from the Spec (in the app or on the phone) or ask you to keep working on it. A yes written here does not deliver it. Then wait.'
    : forPerson ? 'This one is the person\'s to decide: tell them and wait.'
    : step === 'amendments' ? 'Wait for the person\'s answer; go on with what does not depend on it.'
    : step === 'proofs' ? `Call deliver again with those proofs, and only those.${refused?.length ? ' One that ran and did not pass is kept: when what fails is the work, put it right and do not send it again.' : ''}`
    : step === 'verification' && (refs?.length || findings?.length || remarks?.length) ? `Put it right and call deliver again.${findings?.length || remarks?.length ? ' The reviewer has read the work already: put right with it what they left (findings, remarks), or say why one stays (left).' : ''}${refs?.length ? ` ${KEPT}` : ''}`
    : why === 'remarks' ? 'Put these right, with a test when one would have noticed, and call deliver again. One that should stay as it is, leave it saying why, in that call: left: [{ id, reason }]. The person reads it.'
    : step === 'review' && remarks?.length ? 'Put it right and call deliver again. The remarks do not block: put right with it what takes a minute.'
    : 'Put it right and call deliver again.'

const SHOWN = 10
const leftApart = ({ apart = [] }: DeliveryAnswer): string => apart.length
  ? ` Left out of the delivery: ${apart.slice(0, SHOWN).join(', ')}${apart.length > SHOWN ? ` and ${apart.length - SHOWN} more` : ''}. Something other than you wrote it in your checkout, as an app does while somebody tries it. If any of it is part of the work, write that file yourself and call deliver again.` : ''
/** In one paragraph: how it ended and what comes next. */
export const deliverySummary = (answer: DeliveryAnswer): string => (answer.delivered ? wasDelivered(answer) : `Not delivered. Stopped at ${answer.step}: ${answer.reason} ${whatNext(answer)}`) + leftApart(answer)

/** The same for a turn that carries nothing else: with what the review and the proofs said. */
export function deliveryEnded(answer: DeliveryAnswer): string {
  const line = ({ id, text, file, line: at }: Finding): string => `- ${id}: ${text}${file ? ` [${file}${at ? `:${at}` : ''}]` : ''}`
  const said = [...(answer.delivered ? [] : [...(answer.refused ?? []).map(item => `- ${item.detail}`), ...(answer.findings ?? []).map(line), ...(answer.stillOpen ? [`- What is still open, in the reviewer's words: ${answer.stillOpen}`] : [])]), ...(answer.remarks ?? []).map(line), ...(answer.toFillIn ?? []).map(({ id, text }) => `- ${id}, still empty: ${text}`)]
  return [`The delivery you asked for has ended. ${deliverySummary(answer)}`, ...said].join('\n')
}

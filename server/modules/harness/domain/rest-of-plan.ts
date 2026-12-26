/**
 * What comes after an Intent, defined too: what its agent is told when the person asks for it, and which of those lines
 * the steps it sends are of. The Intent it comes after stays as it is, as the step that the rest goes on from.
 */

/** A line of what comes after an Intent, with the number its agent knows it by. */
export interface LineLeft { number: number; text: string }

/** The lines of which there is no step yet. `asked`: all of them, as they were when it began: a number stays the same line. */
export const linesLeft = (asked: readonly string[], later: readonly string[] = []): LineLeft[] => asked.flatMap((text, at) => later.includes(text) ? [{ number: at + 1, text }] : [])

/**
 * The lines that some steps are of. They say it (`takes`), by number or in their words; when none of them says so, or two say
 * the same line, as many new steps as lines there were are all of them. `sent`: the new ones that came since it was asked for.
 */
export function linesTaken(left: readonly LineLeft[], takes: readonly unknown[], { sent, asked }: { sent: number; asked: number }): LineLeft[] {
  const named = takes.map(each => (Array.isArray(each) ? each : [each]).map(one => String(one).trim()))
  const times = left.map(({ number, text }) => named.filter(names => names.includes(String(number)) || names.includes(text)).length)
  return sent >= asked && (times.some(count => count > 1) || !times.some(count => count)) ? [...left] : left.filter((_, at) => times[at])
}

const listed = (lines: readonly LineLeft[]): string => lines.map(({ number, text }) => `${number}. ${text}`).join('\n')

/** `step`: the place of the Intent it comes after, and `next` the one of the first that is still to be written. `plan`: what it is called, once it has a name. */
export interface RestToWrite { id: number; title: string; step: number; next: number; left: readonly LineLeft[]; plan?: string }
/** What its agent is told as a turn begins, from the one that brings their press to the one that writes the last of it. */
export function restAsked({ id, title, step, next, left, plan }: RestToWrite): string {
  return [
    `The user wants what comes after Spec ${id}, "${title}", defined now too, all of it as one plan. These lines have no step yet:`, listed(left),
    `Spec ${id} is step ${step} just as it stands, with all they did on it: never send it again, also if they agree to it meanwhile. Write each line as a step, in this order, from step ${next} on: specrails_mission(intent) with input { ${plan === undefined ? 'plan: a short name for the whole, ' : ''}steps: [{ step: ${next}, takes: [${left[0]?.number ?? 1}], title, … }] }, four to a call at most. takes says which lines a step is of: one takes two only when neither is worth building alone.`,
    ...(next > step + 1 ? ['A step that is there already may be of one of them: send that one with keep: true and takes, instead of writing it twice.'] : []),
    'Each is a whole Intent. Look in the project at what its line needs and you have not opened yet. What they named for it is in its criteria, each thing in their words, with the ways in and the cases they told you of. Ask them only what you could not start without.',
    'When all are in, tell them in two lines what the plan is now. The cards say the rest.',
  ].join('\n')
}
/** What it is told when its new steps say nothing of the lines that an earlier one leaves for later: they may be the same. */
export const maybeSaidTwice = (id: number, left: readonly LineLeft[]): string => `Spec ${id} still says that this comes after it:\n${listed(left)}\nIf one of these steps is of a line, send it once more with keep: true and takes, the numbers of its lines, so that it is not said twice.`
/** What it is told of the lines its call left without a step. */
export const restStillLeft = (id: number, left: readonly LineLeft[]): string => `Of what comes after Spec ${id} there is no step yet for:\n${listed(left)}\nSend them now, each step with the lines it takes. If one that is there already is of a line, send that one with keep: true and its takes.`

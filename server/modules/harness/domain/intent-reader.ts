/**
 * The fresh reader of an Intent: a model that was not in the conversation. It gets the Intent, what was found in the
 * project, what the project says about itself and what is already decided, which is what whoever builds it will have, and
 * marks what would make the wrong thing be built. It marks; it never rewrites.
 *
 * Pure: the prompt it is given and how its answer is read.
 */
import { carefulOf, isSmall, CARD_LIMITS } from '../../specs/domain/intent-card'
import { activeCriteria, type MarkAnswerer, type PreparedCriterion, type ReaderFinding, type SpecRecord } from '../../specs/domain/spec-record'

interface ReaderScope { full: boolean; body: boolean; criteria: string[] }
/**
 * What it is given besides the Intent. `guide`: the project's own words. `decided`: what the person settled in earlier
 * Specs of it. `before`: the steps of a plan that will be done by then; `beside`: its other steps. `most`: how many marks
 * it may leave, when a plan shares them between its steps.
 */
export interface ReaderGiven { guide?: string; decided?: string; before?: readonly SpecRecord[]; beside?: readonly SpecRecord[]; most?: number }
export const READER_MARK_LIMIT = 5
/** What a second look may still mark. It is at how the first one was settled: asked again for whatever is missing, a reader always finds more, and each time it matters less. */
const SECOND_LOOK_MARKS = 2
const isSecondLook = (record: SpecRecord): boolean => (record.reading?.round ?? 1) > 1
const mostMarks = (record: SpecRecord, given: ReaderGiven): number => Math.min(given.most ?? READER_MARK_LIMIT, isSecondLook(record) ? SECOND_LOOK_MARKS : READER_MARK_LIMIT)
/** What a criterion can hold: a longer suggestion could not become one, and cut short it would say something else. */
const SUGGESTION_LIMIT = 600

export const READER_SYSTEM_PROMPT = `You are reading what someone else is about to have built. You were not in the conversation that produced it and you cannot ask anything. Read it as two people: the one who has to build it, with this text and the project, and the one who will use the result.

You also get what was found in the project, its rules and what is already decided, answered or asked. Whoever builds it will have all that and can read the code. Never mark what those already answer, nor what anyone who opens the project will see. What is asked and still waits for an answer is in front of the person already: never ask it again, in those words or in others, and never mark a criterion because it waits for that answer.

Look for four things:
1. A criterion that cannot be told: two people could look at the finished work and one say yes and the other no. One marked "for the person to judge" may be subjective: never mark it for that.
2. A criterion that can hold, or be shown as it says, while whoever uses it does not get the outcome. Whoever builds it means well and knows the trade: one example stands for its whole rule, and nobody will meet it with a fixed value or a trick.
3. What is missing for whoever uses it: who else uses what changes, data that already exists, nothing there yet, the same thing twice, the order, a limit, who is allowed, what happens when it fails, where it is reached from; for something they will see, from when, until when and to whom it must not appear; what it could cost them that nobody told them: money, data that is lost, the law, other people's data. Only what this change will really meet.
4. What would have to be guessed, when another guess would give another result.

Rules:
- Keep a mark only if a good builder, with all this and the project, would build the wrong thing without it. What they would do right without being told is not a mark, nor a corner that few will ever meet: they settle it as they build, and say so. Nothing about style, nothing about how to build it.
- Keep it the size it is. A small change needs few marks or none: an empty list is a good answer. A rule that a criterion already says with one case is there: its other cases are not missing. Reword it when the rule could be misread.
- Never make up a figure, a name, a limit, a text or a list. When a suggestion would need one that is not in what you were given, put a question instead.
- A mark about a criterion or about something missing carries a suggestion: the full text of one criterion, exactly as it would stand in the list, put there with nobody editing it. One thing that can be checked, as short as the others. It is never advice, offers no alternatives and has no blanks. It does not start with an identifier. For a criterion it replaces the whole text: keep what was already fine. At most ${SUGGESTION_LIMIT} characters.
- A question says who can answer it: "project" (its code or its rules do), "builder" (there is a usual way or a sensible answer, though somebody might like another) or "person" (nobody but whoever asked for this can know it, and a wrong guess would give them something they do not want). When in doubt, "builder".
- At most one mark for each criterion and ${READER_MARK_LIMIT} in all, the most important first.
- Write all of it, the reasons too, in the language the Intent is written in.

Answer with JSON only:
{"marks":[{"about":"criterion","criterion":"C2","text":"why","suggestion":"the criterion as it would stand"},{"about":"coverage","text":"what is missing","suggestion":"the criterion that would cover it"},{"about":"question","text":"what would have to be guessed","who":"person"}]}`

const lines = (items: readonly string[]): string => items.map(item => `- ${item}`).join('\n')
const part = (title: string, items: readonly string[]): string[] => items.length ? [`${title}:\n${lines(items)}`] : []
const writes = (criteria: readonly PreparedCriterion[] | undefined): string => criteria?.length ? ` Then: ${criteria.map(item => `${item.id ? `${item.id} says ` : ''}"${item.text}"`).join(' ')}` : ''

function decidedLines(record: SpecRecord): string[] {
  return record.decisions.filter(item => item.defining).map(item => `${item.text}${item.reason ? ` Why: ${item.reason}` : ''}${item.otherwise && !item.turned ? ` The other way, which the person can still take: ${item.otherwise.text}${writes(item.otherwise.criteria)}` : ''}`)
}
/** `taken`: the recommended answers that stand without the person having said them. */
const answeredLines = (record: SpecRecord, taken = false): string[] => record.openQuestions.flatMap(item => item.answer && (item.settledBy === 'recommended') === taken ? [`${item.question} ${item.answer}`] : [])

/** The Intent as the reader sees it. */
export function intentText(record: SpecRecord): string {
  const open = record.openQuestions.filter(item => !item.answer && !item.delegated)
  return [
    `Title: ${record.title}`, `Problem: ${record.problem}`, `Outcome: ${record.outcome}`,
    'Criteria:\n' + activeCriteria(record).map(criterion => `- ${criterion.id}${criterion.kind === 'judgement' ? ' (for the person to judge)' : ''}: ${criterion.text}${criterion.shown ? `\n  Shown by: ${criterion.shown}` : ''}`).join('\n'),
    ...(record.seeing ? [`How the person will see it: ${record.seeing}`] : []),
    ...(record.sketch ? [`There is a sketch of how it will look, which the person has in front and whoever builds it will have${record.sketch.note ? `: ${record.sketch.note}` : '.'}`] : []),
    ...(record.pictures?.length ? ['The person sent pictures while it was defined. Whoever builds it will have them.'] : []),
    ...part('Constraints', record.constraints), ...part('Out of scope', record.outOfScope),
    ...part('Decided', [...decidedLines(record), ...answeredLines(record, true)]), ...part('Answered by the person', answeredLines(record)),
    ...part('Asked, and the person has not answered yet', open.map(item => [`${item.question}${item.changes ? ` (${item.changes})` : ''}`, ...(item.options ?? []).map(option => `  - ${option.text}${option.recommended ? ' (recommended)' : ''}.${writes(option.criteria)}`)].join('\n'))),
    ...part('Left to whoever builds it', record.openQuestions.flatMap(item => item.delegated ? [item.question] : [])),
    ...part('Already said to the person, to be careful with', carefulOf(record)),
    ...(record.completes ? [`Still to come: ${record.completes} It is written when the step it waits for is done: do not mark that it is missing.`] : []),
  ].join('\n\n')
}

/** What whoever builds it will also have: the project's own words, what was found in it, and the rest of the plan. */
function givenText(record: SpecRecord, given: ReaderGiven): string[] {
  const { found } = record
  return [
    ...(given.guide ? [`The project's rules, from its own guides:\n${given.guide}`] : []),
    ...(given.decided ? [`What the person already decided in this project, in earlier Specs (the newest first, and it wins):\n${given.decided}`] : []),
    ...(found ? part('Found in the project', [...found.places.map(place => `${place.path}${place.symbol ? ` (${place.symbol})` : ''}${place.why ? `: ${place.why}` : ''}`), ...(found.today ? [`How it works today: ${found.today}`] : []), ...(found.reuse ?? []).map(item => `To reuse: ${item}`), ...(found.commands ?? []).map(item => `A command that works: ${item}`), ...(found.discarded ?? []).map(item => `Ruled out: ${item}`)]) : []),
    ...(given.before?.length ? [`The steps before this one, which will be done by then:\n\n${given.before.map((step, index) => [`Step ${index + 1}. ${step.title}`, `Outcome: ${step.outcome}`, lines(activeCriteria(step).map(criterion => criterion.text))].join('\n')).join('\n\n')}`] : []),
    ...part('Decided or answered in the rest of the plan, and so here too', [...(given.before ?? []), ...(given.beside ?? [])].flatMap(step => [...decidedLines(step), ...answeredLines(step, true), ...answeredLines(step)])),
  ]
}

/** How many earlier remarks of each kind the reader is reminded of: the latest ones. */
export const READER_MEMORY_LIMIT = 12
/**
 * What earlier readings already said about it. A fresh reader does not remember, so without this it raises again what
 * was set aside or answered, and it would have to be said at every reading.
 */
function earlierRemarks(record: SpecRecord): string[] {
  const latest = (keep: (mark: SpecRecord['marks'][number]) => boolean, say: (mark: SpecRecord['marks'][number]) => string): string[] => record.marks.filter(keep).slice(-READER_MEMORY_LIMIT).map(say)
  const aside = latest(mark => mark.state === 'dismissed' && mark.about !== 'criterion', mark => mark.text), waiting = latest(mark => mark.state === 'open' && mark.about !== 'criterion', mark => mark.text)
  const answered = latest(mark => mark.state === 'resolved' && mark.settled?.by === 'agent' && Boolean(mark.settled.where), mark => `${mark.text} Answer: ${mark.settled!.text} (${mark.settled!.where})`)
  return [
    ...(aside.length ? [`The person already read these remarks and decided it is fine as it is on each of them. Do not raise them again, in these words or in others:\n${lines(aside)}`] : []),
    ...(answered.length ? [`These were already raised, and what is known answers them. Do not raise them again:\n${lines(answered)}`] : []),
    ...(waiting.length ? [`These remarks are already being settled. Do not repeat them:\n${lines(waiting)}`] : []),
  ]
}

export function readerUserPrompt(record: SpecRecord, scope: ReaderScope, given: ReaderGiven = {}): string {
  const room = CARD_LIMITS.smallCriteria - activeCriteria(record).length
  const whole = isSecondLook(record) ? 'whether what changed brought something wrong, or leaves something to be guessed. What was missing was said the first time, and usually nothing is left to say' : 'whether the criteria as a whole cover the outcome, and what would have to be guessed'
  const most = mostMarks(record, given)
  const judged = [scope.criteria.length ? `the criteria ${scope.criteria.join(', ')}` : '', scope.body ? whole : ''].filter(Boolean)
  return [
    ...givenText(record, given), `The Intent, what is about to be built:\n\n${intentText(record)}`,
    ...(isSmall(record) ? [`This is a small change. Mark only what would make the wrong thing be built.${room > 0 ? '' : ' It has all the criteria a small one carries: say how to reword one it has, not another.'}`] : []),
    ...(scope.full ? [] : [`This was read before and only part of it changed. Judge only ${judged.join('; and ')}. Do not mark anything else: it was already accepted.`]),
    ...(most < READER_MARK_LIMIT ? [`${given.most === undefined ? 'This time' : 'It is one of several that are read at once:'} at most ${most} ${most === 1 ? 'mark' : 'marks'}, the ones that would change most.`] : []),
    ...earlierRemarks(record),
  ].join('\n\n')
}

/**
 * The marks of an answer, whatever surrounds the JSON. A brace too many somewhere costs that mark at most, and not the
 * whole reading: each one is then read on its own. `undefined`: it is not the JSON that was asked for.
 */
function marksIn(text: string): unknown[] | undefined {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const whole = JSON.parse(text.slice(start, end + 1)) as { marks?: unknown }
    return Array.isArray(whole.marks) ? whole.marks : undefined
  } catch { /* one by one */ }
  const list = /"marks"\s*:\s*\[/.exec(text)
  if (!list) return undefined
  // Flat objects, with whatever their strings hold.
  const marks = (text.slice(list.index + list[0].length).match(/\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g) ?? []).flatMap(each => { try { return [JSON.parse(each) as unknown] } catch { return [] } })
  return marks.length ? marks : undefined
}

const figuresIn = (text: string): string[] => (text.match(/(?<![\p{L}\p{N}_])\p{N}+(?:[.,:/-]\p{N}+)*/gu) ?? []).map(figure => figure.replace(/,/g, '.'))
/** Whether it says a figure that is nowhere in what the reader was given: one it made up. None and one are how things are counted, not limits. */
function inventsFigure(suggestion: string, given: string): boolean {
  const known = new Set(['0', '1', ...figuresIn(given)])
  return figuresIn(suggestion).some(figure => !known.has(figure))
}
const ANSWERERS: readonly MarkAnswerer[] = ['project', 'person', 'builder']

/**
 * The reader's answer as findings, kept inside what it was asked to judge. `undefined`
 * when the answer is not the JSON it was asked for: that is a failure of the check,
 * never "no marks".
 */
export function parseReaderAnswer(text: string, record: SpecRecord, scope: ReaderScope, given: ReaderGiven = {}): ReaderFinding[] | undefined {
  const marks = marksIn(text)
  if (!marks) return undefined
  const known = new Set(activeCriteria(record).map(criterion => criterion.id))
  const judgement = new Set(activeCriteria(record).filter(criterion => criterion.kind === 'judgement').map(criterion => criterion.id))
  const read = readerUserPrompt(record, scope, given), most = mostMarks(record, given)
  const findings: ReaderFinding[] = []
  for (const entry of marks) {
    if (findings.length >= most) break
    if (!entry || typeof entry !== 'object') continue
    const mark = entry as { about?: unknown; criterion?: unknown; text?: unknown; suggestion?: unknown; who?: unknown }
    const text = typeof mark.text === 'string' ? mark.text.trim().slice(0, 600) : ''
    if (!text) continue
    // The list numbers its criteria: an identifier written into the wording ("C4: …") would be there twice.
    const suggested = typeof mark.suggestion === 'string' ? mark.suggestion.trim().replace(/^C\d+[a-z]?\s*[:.)–-]\s*/, '') : ''
    const suggestion = suggested && suggested.length <= SUGGESTION_LIMIT && !inventsFigure(suggested, read) ? suggested : undefined
    if (mark.about === 'criterion') {
      const id = typeof mark.criterion === 'string' ? mark.criterion.trim() : ''
      // A criterion it was not asked about, or one that is the person's to judge, is not its to mark.
      if (!known.has(id) || judgement.has(id) || !(scope.full || scope.criteria.includes(id)) || findings.some(finding => finding.criterionId === id)) continue
      findings.push({ about: 'criterion', criterionId: id, text, ...(suggestion ? { suggestion } : {}) })
    } else if (mark.about === 'coverage' || mark.about === 'question') {
      if (!(scope.full || scope.body)) continue
      const who = ANSWERERS.find(item => item === mark.who)
      findings.push({ about: mark.about, text, ...(mark.about === 'coverage' && suggestion ? { suggestion } : {}), ...(mark.about === 'question' && who ? { who } : {}) })
    }
  }
  return findings
}

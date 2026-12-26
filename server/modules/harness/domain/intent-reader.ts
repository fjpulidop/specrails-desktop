/**
 * The fresh reader of an Intent: a model that was not in the conversation. It gets the Intent, what the person wrote, what
 * was found in the project, what the project says about itself and what is already decided, which is what whoever builds it
 * will have, and marks what would make the wrong thing be built. It marks; it never rewrites.
 *
 * Pure: the prompt it is given and how its answer is read.
 */
import { carefulOf, isSmall, CARD_LIMITS } from '../../specs/domain/intent-card'
import { SPEC_LIMITS, activeCriteria, otherWays, type MarkAnswerer, type OtherWay, type ReaderFinding, type SpecDecision, type SpecQuestion, type SpecRecord } from '../../specs/domain/spec-record'

interface ReaderScope { full: boolean; body: boolean; criteria: string[] }
/**
 * What it is given besides the Intent. `guide`: the project's own words. `said`: what the person wrote in the mission, in
 * order. `decided`: what they settled in earlier Specs of it. `before`: the steps of a plan that will be done by then;
 * `beside`: the ones that come after. `most`: how many marks it may leave, when a plan shares them between its steps.
 */
export interface ReaderGiven { guide?: string; said?: readonly string[]; decided?: string; before?: readonly SpecRecord[]; beside?: readonly SpecRecord[]; most?: number }
export const READER_MARK_LIMIT = 5
/** What a second look may still mark. It is at how the first one was settled: asked again for whatever is missing, a reader always finds more, and each time it matters less. */
const SECOND_LOOK_MARKS = 2
const isSecondLook = (record: SpecRecord): boolean => (record.reading?.round ?? 1) > 1
const mostMarks = (record: SpecRecord, given: ReaderGiven): number => Math.min(given.most ?? READER_MARK_LIMIT, isSecondLook(record) ? SECOND_LOOK_MARKS : READER_MARK_LIMIT)
/** What a criterion can hold: a longer suggestion could not become one, and cut short it would say something else. */
const SUGGESTION_LIMIT = 600

export const READER_SYSTEM_PROMPT = `You are reading what someone else is about to have built. You were not in the conversation that produced it: all you have of it is what the person wrote, in their own words. You cannot ask anything. Read it as two people: the one who has to build it, with this text and the project, and the one who will use the result. Read it as a yes would leave it, with the recommended answers taken.

You also get what was found in the project, its rules and what is already decided, answered or asked. Whoever builds it will have all that and can read the code. Never mark what those already answer, what the person has already written, nor what anyone who opens the project will see. What is asked and still waits for an answer is in front of the person already: never ask it again, in those words or in others, and never mark a criterion because it waits for that answer.

Look for five things:
1. What they asked for and is not here. Go through what the person wrote, one thing at a time and in their words, not in the words this puts in their mouth: each thing they ask for or complain of is covered, decided, asked or left out in plain sight. When they name what is wrong and this puts right something else beside it, what they named is not covered yet, even if the other one is the cause: say so. The same with what was found in the project: another cause of the same problem that nothing covers, or that was ruled out where they do not see it.
2. Two sentences that cannot both be true: a criterion, a decision, a recommended answer, the outcome, how it will be seen, what is true in another step, or what the person wrote.
3. A criterion that cannot be told: two people could look at the finished work and one say yes and the other no. So is one that speaks of many things at once (every page, all the languages, each episode) when nothing counts them or compares them: its suggestion has one of them finished and seen by the person first, or says what list shows that none is missing. One marked "for the person to judge" may be subjective: never mark it for that.
4. A criterion that can hold, or be shown as it says, while whoever uses it does not get the outcome; and what is missing for them: who else uses what changes, data that already exists, nothing there yet, the same thing twice, the order, a limit, who is allowed, what they see while it takes long, what happens when it fails, where it is reached from; for something they will see, from when, until when and to whom it must not appear; what it could cost them that nobody told them, or told them without how much when that can be worked out: money, data that is lost, the law, other people's data. Only what this change will really meet. Whoever builds it means well and knows the trade: one example stands for its whole rule, and nobody will meet it with a fixed value or a trick.
5. What would have to be guessed, when another guess would give another result. A question that joins two matters is one too: no single answer settles both. Mark it as coverage and say which two.

Rules:
- Keep a mark only if a good builder, with all this and the project, would build the wrong thing without it. What they would do right without being told is not a mark, nor a corner that few will ever meet: they settle it as they build, and say so. Nothing about style, nothing about how to build it.
- Keep it the size it is. A small change needs few marks or none: an empty list is a good answer. A rule that a criterion already says with one case is there: its other cases are not missing. Reword it when the rule could be misread.
- Never make up a figure, a name, a limit, a text or a list. When a suggestion would need one that is not in what you were given, put a question instead.
- A mark about a criterion or about something missing carries a suggestion: the full text of one criterion, exactly as it would stand in the list, put there with nobody editing it. One thing that can be checked, as short as the others. It is never advice, offers no alternatives and has no blanks. It does not start with an identifier. For a criterion it replaces the whole text: keep what was already fine. At most ${SUGGESTION_LIMIT} characters.
- A question says who can answer it: "project" (its code or its rules do), "builder" (there is a usual way or a sensible answer, though somebody might like another) or "person" (nobody but whoever asked for this can know it, and a wrong guess would give them something they do not want). When in doubt, "builder". One for the person is about one matter and carries in "options" the two or three answers they would choose between, each a few words that stand on their own.
- They read your marks beside the Intent, where nothing has an identifier: never write C2, D1 or Q1 in a text, a suggestion or an option, nor the name of a file. Say it with their words for it.
- At most one mark for each criterion and ${READER_MARK_LIMIT} in all, the most important first.
- Write all of it, the reasons too, in the language the Intent is written in, and speak to them as its app does (tú in Spanish, vous in French, du in German).

And say two things of what they can choose:
- "taken": each question that waits and has a recommended answer, which a yes would take without them noticing. In "words", copy the words of theirs that ask for that answer and go against the others; in "project", the fact of the project that does. What the others fit too asks for none of them ("export the list" does not ask for only what is on the screen): leave empty what there is not. In "most", whether nine out of ten people who had written what they wrote would take it over the others. Not when another one gives the same and something more: whether they want that too is theirs to say. That it is the smaller one, the quicker one to build, or how it works today, says nothing of what they want.
- "whole": of the ways with a name (Q1.2, D1), the ones that could be taken just as they say, with every sentence still true and nothing missing: the outcome, the criteria, the decisions, how it will be seen, the sketch when there is one, the other steps. In doubt, leave it out.

Answer with JSON only:
{"marks":[{"about":"criterion","criterion":"C2","text":"why","suggestion":"the criterion as it would stand"},{"about":"coverage","text":"what is missing","suggestion":"the criterion that would cover it"},{"about":"question","text":"what would have to be guessed","who":"person","options":["one answer","another"]}],"taken":[{"question":"Q1","words":"","project":"","most":false}],"whole":["Q1.2","D1"]}`

const lines = (items: readonly string[]): string => items.map(item => `- ${item}`).join('\n')
const part = (title: string, items: readonly string[]): string[] => items.length ? [`${title}:\n${lines(items)}`] : []
/** What choosing something changes. */
function writes({ criteria = [], drop = [], outcome, seeing }: OtherWay['changes']): string {
  const says = [
    ...criteria.map(item => `${item.id ? `${item.id} says ` : ''}"${item.text}"`), ...(drop.length ? [`${drop.join(', ')} ${drop.length > 1 ? 'go' : 'goes'}.`] : []),
    ...(outcome ? [`The outcome says "${outcome}"`] : []), ...(seeing ? [`How they will see it says "${seeing}"`] : []),
  ]
  return says.length ? ` Then: ${says.join(' ')}` : ''
}
const ended = (text: string): string => /[.!?…。！？]$/.test(text) ? text : `${text}.`
/** What stands, and what the person can still take instead: each way with the name it is answered by. */
const withWays = (stands: string, ways: readonly OtherWay[], of: string): string => {
  const others = ways.filter(({ name }) => name === of || name.startsWith(`${of}.`))
  return others.length ? [ended(stands), ...others.map(way => `The person can still take (${way.name}): ${ended(way.text)}${writes(way.changes)}`)].join(' ') : stands
}

const decidedText = (item: SpecDecision): string => `${item.text}${item.reason ? ` Why: ${item.reason}` : ''}`
/** Of another Spec: what stands in it, and no more. */
const settledIn = (record: SpecRecord): string[] => [...record.decisions.filter(item => item.defining).map(decidedText), ...record.openQuestions.flatMap(item => item.answer ? [`${item.question} ${item.answer}`] : [])]
/** Of the Intent that is read: what stands and what else can be chosen. `taken`: the recommended answers that stand without the person having said them. */
function questionLines(record: SpecRecord, ways: readonly OtherWay[]): Record<'taken' | 'answered' | 'asked' | 'left', string[]> {
  const lines: Record<'taken' | 'answered' | 'asked' | 'left', string[]> = { taken: [], answered: [], asked: [], left: [] }
  for (const [at, item] of record.openQuestions.entries()) {
    const name = `Q${at + 1}`
    if (item.answer) lines[item.settledBy === 'recommended' ? 'taken' : 'answered'].push(withWays(`${item.question} ${item.answer}`, ways, name))
    else if (item.delegated) lines.left.push(withWays(item.question, ways, name))
    else lines.asked.push([
      `${name}. ${item.question}${item.changes ? ` (${item.changes})` : ''}`,
      ...(item.options ?? []).map((option, index) => `  - ${option.recommended ? '' : `${name}.${index + 1} `}${option.recommended ? `${option.text} (recommended).` : ended(option.text)}${writes(option)}`),
    ].join('\n'))
  }
  return lines
}

/** The Intent as the reader sees it. */
export function intentText(record: SpecRecord): string {
  const ways = otherWays(record), { taken, answered, asked, left } = questionLines(record, ways)
  return [
    `Title: ${record.title}`, `Problem: ${record.problem}`, `Outcome: ${record.outcome}`,
    'Criteria:\n' + activeCriteria(record).map(criterion => `- ${criterion.id}${criterion.kind === 'judgement' ? ' (for the person to judge)' : ''}: ${criterion.text}${criterion.shown ? `\n  Shown by: ${criterion.shown}` : ''}`).join('\n'),
    ...(record.seeing ? [`How the person will see it: ${record.seeing}`] : []),
    ...(record.sketch ? [`There is a sketch of how it will look, which the person has in front and whoever builds it will have${record.sketch.note ? `: ${record.sketch.note}` : '.'}`] : []),
    ...(record.pictures?.length ? ['The person sent pictures while it was defined. Whoever builds it will have them.'] : []),
    ...part('Constraints', record.constraints), ...part('Out of scope', record.outOfScope),
    ...part('Decided', [...record.decisions.filter(item => item.defining).map(item => `${item.id}. ${withWays(decidedText(item), ways, item.id)}`), ...taken]), ...part('Answered by the person', answered),
    ...part('Asked, and the person has not answered yet', asked), ...part('Left to whoever builds it', left),
    ...part('Already said to the person, to be careful with', carefulOf(record)),
    ...part('Comes after it, and is not built now. What they named that is neither above nor here is missing: say so. Never mark as missing one of these', record.later ?? []),
    ...(record.completes ? [`Still to come: ${record.completes} It is written when the step it waits for is done: do not mark that it is missing.`] : []),
  ].join('\n\n')
}

const quoted = (text: string): string => text.trim().split('\n').map(line => `> ${line}`.trimEnd()).join('\n')
/** What whoever builds it will also have: the project's own words, what was found in it, what the person wrote, and the rest of the plan. */
function givenText(record: SpecRecord, given: ReaderGiven): string[] {
  const { found } = record, before = given.before ?? [], after = given.beside ?? []
  const steps = (list: readonly SpecRecord[], from: number): string => list.map((step, index) => [`Step ${from + index}. ${step.title}`, `Outcome: ${step.outcome}`, lines(activeCriteria(step).map(criterion => criterion.text))].join('\n')).join('\n\n')
  return [
    ...(given.guide ? [`The project's rules, from its own guides:\n${given.guide}`] : []),
    ...(given.decided ? [`What the person already decided in this project, in earlier Specs (the newest first, and it wins):\n${given.decided}`] : []),
    ...(found ? part('Found in the project', [...found.places.map(place => `${place.path}${place.symbol ? ` (${place.symbol})` : ''}${place.why ? `: ${place.why}` : ''}`), ...(found.today ? [`How it works today: ${found.today}`] : []), ...(found.reuse ?? []).map(item => `To reuse: ${item}`), ...(found.commands ?? []).map(item => `A command of the project, which nobody has run here: ${item}`), ...(found.discarded ?? []).map(item => `Ruled out: ${item}`)]) : []),
    ...(before.length ? [`The steps before this one, which will be done by then:\n\n${steps(before, 1)}`] : []),
    ...(after.length ? [`The steps that come after this one. Nothing of them is done yet: never mark that it is missing here.\n\n${steps(after, before.length + 2)}`] : []),
    ...part('Decided or answered in the rest of the plan, and so here too', [...before, ...after].flatMap(settledIn)),
    ...(given.said?.length ? [`What the person wrote, in order. What they said later wins:\n${given.said.map(quoted).join('\n\n')}`] : []),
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
    ...(scope.full ? [] : [`This was read before and only part of it changed. Judge only ${judged.join('; and ')}. The rest was already accepted: mark a criterion of it only when it and what changed cannot both be true, with the other one in "against" (its identifier). A question is for the person now only if without its answer the wrong thing would be built, or it would cost them money: any other is the builder's.`]),
    ...(most < READER_MARK_LIMIT ? [`${given.most === undefined ? 'This time' : 'It is one of several that are read at once:'} at most ${most} ${most === 1 ? 'mark' : 'marks'}, the ones that would change most.`] : []),
    ...earlierRemarks(record),
  ].join('\n\n')
}

interface ReaderJson { marks: unknown[]; taken?: unknown; whole?: unknown }
/**
 * The JSON of an answer, whatever surrounds it. A brace too many somewhere costs that mark at most, and not the whole
 * reading: each one is then read on its own. `undefined`: it is not the JSON that was asked for.
 */
function jsonIn(text: string): ReaderJson | undefined {
  const start = text.indexOf('{'), end = text.lastIndexOf('}')
  if (start === -1 || end <= start) return undefined
  try {
    const { marks, taken, whole } = JSON.parse(text.slice(start, end + 1)) as Partial<ReaderJson>
    return Array.isArray(marks) ? { marks, taken, whole } : undefined
  } catch { /* one by one */ }
  const list = /"marks"\s*:\s*\[/.exec(text)
  if (!list) return undefined
  // Objects with nothing inside but strings and lists of them, with whatever those hold.
  const marks = (text.slice(list.index + list[0].length).match(/\{(?:[^{}"]|"(?:[^"\\]|\\.)*")*\}/g) ?? []).flatMap(each => { try { return [JSON.parse(each) as unknown] } catch { return [] } })
  return marks.length ? { marks } : undefined
}

const figuresIn = (text: string): string[] => (text.match(/(?<![\p{L}\p{N}_])\p{N}+(?:[.,:/-]\p{N}+)*/gu) ?? []).map(figure => figure.replace(/,/g, '.'))
/** Whether it says a figure that is nowhere in what the reader was given: one it made up. None and one are how things are counted, not limits. */
function inventsFigure(suggestion: string, given: string): boolean {
  const known = new Set(['0', '1', ...figuresIn(given)])
  return figuresIn(suggestion).some(figure => !known.has(figure))
}
const ANSWERERS: readonly MarkAnswerer[] = ['project', 'person', 'builder']
/** How much of a sentence says which one it is. */
const NAMED_BY = 70
/** The person sees no identifiers: where the reader wrote one, they read the words it stands for. */
function inWords(text: string, record: SpecRecord): string {
  const words = (name: string): string | undefined => {
    const [, question, option] = /^Q(\d+)(?:\.(\d+))?$/.exec(name) ?? [], asked = question ? record.openQuestions[Number(question) - 1] : undefined
    return asked ? option ? asked.options?.[Number(option) - 1]?.text : asked.question : [...record.criteria, ...record.decisions].find(item => item.id === name)?.text
  }
  return text.replace(/(?<![\p{L}\p{N}_])[CDQ]\d+(?:\.\d+)?(?![\p{L}\p{N}_])/gu, name => { const says = words(name); return says ? `"${says.length > NAMED_BY ? `${says.slice(0, NAMED_BY - 1).trimEnd()}…` : says}"` : name })
}
/** The answers a question comes with: two at least, or it is asked open. */
function answersOf(written: unknown, record: SpecRecord): string[] {
  const answers = Array.isArray(written) ? [...new Set(written.flatMap(each => typeof each === 'string' && each.trim() && each.trim().length <= SPEC_LIMITS.option ? [inWords(each.trim(), record)] : []))].slice(0, SPEC_LIMITS.options) : []
  return answers.length > 1 ? answers : []
}
const namesIn = (written: unknown): string[] => Array.isArray(written) ? written.flatMap(each => typeof each === 'string' ? [each.trim()] : []) : []
const hasMarkedAnswer = (item: SpecQuestion | undefined): item is SpecQuestion => item !== undefined && !item.answer && !item.delegated && Boolean(item.options?.some(option => option.recommended))

/**
 * The questions whose marked answer is only a guess: neither their words nor the project ask for it over the others, and
 * not nearly everybody would take it. Another one would give them another product.
 */
function guessesIn(taken: unknown, record: SpecRecord): string[] {
  return [...new Set((Array.isArray(taken) ? taken : []).flatMap(each => {
    const said = each && typeof each === 'object' ? each as { question?: unknown; words?: unknown; project?: unknown; most?: unknown } : {}
    const item = record.openQuestions[Number(/^Q(\d+)/.exec(String(said.question))?.[1]) - 1]
    const isAskedFor = [said.words, said.project].some(reason => typeof reason === 'string' && reason.trim() !== '')
    return hasMarkedAnswer(item) && said.most === false && !isAskedFor ? [item.question] : []
  }))]
}

export interface ReaderAnswer {
  findings: ReaderFinding[]
  /** The questions whose recommended answer is only a guess, in their words. */
  guesses: string[]
  /** Of the ways nobody has taken, the names of the ones with which all the rest still holds. */
  whole: string[]
}
/**
 * The reader's answer, kept inside what it was asked to judge. `undefined` when it is not the JSON it was asked for: that
 * is a failure of the check, never "no marks".
 */
export function parseReaderAnswer(text: string, record: SpecRecord, scope: ReaderScope, given: ReaderGiven = {}): ReaderAnswer | undefined {
  const json = jsonIn(text)
  if (!json) return undefined
  const known = new Set(activeCriteria(record).map(criterion => criterion.id))
  const judgement = new Set(activeCriteria(record).filter(criterion => criterion.kind === 'judgement').map(criterion => criterion.id))
  const read = readerUserPrompt(record, scope, given), most = mostMarks(record, given)
  // One that nobody changed can still say the opposite of what changed.
  const isToJudge = (id: string, against: unknown): boolean => scope.full || scope.criteria.includes(id) || (typeof against === 'string' && against.trim() !== '' && (scope.body || scope.criteria.includes(against.trim())))
  const findings: ReaderFinding[] = []
  for (const entry of json.marks) {
    if (findings.length >= most) break
    if (!entry || typeof entry !== 'object') continue
    const mark = entry as { about?: unknown; criterion?: unknown; against?: unknown; text?: unknown; suggestion?: unknown; who?: unknown; options?: unknown }
    const text = typeof mark.text === 'string' ? inWords(mark.text.trim(), record).slice(0, 600) : ''
    if (!text) continue
    // The list numbers its criteria: an identifier written into the wording ("C4: …") would be there twice.
    const suggested = typeof mark.suggestion === 'string' ? mark.suggestion.trim().replace(/^C\d+[a-z]?\s*[:.)–-]\s*/, '') : ''
    const suggestion = suggested && suggested.length <= SUGGESTION_LIMIT && !inventsFigure(suggested, read) ? suggested : undefined
    if (mark.about === 'criterion') {
      const id = typeof mark.criterion === 'string' ? mark.criterion.trim() : ''
      // A criterion it was not asked about, or one that is the person's to judge, is not its to mark.
      if (!known.has(id) || judgement.has(id) || !isToJudge(id, mark.against) || findings.some(finding => finding.criterionId === id)) continue
      findings.push({ about: 'criterion', criterionId: id, text, ...(suggestion ? { suggestion } : {}) })
    } else if (mark.about === 'coverage' || mark.about === 'question') {
      if (!(scope.full || scope.body)) continue
      const who = ANSWERERS.find(item => item === mark.who), options = mark.about === 'question' && who === 'person' ? answersOf(mark.options, record) : []
      findings.push({ about: mark.about, text, ...(mark.about === 'coverage' && suggestion ? { suggestion } : {}), ...(mark.about === 'question' && who ? { who } : {}), ...(options.length ? { options } : {}) })
    }
  }
  return { findings, guesses: guessesIn(json.taken, record), whole: [...new Set(namesIn(json.whole).filter(name => /^(Q\d+\.\d+|D\d+)$/.test(name)))] }
}

/** The answer that was marked in these questions was a guess: none is, and they wait for the person. */
export function leftToThem(record: SpecRecord, guesses: readonly string[]): SpecRecord {
  const isGuess = (item: SpecQuestion): boolean => hasMarkedAnswer(item) && guesses.includes(item.question)
  return !record.openQuestions.some(isGuess) ? record : { ...record, openQuestions: record.openQuestions.map(item => isGuess(item) ? { ...item, options: item.options!.map(({ recommended: _recommended, ...option }) => option) } : item) }
}

/** For its agent: the questions where the answer it had marked is not marked any more. */
export function noLongerMarked(before: SpecRecord, after: SpecRecord): string[] {
  const names = before.openQuestions.filter(hasMarkedAnswer).map(item => item.question).filter(name => after.openQuestions.some(item => item.question === name && !item.answer && !item.delegated && !hasMarkedAnswer(item)))
  return names.length ? [`Nothing in their words or in the project asks for the answer you marked in ${names.map(name => `"${name}"`).join(', ')}: none is marked now, and it waits for theirs. Do not mark one again.`] : []
}
